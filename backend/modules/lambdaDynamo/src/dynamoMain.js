"use strict";
/**
 * dynamoMain: the distribution writer.
 *
 * Turns each DerbyMain stream batch into one envelope per event (`orgId`) and
 * commits it to DerbyDist at `DP = "v2#<orgId>"`, `DS = <sequence>`. Sequences
 * are contiguous per event: every put is conditional on the number being
 * unused, and a failed put consumes nothing. It publishes nothing; the
 * distPublisher Lambda does that from the DerbyDist stream.
 *
 * See docs/TODO/DynamoMainBatchedDistributionProposal.md ("Contiguous sequence
 * allocation", "Failure semantics", "Payload limits and splitting").
 */
const { createHash } = require("node:crypto");
const log = require("loglevel");
const {
    DynamoDBClient,
    PutItemCommand,
    QueryCommand,
} = require("@aws-sdk/client-dynamodb");
const { PutObjectCommand, S3Client } = require("@aws-sdk/client-s3");
const { marshall, unmarshall } = require("@aws-sdk/util-dynamodb");

log.setLevel(process.env.LogLevel || log.levels.INFO);

const PARTITION_PREFIX = "v2#";
/** Records per envelope, by serialized size, below the 400 KB item limit. */
const MAX_ENVELOPE_BYTES = 390_000;
const MAX_ATTEMPTS = 8;
const BACKOFF_BASE_MS = 50;
const BACKOFF_CAP_MS = 2000;
const HEAD_CACHE_SIZE = 1000;
const REQUEST_TIMEOUT_MS = 3000;
const DROPPED_METRIC = "DistributionWriteDropped";

/** Valid source records of a stream batch, grouped by event in batch order. */
const groupRecords = (event) => {
    const groups = new Map();
    for (const record of event.Records || []) {
        const newImage = record.dynamodb?.NewImage;
        if (!newImage) {
            log.info(
                "Skipping stream record without NewImage:",
                record.eventName,
                record.eventID
            );
            continue;
        }

        let sourceRecord;
        try {
            sourceRecord = unmarshall(newImage);
        } catch (err) {
            log.error(
                "Unable to unmarshall stream record:",
                record.eventID,
                err
            );
            continue;
        }

        if (!sourceRecord.orgId) {
            log.info(
                "Skipping stream record without orgId:",
                record.eventName,
                record.eventID
            );
            continue;
        }

        let group = groups.get(sourceRecord.orgId);
        if (!group) groups.set(sourceRecord.orgId, (group = []));
        group.push({ record: sourceRecord, eventID: record.eventID });
    }
    return groups;
};

/**
 * Splits a group into ordered chunks that each fit in one item. Depends only on
 * the records, so a retried batch splits the same way. A record too large on
 * its own gets its own chunk, marked for S3 overflow.
 */
const splitGroup = (entries, maxBytes = MAX_ENVELOPE_BYTES) => {
    const chunks = [];
    let chunk;
    let size = 0;
    for (const entry of entries) {
        const bytes = Buffer.byteLength(JSON.stringify(entry.record), "utf8");
        if (bytes > maxBytes) {
            chunks.push({ entries: [entry], overflow: true });
            chunk = undefined;
            continue;
        }
        if (!chunk || size + bytes > maxBytes) {
            chunk = { entries: [], overflow: false };
            chunks.push(chunk);
            size = 0;
        }
        chunk.entries.push(entry);
        size += bytes;
    }
    return chunks;
};

/** The latest record TTL, so an event's envelopes live as long as it does. */
const maxTtl = (records) => {
    const ttls = records.map((r) => r.TTL).filter(Number.isFinite);
    return ttls.length > 0 ? Math.max(...ttls) : undefined;
};

/** CloudWatch embedded metric format: needs no extra permission. */
const droppedMetricLine = (namespace, count, timestamp) =>
    JSON.stringify({
        _aws: {
            Timestamp: timestamp,
            CloudWatchMetrics: [
                {
                    Namespace: namespace,
                    Dimensions: [[]],
                    Metrics: [{ Name: DROPPED_METRIC, Unit: "Count" }],
                },
            ],
        },
        [DROPPED_METRIC]: count,
    });

const createHandler = (deps) => {
    const maxEnvelopeBytes = deps.maxEnvelopeBytes ?? MAX_ENVELOPE_BYTES;
    const headCacheSize = deps.headCacheSize ?? HEAD_CACHE_SIZE;
    // orgId -> head sequence, least recently used first. Only a hint: the
    // conditional put is what keeps sequences unique and contiguous.
    const heads = new Map();

    const rememberHead = (orgId, sequence) => {
        heads.delete(orgId);
        heads.set(orgId, sequence);
        if (heads.size > headCacheSize) {
            heads.delete(heads.keys().next().value);
        }
    };

    const withRetries = async (orgId, operation) => {
        for (let attempt = 1; ; attempt++) {
            try {
                return await operation();
            } catch (err) {
                // A conflict, or an unknown outcome: re-read the head.
                heads.delete(orgId);
                if (attempt >= MAX_ATTEMPTS) throw err;
                log.info("Distribution write retry", orgId, attempt);
                const ceiling = Math.min(
                    BACKOFF_CAP_MS,
                    BACKOFF_BASE_MS * 2 ** (attempt - 1)
                );
                await deps.sleep(ceiling * (0.5 + deps.random() / 2));
            }
        }
    };

    const commitChunk = async (orgId, chunk) => {
        const records = chunk.entries.map((entry) => entry.record);
        const envelope = {
            DP: PARTITION_PREFIX + orgId,
            sourceEventIds: chunk.entries
                .map((entry) => entry.eventID)
                .filter(Boolean),
            records,
        };
        const ttl = maxTtl(records);
        if (ttl === undefined) {
            log.warn("Envelope has no TTL and will not expire", orgId);
        } else {
            envelope.TTL = ttl;
        }
        if (chunk.overflow) {
            const body = JSON.stringify(records);
            const digest = createHash("sha256").update(body).digest("hex");
            // Content-addressed, so the object never changes.
            envelope.overflowKey = `dist-overflow/${orgId}/${digest}.json`;
            envelope.records = [];
            await withRetries(orgId, () =>
                deps.putOverflow(envelope.overflowKey, body)
            );
        }

        await withRetries(orgId, async () => {
            const head = heads.get(orgId) ?? (await deps.queryHead(orgId));
            const next = head + 1;
            await deps.putEnvelope({
                ...envelope,
                DS: next,
                committedMicros: deps.now() * 1000,
            });
            rememberHead(orgId, next);
        });
    };

    return async (event) => {
        for (const [orgId, entries] of groupRecords(event)) {
            let committed = 0;
            try {
                for (const chunk of splitGroup(entries, maxEnvelopeBytes)) {
                    await commitChunk(orgId, chunk);
                    committed += chunk.entries.length;
                }
            } catch (err) {
                // Not rethrown: a persistent failure must not block the shard.
                const dropped = entries.length - committed;
                log.error(
                    "Distribution records dropped:",
                    orgId,
                    dropped,
                    entries.slice(committed).map((entry) => entry.eventID),
                    err
                );
                deps.emitDropped(dropped);
            }
        }
        return "message";
    };
};

const createDefaultDeps = (env = process.env) => {
    // One attempt per call: retries and their bound are handled above.
    const config = { region: env.AwsRegion, maxAttempts: 1 };
    const ddb = new DynamoDBClient(config);
    const s3 = new S3Client(config);
    const options = () => ({
        abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return {
        async queryHead(orgId) {
            const result = await ddb.send(
                new QueryCommand({
                    TableName: env.DistDbTable,
                    KeyConditionExpression: "DP = :dp",
                    ExpressionAttributeValues: {
                        ":dp": { S: PARTITION_PREFIX + orgId },
                    },
                    ProjectionExpression: "#ds",
                    ExpressionAttributeNames: { "#ds": "DS" },
                    ScanIndexForward: false,
                    Limit: 1,
                    ConsistentRead: true,
                }),
                options()
            );
            const ds = result.Items?.[0]?.DS?.N;
            return ds === undefined ? 0 : Number(ds);
        },
        async putEnvelope(envelope) {
            await ddb.send(
                new PutItemCommand({
                    TableName: env.DistDbTable,
                    Item: marshall(envelope, { removeUndefinedValues: true }),
                    ConditionExpression: "attribute_not_exists(DS)",
                }),
                options()
            );
        },
        async putOverflow(key, body) {
            await s3.send(
                new PutObjectCommand({
                    Bucket: env.DstBucket,
                    Key: key,
                    Body: body,
                    ContentType: "application/json",
                }),
                options()
            );
        },
        emitDropped(count) {
            // Written raw: a log prefix would stop CloudWatch reading it.
            process.stdout.write(
                `${droppedMetricLine(env.MetricNamespace, count, Date.now())}\n`
            );
        },
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
        random: Math.random,
    };
};

let defaultHandler;

exports.handler = (event) => {
    defaultHandler ??= createHandler(createDefaultDeps());
    return defaultHandler(event);
};
exports.createHandler = createHandler;
exports.createDefaultDeps = createDefaultDeps;
exports.splitGroup = splitGroup;
exports.droppedMetricLine = droppedMetricLine;
exports.MAX_ATTEMPTS = MAX_ATTEMPTS;

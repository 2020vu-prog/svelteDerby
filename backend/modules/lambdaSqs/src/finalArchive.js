"use strict";
/**
 * The CCF final archive: everything distributed for an event, written once to
 * `archive/<orgIz>/<orgId>/archive.json`. It writes nothing to DynamoDB.
 *
 * The distribution stream gives no ordering across shards, so before writing,
 * the event's source items are compared with what was distributed (the
 * reconciliation barrier). Anything still missing after bounded retries, for
 * example a write dynamoMain dropped, is copied from the source table.
 *
 * See docs/TODO/DynamoMainBatchedDistributionProposal.md ("CCF final archive"
 * and "Reconciliation barrier").
 */
const log = require("loglevel");
const { DynamoDBClient, QueryCommand } = require("@aws-sdk/client-dynamodb");
const {
    GetObjectCommand,
    PutObjectCommand,
    S3Client,
} = require("@aws-sdk/client-s3");
const { marshall, unmarshall } = require("@aws-sdk/util-dynamodb");

const PARTITION_PREFIX = "v2#";
/** Waits between comparisons; their sum must fit the function timeout. */
const RECONCILE_DELAYS_MS = [1000, 2000, 4000, 8000, 16000];
/**
 * The source table partitions `<orgId><suffix>` that hold an event's records.
 * A new event-scoped entity type in EntityFactory.js belongs here.
 */
const EVENT_PARTITION_SUFFIXES = [
    ":Bmd",
    ":Bp",
    ":LogMessage",
    ":Notice",
    ":PTCP",
    ":RP",
    ":RS",
    ":TimerConfig",
    ":TimerPbConfig",
    ":UserDisplayName",
];

const archiveKey = ({ orgId, orgIz }) =>
    `archive/${orgIz}/${orgId}/archive.json`;

const recordKey = (record) => `${record.PK}\n${record.SK}`;

/**
 * The legacy (pre-v2) distribution, oldest first.
 *
 * Nothing consolidates (CCA) any more, but events consolidated before the
 * cutover had those records deleted from the table: they survive only in the
 * S3 object the newest CCA pointer item names.
 *
 * Temporary: remove once the events that predate the cutover are archived.
 */
const readLegacy = async (orgId, deps) => {
    const newestFirst = await deps.queryAll({
        table: "distribution",
        keys: { DP: orgId },
        newestFirst: true,
    });
    const pointer = newestFirst.find((item) => item.PK === "CCA" && item.s3);
    const consolidated = pointer ? await deps.getJson(pointer.s3) : [];
    return [...newestFirst, ...consolidated]
        .filter((item) => item.PK !== "CCA")
        .reverse();
};

/** Records of the envelopes after `afterSequence`, in sequence order. */
const readEnvelopes = async (orgId, afterSequence, deps) => {
    const envelopes = await deps.queryAll({
        table: "distribution",
        keys: { DP: PARTITION_PREFIX + orgId },
        after: { DS: afterSequence },
    });
    const records = [];
    let head = afterSequence;
    for (const envelope of envelopes) {
        if (envelope.DS !== head + 1) {
            log.warn("Archive: sequence gap", orgId, head, envelope.DS);
        }
        head = envelope.DS;
        records.push(
            ...(envelope.overflowKey
                ? await deps.getJson(envelope.overflowKey)
                : envelope.records)
        );
    }
    return { records, head };
};

/** The event's current source items, which dynamoMain should have seen. */
const readSource = async ({ orgId, orgIz }, deps) => {
    const partitions = EVENT_PARTITION_SUFFIXES.map((suffix) => ({
        PK: orgId + suffix,
    }));
    partitions.push({ PK: "EventConfig", SK: `${orgIz}:${orgId}` });
    const items = [];
    for (const keys of partitions) {
        items.push(...(await deps.queryAll({ table: "source", keys })));
    }
    // Records without this orgId are never distributed.
    return items.filter((item) => item.orgId === orgId);
};

/** Source items with no archived record at least as new. */
const findMissing = (sourceItems, records) => {
    const newest = new Map();
    for (const record of records) {
        const key = recordKey(record);
        newest.set(key, Math.max(newest.get(key) ?? 0, record.at ?? 0));
    }
    return sourceItems.filter((item) => {
        const at = newest.get(recordKey(item));
        return at === undefined || at < (item.at ?? 0);
    });
};

const writeFinalArchive = async (request, deps) => {
    const { orgId, orgIz } = request;
    if (!orgId || !orgIz) {
        throw new Error("Final archive needs orgId and orgIz");
    }
    const legacy = await readLegacy(orgId, deps);
    // Event writes have stopped, so one read of the source is enough.
    const source = await readSource(request, deps);
    const distributed = [];
    let head = 0;
    let missing;
    for (let attempt = 0; ; attempt++) {
        const next = await readEnvelopes(orgId, head, deps);
        distributed.push(...next.records);
        head = next.head;
        missing = findMissing(source, [...legacy, ...distributed]);
        if (missing.length === 0 || attempt >= RECONCILE_DELAYS_MS.length) {
            break;
        }
        await deps.sleep(RECONCILE_DELAYS_MS[attempt]);
    }
    if (missing.length > 0) {
        log.error(
            "Archive repaired from source:",
            orgId,
            missing.length,
            missing.map((item) => `${item.PK}/${item.SK}`)
        );
    }
    // Oldest first, so a loader that applies in order ends on the newest.
    const archive = [...legacy, ...distributed, ...missing];
    await deps.putJson(archiveKey(request), archive);
    log.info("Archive written", orgId, head, archive.length);
};

const createDefaultDeps = (env = process.env) => {
    const ddb = new DynamoDBClient({ region: env.AwsRegion });
    const s3 = new S3Client({ region: env.AwsRegion });
    const tables = {
        distribution: env.DistDbTable,
        source: env.DynamoDbTable,
    };
    return {
        /**
         * Every item matching the equality `keys`, optionally only those
         * `after` a sort key value. Follows all Query pages; throws on error.
         */
        async queryAll({ table, keys, after, newestFirst = false }) {
            const names = {};
            const values = {};
            const conditions = [];
            const addCondition = (name, operator, value) => {
                const i = conditions.length;
                names[`#k${i}`] = name;
                values[`:v${i}`] = value;
                conditions.push(`#k${i} ${operator} :v${i}`);
            };
            for (const [name, value] of Object.entries(keys)) {
                addCondition(name, "=", value);
            }
            for (const [name, value] of Object.entries(after ?? {})) {
                addCondition(name, ">", value);
            }
            const items = [];
            let startKey;
            do {
                const page = await ddb.send(
                    new QueryCommand({
                        TableName: tables[table],
                        KeyConditionExpression: conditions.join(" and "),
                        ExpressionAttributeNames: names,
                        ExpressionAttributeValues: marshall(values),
                        ScanIndexForward: !newestFirst,
                        ConsistentRead: true,
                        ExclusiveStartKey: startKey,
                    })
                );
                items.push(...(page.Items ?? []).map((i) => unmarshall(i)));
                startKey = page.LastEvaluatedKey;
            } while (startKey);
            return items;
        },
        async getJson(key) {
            const result = await s3.send(
                new GetObjectCommand({ Bucket: env.DstBucket, Key: key })
            );
            return JSON.parse(await result.Body.transformToString());
        },
        async putJson(key, value) {
            await s3.send(
                new PutObjectCommand({
                    Bucket: env.DstBucket,
                    Key: key,
                    Body: JSON.stringify(value),
                })
            );
        },
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    };
};

module.exports = {
    writeFinalArchive,
    createDefaultDeps,
    EVENT_PARTITION_SUFFIXES,
    RECONCILE_DELAYS_MS,
};

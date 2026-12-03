/**
 * distPublisher: publishes committed distribution envelopes to MQTT.
 *
 * Fed by the NEW_IMAGE stream on the DerbyDist table, filtered to INSERTs of
 * v2 envelopes (`DP` begins `v2#`). The `dynamoMain` writer commits each
 * envelope; this function publishes it, inline when it fits under the IoT
 * limit or as a fetch notice when it does not, and keeps one retained message
 * per event topic that identifies the head sequence.
 *
 * See docs/TODO/DynamoMainBatchedDistributionProposal.md, "Retained head
 * message" (Publisher processing, steps 1-7).
 *
 * Requires `reserved_concurrent_executions = 1`: the head-read-then-publish is
 * two steps, safe only because no other invocation can retain between them.
 */
import {
    DynamoDBClient,
    QueryCommand,
    type AttributeValue,
} from "@aws-sdk/client-dynamodb";
import {
    IoTDataPlaneClient,
    PublishCommand,
} from "@aws-sdk/client-iot-data-plane";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import log from "loglevel";

export const ENVELOPE_FORMAT = "derby-distribution-v2";
export const PARTITION_PREFIX = "v2#";

/**
 * The attribute a writer sets on an envelope whose records are stored in S3
 * because they do not fit in a DynamoDB item. Such an envelope is always
 * published as a fetch notice.
 */
export const OVERFLOW_ATTRIBUTE = "overflowKey";

/** Largest inline payload. The IoT limit is 128 KB; leave room for overhead. */
export const DEFAULT_MAX_INLINE_BYTES = 100_000;
/** AWS IoT allows one retain-flagged publish per second per topic. */
export const RETAIN_SPACING_MS = 1000;
/** Wait a little over the limit before retrying a throttled retained publish. */
export const THROTTLE_RETRY_MS = 1100;
export const MAX_THROTTLE_RETRIES = 3;
/** QoS 0, as the current dynamoMain publishes. Live delivery is best effort. */
export const PUBLISH_QOS = 0;

export interface SourceRecord {
    PK?: string;
    SK?: string;
    archived?: string;
    [attribute: string]: unknown;
}

/** An envelope item as stored in DerbyDist. */
export interface StoredEnvelope {
    DP: string;
    DS: number;
    committedMicros?: number;
    sourceEventIds?: string[];
    records?: SourceRecord[];
    [OVERFLOW_ATTRIBUTE]?: string;
}

export interface Envelope {
    format: typeof ENVELOPE_FORMAT;
    orgId: string;
    sequence: number;
    committedMicros?: number;
    sourceEventIds?: string[];
    records: SourceRecord[];
}

export interface FetchNotice {
    orgId: string;
    sequence: number;
    fetchRequired: true;
}

export interface StreamRecord {
    eventID?: string;
    eventName?: string;
    dynamodb?: { NewImage?: Record<string, AttributeValue> };
}

export interface StreamEvent {
    Records?: StreamRecord[];
}

export interface PublishParams {
    topic: string;
    payload: string;
    retain: boolean;
}

/** The I/O the publisher needs, injected so tests need no AWS. */
export interface Deps {
    /** Highest committed sequence for the event (0 when none), consistent. */
    queryHead(orgId: string): Promise<number>;
    publish(params: PublishParams): Promise<void>;
    sleep(ms: number): Promise<void>;
    now(): number;
    maxInlineBytes: number;
}

export const topicFor = (orgId: string): string => `derby/${orgId}/dist`;

/** True when IoT rejected a publish because of its rate limit. */
export function isThrottlingError(err: unknown): boolean {
    const e = err as {
        name?: string;
        $metadata?: { httpStatusCode?: number };
    };
    return (
        e?.name === "ThrottlingException" ||
        e?.$metadata?.httpStatusCode === 429
    );
}

/** Items that are v2 envelopes, parsed from stream records. */
export function parseStreamRecords(event: StreamEvent): StoredEnvelope[] {
    const items: StoredEnvelope[] = [];
    for (const record of event.Records ?? []) {
        if (record.eventName !== "INSERT") continue;
        const image = record.dynamodb?.NewImage;
        if (!image) continue;
        let item: Record<string, unknown>;
        try {
            item = unmarshall(image);
        } catch (err) {
            log.error(
                "Unable to unmarshall stream record",
                record.eventID,
                err
            );
            continue;
        }
        const dp = item.DP;
        const ds = item.DS;
        if (
            typeof dp !== "string" ||
            !dp.startsWith(PARTITION_PREFIX) ||
            dp.length === PARTITION_PREFIX.length ||
            typeof ds !== "number" ||
            !Number.isSafeInteger(ds) ||
            ds < 1
        ) {
            log.info("Skipping non-envelope stream record", record.eventID);
            continue;
        }
        items.push(item as unknown as StoredEnvelope);
    }
    return items;
}

export const orgIdOf = (item: StoredEnvelope): string =>
    item.DP.slice(PARTITION_PREFIX.length);

export function toEnvelope(item: StoredEnvelope): Envelope {
    return {
        format: ENVELOPE_FORMAT,
        orgId: orgIdOf(item),
        sequence: item.DS,
        committedMicros: item.committedMicros,
        sourceEventIds: item.sourceEventIds,
        records: item.records ?? [],
    };
}

/**
 * The payload to publish: the envelope inline when it fits, otherwise a fetch
 * notice. An envelope that carries an S3 overflow reference is always a notice.
 */
export function buildPayload(
    item: StoredEnvelope,
    maxInlineBytes: number
): { payload: string; inline: boolean } {
    if (!item[OVERFLOW_ATTRIBUTE]) {
        const inline = JSON.stringify(toEnvelope(item));
        if (Buffer.byteLength(inline, "utf8") <= maxInlineBytes) {
            return { payload: inline, inline: true };
        }
    }
    const notice: FetchNotice = {
        orgId: orgIdOf(item),
        sequence: item.DS,
        fetchRequired: true,
    };
    return { payload: JSON.stringify(notice), inline: false };
}

/**
 * True when the envelope carries the archiver's EventConfig update. The
 * publisher then clears the event's retained message (zero-byte retained
 * publish) because nothing more will be distributed for the event.
 */
export function isArchivedEnvelope(item: StoredEnvelope): boolean {
    return (item.records ?? []).some(
        (r) => r.PK === "EventConfig" && r.archived === "true"
    );
}

/** Group by event and order each group by sequence, dropping duplicates. */
export function groupByEvent(
    items: StoredEnvelope[]
): Map<string, StoredEnvelope[]> {
    const groups = new Map<string, Map<number, StoredEnvelope>>();
    for (const item of items) {
        const orgId = orgIdOf(item);
        let group = groups.get(orgId);
        if (!group) groups.set(orgId, (group = new Map()));
        group.set(item.DS, item);
    }
    const result = new Map<string, StoredEnvelope[]>();
    for (const [orgId, group] of groups) {
        result.set(
            orgId,
            [...group.values()].sort((a, b) => a.DS - b.DS)
        );
    }
    return result;
}

export function createHandler(deps: Deps) {
    // Last retained publish per topic. In memory only: an optimization that
    // avoids most throttles in steady state. A replacement environment starts
    // empty and relies on the throttle retry below.
    const lastRetainedAt = new Map<string, number>();

    async function waitForRetainSpacing(topic: string): Promise<void> {
        const last = lastRetainedAt.get(topic);
        if (last !== undefined) {
            const wait = last + RETAIN_SPACING_MS - deps.now();
            if (wait > 0) await deps.sleep(wait);
        }
    }

    /**
     * A retained publish (a payload, or the zero-byte clear) for `sequence`:
     * spaced per topic, and on an IoT throttling error retried in-process
     * after a little over a second. The head is re-checked before each retry;
     * if a newer envelope is committed the retain flag is dropped and the
     * payload is published plainly, because the rejected publish delivered
     * nothing live.
     */
    async function publishRetained(
        orgId: string,
        sequence: number,
        payload: string
    ): Promise<void> {
        const topic = topicFor(orgId);
        for (let attempt = 0; ; attempt++) {
            await waitForRetainSpacing(topic);
            try {
                lastRetainedAt.set(topic, deps.now());
                await deps.publish({ topic, payload, retain: true });
                return;
            } catch (err) {
                if (
                    !isThrottlingError(err) ||
                    attempt >= MAX_THROTTLE_RETRIES
                ) {
                    throw err;
                }
                log.warn(
                    "Retained publish throttled; retrying",
                    topic,
                    attempt
                );
                await deps.sleep(THROTTLE_RETRY_MS);
                const head = await deps.queryHead(orgId);
                if (head !== sequence) {
                    if (payload.length > 0) {
                        await deps.publish({ topic, payload, retain: false });
                    }
                    return;
                }
            }
        }
    }

    async function publishEnvelope(
        item: StoredEnvelope,
        retain: boolean
    ): Promise<void> {
        const orgId = orgIdOf(item);
        const { payload } = buildPayload(item, deps.maxInlineBytes);
        if (retain) {
            await publishRetained(orgId, item.DS, payload);
        } else {
            await deps.publish({
                topic: topicFor(orgId),
                payload,
                retain: false,
            });
        }
    }

    async function publishGroup(
        orgId: string,
        ordered: StoredEnvelope[]
    ): Promise<void> {
        const top = ordered[ordered.length - 1];
        for (const item of ordered.slice(0, -1)) {
            await publishEnvelope(item, false);
        }
        // Retain only the highest sequence in this invocation, and only when
        // it is the committed head. A newer commit retains itself through its
        // own stream record.
        const head = await deps.queryHead(orgId);
        if (head !== top.DS) {
            await publishEnvelope(top, false);
            return;
        }
        if (isArchivedEnvelope(top)) {
            await publishEnvelope(top, false);
            await publishRetained(orgId, top.DS, "");
            return;
        }
        await publishEnvelope(top, true);
    }

    return async function handler(event: StreamEvent): Promise<string> {
        const groups = groupByEvent(parseStreamRecords(event));
        for (const [orgId, ordered] of groups) {
            await publishGroup(orgId, ordered);
        }
        return "ok";
    };
}

/** Production dependencies: DynamoDB for the head, IoT Data Plane to publish. */
export function createDefaultDeps(env: NodeJS.ProcessEnv = process.env): Deps {
    const region = env.AwsRegion;
    const ddb = new DynamoDBClient({ region });
    let iot: IoTDataPlaneClient | undefined;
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
                })
            );
            const ds = result.Items?.[0]?.DS?.N;
            return ds === undefined ? 0 : Number(ds);
        },
        async publish({ topic, payload, retain }) {
            iot ??= new IoTDataPlaneClient({
                endpoint: `https://${env.IotEndpoint}`,
                region,
            });
            await iot.send(
                new PublishCommand({
                    topic,
                    payload: Buffer.from(payload, "utf8"),
                    qos: PUBLISH_QOS,
                    retain,
                })
            );
        },
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => Date.now(),
        maxInlineBytes: Number(env.MaxInlineBytes ?? DEFAULT_MAX_INLINE_BYTES),
    };
}

log.setLevel((process.env.LogLevel as log.LogLevelDesc) || log.levels.INFO);

let defaultHandler: ReturnType<typeof createHandler> | undefined;

/** Lambda entry point. Built on first use so importing has no AWS side effects. */
export const handler = (event: StreamEvent): Promise<string> => {
    defaultHandler ??= createHandler(createDefaultDeps());
    return defaultHandler(event);
};

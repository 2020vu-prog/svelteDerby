import assert from "node:assert/strict";
import test from "node:test";
import { marshall } from "@aws-sdk/util-dynamodb";
import log from "loglevel";
import {
    DEFAULT_MAX_INLINE_BYTES,
    MAX_THROTTLE_RETRIES,
    OVERFLOW_ATTRIBUTE,
    RETAIN_SPACING_MS,
    THROTTLE_RETRY_MS,
    buildPayload,
    createHandler,
    groupByEvent,
    isArchivedEnvelope,
    isThrottlingError,
    parseStreamRecords,
    type Deps,
    type PublishParams,
    type StoredEnvelope,
    type StreamEvent,
} from "./distPublisher";

log.setLevel(log.levels.SILENT);

const ORG = "Test.1";

const item = (
    sequence: number,
    extra: Partial<StoredEnvelope> = {},
    orgId = ORG
): StoredEnvelope => ({
    DP: `v2#${orgId}`,
    DS: sequence,
    committedMicros: 1000 + sequence,
    sourceEventIds: [`e${sequence}`],
    records: [{ PK: `${orgId}:RP`, SK: String(sequence) }],
    ...extra,
});

const archivedItem = (sequence: number, orgId = ORG): StoredEnvelope =>
    item(
        sequence,
        {
            records: [
                {
                    PK: "EventConfig",
                    SK: `kcMO:${orgId}`,
                    archived: "true",
                },
            ],
        },
        orgId
    );

const streamEvent = (
    items: StoredEnvelope[],
    eventName = "INSERT"
): StreamEvent => ({
    Records: items.map((it, i) => ({
        eventID: `ev-${i}`,
        eventName,
        dynamodb: { NewImage: marshall(it, { removeUndefinedValues: true }) },
    })),
});

interface Harness {
    deps: Deps;
    published: PublishParams[];
    sleeps: number[];
    headQueries: string[];
    setHead(orgId: string, head: number): void;
    clock: { t: number };
}

function harness(
    options: {
        heads?: Record<string, number>;
        publish?: (p: PublishParams, n: number) => Promise<void>;
        maxInlineBytes?: number;
    } = {}
): Harness {
    const heads = { ...(options.heads ?? {}) };
    const published: PublishParams[] = [];
    const sleeps: number[] = [];
    const headQueries: string[] = [];
    const clock = { t: 1_000_000 };
    let calls = 0;
    const deps: Deps = {
        async queryHead(orgId) {
            headQueries.push(orgId);
            return heads[orgId] ?? 0;
        },
        async publish(params) {
            const n = calls++;
            if (options.publish) await options.publish(params, n);
            published.push(params);
        },
        async sleep(ms) {
            sleeps.push(ms);
            clock.t += ms;
        },
        now: () => clock.t,
        maxInlineBytes: options.maxInlineBytes ?? DEFAULT_MAX_INLINE_BYTES,
    };
    return {
        deps,
        published,
        sleeps,
        headQueries,
        setHead: (orgId, head) => {
            heads[orgId] = head;
        },
        clock,
    };
}

const sequencesOf = (published: PublishParams[]) =>
    published.map((p) => JSON.parse(p.payload).sequence);

const throttle = () =>
    Object.assign(new Error("Rate exceeded"), { name: "ThrottlingException" });

test("parses INSERTs of v2 envelopes and skips everything else", () => {
    const event: StreamEvent = {
        Records: [
            ...streamEvent([item(1)]).Records!,
            ...streamEvent([item(2)], "MODIFY").Records!,
            ...streamEvent([item(3)], "REMOVE").Records!,
            ...streamEvent([{ ...item(4), DP: "Test.1" }]).Records!, // legacy
            ...streamEvent([{ ...item(5), DS: 0 }]).Records!,
            ...streamEvent([{ ...item(6), DP: "v2#" }]).Records!,
            { eventID: "no-image", eventName: "INSERT" },
        ],
    };
    assert.deepEqual(
        parseStreamRecords(event).map((e) => e.DS),
        [1]
    );
});

test("publishes a committed envelope inline and retains it when it is the head", async () => {
    const h = harness({ heads: { [ORG]: 1 } });
    const result = await createHandler(h.deps)(streamEvent([item(1)]));
    assert.equal(result, "ok");
    assert.equal(h.published.length, 1);
    assert.equal(h.published[0].topic, `derby/${ORG}/dist`);
    assert.equal(h.published[0].retain, true);
    const body = JSON.parse(h.published[0].payload);
    assert.equal(body.format, "derby-distribution-v2");
    assert.equal(body.orgId, ORG);
    assert.equal(body.sequence, 1);
    assert.deepEqual(body.records, [{ PK: `${ORG}:RP`, SK: "1" }]);
});

test("publishes every envelope in order and retains only the highest", async () => {
    const h = harness({ heads: { [ORG]: 3 } });
    await createHandler(h.deps)(streamEvent([item(3), item(1), item(2)]));
    assert.deepEqual(sequencesOf(h.published), [1, 2, 3]);
    assert.deepEqual(
        h.published.map((p) => p.retain),
        [false, false, true]
    );
});

test("an older envelope processed after a newer commit does not carry the retain flag", async () => {
    // Envelope 2 arrives after 3 is already committed.
    const h = harness({ heads: { [ORG]: 3 } });
    await createHandler(h.deps)(streamEvent([item(2)]));
    assert.deepEqual(sequencesOf(h.published), [2]);
    assert.equal(h.published[0].retain, false);
});

test("a cold publisher does not regress the retained head", async () => {
    const h = harness({ heads: { [ORG]: 9 } });
    const handler = createHandler(h.deps);
    await handler(streamEvent([item(9)]));
    await handler(streamEvent([item(4)])); // delayed older record, fresh state
    assert.deepEqual(
        h.published.map((p) => [JSON.parse(p.payload).sequence, p.retain]),
        [
            [9, true],
            [4, false],
        ]
    );
});

test("republishing a duplicate delivery is harmless", async () => {
    const h = harness({ heads: { [ORG]: 2 } });
    const handler = createHandler(h.deps);
    await handler(streamEvent([item(1), item(2)]));
    await handler(streamEvent([item(1), item(2)]));
    assert.deepEqual(sequencesOf(h.published), [1, 2, 1, 2]);
});

test("a duplicate of one sequence inside a batch is published once", async () => {
    const h = harness({ heads: { [ORG]: 1 } });
    await createHandler(h.deps)(streamEvent([item(1), item(1)]));
    assert.deepEqual(sequencesOf(h.published), [1]);
});

test("groups a batch by event and checks each event's head", async () => {
    const h = harness({ heads: { [ORG]: 2, "Test.2": 5 } });
    await createHandler(h.deps)(
        streamEvent([item(2), item(5, {}, "Test.2"), item(1)])
    );
    assert.deepEqual(h.headQueries.sort(), [ORG, "Test.2"].sort());
    const byTopic = (topic: string) =>
        h.published.filter((p) => p.topic === topic);
    assert.deepEqual(sequencesOf(byTopic(`derby/${ORG}/dist`)), [1, 2]);
    assert.equal(byTopic("derby/Test.2/dist")[0].retain, true);
});

test("an oversized envelope is published as a fetch notice", async () => {
    const big = item(1, {
        records: [{ PK: `${ORG}:RP`, SK: "1", blob: "x".repeat(2000) }],
    });
    const h = harness({ heads: { [ORG]: 1 }, maxInlineBytes: 500 });
    await createHandler(h.deps)(streamEvent([big]));
    assert.deepEqual(JSON.parse(h.published[0].payload), {
        orgId: ORG,
        sequence: 1,
        fetchRequired: true,
    });
    assert.equal(h.published[0].retain, true); // the retained head is a notice
});

test("an envelope with an S3 overflow reference is always a fetch notice", () => {
    const withRef = item(7, { [OVERFLOW_ATTRIBUTE]: "dist/Test.1/7.json" });
    const { payload, inline } = buildPayload(withRef, DEFAULT_MAX_INLINE_BYTES);
    assert.equal(inline, false);
    assert.deepEqual(JSON.parse(payload), {
        orgId: ORG,
        sequence: 7,
        fetchRequired: true,
    });
});

test("an envelope at the size threshold stays inline", () => {
    const e = item(1);
    const size = Buffer.byteLength(buildPayload(e, Infinity).payload, "utf8");
    assert.equal(buildPayload(e, size).inline, true);
    assert.equal(buildPayload(e, size - 1).inline, false);
});

test("spaces retained publishes to one topic at least a second apart", async () => {
    const h = harness({ heads: { [ORG]: 1 } });
    const handler = createHandler(h.deps);
    await handler(streamEvent([item(1)]));
    h.setHead(ORG, 2);
    h.clock.t += 300; // 300 ms later
    await handler(streamEvent([item(2)]));
    assert.deepEqual(h.sleeps, [RETAIN_SPACING_MS - 300]);
    assert.deepEqual(
        h.published.map((p) => p.retain),
        [true, true]
    );
});

test("does not wait when the spacing has already elapsed", async () => {
    const h = harness({ heads: { [ORG]: 1 } });
    const handler = createHandler(h.deps);
    await handler(streamEvent([item(1)]));
    h.setHead(ORG, 2);
    h.clock.t += RETAIN_SPACING_MS + 1;
    await handler(streamEvent([item(2)]));
    assert.deepEqual(h.sleeps, []);
});

test("spacing is per topic", async () => {
    const h = harness({ heads: { [ORG]: 1, "Test.2": 1 } });
    await createHandler(h.deps)(streamEvent([item(1), item(1, {}, "Test.2")]));
    assert.deepEqual(h.sleeps, []);
});

test("a throttled retained publish is retried in-process after a little over a second, even with empty spacing state", async () => {
    // Cold environment: nothing remembered, first retained publish throttled.
    const h = harness({
        heads: { [ORG]: 1 },
        publish: async (p, n) => {
            if (n === 0 && p.retain) throw throttle();
        },
    });
    await createHandler(h.deps)(streamEvent([item(1)]));
    assert.deepEqual(
        h.sleeps.filter((ms) => ms === THROTTLE_RETRY_MS),
        [THROTTLE_RETRY_MS]
    );
    assert.equal(h.published.length, 1);
    assert.equal(h.published[0].retain, true);
});

test("a throttled retain is dropped when a newer envelope was committed meanwhile", async () => {
    let throttled = false;
    const h = harness({
        heads: { [ORG]: 1 },
        publish: async (p) => {
            if (p.retain && !throttled) {
                throttled = true;
                h.setHead(ORG, 2); // newer commit while waiting
                throw throttle();
            }
        },
    });
    await createHandler(h.deps)(streamEvent([item(1)]));
    // The rejected publish delivered nothing live, so it is sent plainly.
    assert.equal(h.published.length, 1);
    assert.equal(h.published[0].retain, false);
    assert.equal(JSON.parse(h.published[0].payload).sequence, 1);
});

test("fails the invocation when the throttle retry bound is exhausted", async () => {
    const h = harness({
        heads: { [ORG]: 1 },
        publish: async () => {
            throw throttle();
        },
    });
    await assert.rejects(
        createHandler(h.deps)(streamEvent([item(1)])),
        (err: Error) => err.name === "ThrottlingException"
    );
    assert.equal(
        h.sleeps.filter((ms) => ms === THROTTLE_RETRY_MS).length,
        MAX_THROTTLE_RETRIES
    );
});

test("any other publish error fails the invocation", async () => {
    const h = harness({
        heads: { [ORG]: 1 },
        publish: async () => {
            throw new Error("InternalFailure");
        },
    });
    await assert.rejects(
        createHandler(h.deps)(streamEvent([item(1)])),
        /InternalFailure/
    );
});

test("a failed non-retained publish fails the invocation", async () => {
    const h = harness({
        heads: { [ORG]: 2 },
        publish: async () => {
            throw new Error("boom");
        },
    });
    await assert.rejects(
        createHandler(h.deps)(streamEvent([item(1), item(2)])),
        /boom/
    );
});

test("a head query failure fails the invocation", async () => {
    const h = harness();
    h.deps.queryHead = async () => {
        throw new Error("ddb down");
    };
    await assert.rejects(
        createHandler(h.deps)(streamEvent([item(1)])),
        /ddb down/
    );
    assert.equal(h.published.length, 0);
});

test("the archived envelope is published, then clears the retained message", async () => {
    const h = harness({ heads: { [ORG]: 3 } });
    await createHandler(h.deps)(streamEvent([archivedItem(3)]));
    assert.equal(h.published.length, 2);
    assert.equal(h.published[0].retain, false);
    assert.equal(JSON.parse(h.published[0].payload).sequence, 3);
    assert.deepEqual(h.published[1], {
        topic: `derby/${ORG}/dist`,
        payload: "",
        retain: true,
    });
});

test("earlier envelopes still pending when the archived one arrives are published before it, then cleared", async () => {
    const h = harness({ heads: { [ORG]: 4 } });
    await createHandler(h.deps)(
        streamEvent([archivedItem(4), item(2), item(3)])
    );
    assert.deepEqual(
        h.published.map((p) =>
            p.payload === "" ? "clear" : JSON.parse(p.payload).sequence
        ),
        [2, 3, 4, "clear"]
    );
    assert.deepEqual(
        h.published.map((p) => p.retain),
        [false, false, false, true]
    );
});

test("a late older envelope after the clear does not restore the retained message", async () => {
    const h = harness({ heads: { [ORG]: 4 } });
    const handler = createHandler(h.deps);
    await handler(streamEvent([archivedItem(4)]));
    await handler(streamEvent([item(3)])); // delayed older record
    const last = h.published[h.published.length - 1];
    assert.equal(JSON.parse(last.payload).sequence, 3);
    assert.equal(last.retain, false);
});

test("the clear is skipped when a newer envelope is already committed", async () => {
    const h = harness({ heads: { [ORG]: 5 } });
    await createHandler(h.deps)(streamEvent([archivedItem(4)]));
    assert.equal(h.published.length, 1);
    assert.equal(h.published[0].retain, false);
});

test("a throttled clear is retried like any retained publish", async () => {
    let first = true;
    const h = harness({
        heads: { [ORG]: 3 },
        publish: async (p) => {
            if (p.payload === "" && first) {
                first = false;
                throw throttle();
            }
        },
    });
    await createHandler(h.deps)(streamEvent([archivedItem(3)]));
    const clears = h.published.filter((p) => p.payload === "");
    assert.equal(clears.length, 1);
    assert.equal(clears[0].retain, true);
});

test("a throttled clear is dropped when a newer envelope appears", async () => {
    let first = true;
    const h = harness({
        heads: { [ORG]: 3 },
        publish: async (p) => {
            if (p.payload === "" && first) {
                first = false;
                h.setHead(ORG, 4);
                throw throttle();
            }
        },
    });
    await createHandler(h.deps)(streamEvent([archivedItem(3)]));
    assert.equal(h.published.filter((p) => p.payload === "").length, 0);
});

test("only an EventConfig record with archived = 'true' marks an archived envelope", () => {
    assert.equal(isArchivedEnvelope(archivedItem(1)), true);
    assert.equal(isArchivedEnvelope(item(1)), false);
    assert.equal(
        isArchivedEnvelope(
            item(1, { records: [{ PK: "EventConfig", SK: "x" }] })
        ),
        false
    );
    assert.equal(
        isArchivedEnvelope(
            item(1, { records: [{ PK: `${ORG}:RP`, archived: "true" }] })
        ),
        false
    );
});

test("groupByEvent orders by sequence and drops duplicates", () => {
    const groups = groupByEvent([item(3), item(1), item(3), item(2)]);
    assert.deepEqual(
        groups.get(ORG)!.map((e) => e.DS),
        [1, 2, 3]
    );
});

test("recognizes IoT throttling by name or status", () => {
    assert.equal(isThrottlingError(throttle()), true);
    assert.equal(
        isThrottlingError({ $metadata: { httpStatusCode: 429 } }),
        true
    );
    assert.equal(isThrottlingError(new Error("other")), false);
    assert.equal(isThrottlingError(undefined), false);
});

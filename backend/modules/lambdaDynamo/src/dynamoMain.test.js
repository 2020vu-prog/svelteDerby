"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
    DynamoDBClient,
    PutItemCommand,
    QueryCommand,
} = require("@aws-sdk/client-dynamodb");
const { PutObjectCommand, S3Client } = require("@aws-sdk/client-s3");
const { marshall, unmarshall } = require("@aws-sdk/util-dynamodb");
const log = require("loglevel");

const {
    createDefaultDeps,
    createHandler,
    droppedMetricLine,
    splitGroup,
    MAX_ATTEMPTS,
} = require("./dynamoMain");
log.setLevel(log.levels.SILENT);

let nextEventId = 0;
const streamRecord = (item) => ({
    eventID: `event-${++nextEventId}`,
    eventName: "INSERT",
    dynamodb: { NewImage: marshall(item) },
});
const batch = (...items) => ({ Records: items.map(streamRecord) });
const record = (orgId, SK, extra = {}) => ({
    orgId,
    PK: `${orgId}:RS`,
    SK,
    at: 1,
    TTL: 100,
    ...extra,
});

/** An in-memory DerbyDist shared by any number of writers. */
const fakeTable = () => {
    const partitions = new Map();
    const table = {
        partitions,
        queries: 0,
        objects: new Map(),
        dropped: [],
        sleeps: [],
        /** Called before each put; may throw. */
        beforePut: () => {},
        /** Called after a put commits; may throw (unknown outcome). */
        afterPut: () => {},
        envelopes: (orgId) =>
            [...(partitions.get(`v2#${orgId}`)?.values() ?? [])].sort(
                (a, b) => a.DS - b.DS
            ),
        sequences: (orgId) => table.envelopes(orgId).map((e) => e.DS),
        deps: (overrides = {}) => ({
            async queryHead(orgId) {
                table.queries++;
                return Math.max(0, ...table.sequences(orgId));
            },
            async putEnvelope(envelope) {
                await table.beforePut(envelope);
                let items = partitions.get(envelope.DP);
                if (!items) partitions.set(envelope.DP, (items = new Map()));
                if (items.has(envelope.DS)) {
                    throw Object.assign(new Error("exists"), {
                        name: "ConditionalCheckFailedException",
                    });
                }
                items.set(envelope.DS, structuredClone(envelope));
                await table.afterPut(envelope);
            },
            async putOverflow(key, body) {
                table.objects.set(key, body);
            },
            emitDropped: (count) => table.dropped.push(count),
            sleep: async (ms) => table.sleeps.push(ms),
            now: () => 1_790_000_000_000,
            random: () => 0.5,
            ...overrides,
        }),
    };
    return table;
};

const sks = (envelopes) => envelopes.map((e) => e.records.map((r) => r.SK));

test("commits one envelope per event with records in batch order", async () => {
    const table = fakeTable();
    const handler = createHandler(table.deps());

    const result = await handler(
        batch(
            record("Test.a", "1"),
            record("Test.b", "x"),
            record("Test.a", "2", { TTL: 500 })
        )
    );

    assert.equal(result, "message");
    const [a] = table.envelopes("Test.a");
    assert.equal(a.DP, "v2#Test.a");
    assert.equal(a.DS, 1);
    assert.equal(a.committedMicros, 1_790_000_000_000_000);
    assert.equal(a.sourceEventIds.length, 2);
    assert.equal(a.TTL, 500);
    assert.deepEqual(sks([a]), [["1", "2"]]);
    assert.deepEqual(sks(table.envelopes("Test.b")), [["x"]]);
});

test("omits TTL when no record has one", async () => {
    const table = fakeTable();
    const { TTL, ...noTtl } = record("Test.a", "1");
    await createHandler(table.deps())(batch(noTtl));
    assert.ok(!("TTL" in table.envelopes("Test.a")[0]));
});

test("reads the head once cold and then uses the cache", async () => {
    const table = fakeTable();
    const handler = createHandler(table.deps());

    await handler(batch(record("Test.a", "1")));
    await handler(batch(record("Test.a", "2")));
    await handler(batch(record("Test.a", "3")));

    assert.deepEqual(table.sequences("Test.a"), [1, 2, 3]);
    assert.equal(table.queries, 1);
});

test("evicts the least recently used head, costing one query", async () => {
    const table = fakeTable();
    const handler = createHandler(table.deps({ headCacheSize: 1 }));

    await handler(batch(record("Test.a", "1")));
    await handler(batch(record("Test.b", "1")));
    await handler(batch(record("Test.a", "2")));

    assert.equal(table.queries, 3);
    assert.deepEqual(table.sequences("Test.a"), [1, 2]);
});

test("a stale cache fails the condition and recovers without a gap", async () => {
    const table = fakeTable();
    const first = createHandler(table.deps());
    const second = createHandler(table.deps());

    await first(batch(record("Test.a", "1")));
    await second(batch(record("Test.a", "2")));
    await first(batch(record("Test.a", "3")));

    assert.deepEqual(table.sequences("Test.a"), [1, 2, 3]);
    assert.deepEqual(sks(table.envelopes("Test.a")), [["1"], ["2"], ["3"]]);
    assert.equal(table.dropped.length, 0);
});

test("two writers racing for one event both commit, contiguously", async () => {
    const table = fakeTable();
    const writers = [createHandler(table.deps()), createHandler(table.deps())];

    await Promise.all(
        writers.map((handler, i) => handler(batch(record("Test.a", `${i}`))))
    );

    assert.deepEqual(table.sequences("Test.a"), [1, 2]);
});

test("a failed put consumes no sequence number", async () => {
    const table = fakeTable();
    let failures = 2;
    table.beforePut = () => {
        if (failures-- > 0) throw new Error("unavailable");
    };

    await createHandler(table.deps())(batch(record("Test.a", "1")));

    assert.deepEqual(table.sequences("Test.a"), [1]);
    assert.deepEqual(table.sleeps, [37.5, 75]);
});

test("an unknown-outcome put may duplicate, still contiguously", async () => {
    const table = fakeTable();
    let lost = true;
    table.afterPut = () => {
        if (!lost) return;
        lost = false;
        throw new Error("socket hang up");
    };

    await createHandler(table.deps())(batch(record("Test.a", "1")));

    assert.deepEqual(table.sequences("Test.a"), [1, 2]);
    assert.deepEqual(sks(table.envelopes("Test.a")), [["1"], ["1"]]);
});

test("exhausted retries drop the group, emit a metric and continue", async () => {
    const table = fakeTable();
    let attempts = 0;
    table.beforePut = (envelope) => {
        if (envelope.DP !== "v2#Test.a") return;
        attempts++;
        throw new Error("denied");
    };

    await assert.doesNotReject(
        createHandler(table.deps())(
            batch(
                record("Test.a", "1"),
                record("Test.a", "2"),
                record("Test.b", "x")
            )
        )
    );

    assert.equal(attempts, MAX_ATTEMPTS);
    assert.deepEqual(table.dropped, [2]);
    assert.deepEqual(table.sequences("Test.a"), []);
    assert.deepEqual(table.sequences("Test.b"), [1]);
    assert.ok(table.sleeps.every((ms) => ms <= 2000));
});

test("a retried batch after partial failure re-commits duplicates", async () => {
    const table = fakeTable();
    const handler = createHandler(table.deps());
    const event = batch(record("Test.a", "1"));

    await handler(event);
    await handler(event);

    assert.deepEqual(table.sequences("Test.a"), [1, 2]);
});

test("splits deterministically into consecutive sub-envelopes", async () => {
    const table = fakeTable();
    const big = "x".repeat(400);
    const event = batch(
        ...["1", "2", "3"].map((SK) => record("Test.a", SK, { big }))
    );
    const handler = createHandler(table.deps({ maxEnvelopeBytes: 1000 }));

    await handler(event);
    await handler(event);

    assert.deepEqual(table.sequences("Test.a"), [1, 2, 3, 4]);
    assert.deepEqual(sks(table.envelopes("Test.a")), [
        ["1", "2"],
        ["3"],
        ["1", "2"],
        ["3"],
    ]);
});

test("drops only the uncommitted remainder of a split group", async () => {
    const table = fakeTable();
    table.beforePut = (envelope) => {
        if (envelope.DS > 1) throw new Error("throttled");
    };
    const big = "x".repeat(400);

    await createHandler(table.deps({ maxEnvelopeBytes: 600 }))(
        batch(
            record("Test.a", "1", { big }),
            record("Test.a", "2", { big }),
            record("Test.a", "3", { big })
        )
    );

    assert.deepEqual(table.sequences("Test.a"), [1]);
    assert.deepEqual(table.dropped, [2]);
});

test("stores an oversized record in S3 and commits a reference", async () => {
    const table = fakeTable();
    const handler = createHandler(table.deps({ maxEnvelopeBytes: 600 }));
    const event = batch(
        record("Test.a", "1"),
        record("Test.a", "2", { big: "x".repeat(1000) }),
        record("Test.a", "3")
    );

    await handler(event);
    await handler(event);

    const envelopes = table.envelopes("Test.a");
    assert.deepEqual(sks(envelopes.slice(0, 3)), [["1"], [], ["3"]]);
    const { overflowKey, TTL } = envelopes[1];
    assert.match(overflowKey, /^dist-overflow\/Test\.a\/[0-9a-f]{64}\.json$/);
    assert.equal(TTL, 100);
    assert.equal(JSON.parse(table.objects.get(overflowKey))[0].SK, "2");
    // The retry reuses the immutable object.
    assert.equal(envelopes[4].overflowKey, overflowKey);
    assert.equal(table.objects.size, 1);
});

test("splitGroup keeps order and isolates oversized records", () => {
    const entries = ["a", "b".repeat(50), "c"].map((v) => ({
        record: { v },
    }));
    assert.deepEqual(
        splitGroup(entries, 30).map((c) => [c.entries.length, c.overflow]),
        [
            [1, false],
            [1, true],
            [1, false],
        ]
    );
});

test("skips malformed, REMOVE and no-orgId records", async () => {
    const table = fakeTable();
    const handler = createHandler(table.deps());
    const malformed = {
        eventID: "bad",
        eventName: "INSERT",
        dynamodb: { NewImage: { orgId: { BOGUS: "x" } } },
    };
    const removed = {
        eventID: "removed",
        eventName: "REMOVE",
        dynamodb: { Keys: marshall({ PK: "Race", SK: "Race" }) },
    };

    await assert.doesNotReject(
        handler({
            Records: [malformed, removed, streamRecord({ PK: "Race" })],
        })
    );

    assert.equal(table.partitions.size, 0);
    assert.equal(table.queries, 0);
});

test("the default dependencies issue a consistent head read and a conditional put", async (t) => {
    const commands = [];
    t.mock.method(DynamoDBClient.prototype, "send", async (command) => {
        commands.push(command);
        return command instanceof QueryCommand
            ? { Items: [{ DS: { N: "41" } }] }
            : {};
    });
    t.mock.method(S3Client.prototype, "send", async (command) => {
        commands.push(command);
        return {};
    });
    const deps = createDefaultDeps({
        AwsRegion: "us-east-2",
        DistDbTable: "Distribution",
        DstBucket: "bucket",
    });

    assert.equal(await deps.queryHead("Test.a"), 41);
    await deps.putEnvelope({ DP: "v2#Test.a", DS: 42, records: [] });
    await deps.putOverflow("dist-overflow/k.json", "[]");

    const [query, put, object] = commands;
    assert.equal(query.input.ConsistentRead, true);
    assert.equal(query.input.ScanIndexForward, false);
    assert.equal(query.input.Limit, 1);
    assert.ok(put instanceof PutItemCommand);
    assert.equal(put.input.ConditionExpression, "attribute_not_exists(DS)");
    assert.equal(unmarshall(put.input.Item).DS, 42);
    assert.ok(object instanceof PutObjectCommand);
    assert.equal(object.input.Bucket, "bucket");
});

test("formats the dropped-write metric as embedded metric format", () => {
    const line = JSON.parse(droppedMetricLine("SvelteDerby/x", 3, 5));
    assert.equal(line.DistributionWriteDropped, 3);
    assert.equal(line._aws.CloudWatchMetrics[0].Namespace, "SvelteDerby/x");
});

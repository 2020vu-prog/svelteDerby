"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { marshall } = require("@aws-sdk/util-dynamodb");
const log = require("loglevel");

const {
    writeFinalArchive,
    createDefaultDeps,
    EVENT_PARTITION_SUFFIXES,
    RECONCILE_DELAYS_MS,
} = require("./finalArchive");
log.setLevel(log.levels.SILENT);

const request = { orgId: "Test.a", orgIz: "Test" };
const item = (suffix, SK, at, extra = {}) => ({
    orgId: "Test.a",
    PK: `Test.a${suffix}`,
    SK,
    at,
    ...extra,
});
const envelope = (DS, ...records) => ({ DP: "v2#Test.a", DS, records });
const ids = (records) => records.map((r) => `${r.PK}/${r.SK}@${r.at}`);

const fake = ({
    legacy = [],
    envelopes = [],
    source = [],
    objects = {},
    onSleep = () => {},
} = {}) => {
    const state = { written: new Map(), sleeps: [], envelopes };
    state.deps = {
        async queryAll({ table, keys, after, newestFirst }) {
            if (table === "source") {
                return source.filter(
                    (i) => i.PK === keys.PK && (!keys.SK || i.SK === keys.SK)
                );
            }
            if (keys.DP === "v2#Test.a") {
                return state.envelopes.filter((e) => e.DS > after.DS);
            }
            assert.equal(newestFirst, true);
            return legacy;
        },
        async getJson(key) {
            if (!(key in objects)) throw new Error(`missing ${key}`);
            return objects[key];
        },
        async putJson(key, value) {
            state.written.set(key, value);
        },
        async sleep(ms) {
            state.sleeps.push(ms);
            onSleep(state);
        },
    };
    state.archive = () => state.written.get("archive/Test/Test.a/archive.json");
    return state;
};

test("archives v2 envelope records in sequence order", async () => {
    const first = item(":PTCP", "100", 1);
    const second = item(":PTCP", "100", 2);
    const state = fake({
        envelopes: [envelope(1, first), envelope(2, second)],
        source: [second],
    });

    await writeFinalArchive(request, state.deps);

    assert.deepEqual(state.archive(), [first, second]);
    assert.deepEqual(state.sleeps, []);
});

test("includes legacy items and consolidated contents, oldest first", async () => {
    const state = fake({
        legacy: [
            item(":RS", "newer", 3, { DP: "Test.a" }),
            { PK: "CCA", s3: "archive/cca.json" },
        ],
        objects: { "archive/cca.json": [item(":RS", "older", 2)] },
        envelopes: [envelope(1, item(":RS", "v2", 4))],
    });

    await writeFinalArchive(request, state.deps);

    assert.deepEqual(
        state.archive().map((r) => r.SK),
        ["older", "newer", "v2"]
    );
});

test("reads an overflow envelope's records from S3", async () => {
    const big = item(":LogMessage", "big", 1);
    const state = fake({
        envelopes: [{ ...envelope(1), overflowKey: "dist-overflow/x.json" }],
        objects: { "dist-overflow/x.json": [big] },
        source: [big],
    });

    await writeFinalArchive(request, state.deps);

    assert.deepEqual(state.archive(), [big]);
});

test("waits for records still in flight", async () => {
    const late = item(":RS", "1", 5);
    const state = fake({
        envelopes: [envelope(1, item(":RS", "1", 4))],
        source: [late],
        onSleep: (s) => s.envelopes.push(envelope(2, late)),
    });

    await writeFinalArchive(request, state.deps);

    assert.deepEqual(ids(state.archive()), ["Test.a:RS/1@4", "Test.a:RS/1@5"]);
    assert.deepEqual(state.sleeps, [RECONCILE_DELAYS_MS[0]]);
});

test("repairs lost records from the source table and logs it", async (t) => {
    const errors = [];
    t.mock.method(log, "error", (...args) => errors.push(args));
    const config = {
        orgId: "Test.a",
        PK: "EventConfig",
        SK: "Test:Test.a",
        at: 9,
    };
    const state = fake({
        envelopes: [envelope(1, item(":Bp", "1", 1))],
        source: [item(":Bp", "1", 2), config],
    });

    await writeFinalArchive(request, state.deps);

    assert.deepEqual(state.sleeps, RECONCILE_DELAYS_MS);
    assert.deepEqual(ids(state.archive()), [
        "Test.a:Bp/1@1",
        "Test.a:Bp/1@2",
        "EventConfig/Test:Test.a@9",
    ]);
    assert.equal(errors.length, 1);
    assert.equal(errors[0][2], 2);
});

test("writes nothing when a read fails", async () => {
    const state = fake({
        envelopes: [{ ...envelope(1), overflowKey: "gone.json" }],
    });

    await assert.rejects(writeFinalArchive(request, state.deps), /gone/);
    assert.equal(state.written.size, 0);
});

test("rejects a request without orgIz", async () => {
    await assert.rejects(
        writeFinalArchive({ orgId: "Test.a" }, fake().deps),
        /orgIz/
    );
});

test("the default query follows every page with consistent reads", async (t) => {
    const inputs = [];
    t.mock.method(DynamoDBClient.prototype, "send", async (command) => {
        inputs.push(command.input);
        return inputs.length === 1
            ? {
                  Items: [marshall({ DS: 3 })],
                  LastEvaluatedKey: marshall({ DS: 3 }),
              }
            : { Items: [marshall({ DS: 4 })] };
    });
    const deps = createDefaultDeps({
        AwsRegion: "us-east-2",
        DistDbTable: "Distribution",
    });

    const items = await deps.queryAll({
        table: "distribution",
        keys: { DP: "v2#Test.a" },
        after: { DS: 2 },
    });

    assert.deepEqual(items, [{ DS: 3 }, { DS: 4 }]);
    assert.equal(inputs[0].TableName, "Distribution");
    assert.equal(inputs[0].KeyConditionExpression, "#k0 = :v0 and #k1 > :v1");
    assert.equal(inputs[0].ConsistentRead, true);
    assert.deepEqual(inputs[1].ExclusiveStartKey, marshall({ DS: 3 }));
});

test("covers every event-scoped partition EntityFactory defines", () => {
    const source = fs.readFileSync(
        path.join(__dirname, "../../lambdaDerby/src/shared/EntityFactory.js"),
        "utf8"
    );
    const suffixes = [...source.matchAll(/Eid = "(:\w+)";/g)]
        .map((match) => match[1])
        // Organization level, not part of any one event.
        .filter((suffix) => suffix !== ":OrgPerm");

    assert.deepEqual([...suffixes].sort(), [...EVENT_PARTITION_SUFFIXES]);
});

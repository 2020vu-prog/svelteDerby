"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { DynamoDBClient, QueryCommand } = require("@aws-sdk/client-dynamodb");
const { PutObjectCommand, S3Client } = require("@aws-sdk/client-s3");
const { marshall } = require("@aws-sdk/util-dynamodb");
const log = require("loglevel");

process.env.AwsRegion = "us-east-2";
process.env.DistDbTable = "Distribution";
process.env.DstBucket = "archive-bucket";

const { handler } = require("./ccaMain");
log.setLevel(log.levels.SILENT);

const sqsEvent = (body) => ({
    Records: [{ body: JSON.stringify(body) }],
});

const mockAws = (t, send) => {
    const calls = { dynamo: [], s3: [] };
    t.mock.method(DynamoDBClient.prototype, "send", async (command) => {
        calls.dynamo.push(command);
        return send(command);
    });
    t.mock.method(S3Client.prototype, "send", async (command) => {
        calls.s3.push(command);
        return {};
    });
    return calls;
};

test("CCF writes the final archive and only reads DynamoDB", async (t) => {
    const distributionItem = { DP: "org-1", DS: 123, PK: "Race" };
    const calls = mockAws(t, (command) => {
        const dp = command.input.ExpressionAttributeValues[":v0"].S;
        return { Items: dp === "org-1" ? [marshall(distributionItem)] : [] };
    });

    const result = await handler(
        sqsEvent({ orgId: "org-1", orgIz: "org-path", ccType: "CCF" })
    );

    assert.deepEqual(result, {});
    assert.ok(calls.dynamo.every((c) => c instanceof QueryCommand));
    assert.equal(calls.s3.length, 1);
    assert.ok(calls.s3[0] instanceof PutObjectCommand);
    assert.equal(calls.s3[0].input.Bucket, "archive-bucket");
    assert.equal(calls.s3[0].input.Key, "archive/org-path/org-1/archive.json");
    assert.deepEqual(JSON.parse(calls.s3[0].input.Body), [distributionItem]);
});

test("a failed final archive rejects so SQS redelivers it", async (t) => {
    mockAws(t, () => {
        throw new Error("query failed");
    });

    await assert.rejects(
        handler(sqsEvent({ orgId: "org-2", orgIz: "org-path", ccType: "CCF" })),
        /query failed/
    );
});

test("ignores other and unreadable requests", async (t) => {
    const calls = mockAws(t, () => assert.fail("no query expected"));

    await handler(sqsEvent({ orgId: "org-3", ccType: "CCA" }));
    await handler({ Records: [{ body: "not json" }] });

    assert.equal(calls.dynamo.length, 0);
    assert.equal(calls.s3.length, 0);
});

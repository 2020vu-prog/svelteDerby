# Final-archive Lambda

`sqsCcaMain` consumes requests from the FIFO `derby-cache-alignment` SQS queue
and writes an event's final archive (`CCF`). The function, queue and file names
date from the routine consolidation (`CCA`) it no longer performs.

The Lambda runs on Node 22 and bundles the AWS SDK for JavaScript v3 clients it
uses. It does not depend on an SDK supplied by the Lambda runtime.

## Request format

The SQS record body is JSON produced by `DdbUtils.requestCC()`. The handler uses
these fields:

```json
{
  "orgId": "organization-id",
  "orgIz": "organization-path-segment",
  "ccType": "CCF"
}
```

Any other `ccType` is logged and ignored. `orgIz` is the existing field name
used for the S3 path; it is intentionally different from `orgId`.

## Processing flow

`finalArchive.js`:

1. Reads the legacy distribution partition and the newest archive an earlier
   consolidation left behind (temporary, for events that predate v2).
2. Reads the event's v2 envelopes, including any stored in S3.
3. Compares them with the source table, retrying while records are in flight,
   and copies anything still missing from the source.
4. Writes `archive/{orgIz}/{orgId}/archive.json`.

It writes nothing to DynamoDB.

## AWS resources and permissions

Terraform supplies the queue ARN, distribution and main DynamoDB table ARNs,
destination S3 bucket, AWS region, and managed-role permissions boundary. The
Lambda role can:

- Receive and delete messages from the cache-alignment queue.
- Query and read the configured DynamoDB tables.
- Read and write objects in the destination S3 bucket.
- Write CloudWatch Logs.

See `main.tf` for the complete Terraform inputs, environment variables, and IAM
policy.

## Failure behavior

A failed final archive fails the invocation, so SQS redelivers the message until
it leaves the queue's retention. The event-source mapping delivers one message
at a time. An unreadable message is logged and dropped.

## Build and validation

From `backend/modules/lambdaSqs/src`:

```bash
npm ci
npm audit --omit=dev
make package.zip
```

`make package.zip` uses the repository's deterministic Lambda ZIP builder. The
`bundledDependencies` list in `package.json` must contain every direct runtime
dependency that belongs in the deployment ZIP.

A basic Node 22 smoke test is:

```bash
AwsRegion=us-east-2 npx --yes node@22 -e \
  'const lambda = require("./ccaMain"); lambda.handler({ Records: [] })'
```

Run the module's unit tests with:

```bash
npm test
```

The tests use Node's built-in test runner and mock the AWS SDK v3 clients; they
do not access an AWS account.

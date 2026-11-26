# Proposal: batched `dynamoMain` distribution with contiguous sequences

Date: 2026-09-08. Revised 2026-11-26 after audit and review (sequence-range reads, idempotency, a committing writer and a stream-fed publisher, storage and publish failure policy, replay API, frozen legacy events, retained head messages and IoT limits, single conditional-put allocation, no CCA checkpointing, envelope TTL, reconciliation barrier, minimum client version).

## Objective

Replace the current one-source-record/one-`DerbyDist`-item/one-MQTT-message flow with one ordered envelope per event for each DynamoDB Streams Lambda batch. Split committing from publishing. The `dynamoMain` writer persists each envelope under a contiguous per-event sequence number. A separate `distPublisher` Lambda, fed by a DynamoDB stream on the distribution table, publishes each committed envelope to MQTT, inline when it fits or as a fetch notice when it does not.

Two goals, kept separate:

1. **Fewer writes and publishes.** A ten-record invocation currently performs ten `DerbyDist` writes and ten IoT publishes. After this change the writer performs one conditional write per event per invocation, with the head read served from an in-memory cache except after a cold start or a conflict, and the publisher performs one publish per committed envelope. The saving depends on how many records a real batch holds, which has not been measured: the 10-record cap and 2-second window mean live traffic may often be one or two records per batch. Measure typical batch size per invocation before treating this goal as a benefit; the gap-detection, replay and decoupling goals do not depend on it.
2. **Exact gap detection and targeted replay.** A client that misses an envelope can detect it and fetch precisely what it missed (`sequence > lastSequence`), with no clock involved.

“Contiguous” means that committed v2 envelopes for one event are numbered `1, 2, 3, ...` without gaps. It does not imply ordering between events, and it cannot be applied retroactively to the existing epoch-microsecond `DS` records.

Assumption: events that exist when this change is installed are frozen. They need no live distribution and no coexistence with v2; they only need to remain loadable in full from the legacy partition. Events created afterwards are v2 only.

This proposal also closes the first-load gap described below, using retained head messages and sequence replay. It does not make a freshly written record appear instantly; the pipeline latency (a few seconds) remains.

## Current behavior

The DynamoDB event-source mapping collects up to 10 `DerbyMain` stream records, with a maximum batching window of two seconds. `dynamoMain.handler` still processes those records individually. For every valid record it:

1. Creates a distribution record with `DP = orgId` and an epoch-microsecond `DS`.
2. writes that record to `DerbyDist` with `PutItem`;
3. publishes that record to `derby/{orgId}/dist`.

Storage and MQTT publication currently run concurrently for each record. Both helpers catch and log errors, so those failures do not fail the invocation. MQTT uses QoS 0 with retain unset. The proposed split into a committing writer and a stream-fed publisher, with bounded in-invocation storage retries, requires handler and infrastructure changes.

The FIFO SQS queue in `backend/sqs.tf` carries CCA/CCF requests sent by `DdbUtils.requestCC()` to `ccaMain.handler`. It supplies no ordering for the distribution stream. The current CCA handler also catches processing errors and returns success.

The batching-window comment in `backend/dynamo.tf` describes an intended consolidation that is not implemented.

`dynamoMain.js` is not the only writer into the legacy `DP = <orgId>` partition. `backend/modules/lambdaSqs/src/ccaMain.js` writes `DP = orgId, DS = <epoch-microseconds>` items directly to `DerbyDist`: the `PK: "CCA"` pointer item added by `putS3` (via `addSingle`), plus bulk deletes of consolidated items. `addBulk` is defined but has no caller in `ccaMain.js`, so it is dead code. `ccaMain.js` also has its own independent `ddbQueryRaceHistory()` reader of the same partition. Any migration plan for this partition has to account for that second producer.

## Observed first-load gap (2026-10-04)

A record written a few seconds before a client opens the event can be missing from that client's first load, and in the cases measured the live feed did not fill it in.

**How it was found.** The Playwright flows (`frontend/e2e/`, see `SvelteUpgradeProposal.md`) create an event and its drivers through the API, then open the event in the browser. The "drivers are available once the event is selected" test failed intermittently: typing a car number on the Add Blocks form showed "Unknown Racer" instead of the driver's name, for the full 15-second wait.

**What was measured** (against `test.rr1.us`, 3 drivers created per event, then the event opened right away):

- 4 failures in 55 runs (1 of 15, then 3 of 40), about 7%. Those runs were 3 or 4 at a time; 4 runs on their own all passed, which is too few to say whether parallel load matters.
- In every failing run the app's own `GET /getRaceHistory?orgId=...&orgIz=...` returned HTTP 200 with **zero** participants. The response headers were `x-cache: Miss from cloudfront` and `cache-control: max-age=7`, so it was not a stale CDN copy. In the runs that did not fail the same request returned all 3.
- The same URL requested again moments later, and a cache-busted copy, returned all 3 participants in every failing run. The data was written and readable shortly after; it was just not in the table that request read.
- The page text in the failing runs showed nothing from the live feed either (no driver names), for the 15 seconds the test waited.

**Why the first read can miss.** `getRaceHistory` does not read `DerbyMain`; it queries `DerbyDist` (`DP = orgId`, `DS BETWEEN loMicros AND hiMicros`) in `DdbUtils.ddbQueryRaceHistory`. A record only reaches that table after it passes through the stream and the `dynamoMain` Lambda (up to a two-second batching window, plus Lambda start-up and the per-record `PutItem` writes), so a read shortly after a write can precede the distribution write.

**What was not established.** The runs did not capture whether the browser's MQTT subscription was active when the record was published, so it is not known why the live feed did not supply the missing drivers. Candidates: the subscription had not been confirmed when the record was published (`HotLoad.svelte` waits up to `mqttInitialConnectTimeoutMs` = 5 seconds, then takes the HTTP snapshot anyway and reconciles once the subscription is confirmed); the record was published before the subscription but after the snapshot's read was already decided; or the message arrived and was dropped on the way into the store. One plausible combined explanation: the reconcile refresh after subscription ran before the Lambda had committed, and the publish had already happened before the subscription was live, so neither path saw the record.

**Relationship to this proposal.** A record that is committed but not yet distributed is not lost: once the publisher runs it is published, and a client that is subscribed by then receives it live. It is lost only if it is published _before_ the client's subscription is live and the snapshot, read earlier, did not include it. The first-load gap is therefore closed by making sure every committed envelope reaches the client by one of three routes, with no timer and no source-of-truth watermark:

1. **Subscribe first.** The client subscribes and confirms, buffering live messages, _before_ taking the snapshot; it then applies the snapshot and the buffer, ignoring duplicates by sequence (for a legacy event, which carries no sequence, duplicates are harmless because entity application is idempotent). Verify what `HotLoad` does today. If it already does this, the dropped live message is the bug to find.
2. **Retained head message.** The publisher publishes every committed envelope and retains the highest committed sequence for the event, so a new subscriber immediately receives the latest envelope for the event (see Retained head message below).
3. **Sequence replay.** If the retained or live envelope is more than one ahead of the client's `lastSequence`, the client fetches the missing envelopes through the replay API.

A record written moments before a client opens is eventual, not instant: it appears once the pipeline has distributed it (a few seconds). The acceptance criterion is bounded eventual presence (see Acceptance criteria).

Step 0 (Delivery sequence) covers the part independent of v2: instrument `HotLoad` (subscription-confirmed time, each message received, each snapshot's entity count) on a failing run, and fix the client ordering. A timed second reconcile is explicitly rejected: it only narrows the window, makes the failure rarer and harder to reproduce, and leaves the race in place.

## Proposed envelope

DynamoDB Streams invokes `dynamoMain` directly. Group valid records by `orgId` and preserve their order within the received Lambda batch. Create one envelope for each group:

```json
{
  "format": "derby-distribution-v2",
  "orgId": "Test.12345",
  "sequence": 4821,
  "committedMicros": 1790000000000000,
  "batchKey": "<sha256 hex of orgId, sourceEventIds, subIndex>",
  "sourceEventIds": ["event-1", "event-2"],
  "records": [
    { "PK": "Test.12345:Race", "SK": "1" },
    { "PK": "Test.12345:RP", "SK": "2" }
  ]
}
```

The envelope is the stored replay unit. MQTT carries either the same envelope or a fetch notice for its sequence. `committedMicros` is the commit time, kept for diagnostics only; nothing orders or queries by it. `batchKey` is the idempotency key (see Contiguous sequence allocation); `sourceEventIds` is a diagnostic and its input. The publisher, not the writer, sends the MQTT message.

Ordering guarantee, stated precisely: envelopes are ordered by **commit order per event**. Records inside an envelope keep their order within the received Lambda batch, and writes to one source item stay in order because they share a stream shard. This does not promise source-write order across stream shards; that is no stronger than today's behavior. The writer assigns envelope sequences at commit, and concurrent writers are serialized by the conditional put. The publisher may see envelopes out of sequence order, so clients order by sequence and the publisher's retained-head rule keeps the retained message from moving backward.

## Storage layout

Do not mix the new contiguous sequence with the existing epoch-microsecond `DS` namespace. Use a versioned distribution partition that holds only envelopes:

```text
Envelope: DP = "v2#<orgId>", DS = <sequence>
          attrs: committedMicros, batchKey, sourceEventIds, records, TTL
```

There is no separate counter or idempotency-marker item. The newest envelope is the head: its `DS` is the current sequence. `DS` stays numeric, matching the current `DerbyDist` schema. A separate partition keeps v2 out of ordinary event-history queries on the legacy partition.

**Stream.** Enable a DynamoDB stream (`NEW_IMAGE`) on `DerbyDist`; it is disabled today. Only `INSERT` records whose `DP` begins `v2#` are delivered to the publisher, through an event filter on the mapping, so legacy items, TTL deletions and any other writes never invoke it.

**Retention.** Every source record of an event carries the same absolute `TTL` (epoch seconds): the event config's `TTL`, set at creation as now plus the org's `defaultTTL` (one day by default) and not changeable while the event is in progress (`EventConfigService.js`, `derbyMain.js` `loadApiRequestContext`). Legacy `DerbyDist` items copied it through `...sourceRecord`. A v2 envelope takes the item attribute `TTL = max(TTL)` over its records, ignoring records without one. That makes the policy:

- all envelopes of an event expire together at the event's TTL, and none expires while the event is live;
- no write can arrive after expiry, because writes need the event config and it expires at the same moment, so DynamoDB's unordered, lagging TTL deletion cannot delete the head and restart allocation at 1;
- when the archiver marks the event archived it extends the config `TTL` by five years (`ArchiveUtils.js`). That update flows through the stream as an ordinary record, so its envelope, the newest one, carries the extended `TTL` and outlives the others; and
- if no record in an envelope has a `TTL`, omit the attribute (the envelope never expires) and log it, rather than guessing a value.

Expired items can remain readable until DynamoDB deletes them. Nothing reads an event's envelopes after expiry: an archived event loads from `archive.json`, and CCF is requested within the hour before the TTL. That one-hour margin is the same as today, so CCF must finish reading `1..H` within it, which is another reason to measure the size of a long event (see Known risks).

### First load, CloudFront caching and CCF final archives

CCA consolidation is disabled for every event, legacy and v2. There is no checkpoint, no new `PK: "CCA"` pointer, no S3 checkpoint object, no pruning or deletion of consolidated items and no one-CCA-per-window lock, and `getRaceHistory` never requests a CCA. This removes the checkpoint pointer, the pruning-versus-allocator race and the restart-after-pruning reader rule, and the envelopes of an event form one contiguous, never-pruned range `1..H`.

First load reads that whole range, and CloudFront absorbs the fan-out. `getRaceHistory` already sits behind CloudFront with a short cache (currently `max-age` 7 seconds). A cached response is safe to serve stale because it carries its own seed `H`: the client subscribes first, seeds `lastSequence = H`, and the retained head plus replay supply anything newer. A longer cache therefore costs only a longer replay, never lost data, and the cache duration becomes a tuning knob (see Known risks).

This trades the CCA bound on first-load size for simplicity. Two limits apply and neither is measured yet (see Known risks):

- **Response size.** The v2 reader returns every envelope through `H` in one response, and a synchronous Lambda response is capped at 6 MB (CloudFront compresses after that point). If a long event can exceed it, the client loads the history as sequence ranges through the replay route. Ranges below `H` are immutable, so those responses can be cached for a long time.
- **Read cost.** Each CloudFront miss queries the whole range (1 MB per page, RCUs charged on item size). Caching bounds this to one miss per cache window per edge location.

**CCF final archive.** CCF stays, as a one-time final export and not a checkpoint. After event writes stop, run the reconciliation barrier below, capture the final head `H`, read envelopes `1..H`, and write a complete `archive.json` in the shape expected by the archived-event loader. The records must keep their `at` so archive reconstruction can apply the same stale-update rule. Keep the legacy archive reader for frozen events.

**Reconciliation barrier.** The stream gives no ordering across shards. Today `processExpiringEventConfig` (`ArchiveUtils.js`) marks the event `archived`, sleeps a fixed 3 seconds waiting for that update to reach `DerbyDist`, then sends the CCF request. The sleep is only a fixed wait, and the reconciliation below replaces it. Writes stop at `TTL - 3600` (the API's frozen threshold, `checkIfFrozenOrArchived`), so by the time CCF runs the source table is stable and can be compared with the distribution:

1. Read the event's source items and take each item's `PK`, `SK` and latest `at` (how the event's items are enumerated, by entity type as the existing per-type queries do, is to be confirmed in implementation).
2. Read envelopes `1..H` and take the latest `at` seen for each `PK`/`SK`.
3. If every source item appears with at least its source `at`, the barrier is satisfied. Otherwise retry with bounded backoff, since the missing records may still be in flight.
4. If items are still missing after the bound, write them into `archive.json` from the source table, log the repair at error level with the count, and still complete the archive. The archive is therefore complete even when a distribution write was lost.

Reconciliation also surfaces storage writes that were dropped under the failure policy below, so a lost write cannot go unnoticed at archive time.

### Reads by sequence

v2 has no time-window read. The frontend never sends `loMicros` or `hiMicros` (`HotLoad.svelte` calls `getRaceHistory?orgId=...&orgIz=...`), so the server's default of "everything up to now" is the only mode in use for events. For a v2 event:

- **First load:** `getRaceHistory` returns all envelopes `1..H` in sequence order with the seed `H`. It is served through CloudFront.
- **Gap fill:** the replay API reads an explicit sequence range, so a client that knows which sequences are missing requests exactly those (see Replay API).

Both are `DS BETWEEN :lo AND :hi` on the v2 partition with `ConsistentRead = true`, a direct key condition. No timestamp lookup, binary search or index is needed. No caller sends a time window for an event: the repo's only users are two manual probe scripts (`backend/test/recent.sh`, `backend/test/cfDriver.sh`), and nothing outside the repo uses it. The legacy path keeps accepting `loMicros`/`hiMicros` unchanged for frozen events; update those two scripts to stop passing `hiMicros` for v2 events.

### Frozen legacy events

An event is entirely legacy or entirely v2; the two never mix. Events that exist when this change is installed are frozen: they receive no further writes, no live distribution, and are only ever loaded in full from the legacy `DP = <orgId>` partition by the existing query, unchanged. Events created afterwards use v2 only, from their first write. There is therefore no dual-partition read, no merge-ordering rule, and no per-event live switch.

Installing the new `dynamoMain` is the cutover, so no per-event format field is recorded. The reader chooses the path from the data: an event is legacy if its legacy `DP = <orgId>` partition has any record (a `Limit 1` query), otherwise v2. It runs exactly one of the two paths. A v2 event never writes the legacy partition, and an event with no records at all returns the same empty result on either path. The legacy check must come first, so a stray v2 envelope on a legacy event cannot hide its legacy data. The legacy path is retained read-only for as long as frozen events must remain loadable. Because CCA is disabled, the legacy reader no longer relies on consolidation to stay small: it follows `LastEvaluatedKey` to read the whole partition (today it makes one `Query` call and silently drops anything past 1 MB, which consolidation was keeping from mattering). Existing `PK: "CCA"` pointer items remain in the partition and the client's `loadCcaHistory` continues to read them; nothing creates new ones.

## Contiguous sequence allocation

Each envelope is one conditional `PutItem` at `DS = headSequence + 1` with `attribute_not_exists(DS)`. Two writers racing for the same number collide instead of both succeeding, and a failed put consumes nothing, so committed envelopes remain contiguous without a counter item or a transaction.

`batchKey` is a SHA-256 hex digest of `(orgId, sourceEventIds, subIndex)` and is stored on the envelope. It is the idempotency key.

**Head cache.** The Lambda keeps, per event in memory, `{ headSequence, recentBatchKeys }` (batch key to sequence, for the last K envelopes). The cache is bounded (LRU with a size cap); eviction just costs one cold query. It is only a hint; correctness comes from the conditional put. A stale cache can never exceed the true head, so it can only attempt a number that already exists, which fails the condition. It cannot produce a gap or an overwrite. (This holds only while the head envelope is never deleted; see Retention.)

For each event group (or sub-envelope, see below):

1. **Load head state.** Use the cache if present. Otherwise (first write for the event after a cold start, or after a conflict) do one consistent `Query` of the newest K envelopes (`ScanIndexForward = false`, `Limit = K`, `ConsistentRead`), and fill `headSequence` and `recentBatchKeys`. An event with no envelopes has `headSequence = 0`.
2. **Idempotency check.** If `batchKey` is in `recentBatchKeys`, the envelope is already committed: `GetItem` it by its sequence and go to step 6. Do not allocate.
3. `next = headSequence + 1`; `committedMicros = now`.
4. `PutItem` the envelope at `DS = next` with `ConditionExpression = attribute_not_exists(DS)`.
5. **On success,** set `headSequence = next` and add `batchKey` to `recentBatchKeys`. **On `ConditionalCheckFailed`** (another writer took `next`, or the cache was stale) **or a timeout or network error** (unknown outcome): discard the event's cache entry and return to step 1, with bounded exponential backoff. The fresh lookback in step 1 also detects that this very put had in fact committed. When the bound is exhausted, see Failure semantics.
6. The envelope is now committed. The stream on `DerbyDist` delivers it to the publisher, and the writer does not publish. An idempotent retry that finds an already committed batch writes nothing, and the publisher already received the original insert.

**Lookback bound.** The idempotency check sees only the newest K envelopes. A batch retried after more than K other envelopes have committed would be written again as a duplicate envelope. That is tolerated, because the client checks each record's `at` against the stored entity, even when the retry has a new envelope sequence. K must also be at least the largest number of sub-envelopes a single group can split into, or a retried split cannot see its own earlier sub-envelopes. The cold-start query cost scales with K and envelope size (RCUs are charged on item size, not projection), so K is tuned small (see Known risks).

**Concurrency.** The writer has no concurrency cap. The stream mapping can run one batch per source-table shard at a time, and one event's records can live in several shards, so two invocations can allocate for the same event at once. That is safe. The conditional put at `headSequence + 1` lets exactly one win, and the loser discards its cache entry, re-queries and retries with bounded backoff. Each execution environment has its own head cache, so cold or stale caches cost conflicts, not correctness. Order within one source item is preserved, because all writes to an item share a shard and a shard's batches run one at a time. The conflict retry bound must be generous, since exhausting it is the accepted-loss path under Failure semantics. The `reserved_concurrent_executions = 1` on `dynamoMain` is removed, and the correctness of allocation no longer depends on it.

## Failure semantics

**Writer (`dynamoMain`).**

- If the put fails, no sequence is consumed; retrying is safe.
- **Storage errors are retried in the invocation, then logged, not propagated.** Retry the conditional put (and head reload) in-process with bounded exponential backoff, within the invocation timeout. Retries reuse the same `batchKey`, so an unknown-outcome put does not duplicate. When the bound is exhausted, catch the error, log it at error level, emit a CloudWatch metric, and continue with the next event group. Do not fail the invocation, so a persistent or deterministic failure cannot block a shard. Alarm on that metric: a missing permission (for example `dynamodb:Query` or `PutItem`) would otherwise drop every envelope silently.
- **Accepted loss.** A write that exhausts its retries is lost from distribution. It consumes no sequence, so sequence gap detection cannot see it, and first load and replay omit that state. A later update to the same entity redistributes its newer state and heals the loss. A lost final update is repaired at archive time by the reconciliation barrier. This matches today's behavior, where `saveDistributionRecord` catches and logs.
- Function-level failures that cannot be caught (timeout, out of memory, crash) still fail the invocation, and the stream retries the whole batch. `batchKey` makes that retry idempotent. Set an explicit Lambda timeout and size the retry bound within it.
- Malformed, `REMOVE`, and records missing an `orgId` remain non-blocking and are skipped before grouping.
- Leave the writer's mapping at its default retry, bisection and partial-batch settings. Bisection or partial-batch responses change batch composition and therefore batch keys, so do not enable them. Alarm on `IteratorAge` and function errors, since the uncatchable failures above retry until the record leaves the stream's 24-hour retention.

**Publisher (`distPublisher`).**

- Publishing is at-least-once from the commit stream. A publish error (an IoT error or a throttled retain) fails the publisher invocation and the stream retries it. A duplicate publish is harmless, because a client ignores a sequence it has already applied.
- The publisher's mapping uses bounded retries (a few attempts), bisects a failing batch so one bad envelope does not block the others (safe, because publishing is idempotent and does not depend on batch composition), a short maximum record age, and an on-failure destination for visibility. A stuck publish must never block the shard indefinitely: live delivery is best-effort, because replay recovers what it misses.
- When the retries are exhausted the live message is lost. A client recovers it from the gap at the next sequence, the retained head, replay, or a snapshot refresh. Automatic delivery of a missed final update after an IoT outage longer than the retry window is outside this guarantee.
- Alarm on publisher errors, `IteratorAge` and the exhausted-retry count.

**Client.** HotLoad compares each record's `at` (`lastUpdate`) to the stored entity to suppress stale updates and duplicate records.

## Payload limits and splitting

Two limits apply, in different components: DynamoDB's 400 KB item limit for the writer, and IoT's 128 KB message limit for the publisher.

- **Publisher (IoT 128 KB).** The publisher serializes the envelope image and publishes it inline when it fits under a configured safe threshold, leaving room for metadata and topic overhead. Otherwise it publishes a small fetch notice with `orgId`, `sequence` and `fetchRequired: true`. This decision is made downstream and does not affect sequence allocation, so the writer never splits an envelope for IoT. An envelope that carries an S3 overflow reference (below) is always published as a fetch notice.
- **Writer (DynamoDB 400 KB).** A batch is at most 10 source records and rarely approaches the item limit. If the serialized envelope would exceed a safe threshold below 400 KB, split the records into ordered sub-envelopes before allocating, each committed as its own consecutive sequence through its own conditional put. Splitting must be deterministic for a given batch (same records, same threshold, same `subIndex` assignment) so the `batchKey` for `(sourceEventIds, subIndex)` identifies the same sub-envelope on retry, and K must be at least the largest number of sub-envelopes a group can split into. A retry reuses committed sub-envelopes found in the lookback, then allocates any remaining sequences. If a single record plus metadata cannot fit, store its payload under an immutable S3 key and commit an envelope carrying the reference. The replay and snapshot readers resolve that reference.

Both paths are rare. Whether any record needs them is unmeasured (Known risks).

## Client changes

Deploy client support before the backend begins publishing v2 envelopes. `HotLoad.svelte` currently parses one JSON object and passes it directly to `EntityFactory.build()`.

The new message path should:

1. recognize `format === "derby-distribution-v2"`;
2. track the last applied v2 sequence per event (`lastSequence`);
3. ignore a sequence `<= lastSequence`;
4. when `sequence > lastSequence + 1`, fetch the missing envelopes with the replay API (below), apply them in order, then apply the live envelope;
5. for a fetch notice, replay from `lastSequence + 1` through the advertised sequence inclusive, even when the notice is the next expected sequence;
6. ignore an empty (zero-byte) message, which is how a retained message is cleared at event end; and
7. load frozen legacy events from their snapshot only. Legacy single-record live payloads need no support because frozen events receive no live messages.

### Source entity revisions

Use the revision the entities already carry: `at`, set by `EntityBase.preWrite()` in `EntityFactory.js` and exposed as `lastUpdate`. It is the writer's wall-clock time in milliseconds, stored on the item, so it already travels through DynamoDB Streams, envelopes, replay, and archives with no backend change. No new revision field is introduced.

The guard is implemented against Dexie, using `at` on each record. Today `applyEntityToHist` in `HotLoad.svelte` compares only against the in-memory `hist` entry (`hist[pk][sk].lastUpdate > e.lastUpdate`), and only for entity types held in `hist`. v2 changes that:

1. **Dexie is the authority.** For each record in a live or replayed envelope, read the stored row by primary key (`db[classType].get(SK)`; the entity tables in `eventDb.js` are keyed by `SK`, and `at` is a plain unindexed property, so no schema version bump is needed) and skip the record when `stored.at > record.at`. Otherwise stage it in `pendingBulk` for `bulkPut`, which persists the accepted `at` with the row. Batch the reads per envelope with `bulkGet`, and track the newest `at` per `SK` inside the envelope so a later record for the same entity compares against the earlier staged one, not only the stored row. Update the in-memory `hist` entry only from the same accepted record, so `hist` and Dexie cannot diverge. `EventHistory` is keyed `[PK+SK+at]`, so it is append-only and an exact duplicate is already idempotent; it needs no guard.
2. **Ties.** The current rule applies a record with an equal `at`. For a duplicate of the same write that is idempotent, so keep it. Two distinct writes to one item in the same millisecond are indistinguishable by `at`, and an old duplicate could then overwrite the newer one. This is a narrow case. If measurement of write patterns shows it occurs, carry the stream record's `SequenceNumber` (ordered per item, because all changes to one item share a shard) in the envelope record as a tiebreaker. Do not add it speculatively.
3. **Skew.** `at` comes from the writing Lambda's clock, and `derbyMain` writes can run on several instances. A small skew can order two near-simultaneous writes wrongly. That is pre-existing behavior and unchanged by v2. The stream order of writes to one item is authoritative, and the envelope array preserves it.

**Deletes.** Deletion is already a record: `del` is a field on the entity, so a delete arrives as an ordinary `MODIFY` with a new `at` and the guard treats it like any update. That record is the tombstone. v2 does not prune or compact envelopes, so it is always available to the guard. `REMOVE` stream records come only from TTL expiry and are skipped, as today.

Advance `lastSequence` only after successfully processing the envelope, including when all its records were skipped. A fetch notice advances the cursor only after replay has processed the advertised sequence.

### Seeding `lastSequence`

The HTTP snapshot returns, per event, a `sequence` seed `H` in a `{ "PK": "DistV2", "sequence": H }` item at the end of the response array. Clients without v2 support skip it like any unknown entity (as they do the existing `PK: "CCA"` pointer). The client subscribes first, buffering live messages (including the retained head), then loads the snapshot and sets `lastSequence = H`. Buffered messages go through the same live message path after seeding, including fetch notices. Without the seed, the first live envelope after a snapshot would always satisfy `sequence > lastSequence + 1`.

The seed is computed so it cannot disagree with the data returned: the reader first does a consistent `Query` for the newest envelope (`H` is its `DS`, or 0), then queries envelopes `1..H`. Envelopes committed after that read are eligible for live delivery, retained delivery, or replay. With pagination, `H` is read once on the first page and carried on subsequent pages. The reader does not use the writer's in-memory cache. `getRaceHistory` is cached by CloudFront, but `H` and its data come from the same response, so they stay consistent; a stale `H` only means the client replays more envelopes.

### Replay API

A new route, for example `GET /getDist?orgId=...&fromSequence=LO&toSequence=HI`:

- returns the v2 envelopes with `LO <= sequence <= HI` in order, with consistent reads. `toSequence` is optional and defaults to the current head;
- is what a client calls with exactly the sequences it knows are missing: for an inline envelope ahead of the next expected sequence, request `lastSequence + 1` through `sequence - 1`. For a fetch notice, request through `sequence` inclusive;
- is paginated at the DynamoDB 1 MB query limit and returns a continuation token;
- returns only sequences that exist; a requested number above the head is simply absent;
- is served with `Cache-Control: no-store` or otherwise bypasses the 7-second CloudFront cache that `getRaceHistory` uses, since a cached gap-fill defeats the purpose;
- falls back to instructing the client to reload the snapshot when `fromSequence` is older than retention or the range exceeds a configured size.

Snapshot loading flattens the event's records (legacy records, or v2 envelopes in sequence order) into the existing entity-application path. The HTTP snapshot is the starting point for a first load. On an MQTT reconnect the client does not reload the snapshot: resubscribing delivers the retained head, and the client handles it as above, replaying any missing envelopes. It reloads the snapshot only when the replay API says the gap is too large or too old.

**Ordered apply.** The client applies buffered messages, the retained head, replay results and live envelopes through one ordered queue keyed by sequence, so a replay response can never interleave with a live envelope or be applied after a newer one.

### Retained head message

The publisher publishes every committed envelope as a stream record arrives, and retains the highest committed sequence it sees for an event, so the retained message on `derby/{orgId}/dist` identifies the head. On subscribe, a client receives it immediately and compares its `sequence` to `lastSequence`:

- `sequence <= lastSequence`: already applied; ignore.
- Fetch notice above `lastSequence`: replay through the advertised sequence inclusive.
- Inline envelope with `sequence == lastSequence + 1`: apply.
- `sequence > lastSequence + 1`: fetch the missing envelopes through the replay API, then apply.

This covers an envelope published before the subscription was live, and replaces a separate head-read endpoint. It does not need a timer. It does not apply to frozen legacy events, which have no live feed.

**Publisher processing.** For each invocation:

1. Group the stream batch by event and sort each group by `sequence`.
2. Publish every envelope in sequence order, inline or as a fetch notice (see Payload limits).
3. Set the retain flag only on the highest sequence for the event in the invocation, and only if that sequence equals the event's current head, read with a consistent `Query` (`ScanIndexForward = false`, `Limit = 1`) just before publishing. If a newer envelope is already committed, skip the retain flag. That envelope's own stream record retains it.
4. Per event topic, keep retained publishes at least one second apart. The publisher remembers the last retained time per topic in memory and waits out the remainder within its timeout.
5. A publish error fails the invocation under the Failure semantics above.

Caveats and requirements:

- **Publication ordering rule:** the retained head must never move backward. A retain flag is set only when the sequence is the current head, and it is set by one serialized publisher. A delayed or retried older envelope sees a newer head and skips the flag. A newer commit after the head read is retained by its own later invocation, and the serialized publisher cannot interleave the two. The head-read-then-publish is two steps, so the rule is safe only because the publisher's `reserved_concurrent_executions = 1` leaves no other invocation to retain between them. Raising that cap makes it a real race and needs a different mechanism, so the publisher's cap is a documented requirement. The writer has no such requirement.
- **Stream order:** a stream guarantees order per item, not per partition key. Do not assume the publisher sees one event's envelopes in sequence order. Clients order by sequence and the head-equality rule protects the retained message.
- **Retained publish rate limit.** AWS IoT Core accepts at most 1 retain-flagged publish per second to the same topic (not adjustable), and 500 per second per account (50 in some regions). A throttled publish is rejected entirely, so that envelope's live delivery fails with it and the stream retries it. The two rules above (retain only the highest sequence per invocation, and space retained publishes per topic) keep v2 under the limit. A retained flag skipped because a newer envelope is committed also avoids unnecessary retained traffic. The spacing caps retained publishes for a busy event at about one per second, and backlog during the wait coalesces into larger batches.
- **IAM:** publishing with retain needs `iot:RetainPublish` as well as `iot:Publish`, both on the `derby/{orgId}/dist` topic resource. They belong to the publisher's role, not the writer's.
- **Lifecycle and quotas:** there is one retained message per event topic, replaced on each retained publish. AWS keeps a retained message for up to three years after it was last updated or accessed, and the default account limit is 500,000 retained messages (100,000 in some regions; adjustable). At the limit, retained publishes with a payload are throttled. Check the account's actual limit and region against the number of event topics created per year. AWS documents no separate storage charge for retained messages in the pages reviewed; publishes are billed as ordinary messages, and the pricing page should be confirmed before rollout.
- **Cleanup at event end:** after CCF has written `archive.json`, publish a zero-byte payload with the retain flag set to `derby/{orgId}/dist`. That deletes the retained message, and subscribers receive the empty message too, so the client's message handler must ignore an empty payload instead of trying to parse it. The caller, `ccaMain.js`, needs `iot:Publish` and `iot:RetainPublish` and the IoT data endpoint setting, which it does not have today. This cleanup publish is separate from `distPublisher`, and it runs only after the event has ended, so it cannot conflict with the publisher's retained messages. A failed cleanup is logged and leaves one stale retained message, which the three-year expiry removes. Test that an empty payload without the retain flag does not delete the message, as the documentation implies, before relying on it.
- **Size:** the 128 KB message limit applies to retained messages.

### Cutover and stale clients

Deploy the compatible frontend first (Delivery steps 1-2). The cutover is then a single backend deployment after which newly created events are v2. Because an event is exclusively one format, v2 envelopes use the existing `derby/{orgId}/dist` topic; no new topic is needed.

Cutover happens when no event is live, because every existing event becomes frozen at that moment and receives no further writes or live distribution. CCA is disabled in the same deployment, so consolidation state at cutover is final: before cutover, read each non-archived legacy event once so its pending CCA runs (it is rate-limited to one per 20 minutes), and confirm the CCA/CCF queue has drained. The e2e flows on `test.rr1.us` create events through the API, so they exercise legacy behavior before cutover and v2 after it; run them against the post-cutover deployment.

A stale cached client that opens a v2 event cannot parse envelopes. Legacy events are unaffected, since they are frozen and loaded from the snapshot.

**Minimum client version.** Use the mechanism that already exists; add nothing to the snapshot or the envelopes.

- **Header.** Every API response built by `buildResponse` (`response.js`) carries `x-client-minimum`, taken from the `clientMinimumVersion` constant in `derbyMain.js` (currently `"1.1.24"`). `getRaceHistory` and the new replay route use the same helper, so they carry it too, including cached copies.
- **Client.** The axios response interceptor in `stores.js` already compares `buildVersion()` with the header using `semver.lt` on every 200 response (semver ignores the `+rc03` build metadata) and calls `location.reload()` when the client is older.
- **Change.** The cutover backend deployment raises `clientMinimumVersion` to the first frontend version that contains v2 support. A tab still running the pre-v2 bundle reloads itself on its next API call, which opening a v2 event always makes (`getRaceHistory`). This covers the stale-client exposure, including tabs left open across the cutover, as long as the stale bundle already contains the interceptor.
- **Hazard.** The interceptor reloads unconditionally. If `clientMinimumVersion` exceeds the version actually served (for example the frontend deployment is not finished, or CloudFront still serves the old `index.html`), every client reloads in a loop. Deploy and verify the frontend first (Delivery steps 1-2), confirm the served version, and only then deploy the backend with the raised minimum. Never set it above the frontend version deployed to that environment.
- **Residual.** A client older than the interceptor itself does not check the header. That is not established here and is accepted. The reload happens mid-session, which is acceptable at cutover because no event is live.

## Code scope

### Backend

- `backend/modules/lambdaDynamo/src/dynamoMain.js` (the writer)
  - set the envelope's `TTL` to the maximum record `TTL`, omitting it and logging when none is present;
  - replace per-record propagation with validation, grouping, deterministic splitting at the DynamoDB limit, cached head state, idempotency check and conditional-put allocation;
  - retain source order within each event;
  - retry storage writes in-process with bounded backoff, then catch, log and emit a metric without failing the invocation;
  - remove all IoT publishing from this function.
- `backend/modules/lambdaDynamo/src/dynamoMain.test.js`
  - multiple records for one event;
  - multiple events in one stream batch, including partial failure (event A commits, event B fails, retry does not duplicate A);
  - contiguous allocation and conditional-conflict retry, including two concurrent writers racing for one event;
  - a failed put consumes no number;
  - a stale cache fails the condition and recovers by re-querying, with no gap or overwrite;
  - cold start queries the head once, and later writes use the cache;
  - unknown-outcome put (committed but reported as an error) does not duplicate within the lookback;
  - storage retries exhaust: the error is logged, the metric is emitted, the next event group is still processed, and the invocation succeeds;
  - splitting at the DynamoDB limit, deterministic `subIndex`, resume after partial sub-envelope commit, K at least the max split count, and S3 overflow reference;
  - malformed, `REMOVE`, and records missing an `orgId` remain non-blocking.
- New `backend/modules/lambdaDynamo/src/distPublisher.js` and test (the publisher)
  - group a stream batch by event, sort by sequence, publish each envelope inline or as a fetch notice by size (always a notice for an S3 overflow reference);
  - retain only the highest sequence per event per invocation, only when it equals the head read with a consistent `Query`, with retained publishes spaced one second apart per topic;
  - fail the invocation on a publish error so the stream retries;
  - tests: out-of-order stream batch (an older envelope after a newer commit skips the retain flag), cold start, duplicate delivery, throttled retained publish, oversized envelope becomes a fetch notice, spacing, and error handling.
- `backend/modules/lambdaDynamo/main.tf`
  - writer: remove `reserved_concurrent_executions`, remove its IoT permissions, set an explicit `timeout` (the default of 3 seconds is too short for retries), and grant `dynamodb:PutItem`, `dynamodb:Query` and `dynamodb:GetItem` on the table (no transaction permissions are needed; strong consistency is a request parameter);
  - publisher: add the `distPublisher` function with `reserved_concurrent_executions = 1`, an explicit timeout, `dynamodb:Query` on `DerbyDist`, the stream read permissions its mapping needs, and `iot:Publish` and `iot:RetainPublish` on the event topics;
  - no format field or cutover flag: installation is the cutover and the reader chooses legacy or v2 from the legacy partition (Frozen legacy events).
- `backend/dynamo.tf`
  - enable a `NEW_IMAGE` stream on `derby-distribution`;
  - keep the writer's direct stream mapping at its default retry settings;
  - add the publisher's mapping on the `DerbyDist` stream with an event filter (`INSERT`, `DP` prefix `v2#`), batching window 0, bounded retries, batch bisection on error, a short maximum record age and an on-failure destination;
  - add alarms on `IteratorAge` and errors for both functions and on the logged storage and publish error metrics.
- `backend/modules/lambdaDerby/src/DdbUtils.js`
  - update `ddbQueryRaceHistory()` to select the legacy or v2 path by the event's format; remove its `requestCC(..., "CCA")` call for every event; the legacy path otherwise keeps its query and additionally follows `LastEvaluatedKey` so it no longer truncates at 1 MB; and the v2 path returns envelopes `1..H` followed by the `DistV2` seed item, per the Seeding section, and never requests a CCA for a v2 event;
  - add the replay query for the new route.
- `backend/modules/lambdaDerby/src/derbyMain.js`
  - add the replay route;
  - raise `clientMinimumVersion` in the cutover deployment to the first v2-capable frontend version, only after that frontend is deployed and verified.
- `backend/modules/lambdaDerby/src/shared/permissionLits.js`
  - add the replay route to the same route lists that `/getRaceHistory` appears in (it is in two), or it will not authorize.
- Terraform for the replay route (the API and CloudFront configuration files, to be located)
  - add a CloudFront behavior for `getDist` with caching disabled (or `no-store` honored), separate from the cached `getRaceHistory` behavior, plus any API Gateway or Lambda routing and IAM it needs.
- `backend/modules/lambdaSqs/src/ccaMain.js`
  - remove the CCA path entirely: the CCA branch, the optimistic one-per-window lock (`throwIfRecentCcaRequested` and its helpers), the `PK: "CCA"` pointer write and the bulk delete of consolidated items. `ccaMain.js` then writes nothing to `DerbyDist`;
  - keep CCF. For a legacy event it reads the partition tail plus the latest existing CCA S3 object (as today) and writes only `archive.json`, with no pointer and no deletes. For a v2 event there is no CCA object;
  - after the final archive is written, publish a retained zero-byte payload to `derby/{orgId}/dist` to delete the event's retained message (needs `iot:Publish` and `iot:RetainPublish` in `backend/modules/lambdaSqs/main.tf`);
  - share the paginated v2 range reader with `DdbUtils.js` and use it to produce the final CCF archive after the reconciliation barrier, which also reads the source table and backfills any missing items.
- CloudFront configuration for `getRaceHistory` (to be located)
  - choose the cache duration for v2 responses, now that a stale seed is safe (see Known risks).
- `backend/test/runIntegrationTests.js`
  - update `expectedMqttMessageCount` and the per-message `PK`/`SK` shape assertions on the `derby/{orgId}/dist` topic, which assume exactly one MQTT message per source record.

### Frontend

- `frontend/src/HotLoad.svelte`
  - accept v2 envelopes live, and load frozen legacy events from the snapshot;
  - apply envelope records in order, replacing the in-memory-only `lastUpdate` check in `applyEntityToHist` with the Dexie `at` guard (`bulkGet`, skip when `stored.at > record.at`, `bulkPut` the rest) for live and replayed records, and resolve fetch notices through replay;
  - detect duplicate and missing sequences and fill gaps via the replay API;
  - seed `lastSequence` from the snapshot's `DistV2` item;
  - ignore an empty (zero-byte) message on the distribution topic;
  - no change to the version check: the existing `x-client-minimum` interceptor in `stores.js` handles stale bundles.
- Tests and integration fixtures
  - loading a frozen legacy event in full, and a v2 event with live envelopes (never mixed);
  - replace assumptions that one source update always produces one MQTT message.

## Open questions

None. Measurement items are recorded under Known risks.

## Known risks (accepted, out of scope)

Accepted as an ongoing risk for now and not addressed by this proposal: none of the following has been measured on real traffic.

- **Batch size.** The 10-record cap and 2-second window mean live batches may often hold only one or two records, so goal 1 (fewer writes and publishes) may deliver little. Goal 2 does not depend on it.
- **Lookback K and cache sizing.** K trades duplicate-envelope risk against cold-query read cost, which scales with envelope size. Choose K, the head-cache size and the safe split threshold from the first production numbers.
- **Event size.** Total stored size of a long event's envelopes `1..H` against the 6 MB synchronous Lambda response limit, the read cost per CloudFront miss, the `getRaceHistory` cache duration, and whether CCF can read `1..H` within its one-hour margin. The fallback if an event exceeds the limit is loading history as sequence ranges through the replay route.
- **Unconsolidated legacy events.** With CCA disabled, a frozen legacy event keeps whatever consolidation state it had at cutover. A large unconsolidated tail loads slower and could approach the 6 MB response limit. The pre-cutover read of each non-archived event reduces this, and the paginated reader prevents silent truncation.
- **Record size.** Whether any single record needs the fetch-notice and S3-overflow path.
- **Publisher spacing and cap.** The publisher is serialized, and retained publishes to a topic are spaced one second apart, so a busy event retains about once per second. Backlog coalesces into larger batches, and `IteratorAge` is alarmed. Revisit the spacing if measurement shows it matters.
- **Writer conflicts.** With the cap removed, concurrent writers for one event conflict on the conditional put, and each conflict costs a head re-query. The retry bound must keep exhaustion, which is the accepted-loss path, rare. Measure the conflict rate.
- **Account concurrency.** An uncapped writer can use one slot per source-table shard. The earlier cap commit recorded the account's total concurrency as very tight, so check the quota and its headroom for the API Lambdas before removing the cap, and for the publisher's reservation of 1.
- **Added latency.** Stream propagation and a second invocation put a hop between commit and publish. Estimated at a fraction of a second to a second, unmeasured. The publisher's zero batching window offsets part of it.
- **Batching window.** The writer's two-second window delays every update up to two seconds, and live batches may hold one or two records, so it may add latency for little batching. Revisit the window with the batch-size measurement.

## Delivery sequence

0. **First-load gap, client part (independent of v2):** instrument `HotLoad`, establish why the live feed did not supply the record, and implement subscribe-first with buffering. No timer-based workaround. The retained head message and replay (the rest of the fix) arrive with v2.
1. Add frontend and HTTP-reader support for v2 events and frozen legacy events, including the replay route; backend output stays legacy.
2. Deploy and validate the compatible frontend.
3. Add the conditional-put writer, the `distPublisher` and the stream on `DerbyDist`, used only for events created after cutover; remove the writer's concurrency cap and IoT permissions in the same change.
4. Cut over in a test environment (raise `clientMinimumVersion` only after the frontend is verified) and verify contiguous sequences, gap recovery, replay, oversized records, publisher behavior (out-of-order delivery, retained-head monotonicity under the one-per-second limit, retries) and the retained message's cleanup at event end, concurrent writers racing for one event, first load of a long event through CloudFront, CCF final archives and the reconciliation barrier, IAM for every new permission, and full loading of legacy events.
5. Cut over in production; existing events become frozen.
6. Remove the legacy distribution write path in `dynamoMain.js` and the CCA path in `ccaMain.js` and `DdbUtils.js` at cutover; `ccaMain.js` keeps CCF only. Keep the legacy read path, now paginated, for as long as frozen events must remain loadable.

## Acceptance criteria

- For each event, committed v2 envelope sequences begin at 1 and contain no gaps.
- A failed conditional put consumes no sequence number, a stale head cache never produces a gap or an overwrite, and an unknown-outcome put does not produce a duplicate envelope within the lookback.
- One Lambda invocation may safely produce envelopes for multiple events; a retry after partial failure creates no duplicates. Concurrent writer invocations for the same event still produce contiguous sequences with no duplicate or missing number.
- An envelope over the MQTT threshold is published as a fetch notice and is recoverable by replay. An envelope over the DynamoDB threshold splits into consecutively numbered envelopes, and a retried invocation does not re-allocate sequences for sub-envelopes already committed within the lookback.
- A storage write is retried in-process, then logged and alerted without failing the writer invocation. A publish failure fails only the publisher invocation, is retried a bounded number of times by the stream, then logged and alerted; the writer is unaffected, a duplicate publish is ignored by the client, and a client recovers a lost message by replay.
- The retained head never moves backward: an older envelope processed after a newer commit does not carry the retain flag, a cold publisher does not regress it, and a client recovers any skipped sequence by replay.
- An oversized final update is recoverable from its retained fetch notice on live delivery and reconnect without a subsequent publish.
- `getRaceHistory` returns a v2 event as envelopes `1..H` with seed `H`, across multiple query pages, and a stale cached response is repaired by the retained head and replay. The CCF final archive loads through `loadArchivedData`. Frozen legacy events still load in full. Replay returns the requested range, and requests a snapshot reload when the range has expired.
- A client seeds `lastSequence` from its snapshot (`H` read before the envelope query) and does not spuriously replay on its first live envelope.
- A record with an older `at` in a newly sequenced envelope cannot overwrite a newer stored entity. The cursor still advances after processing.
- A missing sequence causes deterministic fetch of exactly the missing envelopes through the uncached replay route.
- Neither `dynamoMain.js` nor `ccaMain.js` writes to `DerbyDist` after cutover, and `getRaceHistory` never requests a CCA. A large frozen legacy event still loads in full, across multiple query pages, through the existing `loadCcaHistory` pointer when one exists.
- After the cutover deployment, `x-client-minimum` on `getRaceHistory` and the replay route is at least the first v2-capable frontend version, a client below it reloads on its next API call, and a client at or above it does not reload. No environment sets the minimum above its deployed frontend version.
- Automated tests cover conditional-put conflicts, retries, duplicate delivery, gaps, replay, and loading both event formats.
- **First-load gap:** a client that opens a v2 event right after a record was written shows that record within a bounded time after the pipeline distributes it (for example 10 seconds), with no manual refresh, whether the envelope was published before or after the subscription. The Playwright flows' `waitForHistory` setup step (in `frontend/e2e/support/fixture.js`) exists only to work around this gap; once it is closed, an e2e that opens the event with no setup wait and asserts the record appears within that bound, run in parallel at least 40 times with no failure, is the check, and the wait can be removed.
- At most one retain-flagged publish per second reaches an event topic, and only the highest committed sequence per publisher invocation is retained. After CCF completes, the topic's retained message is cleared and a subscribed client ignores the empty message.
- A new subscriber receives the retained head envelope, and a head more than one ahead of `lastSequence` triggers replay.

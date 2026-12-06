# Proposal: batched `dynamoMain` distribution with contiguous sequences

Date: 2026-09-08. Revised 2026-11-26 after audit and review (sequence-range reads, tolerated duplicate envelopes, a committing writer and a stream-fed publisher, storage and publish failure policy, page and replay route, immutable cached pages, legacy events archived and retired at cutover, a required retained head message and IoT limits, single conditional-put allocation, no CCA checkpointing, envelope TTL, reconciliation barrier, minimum client version).

## Objective

Replace the current one-source-record/one-`DerbyDist`-item/one-MQTT-message flow with one ordered envelope per event for each DynamoDB Streams Lambda batch. Split committing from publishing. The `dynamoMain` writer persists each envelope under a contiguous per-event sequence number. A separate `distPublisher` Lambda, fed by a DynamoDB stream on the distribution table, publishes each committed envelope to MQTT, inline when it fits or as a fetch notice when it does not.

Two goals, kept separate:

1. **Fewer writes and publishes.** A ten-record invocation currently performs ten `DerbyDist` writes and ten IoT publishes. After this change the writer performs one conditional write per event per invocation, with the head read served from an in-memory cache except after a cold start or a conflict, and the publisher performs one publish per committed envelope. The saving depends on how many records a real batch holds, which has not been measured: the 10-record cap and 2-second window mean live traffic may often be one or two records per batch. Measure typical batch size per invocation before treating this goal as a benefit; the gap-detection, replay and decoupling goals do not depend on it.
2. **Exact gap detection and targeted replay.** A client that misses an envelope can detect it and fetch precisely what it missed (`sequence > lastSequence`), with no clock involved.

“Contiguous” means that committed v2 envelopes for one event are numbered `1, 2, 3, ...` without gaps. It does not imply ordering between events, and it cannot be applied retroactively to the existing epoch-microsecond `DS` records.

Assumption: legacy distribution is retired at cutover. Events that exist when this change is installed are archived first and load from `archive.json` afterwards. The legacy partition is not read or written after cutover, and events created afterwards are v2 only. There is no coexistence with v2 and no legacy reader.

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

1. **Subscribe first.** The client subscribes and confirms, buffering live messages, _before_ loading history; it then applies the history and the buffer, ignoring duplicates by sequence. Verify what `HotLoad` does today. If it already does this, the dropped live message is the bug to find.
2. **Retained head message.** The publisher publishes every committed envelope and retains the highest committed sequence for the event, so a new subscriber immediately receives the latest envelope for the event and learns the head sequence `H` from it (see Retained head message below). The HTTP responses carry no seed; the retained head is the client's source for `H`.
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
  "sourceEventIds": ["event-1", "event-2"],
  "records": [
    { "PK": "Test.12345:Race", "SK": "1" },
    { "PK": "Test.12345:RP", "SK": "2" }
  ]
}
```

The envelope is the stored replay unit. MQTT carries either the same envelope or a fetch notice for its sequence. `committedMicros` is the commit time, kept for diagnostics only; nothing orders or queries by it. `sourceEventIds` is a diagnostic. The publisher, not the writer, sends the MQTT message.

Ordering guarantee, stated precisely: envelopes are ordered by **commit order per event**. Records inside an envelope keep their order within the received Lambda batch, and writes to one source item stay in order because they share a stream shard. This does not promise source-write order across stream shards; that is no stronger than today's behavior. The writer assigns envelope sequences at commit, and concurrent writers are serialized by the conditional put. The publisher may see envelopes out of sequence order, so clients order by sequence and the publisher's retained-head rule keeps the retained message from moving backward.

## Storage layout

Do not mix the new contiguous sequence with the existing epoch-microsecond `DS` namespace. Use a versioned distribution partition that holds only envelopes:

```text
Envelope: DP = "v2#<orgId>", DS = <sequence>
          attrs: committedMicros, sourceEventIds, records, TTL
```

There is no separate counter or marker item. The newest envelope is the head: its `DS` is the current sequence. `DS` stays numeric, matching the current `DerbyDist` schema. A separate partition keeps v2 out of ordinary event-history queries on the legacy partition.

**Stream.** Enable a DynamoDB stream (`NEW_IMAGE`) on `DerbyDist`; it is disabled today. Only `INSERT` records whose `DP` begins `v2#` are delivered to the publisher, through an event filter on the mapping, so legacy items, TTL deletions and any other writes never invoke it.

**Retention.** Every source record of an event carries the same absolute `TTL` (epoch seconds): the event config's `TTL`, set at creation as now plus the org's `defaultTTL` (one day by default) and not changeable while the event is in progress (`EventConfigService.js`, `derbyMain.js` `loadApiRequestContext`). Legacy `DerbyDist` items copied it through `...sourceRecord`. A v2 envelope takes the item attribute `TTL = max(TTL)` over its records, ignoring records without one. That makes the policy:

- all envelopes of an event expire together at the event's TTL, and none expires while the event is live;
- no write can arrive after expiry, because writes need the event config and it expires at the same moment, so DynamoDB's unordered, lagging TTL deletion cannot delete the head and restart allocation at 1;
- when the archiver marks the event archived it extends the config `TTL` by five years (`ArchiveUtils.js`). That update flows through the stream as an ordinary record, so its envelope, the newest one, carries the extended `TTL` and outlives the others; and
- if no record in an envelope has a `TTL`, omit the attribute (the envelope never expires) and log it, rather than guessing a value.

Expired items can remain readable until DynamoDB deletes them. Nothing reads an event's envelopes after expiry: an archived event loads from `archive.json`, and CCF is requested within the hour before the TTL. That one-hour margin is the same as today, so CCF must finish reading `1..H` within it, which is another reason to measure the size of a long event (see Known risks).

### First load, CloudFront caching and CCF final archives

CCA consolidation is disabled. There is no checkpoint, no new `PK: "CCA"` pointer, no S3 checkpoint object, no pruning or deletion of consolidated items and no one-CCA-per-window lock, and `getRaceHistory` never requests a CCA. This removes the checkpoint pointer, the pruning-versus-allocator race and the restart-after-pruning reader rule, and the envelopes of an event form one contiguous, never-pruned range `1..H`.

First load reads the range as **immutable, sequence-aligned pages**, so CloudFront does the work.

- **Pages.** The page at `pageIndex` (zero-based) holds `pageSize` consecutive envelopes, `pageIndex*pageSize+1 .. (pageIndex+1)*pageSize`. Envelopes are never changed or pruned and sequences are committed contiguously, so a page whose last sequence is committed never changes. The `getDist` route (see Page and replay route) serves a complete page with a long `Cache-Control` (`public, max-age=<long>, immutable`).
- **Requests are valid by construction.** The route takes a page index and a `pageSize`, not a sequence range. The server computes the range from them, so a misaligned or open-ended range cannot be expressed. A malformed request (a missing or non-integer `pageIndex`, a `pageSize` that is not on the server's allowlist, a `throughSequence` outside the page, or a `continuationToken` that fails the audit described under Page and replay route) is a 400. There is no `no-store` case.
- **When a response is immutable.** A response is immutable when it ends at the page's last sequence, or because it hit the one-page (1 MB) size limit and carries a continuation token. A response that ends because no more envelopes exist yet (the tail page) is not immutable and gets a short `max-age` of a few seconds, tuned later. This needs no head read: the response itself shows which case applies.
- **Tail pages and `throughSequence`.** A cached tail page can predate envelopes the client already knows exist. The optional `throughSequence=s` parameter is the highest sequence the client has seen. It is part of the cache key, and the origin read happens after `s` was committed, so the response always contains `s`. Clients that saw the same live message request the same URL and share one cache entry, which CloudFront collapses into one origin read. A client passes `throughSequence` only for the page that contains `s`. A client that omits it on first load may receive a copy a few seconds stale, which the retained head and replay close.
- **Page size in the request.** The client sends the page size as `pageSize`, and `pageSize` is part of the cache key. `pageIndex=3&pageSize=32` therefore means the same sequences forever, and a different `pageSize` is a different cache entry, so a long-cached page can never be misread. The server accepts only values on an allowlist (initially one value) and answers any other `pageSize` with a 400, so a client cannot create arbitrary cache entries. To tune `pageSize`, add the new value to the allowlist, ship a client that sends it, and remove the old value only after the minimum client version excludes clients that still send it. During the transition the two sizes cache separately, which costs only extra origin reads. The client holds its `pageSize` as a constant, and every response echoes `pageSize` and its sequence range so the client can verify the page boundaries.
- **Cache behavior.** The route gets a dedicated CloudFront behavior that forwards no `Authorization` header (the route is anonymous, and a forwarded bearer would give every signed-in user a separate cache entry), whitelists only the query parameters the route uses, and honors the origin's `Cache-Control`. CloudFront collapses concurrent identical requests per edge location, so each completed page is read from DynamoDB about once per edge location per cache lifetime, however many clients load the event. Origin Shield is an option if first-load bursts still reach the origin.
- **Response size.** Each response carries at most one DynamoDB `Query` page (1 MB), so the 6 MB synchronous Lambda response limit no longer applies. A page larger than 1 MB is returned as several responses linked by a continuation token. The read cost of a long event is bounded by its number of completed pages, not by the number of viewers.

**CCF final archive.** CCF stays, as a one-time final export and not a checkpoint. After event writes stop, run the reconciliation barrier below, capture the final head `H`, read envelopes `1..H`, and write a complete `archive.json` in the shape expected by the archived-event loader. The records must keep their `at` so archive reconstruction can apply the same stale-update rule. The legacy CCF branch exists only for the one-time pre-cutover archiving (see Retiring legacy events) and is removed afterwards.

**Reconciliation barrier.** The stream gives no ordering across shards. Today `processExpiringEventConfig` (`ArchiveUtils.js`) marks the event `archived`, sleeps a fixed 3 seconds waiting for that update to reach `DerbyDist`, then sends the CCF request. The sleep is only a fixed wait, and the reconciliation below replaces it. Writes stop at `TTL - 3600` (the API's frozen threshold, `checkIfFrozenOrArchived`), so by the time CCF runs the source table is stable and can be compared with the distribution:

1. Read the event's source items and take each item's `PK`, `SK` and latest `at` (how the event's items are enumerated, by entity type as the existing per-type queries do, is to be confirmed in implementation).
2. Read envelopes `1..H` and take the latest `at` seen for each `PK`/`SK`.
3. If every source item appears with at least its source `at`, the barrier is satisfied. Otherwise retry with bounded backoff, since the missing records may still be in flight.
4. If items are still missing after the bound, write them into `archive.json` from the source table, log the repair at error level with the count, and still complete the archive. The archive is therefore complete even when a distribution write was lost.

Reconciliation also surfaces storage writes that were dropped under the failure policy below, so a lost write cannot go unnoticed at archive time.

### Reads by sequence

v2 has no time-window read. The frontend never sends `loMicros` or `hiMicros` (`HotLoad.svelte` calls `getRaceHistory?orgId=...&orgIz=...`). One route, `getDist`, serves both uses for a v2 event:

- **First load:** pages `0..` up to the head, learned from the retained head (see First load and `lastSequence`).
- **Gap fill:** the client requests the pages that contain the missing sequences, with `throughSequence` for the page that contains the sequence it has seen, and skips sequences it has already applied.

Both are a `DS BETWEEN :lo AND :hi` query on the v2 partition (the page's computed range) with `ConsistentRead = true`, a direct key condition. No timestamp lookup, binary search or index is needed. No caller sends a time window for an event: the repo's only users are two manual probe scripts (`backend/test/recent.sh`, `backend/test/cfDriver.sh`), and nothing outside the repo uses it. Move those two scripts to `getDist` or remove them. `getRaceHistory` remains only as a compatibility route (see Cutover and stale clients).

### Retiring legacy events

Legacy distribution is retired at cutover. There is no frozen-legacy read path, no legacy-or-v2 decision and no format field.

1. With no event live, request CCF for every non-archived event, as the existing flow does near the TTL (CCA first so the read is consolidated, then CCF, which writes `archive.json`). Run the same comparison used by the reconciliation barrier (source items against the archive) so a truncated legacy read, which silently drops anything past 1 MB, cannot yield an incomplete archive. Confirm each `archive.json` loads through `loadArchivedData`.
2. Deploy the cutover. From then on nothing reads or writes the legacy `DP = <orgId>` partition, and its items expire with their TTLs. An archived event loads from `archive.json` by the path every client already has.
3. Events created after the cutover are v2 only, from their first write.

Two things to verify before relying on this. Requesting CCF early on a finished, non-archived event must be safe: `ArchiveUtils.js` triggers it within the hour before the TTL today, and marking an event archived extends its config `TTL` by five years and blocks writes through `frozenOrArchived`, which is acceptable only because no event is live. And the step must not proceed while any event lacks a verified archive, because after the cutover that event cannot be loaded.

## Contiguous sequence allocation

Each envelope is one conditional `PutItem` at `DS = headSequence + 1` with `attribute_not_exists(DS)`. Two writers racing for the same number collide instead of both succeeding, and a failed put consumes nothing, so committed envelopes remain contiguous without a counter item or a transaction.

The writer does not deduplicate. A retried batch may commit again as a new envelope with a new sequence. That is tolerated (see Duplicate envelopes below).

**Head cache.** The Lambda keeps, per event in memory, `headSequence`. The cache is bounded (LRU with a size cap); eviction just costs one cold query. It is only a hint; correctness comes from the conditional put. A stale cache can never exceed the true head, so it can only attempt a number that already exists, which fails the condition. It cannot produce a gap or an overwrite. (This holds only while the head envelope is never deleted; see Retention.)

For each event group (or sub-envelope, see below):

1. **Load head state.** Use the cache if present. Otherwise (first write for the event after a cold start, or after a conflict) do one consistent `Query` of the newest envelope (`ScanIndexForward = false`, `Limit = 1`, `ConsistentRead`) and set `headSequence` from it. An event with no envelopes has `headSequence = 0`.
2. `next = headSequence + 1`; `committedMicros = now`.
3. `PutItem` the envelope at `DS = next` with `ConditionExpression = attribute_not_exists(DS)`.
4. **On success,** set `headSequence = next`. **On `ConditionalCheckFailed`** (another writer took `next`, or the cache was stale) **or a timeout or network error** (unknown outcome): discard the event's cache entry and return to step 1, with bounded exponential backoff. When the bound is exhausted, see Failure semantics.
5. The envelope is now committed. The stream on `DerbyDist` delivers it to the publisher, and the writer does not publish.

**Duplicate envelopes.** A retry after an unknown-outcome put, a partial-batch failure or an uncatchable function failure can commit the same records again under a new sequence. That is tolerated and not prevented. Each record carries `at`, and the client skips a record whose `at` is older than the stored one, so replaying identical records changes nothing. The cost is a few extra envelopes, extra replay and publish traffic, and one case under Client changes (ties). Sequences stay unique and contiguous, because each duplicate is an ordinary new envelope.

**Concurrency.** The writer has no concurrency cap. The stream mapping can run one batch per source-table shard at a time, and one event's records can live in several shards, so two invocations can allocate for the same event at once. That is safe. The conditional put at `headSequence + 1` lets exactly one win, and the loser discards its cache entry, re-queries and retries with bounded backoff. Each execution environment has its own head cache, so cold or stale caches cost conflicts, not correctness. Order within one source item is preserved, because all writes to an item share a shard and a shard's batches run one at a time. The conflict retry bound must be generous, since exhausting it is the accepted-loss path under Failure semantics. The `reserved_concurrent_executions = 1` on `dynamoMain` is removed, and the correctness of allocation no longer depends on it.

## Failure semantics

**Writer (`dynamoMain`).**

- If the put fails, no sequence is consumed; retrying is safe.
- **Storage errors are retried in the invocation, then logged, not propagated.** Retry the conditional put (and head reload) in-process with bounded exponential backoff, within the invocation timeout. An unknown-outcome put may leave a duplicate envelope, which is tolerated. When the bound is exhausted, catch the error, log it at error level, emit a CloudWatch metric, and continue with the next event group. Do not fail the invocation, so a persistent or deterministic failure cannot block a shard. Alarm on that metric: a missing permission (for example `dynamodb:Query` or `PutItem`) would otherwise drop every envelope silently.
- **Accepted loss.** A write that exhausts its retries is lost from distribution. It consumes no sequence, so sequence gap detection cannot see it, and first load and replay omit that state. A later update to the same entity redistributes its newer state and heals the loss. A lost final update is repaired at archive time by the reconciliation barrier. This matches today's behavior, where `saveDistributionRecord` catches and logs.
- Function-level failures that cannot be caught (timeout, out of memory, crash) still fail the invocation, and the stream retries the whole batch. Records already committed by the failed invocation are committed again as duplicate envelopes, which is tolerated. Set an explicit Lambda timeout and size the retry bound within it.
- Malformed, `REMOVE`, and records missing an `orgId` remain non-blocking and are skipped before grouping.
- Leave the writer's mapping at its default retry settings. Alarm on `IteratorAge` and function errors, since the uncatchable failures above retry until the record leaves the stream's 24-hour retention.

**Publisher (`distPublisher`).**

- Publishing is at-least-once from the commit stream. A publish error (an IoT error or a throttled retain) fails the publisher invocation and the stream retries it. A duplicate publish is harmless, because a client ignores a sequence it has already applied.
- The publisher's mapping uses bounded retries (a few attempts), bisects a failing batch so one bad envelope does not block the others (safe, because publishing is idempotent and does not depend on batch composition), a short maximum record age, and an on-failure destination for visibility. A stuck publish must never block the shard indefinitely: live delivery is best-effort, because replay recovers what it misses.
- When the retries are exhausted the live message is lost. A client recovers it from the gap at the next sequence, the retained head, replay, or a page reload. Automatic delivery of a missed final update after an IoT outage longer than the retry window is outside this guarantee.
- Alarm on publisher errors, `IteratorAge` and the exhausted-retry count.

**Client.** HotLoad compares each record's `at` (`lastUpdate`) to the stored entity to suppress stale updates and duplicate records.

## Payload limits and splitting

Two limits apply, in different components: DynamoDB's 400 KB item limit for the writer, and IoT's 128 KB message limit for the publisher.

- **Publisher (IoT 128 KB).** The publisher serializes the envelope image and publishes it inline when it fits under a configured safe threshold, leaving room for metadata and topic overhead. Otherwise it publishes a small fetch notice with `orgId`, `sequence` and `fetchRequired: true`. This decision is made downstream and does not affect sequence allocation, so the writer never splits an envelope for IoT. An envelope that carries an S3 overflow reference (below) is always published as a fetch notice.
- **Writer (DynamoDB 400 KB).** A batch is at most 10 source records and rarely approaches the item limit. If the serialized envelope would exceed a safe threshold below 400 KB, split the records into ordered sub-envelopes before allocating, each committed as its own consecutive sequence through its own conditional put. Splitting must be deterministic for a given batch (same records, same threshold) so a retry splits the same way. A retry after a partial commit re-commits the whole group as new envelopes, which is tolerated. If a single record plus metadata cannot fit, store its payload under an immutable S3 key and commit an envelope carrying the reference. The `getDist` route resolves that reference.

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
7. keep the existing legacy load path until the cutover is complete, because the frontend ships first and must load both formats. Remove it in Delivery step 6.

### Source entity revisions

Use the revision the entities already carry: `at`, set by `EntityBase.preWrite()` in `EntityFactory.js` and exposed as `lastUpdate`. It is the writer's wall-clock time in milliseconds, stored on the item, so it already travels through DynamoDB Streams, envelopes, replay, and archives with no backend change. No new revision field is introduced.

The guard is implemented against Dexie, using `at` on each record. Today `applyEntityToHist` in `HotLoad.svelte` compares only against the in-memory `hist` entry (`hist[pk][sk].lastUpdate > e.lastUpdate`), and only for entity types held in `hist`. v2 changes that:

1. **Dexie is the authority.** For each record in a live or replayed envelope, read the stored row by primary key (`db[classType].get(SK)`; the entity tables in `eventDb.js` are keyed by `SK`, and `at` is a plain unindexed property, so no schema version bump is needed) and skip the record when `stored.at > record.at`. Otherwise stage it in `pendingBulk` for `bulkPut`, which persists the accepted `at` with the row. Batch the reads per envelope with `bulkGet`, and track the newest `at` per `SK` inside the envelope so a later record for the same entity compares against the earlier staged one, not only the stored row. Update the in-memory `hist` entry only from the same accepted record, so `hist` and Dexie cannot diverge. `EventHistory` is keyed `[PK+SK+at]`, so it is append-only and an exact duplicate is already idempotent; it needs no guard.
2. **Ties.** The current rule applies a record with an equal `at`. For a duplicate of the same write that is idempotent, so keep it. Two distinct writes to one item in the same millisecond are indistinguishable by `at`, and an old duplicate could then overwrite the newer one. This is a narrow case. If measurement of write patterns shows it occurs, carry the stream record's `SequenceNumber` (ordered per item, because all changes to one item share a shard) in the envelope record as a tiebreaker. Do not add it speculatively.
3. **Skew.** `at` comes from the writing Lambda's clock, and `derbyMain` writes can run on several instances. A small skew can order two near-simultaneous writes wrongly. That is pre-existing behavior and unchanged by v2. The stream order of writes to one item is authoritative, and the envelope array preserves it.

**Deletes.** Deletion is already a record: `del` is a field on the entity, so a delete arrives as an ordinary `MODIFY` with a new `at` and the guard treats it like any update. That record is the tombstone. v2 does not prune or compact envelopes, so it is always available to the guard. `REMOVE` stream records come only from TTL expiry and are skipped, as today.

Advance `lastSequence` only after successfully processing the envelope, including when all its records were skipped. A fetch notice advances the cursor only after replay has processed the advertised sequence.

### First load and `lastSequence`

The client subscribes first, buffering live messages, and then learns the head from the retained head message, which every subscribe delivers. There is no seed in the HTTP response.

1. Subscribe and wait for the SUBACK, then for the retained head for a short grace period (tuned later). The retained message carries the head sequence `H`, as an inline envelope or a fetch notice.
2. Request pages `0 .. floor((H - 1) / pageSize)` in parallel, following continuation tokens, and feed the results to the ordered apply queue. Pass `throughSequence=H` on the page that contains `H`, so it cannot be served from a copy older than `H`.
3. If no retained head arrives within the grace period (a brand-new event, a publisher outage or a cleared message), fetch page 0 and continue with the following pages until one comes back short or empty (fewer tha `pageSize` envelopes). That is the tail. This reaches the same data with more round trips, and a retained head that arrives meanwhile is simply ordered by sequence.
4. Set `lastSequence` to the highest sequence actually applied, not to `H`. The retained head is never ahead of the committed data, because it is published after commit, and the pages read afterwards can only contain more. A stale retained head means the client loads fewer pages, and the first live envelope or the next reconnect closes the difference by replay.
5. Apply buffered messages through the same queue, including fetch notices.

The grace period only chooses between the retained path and the fallback. Correctness does not depend on it, because both paths return the same data. The client does not need a timer to be correct; this is not the timed second reconcile rejected under the first-load gap.

### Page and replay route (`getDist`)

A new route, `GET /getDist?orgId=...&orgIz=...&pageIndex=INDEX&pageSize=SIZE[&throughSequence=SEQUENCE][&continuationToken=TOKEN]`, with the same anonymous permission as `getRaceHistory`:

- `pageIndex` (an integer `>= 0`) and `pageSize` (the number of envelopes per page, on the server's allowlist) are required; the server computes the range `pageIndex*pageSize+1 .. (pageIndex+1)*pageSize`. `throughSequence` is optional and must lie inside that range. `continuationToken` is optional and opaque to the client. It is the DynamoDB `LastEvaluatedKey` of the page's `Query`, encoded for the URL, and the server uses it as `ExclusiveStartKey` unchanged: it does not rebuild the key. Before using it the server audits it and answers 400 if the token cannot be decoded, carries any attribute other than `DP` and `DS`, has a `DP` other than `v2#<orgId>` for this request, or has a `DS` outside the page's range. DynamoDB itself rejects a start key outside the query's bounds, which is expected but to be confirmed in a test, so the audit mainly turns that into a clear 400 and keeps unexpected attributes out of the request. Any other combination is a 400;
- returns `{ pageIndex, pageSize, fromSequence, toSequence, envelopes, continuationToken }`, with the v2 envelopes of the range in order, consistent reads, at most one DynamoDB `Query` page (1 MB) per response, and a `continuationToken` when more remain. Only sequences that exist are returned, so the tail page is short;
- is the only route a client uses for v2 history, for first load and for gap fill. For a gap `lastSequence + 1 .. b - 1` (or through `b` for a fetch notice), the client requests the pages that contain it, passes `throughSequence=b` for the page that contains `b`, and skips sequences it has already applied. Fetching a covering page costs at most `pageSize` envelopes, and gaps are rare;
- sets `Cache-Control` per response by the rules under First load, CloudFront caching and CCF final archives: immutable for a complete or size-limited page, a few seconds for the tail. No response is `no-store`;
- when the page's range has expired because the event is archived, reports that the event is archived (short `max-age`), and the client loads `archive.json`.

On an MQTT reconnect the client does not reload history: resubscribing delivers the retained head, and the client handles it as described under Retained head message, replaying any missing envelopes. It falls back to a full page load only when the replay API reports an archived event. A large gap is not a reason to reload: replay fetches the same cached pages a first load would.

**Ordered apply.** The client applies pages, buffered messages, the retained head, replay results and live envelopes through one ordered queue keyed by sequence, so a replay response can never interleave with a live envelope or be applied after a newer one.

### Retained head message

The publisher publishes every committed envelope as a stream record arrives, and retains the highest committed sequence it sees for an event, so the retained message on `derby/{orgId}/dist` identifies the head. On subscribe, a client receives it immediately and compares its `sequence` to `lastSequence`:

- `sequence <= lastSequence`: already applied; ignore.
- Fetch notice above `lastSequence`: replay through the advertised sequence inclusive.
- Inline envelope with `sequence == lastSequence + 1`: apply.
- `sequence > lastSequence + 1`: fetch the missing envelopes through the replay API, then apply.

This is the client's only source for `H`, covers an envelope published before the subscription was live, and replaces a separate head-read endpoint and any seed in the HTTP response. The design depends on it, but not for correctness: a client that receives no retained head falls back to probing pages from 1 (see First load and `lastSequence`).

**Publisher processing.** For each invocation:

1. Group the stream batch by event and sort each group by `sequence`.
2. Publish every envelope in sequence order, inline or as a fetch notice (see Payload limits).
3. Set the retain flag only on the highest sequence for the event in the invocation, and only if that sequence equals the event's current head, read with a consistent `Query` (`ScanIndexForward = false`, `Limit = 1`) just before publishing. If a newer envelope is already committed, skip the retain flag. That envelope's own stream record retains it.
4. **Retained clear at event end.** If the envelope that would be retained under step 3 contains an `EventConfig` record with `archived = "true"` (the archiver's update, which flows through the stream like any record), publish the envelope normally without the retain flag, then publish a zero-byte payload with the retain flag to the same topic. That deletes the event's retained message. The same head check, spacing and throttle handling apply, because it is the same serialized publisher and the same retained publish. If a newer envelope is already committed, skip the clear, as for any retain.
5. Per event topic, keep retained publishes at least one second apart. The publisher remembers the last retained time per topic in memory and waits out the remainder within its timeout. This is an optimization that avoids most throttles in steady state, not a guarantee: a replacement execution environment (cold start, deploy, recycle) has no memory of the previous one, so its first retained publish can land inside the limit. The guarantee comes from the throttle handling in step 6.
6. If IoT rejects a retained publish with a throttling error, wait a little over one second and retry that publish in-process, up to a small bound that fits the invocation timeout. This needs no stored state, so it covers a cold environment. Re-check the head before each retry and drop the retain flag if a newer envelope has been committed. If the bound is exhausted, fail the invocation as in step 7.
7. A publish error fails the invocation under the Failure semantics above.

Caveats and requirements:

- **Publication ordering rule:** the retained head must never move backward. A retain flag is set only when the sequence is the current head, and it is set by one serialized publisher. A delayed or retried older envelope sees a newer head and skips the flag. A newer commit after the head read is retained by its own later invocation, and the serialized publisher cannot interleave the two. The head-read-then-publish is two steps, so the rule is safe only because the publisher's `reserved_concurrent_executions = 1` leaves no other invocation to retain between them. Raising that cap makes it a real race and needs a different mechanism, so the publisher's cap is a documented requirement. The writer has no such requirement.
- **Stream order:** a stream guarantees order per item, not per partition key. Do not assume the publisher sees one event's envelopes in sequence order. Clients order by sequence and the head-equality rule protects the retained message.
- **Retained publish rate limit.** AWS IoT Core accepts at most 1 retain-flagged publish per second to the same topic (not adjustable), and 500 per second per account (50 in some regions). A throttled publish is rejected entirely, so that envelope's live delivery fails with it and the stream retries it. The rules above (retain only the highest sequence per invocation, and space retained publishes per topic) keep v2 under the limit in steady state, and the in-process retry on a throttling error covers a replacement environment whose in-memory spacing starts empty. A retained flag skipped because a newer envelope is committed also avoids unnecessary retained traffic. The spacing caps retained publishes for a busy event at about one per second, and backlog during the wait coalesces into larger batches.
- **IAM:** publishing with retain needs `iot:RetainPublish` as well as `iot:Publish`, both on the `derby/{orgId}/dist` topic resource. They belong to the publisher's role, not the writer's.
- **Lifecycle and quotas:** there is one retained message per event topic, replaced on each retained publish. AWS keeps a retained message for up to three years after it was last updated or accessed, and the default account limit is 500,000 retained messages (100,000 in some regions; adjustable). At the limit, retained publishes with a payload are throttled. Check the account's actual limit and region against the number of event topics created per year. AWS documents no separate storage charge for retained messages in the pages reviewed; publishes are billed as ordinary messages, and the pricing page should be confirmed before rollout.
- **Cleanup at event end:** the publisher clears the retained message, not CCF (step 4 above). Only the serialized publisher ever writes the retained message, so a pending or retried envelope cannot restore it after a clear: it is either processed before the archived envelope, or it sees a newer head and skips its retain flag. CCF finishing says nothing about the publisher having drained its stream records, which is why CCF must not publish retained messages. The zero-byte publish deletes the retained message, and subscribers receive the empty message too, so the client's message handler must ignore an empty payload instead of trying to parse it. Clearing at the archived envelope is earlier than CCF finishing, which is safe: the envelopes remain readable until their TTL, and a client that finds no retained head falls back to probing pages. The publisher's role already has `iot:Publish` and `iot:RetainPublish`, so no other Lambda needs them. A failed clear fails the invocation and is retried like any publish; if the retries are exhausted, one stale retained message remains until the three-year expiry removes it. Test that a zero-byte payload with the retain flag deletes the message, and that a payload without it does not, before relying on this.
- **Size:** the 128 KB message limit applies to retained messages.
- **Delivery limit:** a retained message is delivered only when a client subscribes. A live message lost on a connection that stays up (QoS 0) is not repaired by it. The client finds the loss at the next envelope's sequence gap or at its next reconnect. A lost final update on a quiet event stays unrepaired until then.

### Cutover and stale clients

Deploy the compatible frontend first (Delivery steps 1-2); it loads both formats until the cutover is complete. The cutover is then a single backend deployment after which newly created events are v2. v2 envelopes use the existing `derby/{orgId}/dist` topic; no new topic is needed.

Cutover happens when no event is live. Before the deployment, archive every non-archived event (see Retiring legacy events). CCA is disabled in the same deployment. The e2e flows on `test.rr1.us` create events through the API, so they exercise legacy behavior before cutover and v2 after it; run them against the post-cutover deployment.

A stale cached client that opens a v2 event cannot parse envelopes. Its `getRaceHistory` call, now a compatibility route that returns an empty result, still carries the `x-client-minimum` header, so the client reloads. An archived pre-cutover event loads from `archive.json` through the path every client already has.

**Minimum client version.** Use the mechanism that already exists; add nothing to the HTTP responses or the envelopes.

- **Header.** Every API response built by `buildResponse` (`response.js`) carries `x-client-minimum`, taken from the `clientMinimumVersion` constant in `derbyMain.js` (currently `"1.1.24"`). `getRaceHistory` and the new `getDist` route use the same helper, so they carry it too. A cached page keeps the value it was cached with, so a stale tab picks up the raised minimum from an uncached or short-lived response (the tail page, replay, any other call), not from an old immutable page.
- **Client.** The axios response interceptor in `stores.js` already compares `buildVersion()` with the header using `semver.lt` on every 200 response (semver ignores the `+rc03` build metadata) and calls `location.reload()` when the client is older.
- **Change.** The cutover backend deployment raises `clientMinimumVersion` to the first frontend version that contains v2 support. A tab still running the pre-v2 bundle reloads itself on its next API call, which opening a v2 event always makes (`getRaceHistory`, now a compatibility route). This covers the stale-client exposure, including tabs left open across the cutover, as long as the stale bundle already contains the interceptor.
- **Hazard.** The interceptor reloads unconditionally. If `clientMinimumVersion` exceeds the version actually served (for example the frontend deployment is not finished, or CloudFront still serves the old `index.html`), every client reloads in a loop. Deploy and verify the frontend first (Delivery steps 1-2), confirm the served version, and only then deploy the backend with the raised minimum. Never set it above the frontend version deployed to that environment.
- **Residual.** A client older than the interceptor itself does not check the header. That is not established here and is accepted. The reload happens mid-session, which is acceptable at cutover because no event is live.

## Code scope

### Backend

- `backend/modules/lambdaDynamo/src/dynamoMain.js` (the writer)
  - set the envelope's `TTL` to the maximum record `TTL`, omitting it and logging when none is present;
  - replace per-record propagation with validation, grouping, deterministic splitting at the DynamoDB limit, cached head state, conditional-put allocation;
  - retain source order within each event;
  - retry storage writes in-process with bounded backoff, then catch, log and emit a metric without failing the invocation;
  - remove all IoT publishing from this function.
- `backend/modules/lambdaDynamo/src/dynamoMain.test.js`
  - multiple records for one event;
  - multiple events in one stream batch, including partial failure (event A commits, event B fails, the retry's duplicate of A is harmless);
  - contiguous allocation and conditional-conflict retry, including two concurrent writers racing for one event;
  - a failed put consumes no number;
  - a stale cache fails the condition and recovers by re-querying, with no gap or overwrite;
  - cold start queries the head once, and later writes use the cache;
  - unknown-outcome put (committed but reported as an error) may leave a duplicate envelope with a new sequence, and the sequences stay contiguous;
  - storage retries exhaust: the error is logged, the metric is emitted, the next event group is still processed, and the invocation succeeds;
  - splitting at the DynamoDB limit, deterministic splitting, retry after partial sub-envelope commit, and S3 overflow reference;
  - malformed, `REMOVE`, and records missing an `orgId` remain non-blocking.
- New module `backend/modules/lambdaDistPublisher/` (the publisher), a sibling of `lambdaDynamo` with its own `main.tf` and `src/`, holding `distPublisher.ts` and `distPublisher.test.ts`. This is the first TypeScript in the repository, so it brings build requirements (see the build bullet below). Type the envelope, the fetch notice and the stream record shapes in the file; `dynamoMain.js` stays JavaScript and is not converted by this change.
  - group a stream batch by event, sort by sequence, publish each envelope inline or as a fetch notice by size (always a notice for an S3 overflow reference);
  - retain only the highest sequence per event per invocation, only when it equals the head read with a consistent `Query`, with retained publishes spaced one second apart per topic, and an in-process retry after a little over one second when IoT throttles a retained publish;
  - fail the invocation on any other publish error, or when the throttle retry bound is exhausted, so the stream retries;
  - tests: out-of-order stream batch (an older envelope after a newer commit skips the retain flag), cold start, duplicate delivery, throttled retained publish (retried in-process, including from a cold environment with empty spacing state), the archived envelope clearing the retained message (also when earlier envelopes are still pending or arrive out of order, and a late older envelope does not restore it), oversized envelope becomes a fetch notice, spacing, and error handling.
- Build and packaging for the TypeScript publisher (`backend/modules/lambdaDistPublisher/src`)
  - give the module its own `package.json`, `package-lock.json` and `Makefile`, mirroring `lambdaDynamo/src`, so it has its own zip and dependencies (`@aws-sdk/client-dynamodb`, `@aws-sdk/client-iot-data-plane`, `@aws-sdk/util-dynamodb`, `loglevel` as needed, pinned to the same versions);
  - add `typescript` and `@types/node` as `devDependencies` with a `tsconfig.json` (target Node 22, `outDir` `dist`, `strict`); the AWS SDK clients already ship types;
  - Lambda resolves only `.js`, `.mjs` and `.cjs` handlers, so compile before packaging: add a `build` script (`tsc`) and make the Makefile's `package.zip` depend on it. `buildNodeLambdaZip.sh` packs through `npm pack`, so add `dist` to `files` in `package.json` or the compiled handler is silently left out of the zip. Keep `dist` out of git (`.gitignore`);
  - the module's Terraform `null_resource` runs `npm install` only, as in `lambdaDynamo`. `source_code_hash = filebase64sha256(local.zipFile)` needs the zip to exist, so the build must run before `terraform plan` (through `make package.zip`), as it does for the other Lambdas;
  - tests: `npm test` currently runs `node --test` on `.js` files. Compile first and run the compiled tests, or use Node's built-in type stripping if every environment's Node 22 minor supports it (CI pins only `22`, so confirm before relying on it);
  - `prettier.sh` selects `*.js`, `*.mjs` and `*.svelte` from `git ls-files`. Add `*.ts` so the new files are formatted and checked, and format the files it adds;
  - `.github/workflows/format.yml` runs no `lambdaDynamo` or publisher tests today. Decide whether the publisher's compile and tests join it; at minimum the type check (`tsc --noEmit`) should run somewhere before deploy.
- `backend/modules/lambdaDynamo/main.tf` (writer)
  - writer: remove `reserved_concurrent_executions`, remove its IoT permissions, set an explicit `timeout` (the default of 3 seconds is too short for retries), and grant `dynamodb:PutItem`, `dynamodb:Query` and `dynamodb:GetItem` on the table (no transaction permissions are needed; strong consistency is a request parameter);
  - no format field or cutover flag: installation is the cutover (Retiring legacy events).
- `backend/modules/lambdaDistPublisher/main.tf` (new)
  - the `distPublisher` function (handler `dist/distPublisher.handler`, `nodejs22.x`) with `reserved_concurrent_executions = 1`, an explicit timeout, its own role, log group and zip, `dynamodb:Query` on `DerbyDist`, the stream read permissions its mapping needs (`GetRecords`, `GetShardIterator`, `DescribeStream`, `ListStreams` on the `DerbyDist` stream), and `iot:Connect`, `iot:Publish` and `iot:RetainPublish` on the event topics;
  - inputs: `DistDbArn`, the `DerbyDist` stream ARN, `DeployEnvironment`, `AwsRegion`, `ManagedRolePermissionsBoundaryArn`, and the IoT endpoint;
- `backend/dynamo.tf`
  - instantiate the new module beside `derbyDynamoLambda`;
  - enable a `NEW_IMAGE` stream on `derby-distribution`;
  - keep the writer's direct stream mapping at its default retry settings;
  - add the publisher's mapping on the `DerbyDist` stream with an event filter (`INSERT`, `DP` prefix `v2#`), batching window 0, bounded retries, batch bisection on error, a short maximum record age and an on-failure destination;
  - add alarms on `IteratorAge` and errors for both functions and on the logged storage and publish error metrics.
- `backend/modules/lambdaDerby/src/DdbUtils.js`
  - retire the legacy read in `ddbQueryRaceHistory()` and remove its `requestCC(..., "CCA")` call, so no code path requests a CCA;
  - add the page query for `getDist` (one consistent `Query` page per call over the computed range, a continuation token, request validation that returns 400, and the response's cache classification: immutable or tail).
- `backend/modules/lambdaDerby/src/derbyMain.js`
  - add the `getDist` route (pages and replay);
  - turn `getRaceHistory` into a compatibility route that returns an empty result with a short cache, so a stale tab still receives `x-client-minimum` and reloads; remove it in a later cleanup once stale tabs are gone;
  - raise `clientMinimumVersion` in the cutover deployment to the first v2-capable frontend version, only after that frontend is deployed and verified.
- `backend/modules/lambdaDerby/src/shared/permissionLits.js`
  - add `getDist` to the same route lists that `/getRaceHistory` appears in (it is in two), or it will not authorize.
- Terraform for `getDist` (the API and CloudFront configuration files, to be located)
  - add a dedicated CloudFront behavior for `/app/getDist*` that forwards no `Authorization` header, whitelists the route's query parameters (`orgId`, `orgIz`, `pageIndex`, `pageSize`, `throughSequence`, `continuationToken`), honors the origin `Cache-Control` (minimum TTL 0, default TTL 0, maximum TTL a year) and compresses, plus any API Gateway or Lambda routing and IAM it needs;
  - decide whether to enable Origin Shield on that behavior.
- `backend/modules/lambdaSqs/src/ccaMain.js`
  - remove the CCA path entirely: the CCA branch, the optimistic one-per-window lock (`throwIfRecentCcaRequested` and its helpers), the `PK: "CCA"` pointer write and the bulk delete of consolidated items. `ccaMain.js` then writes nothing to `DerbyDist`;
  - keep CCF. A temporary legacy branch, used only by the pre-cutover archiving, reads the partition tail plus the latest existing CCA S3 object (as today) and writes only `archive.json`, with no pointer and no deletes; remove it after the cutover is verified. For a v2 event there is no CCA object;
  - share the paginated v2 range reader with `DdbUtils.js` and use it to produce the final CCF archive after the reconciliation barrier, which also reads the source table and backfills any missing items.
- CloudFront configuration for `getRaceHistory` (to be located)
  - keep a short cache on the compatibility route.
- `backend/test/runIntegrationTests.js`
  - update `expectedMqttMessageCount` and the per-message `PK`/`SK` shape assertions on the `derby/{orgId}/dist` topic, which assume exactly one MQTT message per source record.

### Frontend

- `frontend/src/HotLoad.svelte`
  - accept v2 envelopes live, keep the legacy load path until the cutover is complete, and remove it afterwards;
  - apply envelope records in order, replacing the in-memory-only `lastUpdate` check in `applyEntityToHist` with the Dexie `at` guard (`bulkGet`, skip when `stored.at > record.at`, `bulkPut` the rest) for live and replayed records, and resolve fetch notices through replay;
  - load a v2 event's history through `getDist` pages, taking `H` from the retained head, falling back to page-by-page probing when no retained head arrives, and set `lastSequence` from the highest sequence applied;
  - detect duplicate and missing sequences and fill gaps by requesting the covering pages with `throughSequence`;
  - ignore an empty (zero-byte) message on the distribution topic;
  - hold the page size as a client constant and send it as `pageSize`;
  - no change to the version check: the existing `x-client-minimum` interceptor in `stores.js` handles stale bundles.
- Tests and integration fixtures
  - a v2 event loaded as aligned pages through the retained head, and through the no-retained-head fallback, with live envelopes arriving during the load;
  - replace assumptions that one source update always produces one MQTT message.

## Open questions

None. Measurement items are recorded under Known risks.

## Known risks (accepted, out of scope)

Accepted as an ongoing risk for now and not addressed by this proposal: none of the following has been measured on real traffic.

- **Batch size.** The 10-record cap and 2-second window mean live batches may often hold only one or two records, so goal 1 (fewer writes and publishes) may deliver little. Goal 2 does not depend on it.
- **Cache sizing and split threshold.** Choose the head-cache size and the safe split threshold from the first production numbers.
- **Page size and cache durations.** Choose the initial page size, the immutable page lifetime and the tail page's `max-age` from real event sizes. The page size can be changed later by adding a value to the server's allowlist and shipping a client that sends it. A page near 1 MB splits into several responses.
- **Retained head dependence.** First load without a retained head falls back to probing pages from 1 after a short wait. That is correct but slower, and the fallback's cost grows with the event. Measure how often it happens. Whether CCF can read `1..H` within its one-hour margin is also unmeasured.
- **Record size.** Whether any single record needs the fetch-notice and S3-overflow path.
- **Publisher spacing and cap.** The publisher is serialized, and retained publishes to a topic are spaced one second apart in memory, so a busy event retains about once per second. A replacement environment loses that memory and relies on the throttle retry. Backlog coalesces into larger batches, and `IteratorAge` is alarmed. Revisit the spacing if measurement shows it matters.
- **Retained restore after clear.** A duplicate envelope committed after the archived envelope (for example a retried writer batch) becomes the head and is retained again. It is harmless to clients, who load `archive.json` for an archived event, and the three-year expiry removes it. Revisit it only if retained-message quota becomes a concern.
- **Writer conflicts.** With the cap removed, concurrent writers for one event conflict on the conditional put, and each conflict costs a head re-query. The retry bound must keep exhaustion, which is the accepted-loss path, rare. Measure the conflict rate.
- **Account concurrency.** An uncapped writer can use one slot per source-table shard. The earlier cap commit recorded the account's total concurrency as very tight, so check the quota and its headroom for the API Lambdas before removing the cap, and for the publisher's reservation of 1.
- **Added latency.** Stream propagation and a second invocation put a hop between commit and publish. Estimated at a fraction of a second to a second, unmeasured. The publisher's zero batching window offsets part of it.
- **Batching window.** The writer's two-second window delays every update up to two seconds, and live batches may hold one or two records, so it may add latency for little batching. Revisit the window with the batch-size measurement.

## Delivery sequence

0. **First-load gap, client part (independent of v2):** instrument `HotLoad`, establish why the live feed did not supply the record, and implement subscribe-first with buffering. No timer-based workaround. The retained head message and replay (the rest of the fix) arrive with v2.
1. Add frontend and HTTP-reader support for v2 events, including the `getDist` page and replay route; the frontend still loads legacy events; backend output stays legacy.
2. Deploy and validate the compatible frontend.
3. Add the conditional-put writer, the `distPublisher` and the stream on `DerbyDist`, used only for events created after cutover; remove the writer's concurrency cap and IoT permissions in the same change.
4. Cut over in a test environment (raise `clientMinimumVersion` only after the frontend is verified) and verify contiguous sequences, gap recovery, replay, oversized records, publisher behavior (out-of-order delivery, retained-head monotonicity under the one-per-second limit, retries) and the publisher's retained clear on the archived envelope, including with earlier envelopes still pending when CCF completes, concurrent writers racing for one event, first load of a long event through CloudFront, CCF final archives and the reconciliation barrier, IAM for every new permission, the retained-head and no-retained-head first-load paths, and pre-cutover archives loading from `archive.json`.
5. With no event live, archive every non-archived event (CCF plus the comparison against the source tables), confirm each `archive.json` loads, then cut over in production.
6. Remove the legacy distribution write path in `dynamoMain.js`, the CCA path and the temporary legacy CCF branch in `ccaMain.js`, the legacy read in `DdbUtils.js`, and the legacy load path in the frontend. `ccaMain.js` keeps CCF for v2 only.

## Acceptance criteria

- For each event, committed v2 envelope sequences begin at 1 and contain no gaps.
- A failed conditional put consumes no sequence number, a stale head cache never produces a gap or an overwrite, and an unknown-outcome put may produce a duplicate envelope that the client ignores.
- One Lambda invocation may safely produce envelopes for multiple events; a retry after partial failure may re-commit records as duplicate envelopes, which are harmless. Concurrent writer invocations for the same event still produce contiguous sequences with no duplicate or missing number.
- An envelope over the MQTT threshold is published as a fetch notice and is recoverable by replay. An envelope over the DynamoDB threshold splits into consecutively numbered envelopes, and a retried invocation may commit them again as duplicate envelopes, which are harmless.
- A storage write is retried in-process, then logged and alerted without failing the writer invocation. A publish failure fails only the publisher invocation, is retried a bounded number of times by the stream, then logged and alerted; the writer is unaffected, a duplicate publish is ignored by the client, and a client recovers a lost message by replay.
- The retained head never moves backward: an older envelope processed after a newer commit does not carry the retain flag, a cold publisher does not regress it, and a client recovers any skipped sequence by replay.
- An oversized final update is recoverable from its retained fetch notice on subscribe and reconnect without a subsequent publish. A live message lost on a connection that stays up is found at the next sequence gap or the next reconnect, not by the retained head.
- `getDist` takes a page index and an allowlisted `pageSize` and returns that page's envelopes. A complete page, or one that ends at the size limit, carries a long immutable `Cache-Control`; the tail page has a short `max-age`; no response is `no-store`. A missing or malformed `pageIndex`, a `pageSize` not on the allowlist, a `throughSequence` outside the page, or a `continuationToken` that fails the audit is a 400. Each response holds at most one 1 MB `Query` page, a continuation token and its own `pageSize` and range.
- A gap is filled by requesting the covering pages with `throughSequence` set to the highest sequence seen; the response always contains that sequence, and a client passing the same `throughSequence` shares one cache entry with other clients.
- A cold client takes `H` from the retained head, loads pages `1..H` in parallel and sets `lastSequence` to the highest sequence applied. With no retained head it falls back to pages from 1 until one is short and reaches the same data. A stale retained head is closed by replay.
- A first load of a long event reads each completed page from DynamoDB about once per edge location per cache lifetime, not once per viewer.
- The CCF final archive loads through `loadArchivedData`, and every pre-cutover event loads from its `archive.json`. Replay returns the requested range and reports an archived event when the range has expired.
- A record with an older `at` in a newly sequenced envelope cannot overwrite a newer stored entity. The cursor still advances after processing.
- A missing sequence causes deterministic fetch of exactly the missing envelopes through the uncached replay route.
- After cutover nothing writes to or reads the legacy partition (`DP = <orgId>`, without the `v2#` prefix) of `DerbyDist`, and no code path requests a CCA. The only writer of `DerbyDist` is `dynamoMain.js`, and it writes only v2 envelopes (`DP = v2#<orgId>`). `ccaMain.js` writes nothing to `DerbyDist`.
- After the cutover deployment, `x-client-minimum` on `getRaceHistory` and `getDist` is at least the first v2-capable frontend version, a client below it reloads on its next API call, and a client at or above it does not reload. No environment sets the minimum above its deployed frontend version.
- Automated tests cover conditional-put conflicts, retries, duplicate delivery, gaps, replay, and loading both event formats.
- **First-load gap:** a client that opens a v2 event right after a record was written shows that record within a bounded time after the pipeline distributes it (for example 10 seconds), with no manual refresh, whether the envelope was published before or after the subscription. The Playwright flows' `waitForHistory` setup step (in `frontend/e2e/support/fixture.js`) exists only to work around this gap; once it is closed, an e2e that opens the event with no setup wait and asserts the record appears within that bound, run in parallel at least 40 times with no failure, is the check, and the wait can be removed.
- The publisher spaces retained publishes to an event topic at least one second apart in steady state, retries a throttled retained publish in-process after a little over one second, and retains only the highest committed sequence per publisher invocation. A retained publish that IoT throttles right after an environment replacement is retried, not lost. When the archived envelope is the head, the publisher clears the topic's retained message, and envelopes still pending when CCF completes cannot restore it. A subscribed client ignores the empty message.
- A new subscriber receives the retained head envelope, and a head more than one ahead of `lastSequence` triggers replay. Every pre-cutover event has a verified `archive.json` before the cutover deployment.

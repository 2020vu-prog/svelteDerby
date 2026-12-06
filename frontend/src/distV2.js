/**
 * Client side of the v2 distribution design (see
 * docs/TODO/DynamoMainBatchedDistributionProposal.md): envelope detection,
 * the `at` guard, the ordered sequence applier, and the page loader for the
 * `getDist` route. Pure logic with injected I/O, so it is unit tested without
 * a browser, MQTT or Dexie.
 */
import distPageConfig from "../../backend/modules/lambdaDerby/src/shared/distPageConfig.js";

const { distPageIndexOf, CLIENT_DIST_PAGE_SIZE } = distPageConfig;

export const ENVELOPE_FORMAT = "derby-distribution-v2";
const PAGE_CONCURRENCY = 6;
const MAX_TOKEN_FOLLOWS = 1000;

/** True for an envelope or a fetch notice published on the dist topic. */
export function isDistMessage(json) {
    return (
        Boolean(json) &&
        typeof json === "object" &&
        (json.format === ENVELOPE_FORMAT || json.fetchRequired === true) &&
        Number.isSafeInteger(json.sequence) &&
        json.sequence > 0
    );
}

export function isFetchNotice(json) {
    return Boolean(json) && json.fetchRequired === true;
}

/**
 * The `at` guard. `entities` are built records in envelope order;
 * `storedAtByKey` maps `${classType}/${SK}` to the `at` already stored. The key
 * is the entity's `SK`, the Dexie primary key, which is not always its
 * `classKey` (an EventConfig's classKey is the orgId, its SK `orgIz:orgId`).
 * A record is skipped when the stored `at`, or an earlier record of the same
 * entity accepted from this envelope, is newer. An equal `at` is accepted: for
 * a duplicate of the same write that is idempotent.
 *
 * @returns {{accepted: object[], skipped: number}}
 */
export function acceptRecords(entities, storedAtByKey) {
    const newest = new Map(storedAtByKey);
    const accepted = [];
    let skipped = 0;
    for (const e of entities) {
        const key = `${e.classType}/${e.SK}`;
        const known = newest.get(key);
        if (known !== undefined && known > e.at) {
            skipped++;
            continue;
        }
        newest.set(key, e.at);
        accepted.push(e);
    }
    return { accepted, skipped };
}

/**
 * Applies envelopes strictly in sequence order, whatever order they arrive in.
 *
 * Until `completeInitialLoad` runs, messages are only buffered. After it, a
 * message that is the next sequence is applied; anything ahead of
 * `lastSequence + 1`, and every fetch notice, is resolved by fetching the
 * missing range. `lastSequence` advances only after an envelope was applied.
 *
 * @param {object} io
 * @param {(envelope) => Promise<void>} io.applyEnvelope
 * @param {(fromSequence, throughSequence) => Promise<object[]>} io.fetchEnvelopes
 * @param {(err, message) => void} [io.onError]
 */
export function createDistSequencer({
    applyEnvelope,
    fetchEnvelopes,
    onError = () => {},
}) {
    let lastSequence = 0;
    let ready = false;
    let buffered = [];
    let chain = Promise.resolve();

    const enqueue = (fn) => {
        chain = chain.then(fn).catch((err) => onError(err));
        return chain;
    };

    async function applyOne(envelope) {
        await applyEnvelope(envelope);
        lastSequence = envelope.sequence;
    }

    async function process(message) {
        const sequence = message.sequence;
        if (sequence <= lastSequence) return;
        if (!isFetchNotice(message) && sequence === lastSequence + 1) {
            await applyOne(message);
            return;
        }
        const fetched = await fetchEnvelopes(lastSequence + 1, sequence);
        const ordered = [...fetched].sort((a, b) => a.sequence - b.sequence);
        for (const envelope of ordered) {
            if (envelope.sequence <= lastSequence) continue;
            if (envelope.sequence !== lastSequence + 1) break; // still a gap
            await applyOne(envelope);
        }
        if (!isFetchNotice(message) && sequence === lastSequence + 1) {
            await applyOne(message);
        }
    }

    return {
        /** A message from MQTT (live or retained). */
        ingest(message) {
            if (!isDistMessage(message)) return Promise.resolve();
            if (!ready) {
                buffered.push(message);
                return Promise.resolve();
            }
            return enqueue(() => process(message));
        },

        /** Highest sequence seen in any buffered message (a head hint). */
        bufferedHead() {
            return buffered.reduce((m, e) => Math.max(m, e.sequence), 0);
        },

        /**
         * Apply the first-load envelopes in order, then release the buffered
         * messages through the same queue.
         */
        completeInitialLoad(envelopes) {
            return enqueue(async () => {
                const ordered = [...envelopes].sort(
                    (a, b) => a.sequence - b.sequence
                );
                for (const envelope of ordered) {
                    if (envelope.sequence <= lastSequence) continue;
                    if (envelope.sequence !== lastSequence + 1) break;
                    await applyOne(envelope);
                }
                ready = true;
                const pending = buffered.sort(
                    (a, b) => a.sequence - b.sequence
                );
                buffered = [];
                for (const message of pending) {
                    try {
                        await process(message);
                    } catch (err) {
                        onError(err, message);
                    }
                }
            });
        },

        /** Forget everything: a new event, or a full reload. */
        reset() {
            lastSequence = 0;
            ready = false;
            buffered = [];
        },

        get lastSequence() {
            return lastSequence;
        },
        get ready() {
            return ready;
        },
        /**
         * True once this event is known to use v2: the first load is done and
         * at least one envelope was applied. A legacy event, and a v2 event
         * with no envelopes yet, are ready but not active.
         */
        get active() {
            return ready && lastSequence > 0;
        },
    };
}

const maxSequence = (envelopes) =>
    envelopes.reduce((m, e) => Math.max(m, e.sequence), 0);

/** Run `fn` over `items` with at most `limit` in flight; results keep order. */
async function mapLimit(items, limit, fn) {
    const results = new Array(items.length);
    let next = 0;
    const worker = async () => {
        while (next < items.length) {
            const i = next++;
            results[i] = await fn(items[i]);
        }
    };
    await Promise.all(
        Array.from({ length: Math.min(limit, items.length) }, worker)
    );
    return results;
}

/**
 * Loader for the `getDist` route.
 *
 * @param {object} io
 * @param {(params) => Promise<object>} io.getPage `params` is
 *   `{ pageIndex, pageSize, throughSequence?, continuationToken? }`; resolves
 *   to the response body, or rejects.
 * @param {number} [io.pageSize]
 * @param {number} [io.concurrency]
 * @param {() => void} [io.onArchived] called when a `fetchEnvelopes` page
 *   reports the event archived: its envelopes have expired, so the caller
 *   should reload the archive instead of replaying.
 */
export function createDistPageLoader({
    getPage,
    pageSize = CLIENT_DIST_PAGE_SIZE,
    concurrency = PAGE_CONCURRENCY,
    onArchived = () => {},
}) {
    /** One page, following continuation tokens. */
    async function fetchPage(pageIndex, throughSequence) {
        const envelopes = [];
        let archived = false;
        let continuationToken;
        for (let i = 0; i < MAX_TOKEN_FOLLOWS; i++) {
            const params = { pageIndex, pageSize };
            if (throughSequence) params.throughSequence = throughSequence;
            if (continuationToken) params.continuationToken = continuationToken;
            const body = await getPage(params);
            if (!body || !Array.isArray(body.envelopes)) {
                // Not a getDist answer (for example a backend without the
                // route): treat the page as absent.
                return { envelopes: [], archived: false, supported: false };
            }
            envelopes.push(...body.envelopes);
            if (body.archived) archived = true;
            if (!body.continuationToken) break;
            continuationToken = body.continuationToken;
        }
        const bySequence = new Map(envelopes.map((e) => [e.sequence, e]));
        return {
            envelopes: [...bySequence.values()].sort(
                (a, b) => a.sequence - b.sequence
            ),
            archived,
            supported: true,
        };
    }

    /**
     * The highest sequence known to exist on page `i` when the highest known
     * sequence overall is `head`. Passing it as `throughSequence` keeps a
     * cached incomplete copy of an earlier page from being served. Every page
     * before the head's page is known complete, so it uses its last sequence.
     */
    function knownThrough(i, headIndex, head) {
        return i === headIndex ? head : (i + 1) * pageSize;
    }

    return {
        fetchPage,

        /**
         * First load. Page 0 is requested at once; by the time it returns the
         * retained head has normally arrived, and `getHeadHint()` reports the
         * highest sequence MQTT has delivered. Remaining pages up to that head
         * load in parallel (the page containing the head with
         * `throughSequence`). If the head is unknown, pages are probed in
         * order until one is short.
         *
         * @returns {{envelopes: object[], head: number, archived: boolean,
         *   supported: boolean}}
         */
        async loadHistory(getHeadHint = () => 0) {
            let first = await fetchPage(0);
            if (!first.supported) {
                return {
                    envelopes: [],
                    head: 0,
                    archived: false,
                    supported: false,
                };
            }
            let head = Math.max(getHeadHint(), maxSequence(first.envelopes));
            if (head === 0) {
                return {
                    envelopes: [],
                    head: 0,
                    archived: first.archived,
                    supported: true,
                };
            }
            const lastIndex = distPageIndexOf(head, pageSize);
            // A cached tail copy of page 0 may predate what we know exists:
            // the head, or for an earlier page, its last sequence.
            const page0Needs = lastIndex === 0 ? head : pageSize;
            if (maxSequence(first.envelopes) < page0Needs) {
                first = await fetchPage(0, page0Needs);
            }

            const pages = [first];
            const indexes = [];
            for (let i = 1; i <= lastIndex; i++) indexes.push(i);
            const rest = await mapLimit(indexes, concurrency, (i) =>
                fetchPage(i, knownThrough(i, lastIndex, head))
            );
            pages.push(...rest);

            // Probe past the known head while the last page is full.
            let last = pages[pages.length - 1];
            let nextIndex = lastIndex + 1;
            while (
                last.envelopes.length > 0 &&
                maxSequence(last.envelopes) === nextIndex * pageSize
            ) {
                last = await fetchPage(nextIndex);
                pages.push(last);
                nextIndex++;
            }

            const envelopes = pages.flatMap((p) => p.envelopes);
            const bySequence = new Map(envelopes.map((e) => [e.sequence, e]));
            const ordered = [...bySequence.values()].sort(
                (a, b) => a.sequence - b.sequence
            );
            return {
                envelopes: ordered,
                head: maxSequence(ordered),
                archived: pages.some((p) => p.archived),
                supported: true,
            };
        },

        /**
         * Envelopes `fromSequence..throughSequence` for gap fill or a fetch
         * notice: the covering pages, each with `throughSequence` set to what is
         * known to exist on it (the last sequence of an earlier page, the
         * requested sequence on the last). Extra envelopes in those pages are returned too; the
         * sequencer skips the ones already applied.
         */
        async fetchEnvelopes(fromSequence, throughSequence) {
            const firstIndex = distPageIndexOf(fromSequence, pageSize);
            const lastIndex = distPageIndexOf(throughSequence, pageSize);
            const indexes = [];
            for (let i = firstIndex; i <= lastIndex; i++) indexes.push(i);
            const pages = await mapLimit(indexes, concurrency, (i) =>
                fetchPage(i, knownThrough(i, lastIndex, throughSequence))
            );
            if (pages.some((p) => p.archived)) onArchived();
            return pages
                .flatMap((p) => p.envelopes)
                .filter((e) => e.sequence >= fromSequence);
        },
    };
}

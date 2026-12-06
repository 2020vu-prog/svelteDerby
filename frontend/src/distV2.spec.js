import { describe, it, expect, vi } from "vitest";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";
import {
    isDistMessage,
    acceptRecords,
    createDistSequencer,
    createDistPageLoader,
} from "#src/distV2.js";

const env = (sequence) => ({
    format: "derby-distribution-v2",
    orgId: "o",
    sequence,
    records: [],
});
const notice = (sequence) => ({ orgId: "o", sequence, fetchRequired: true });
const ent = (classType, SK, at) => ({
    classType,
    classKey: "ck-" + SK,
    SK,
    at,
});

describe("isDistMessage", () => {
    it("recognizes envelopes and fetch notices", () => {
        expect(isDistMessage(env(1))).toBe(true);
        expect(isDistMessage(notice(5))).toBe(true);
    });
    it("rejects legacy records, bad sequences and non-objects", () => {
        expect(isDistMessage({ PK: "o:RP", SK: "1" })).toBe(false);
        expect(isDistMessage({ ...env(0) })).toBe(false);
        expect(isDistMessage({ ...env(1.5) })).toBe(false);
        expect(isDistMessage(null)).toBe(false);
        expect(isDistMessage("x")).toBe(false);
    });
});

describe("acceptRecords", () => {
    it("skips a record older than the stored one", () => {
        const r = acceptRecords(
            [ent("RacePhase", "1", 10)],
            new Map([["RacePhase/1", 20]])
        );
        expect(r.accepted).toEqual([]);
        expect(r.skipped).toBe(1);
    });
    it("accepts newer, equal and unknown records", () => {
        const r = acceptRecords(
            [
                ent("RacePhase", "1", 30),
                ent("RacePhase", "2", 20),
                ent("RacePhase", "3", 5),
            ],
            new Map([
                ["RacePhase/1", 20],
                ["RacePhase/2", 20],
            ])
        );
        expect(r.accepted.map((e) => e.SK)).toEqual(["1", "2", "3"]);
    });
    it("compares later records of one entity against the earlier staged one", () => {
        const r = acceptRecords(
            [ent("Participant", "7", 50), ent("Participant", "7", 40)],
            new Map()
        );
        expect(r.accepted.map((e) => e.at)).toEqual([50]);
        expect(r.skipped).toBe(1);
    });
    it("keys an EventConfig by its SK, not its classKey (the orgId)", () => {
        const factory = new EntityFactory({});
        const config = factory.build({
            PK: "EventConfig",
            SK: "kcMO:Test.1",
            orgIz: "kcMO",
            orgId: "Test.1",
            at: 5,
        });
        expect(config.classKey).not.toBe(config.SK); // the trap
        const stored = new Map([[`EventConfig/${config.SK}`, 9]]);
        const r = acceptRecords([config], stored);
        expect(r.accepted).toEqual([]);
        expect(r.skipped).toBe(1);
    });
    it("treats the same key in different tables as different entities", () => {
        const r = acceptRecords(
            [ent("RacePhase", "1", 5), ent("RaceStanding", "1", 5)],
            new Map([["RacePhase/1", 9]])
        );
        expect(r.accepted.map((e) => e.classType)).toEqual(["RaceStanding"]);
    });
});

function sequencer(overrides = {}) {
    const applied = [];
    const fetchEnvelopes = vi.fn(async () => []);
    const onError = vi.fn();
    const s = createDistSequencer({
        applyEnvelope: async (e) => {
            applied.push(e.sequence);
        },
        fetchEnvelopes,
        onError,
        ...overrides,
    });
    return { s, applied, fetchEnvelopes, onError };
}

describe("createDistSequencer", () => {
    it("buffers messages until the initial load completes", async () => {
        const { s, applied } = sequencer();
        await s.ingest(env(3));
        await s.ingest(env(2));
        expect(applied).toEqual([]);
        expect(s.bufferedHead()).toBe(3);
        await s.completeInitialLoad([env(1)]);
        expect(applied).toEqual([1, 2, 3]);
        expect(s.lastSequence).toBe(3);
        expect(s.ready).toBe(true);
    });

    it("ignores messages that are not distribution messages", async () => {
        const { s, applied } = sequencer();
        await s.completeInitialLoad([]);
        await s.ingest({ PK: "o:RP", SK: "1" });
        expect(applied).toEqual([]);
    });

    it("applies the next sequence and ignores one already applied", async () => {
        const { s, applied, fetchEnvelopes } = sequencer();
        await s.completeInitialLoad([env(1)]);
        await s.ingest(env(2));
        await s.ingest(env(2));
        await s.ingest(env(1));
        expect(applied).toEqual([1, 2]);
        expect(fetchEnvelopes).not.toHaveBeenCalled();
    });

    it("fills a gap by fetching the missing range, then applies the live envelope", async () => {
        const { s, applied, fetchEnvelopes } = sequencer({
            fetchEnvelopes: vi.fn(async () => [env(3), env(2), env(4)]),
        });
        await s.completeInitialLoad([env(1)]);
        await s.ingest(env(4));
        expect(applied).toEqual([1, 2, 3, 4]);
        expect(s.lastSequence).toBe(4);
        void fetchEnvelopes;
    });

    it("asks for exactly lastSequence+1 through the live sequence", async () => {
        const fetchEnvelopes = vi.fn(async () => []);
        const { s } = sequencer({ fetchEnvelopes });
        await s.completeInitialLoad([env(1), env(2)]);
        await s.ingest(env(6));
        expect(fetchEnvelopes).toHaveBeenCalledWith(3, 6);
    });

    it("applies the live envelope itself when the fetch returns only the gap", async () => {
        const { s, applied } = sequencer({
            fetchEnvelopes: vi.fn(async () => [env(2)]),
        });
        await s.completeInitialLoad([env(1)]);
        await s.ingest(env(3));
        expect(applied).toEqual([1, 2, 3]);
    });

    it("replays for a fetch notice even when it is the next sequence", async () => {
        const fetchEnvelopes = vi.fn(async () => [env(2)]);
        const { s, applied } = sequencer({ fetchEnvelopes });
        await s.completeInitialLoad([env(1)]);
        await s.ingest(notice(2));
        expect(fetchEnvelopes).toHaveBeenCalledWith(2, 2);
        expect(applied).toEqual([1, 2]);
    });

    it("does not advance past a sequence that stays missing", async () => {
        const { s, applied } = sequencer({
            fetchEnvelopes: vi.fn(async () => [env(4)]),
        });
        await s.completeInitialLoad([env(1)]);
        await s.ingest(env(4));
        expect(applied).toEqual([1]);
        expect(s.lastSequence).toBe(1);
    });

    it("does not advance when applying fails, and retries on the next message", async () => {
        let fail = true;
        const applied = [];
        const onError = vi.fn();
        const s = createDistSequencer({
            applyEnvelope: async (e) => {
                if (e.sequence === 2 && fail) throw new Error("dexie");
                applied.push(e.sequence);
            },
            fetchEnvelopes: async () => [env(2)],
            onError,
        });
        await s.completeInitialLoad([env(1)]);
        await s.ingest(env(2));
        expect(s.lastSequence).toBe(1);
        expect(onError).toHaveBeenCalledTimes(1);
        fail = false;
        await s.ingest(env(3));
        expect(applied).toEqual([1, 2, 3]);
    });

    it("keeps working after a fetch failure", async () => {
        let n = 0;
        const { s, applied, onError } = sequencer({
            fetchEnvelopes: vi.fn(async () => {
                if (n++ === 0) throw new Error("network");
                return [env(2)];
            }),
        });
        await s.completeInitialLoad([env(1)]);
        await s.ingest(env(3));
        expect(onError).toHaveBeenCalledTimes(1);
        await s.ingest(env(3));
        expect(applied).toEqual([1, 2, 3]);
    });

    it("applies concurrent ingests one at a time, in sequence order", async () => {
        const events = [];
        const s = createDistSequencer({
            applyEnvelope: async (e) => {
                events.push("start" + e.sequence);
                await new Promise((r) => setTimeout(r, 5));
                events.push("end" + e.sequence);
            },
            fetchEnvelopes: async () => [],
        });
        await s.completeInitialLoad([]);
        await Promise.all([s.ingest(env(1)), s.ingest(env(2))]);
        expect(events).toEqual(["start1", "end1", "start2", "end2"]);
    });

    it("an initial load that stops at a gap leaves the rest to gap fill", async () => {
        const { s, applied } = sequencer();
        await s.completeInitialLoad([env(1), env(3)]);
        expect(applied).toEqual([1]);
    });

    it("is active only once an envelope has been applied", async () => {
        const { s } = sequencer();
        expect(s.active).toBe(false);
        // A legacy event (or an empty v2 event) is ready but not active, so a
        // reconnect still reloads it over HTTP.
        await s.completeInitialLoad([]);
        expect(s.ready).toBe(true);
        expect(s.active).toBe(false);
        await s.ingest(env(1));
        expect(s.active).toBe(true);
        s.reset();
        expect(s.active).toBe(false);
    });

    it("reset forgets position and buffer", async () => {
        const { s, applied } = sequencer();
        await s.completeInitialLoad([env(1)]);
        s.reset();
        expect(s.lastSequence).toBe(0);
        expect(s.ready).toBe(false);
        await s.ingest(env(5));
        expect(s.bufferedHead()).toBe(5);
        expect(applied).toEqual([1]);
    });
});

// A fake getDist: `committed` envelopes 1..N, pageSize 4.
function fakeServer(committed, { pageSize = 4, sizeLimit = Infinity } = {}) {
    const calls = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const getPage = async (params) => {
        calls.push(params);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
        const from = params.pageIndex * pageSize + 1;
        const to = (params.pageIndex + 1) * pageSize;
        const all = [];
        for (let s = from; s <= Math.min(to, committed); s++) all.push(env(s));
        const start = params.continuationToken
            ? Number(params.continuationToken)
            : 0;
        const slice = all.slice(start, start + sizeLimit);
        const more = start + sizeLimit < all.length;
        return {
            pageIndex: params.pageIndex,
            pageSize,
            fromSequence: from,
            toSequence: to,
            envelopes: slice,
            continuationToken: more ? String(start + sizeLimit) : null,
        };
    };
    return { getPage, calls, maxInFlight: () => maxInFlight };
}
const sequences = (r) => r.envelopes.map((e) => e.sequence);

describe("createDistPageLoader.loadHistory", () => {
    it("loads pages up to a known head in parallel, with throughSequence on the last page", async () => {
        const server = fakeServer(10);
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const r = await loader.loadHistory(() => 10);
        expect(sequences(r)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        expect(r.head).toBe(10);
        const withThrough = server.calls.filter((c) => c.throughSequence);
        // Earlier pages are known complete, so they pass their last sequence.
        expect(withThrough).toEqual([
            { pageIndex: 1, pageSize: 4, throughSequence: 8 },
            { pageIndex: 2, pageSize: 4, throughSequence: 10 },
        ]);
    });

    it("probes pages in order until one is short when no head is known", async () => {
        const server = fakeServer(9);
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const r = await loader.loadHistory();
        expect(sequences(r)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
        expect(server.calls.map((c) => c.pageIndex)).toEqual([0, 1, 2]);
    });

    it("stops probing after a full page followed by an empty one", async () => {
        const server = fakeServer(8);
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const r = await loader.loadHistory();
        expect(r.head).toBe(8);
        expect(server.calls.map((c) => c.pageIndex)).toEqual([0, 1, 2]);
    });

    it("reports an empty event as head 0", async () => {
        const server = fakeServer(0);
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const r = await loader.loadHistory();
        expect(r).toMatchObject({ head: 0, supported: true });
        expect(r.envelopes).toEqual([]);
    });

    it("refetches a stale page 0 with throughSequence when the head is newer", async () => {
        let stale = true;
        const calls = [];
        const getPage = async (params) => {
            calls.push(params);
            const upTo = stale && !params.throughSequence ? 1 : 3;
            const envelopes = [];
            for (let s = 1; s <= upTo; s++) envelopes.push(env(s));
            return { envelopes, continuationToken: null };
        };
        const loader = createDistPageLoader({ getPage, pageSize: 4 });
        const r = await loader.loadHistory(() => 3);
        expect(sequences(r)).toEqual([1, 2, 3]);
        expect(calls[1]).toMatchObject({ pageIndex: 0, throughSequence: 3 });
        void stale;
    });

    it("follows continuation tokens within a page", async () => {
        const server = fakeServer(4, { sizeLimit: 2 });
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const r = await loader.loadHistory();
        expect(sequences(r)).toEqual([1, 2, 3, 4]);
        expect(server.calls.filter((c) => c.continuationToken)).toHaveLength(1);
    });

    it("bounds how many pages are requested at once", async () => {
        const server = fakeServer(40);
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
            concurrency: 3,
        });
        const r = await loader.loadHistory(() => 40);
        expect(r.head).toBe(40);
        expect(server.maxInFlight()).toBeLessThanOrEqual(3);
    });

    it("treats a response that is not a getDist page as unsupported", async () => {
        const loader = createDistPageLoader({
            getPage: async () => ({ status: "unhandled", error: "Unhandled" }),
            pageSize: 4,
        });
        const r = await loader.loadHistory();
        expect(r).toMatchObject({ supported: false, head: 0 });
    });

    it("passes an archived marker through", async () => {
        const loader = createDistPageLoader({
            getPage: async () => ({
                envelopes: [],
                archived: true,
                continuationToken: null,
            }),
            pageSize: 4,
        });
        const r = await loader.loadHistory();
        expect(r.archived).toBe(true);
    });

    it("propagates a request failure", async () => {
        const loader = createDistPageLoader({
            getPage: async () => {
                throw new Error("500");
            },
            pageSize: 4,
        });
        await expect(loader.loadHistory()).rejects.toThrow("500");
    });
});

// A getDist whose answer for a page is a stale cached copy (the first `stale`
// envelopes only) unless the request names a throughSequence that reaches past
// what the stale copy holds, which is a different cache key.
function cachedServer(committed, staleByPage, pageSize = 4) {
    const calls = [];
    const getPage = async (params) => {
        calls.push(params);
        const from = params.pageIndex * pageSize + 1;
        const to = (params.pageIndex + 1) * pageSize;
        const staleCount = staleByPage[params.pageIndex];
        const staleTo = staleCount === undefined ? to : from + staleCount - 1;
        const reaches =
            params.throughSequence && params.throughSequence > staleTo;
        const upTo = Math.min(to, committed, reaches ? to : staleTo);
        const envelopes = [];
        for (let s = from; s <= upTo; s++) envelopes.push(env(s));
        return { envelopes, continuationToken: null };
    };
    return { getPage, calls };
}

describe("cached earlier tail pages", () => {
    it("initial load refreshes an earlier page that is cached incomplete", async () => {
        // page 0 cached holding only 1..2; the retained head is 6
        const server = cachedServer(6, { 0: 2 });
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const r = await loader.loadHistory(() => 6);
        expect(sequences(r)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it("a middle page is requested complete when the head is known", async () => {
        const server = cachedServer(10, { 1: 1 });
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const r = await loader.loadHistory(() => 10);
        expect(sequences(r)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    it("gap fill refreshes an earlier cached-incomplete page", async () => {
        const server = cachedServer(6, { 0: 2 });
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const s = createDistSequencer({
            applyEnvelope: async () => {},
            fetchEnvelopes: (from, through) =>
                loader.fetchEnvelopes(from, through),
        });
        await s.completeInitialLoad([env(1), env(2)]);
        await s.ingest(env(6));
        expect(s.lastSequence).toBe(6);
    });
});

describe("createDistPageLoader.fetchEnvelopes", () => {
    it("fetches the covering pages with throughSequence on the last", async () => {
        const server = fakeServer(12);
        const loader = createDistPageLoader({
            getPage: server.getPage,
            pageSize: 4,
        });
        const got = await loader.fetchEnvelopes(3, 10);
        expect(got.map((e) => e.sequence)).toEqual([
            3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
        ]);
        expect(
            server.calls
                .filter((c) => c.throughSequence)
                .map((c) => [c.pageIndex, c.throughSequence])
                .sort()
        ).toEqual([
            [0, 4],
            [1, 8],
            [2, 10],
        ]);
        expect(server.calls.map((c) => c.pageIndex).sort()).toEqual([0, 1, 2]);
    });

    it("reports an archived event through onArchived", async () => {
        const onArchived = vi.fn();
        const loader = createDistPageLoader({
            getPage: async () => ({ envelopes: [], archived: true }),
            pageSize: 4,
            onArchived,
        });
        expect(await loader.fetchEnvelopes(5, 6)).toEqual([]);
        expect(onArchived).toHaveBeenCalledTimes(1);
    });

    it("does not call onArchived for a live event", async () => {
        const onArchived = vi.fn();
        const loader = createDistPageLoader({
            getPage: fakeServer(8).getPage,
            pageSize: 4,
            onArchived,
        });
        await loader.fetchEnvelopes(1, 8);
        expect(onArchived).not.toHaveBeenCalled();
    });
});

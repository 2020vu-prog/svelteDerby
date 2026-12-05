const {
    parseDistPageRequest,
    auditContinuationToken,
    encodeContinuationToken,
    buildDistPageBody,
    isImmutableDistPage,
    distCacheControl,
    IMMUTABLE_MAX_AGE_SECONDS,
    TAIL_MAX_AGE_SECONDS,
    ARCHIVED_MAX_AGE_SECONDS,
} = require("../modules/lambdaDerby/src/distPage.js");
const {
    DIST_PAGE_SIZES,
    distPageRange,
    distPageIndexOf,
} = require("../modules/lambdaDerby/src/shared/distPageConfig.js");
const permissionLits = require("../modules/lambdaDerby/src/shared/PermissionLookup.js");

const PAGE_SIZE = DIST_PAGE_SIZES[0];
const base = (extra = {}) => ({
    orgId: "Test.1",
    orgIz: "kcMO",
    pageIndex: "3",
    pageSize: String(PAGE_SIZE),
    ...extra,
});
const keyFor = (sequence, orgId = "Test.1") => ({
    DP: { S: `v2#${orgId}` },
    DS: { N: String(sequence) },
});
const item = (sequence) => ({
    DS: sequence,
    committedMicros: 1000 + sequence,
    sourceEventIds: ["e" + sequence],
    records: [{ PK: "Test.1:RP", SK: "1" }],
});

describe("page geometry", () => {
    test("page range is pageSize consecutive sequences", () => {
        expect(distPageRange(0, 32)).toEqual({
            fromSequence: 1,
            toSequence: 32,
        });
        expect(distPageRange(3, 32)).toEqual({
            fromSequence: 97,
            toSequence: 128,
        });
    });
    test("page index of a sequence", () => {
        expect(distPageIndexOf(1, 32)).toBe(0);
        expect(distPageIndexOf(32, 32)).toBe(0);
        expect(distPageIndexOf(33, 32)).toBe(1);
    });
});

describe("parseDistPageRequest", () => {
    test("accepts a minimal request and computes the range", () => {
        const r = parseDistPageRequest(base());
        expect(r.ok).toBe(true);
        expect(r.request).toMatchObject({
            orgId: "Test.1",
            pageIndex: 3,
            pageSize: PAGE_SIZE,
            fromSequence: 3 * PAGE_SIZE + 1,
            toSequence: 4 * PAGE_SIZE,
            throughSequence: null,
            startKey: null,
        });
    });

    test.each([
        ["no query", undefined],
        ["missing orgId", base({ orgId: undefined })],
        ["empty orgId", base({ orgId: "" })],
        ["missing pageIndex", base({ pageIndex: undefined })],
        ["non-integer pageIndex", base({ pageIndex: "1.5" })],
        ["negative pageIndex", base({ pageIndex: "-1" })],
        ["huge pageIndex", base({ pageIndex: "99999999999" })],
        ["missing pageSize", base({ pageSize: undefined })],
        ["pageSize not on the allowlist", base({ pageSize: "33" })],
        ["non-numeric pageSize", base({ pageSize: "abc" })],
        ["non-numeric throughSequence", base({ throughSequence: "x" })],
        ["throughSequence below the page", base({ throughSequence: "96" })],
        ["throughSequence above the page", base({ throughSequence: "129" })],
        ["empty throughSequence", base({ throughSequence: "" })],
    ])("400 for %s", (_name, qsp) => {
        expect(parseDistPageRequest(qsp).ok).toBe(false);
    });

    test("accepts throughSequence inside the page", () => {
        const r = parseDistPageRequest(base({ throughSequence: "100" }));
        expect(r.ok).toBe(true);
        expect(r.request.throughSequence).toBe(100);
    });

    test("accepts a token and returns the decoded key unchanged", () => {
        const key = keyFor(100);
        const r = parseDistPageRequest(
            base({ continuationToken: encodeContinuationToken(key) })
        );
        expect(r.ok).toBe(true);
        expect(r.request.startKey).toEqual(key);
    });
});

describe("continuation token audit", () => {
    const from = 97;
    const to = 128;
    const audit = (key, orgId = "Test.1") =>
        auditContinuationToken(encodeContinuationToken(key), orgId, from, to)
            .ok;
    const raw = (text) => Buffer.from(text, "utf8").toString("base64url");

    test("accepts a key for this event inside the page", () => {
        expect(audit(keyFor(97))).toBe(true);
        expect(audit(keyFor(128))).toBe(true);
    });
    test.each([
        ["another event", keyFor(100, "Test.2")],
        ["legacy partition", { DP: { S: "Test.1" }, DS: { N: "100" } }],
        ["sequence below the page", keyFor(96)],
        ["sequence above the page", keyFor(129)],
        ["extra attribute", { ...keyFor(100), PK: { S: "x" } }],
        ["missing DS", { DP: { S: "v2#Test.1" } }],
        ["wrong DP type", { DP: { N: "1" }, DS: { N: "100" } }],
        [
            "DS with extra type key",
            { DP: { S: "v2#Test.1" }, DS: { N: "100", S: "x" } },
        ],
        ["non-numeric DS", { DP: { S: "v2#Test.1" }, DS: { N: "1e2" } }],
        ["array", [1, 2]],
        ["null", null],
    ])("rejects %s", (_name, key) => {
        expect(audit(key)).toBe(false);
    });
    test("rejects undecodable, non-JSON and oversized tokens", () => {
        expect(auditContinuationToken("%%%", "Test.1", from, to).ok).toBe(
            false
        );
        expect(
            auditContinuationToken(raw("not json"), "Test.1", from, to).ok
        ).toBe(false);
        expect(
            auditContinuationToken("a".repeat(513), "Test.1", from, to).ok
        ).toBe(false);
        expect(auditContinuationToken("", "Test.1", from, to).ok).toBe(false);
    });
});

describe("response body and cache classification", () => {
    const request = parseDistPageRequest(base()).request; // 97..128
    const items = (from, to) => {
        const out = [];
        for (let s = from; s <= to; s++) out.push(item(s));
        return out;
    };

    test("shapes envelopes and echoes page and range", () => {
        const body = buildDistPageBody(request, [item(97)], undefined);
        expect(body).toMatchObject({
            pageIndex: 3,
            pageSize: PAGE_SIZE,
            fromSequence: 97,
            toSequence: 128,
            continuationToken: null,
        });
        expect(body.envelopes[0]).toEqual({
            format: "derby-distribution-v2",
            orgId: "Test.1",
            sequence: 97,
            committedMicros: 1097,
            sourceEventIds: ["e97"],
            records: [{ PK: "Test.1:RP", SK: "1" }],
        });
    });

    test("a complete page is immutable", () => {
        const body = buildDistPageBody(request, items(97, 128), undefined);
        expect(isImmutableDistPage(body)).toBe(true);
        expect(distCacheControl(body)).toBe(
            `public, max-age=${IMMUTABLE_MAX_AGE_SECONDS}, immutable`
        );
    });
    test("a response cut at the size limit with a token is immutable", () => {
        const body = buildDistPageBody(request, items(97, 110), keyFor(110));
        expect(typeof body.continuationToken).toBe("string");
        expect(distCacheControl(body)).toContain("immutable");
    });
    test("a short page with no token is the tail and gets a short max-age", () => {
        const body = buildDistPageBody(request, items(97, 100), undefined);
        expect(isImmutableDistPage(body)).toBe(false);
        expect(distCacheControl(body)).toBe(
            `public, max-age=${TAIL_MAX_AGE_SECONDS}`
        );
    });
    test("an empty page is the tail", () => {
        const body = buildDistPageBody(request, [], undefined);
        expect(isImmutableDistPage(body)).toBe(false);
    });
    test("an archived, empty page gets the archived max-age", () => {
        const body = buildDistPageBody(request, [], undefined);
        expect(distCacheControl(body, { archivedExpired: true })).toBe(
            `public, max-age=${ARCHIVED_MAX_AGE_SECONDS}`
        );
    });
    test("no cache control is no-store", () => {
        const bodies = [
            buildDistPageBody(request, items(97, 128), undefined),
            buildDistPageBody(request, [], undefined),
        ];
        for (const b of bodies) {
            expect(distCacheControl(b)).not.toMatch(/no-store/);
        }
    });
    test("the token round-trips through the audit", () => {
        const body = buildDistPageBody(request, items(97, 110), keyFor(110));
        expect(
            auditContinuationToken(body.continuationToken, "Test.1", 97, 128).ok
        ).toBe(true);
    });
});

describe("getDist permission", () => {
    test("is open to anyone, like getRaceHistory", () => {
        expect(permissionLits.hasServerRoutePath("kcMO", [], "/getDist")).toBe(
            true
        );
    });
});

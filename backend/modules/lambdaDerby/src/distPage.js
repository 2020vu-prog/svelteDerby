"use strict";

/**
 * Request validation, continuation-token audit, response shaping and cache
 * classification for the `getDist` route. No AWS dependencies, so it is unit
 * testable. See docs/TODO/DynamoMainBatchedDistributionProposal.md ("Page and
 * replay route").
 */
const {
    DIST_PAGE_SIZES,
    distPageRange,
} = require("./shared/distPageConfig.js");

const ENVELOPE_FORMAT = "derby-distribution-v2";
const PARTITION_PREFIX = "v2#";

// Tunable (see "Page size and cache durations" in Known risks).
const IMMUTABLE_MAX_AGE_SECONDS = 30 * 24 * 3600;
const TAIL_MAX_AGE_SECONDS = 3;
const ARCHIVED_MAX_AGE_SECONDS = 60;

const MAX_PAGE_INDEX = 10000000;
const MAX_TOKEN_LENGTH = 512;
const DIGITS = /^\d+$/;

const fail = (error) => ({ ok: false, error });

function distPartition(orgId) {
    return PARTITION_PREFIX + orgId;
}

/** Encode a DynamoDB LastEvaluatedKey for use in a URL. */
function encodeContinuationToken(lastEvaluatedKey) {
    return Buffer.from(JSON.stringify(lastEvaluatedKey), "utf8").toString(
        "base64url"
    );
}

/**
 * Decode and audit a continuation token. The decoded key is returned as is,
 * to be used unchanged as ExclusiveStartKey; it is not rebuilt.
 */
function auditContinuationToken(token, orgId, fromSequence, toSequence) {
    if (
        typeof token !== "string" ||
        token.length === 0 ||
        token.length > MAX_TOKEN_LENGTH ||
        !/^[A-Za-z0-9_-]+$/.test(token)
    ) {
        return fail("invalid continuationToken");
    }
    let key;
    try {
        key = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    } catch (err) {
        return fail("invalid continuationToken");
    }
    if (!key || typeof key !== "object" || Array.isArray(key)) {
        return fail("invalid continuationToken");
    }
    const names = Object.keys(key).sort();
    if (names.length !== 2 || names[0] !== "DP" || names[1] !== "DS") {
        return fail("invalid continuationToken");
    }
    const dp = key.DP;
    const ds = key.DS;
    if (
        !dp ||
        typeof dp !== "object" ||
        Object.keys(dp).join() !== "S" ||
        dp.S !== distPartition(orgId)
    ) {
        return fail("invalid continuationToken");
    }
    if (
        !ds ||
        typeof ds !== "object" ||
        Object.keys(ds).join() !== "N" ||
        typeof ds.N !== "string" ||
        !DIGITS.test(ds.N)
    ) {
        return fail("invalid continuationToken");
    }
    const sequence = Number(ds.N);
    if (
        !Number.isSafeInteger(sequence) ||
        sequence < fromSequence ||
        sequence > toSequence
    ) {
        return fail("invalid continuationToken");
    }
    return { ok: true, key };
}

/**
 * Validate the query string. Anything that cannot name one page is rejected,
 * so every accepted request maps to a single cacheable URL.
 */
function parseDistPageRequest(qsp) {
    const q = qsp || {};
    const orgId = q.orgId;
    if (typeof orgId !== "string" || orgId.length === 0) {
        return fail("missing orgId");
    }
    if (typeof q.pageIndex !== "string" || !DIGITS.test(q.pageIndex)) {
        return fail("invalid pageIndex");
    }
    const pageIndex = Number(q.pageIndex);
    if (!Number.isSafeInteger(pageIndex) || pageIndex > MAX_PAGE_INDEX) {
        return fail("invalid pageIndex");
    }
    if (typeof q.pageSize !== "string" || !DIGITS.test(q.pageSize)) {
        return fail("invalid pageSize");
    }
    const pageSize = Number(q.pageSize);
    if (!DIST_PAGE_SIZES.includes(pageSize)) {
        return fail("invalid pageSize");
    }
    const { fromSequence, toSequence } = distPageRange(pageIndex, pageSize);

    let throughSequence = null;
    if (q.throughSequence !== undefined) {
        if (
            typeof q.throughSequence !== "string" ||
            !DIGITS.test(q.throughSequence)
        ) {
            return fail("invalid throughSequence");
        }
        throughSequence = Number(q.throughSequence);
        if (throughSequence < fromSequence || throughSequence > toSequence) {
            return fail("invalid throughSequence");
        }
    }

    let startKey = null;
    if (q.continuationToken !== undefined) {
        const audit = auditContinuationToken(
            q.continuationToken,
            orgId,
            fromSequence,
            toSequence
        );
        if (!audit.ok) return audit;
        startKey = audit.key;
    }

    return {
        ok: true,
        request: {
            orgId,
            pageIndex,
            pageSize,
            fromSequence,
            toSequence,
            throughSequence,
            startKey,
        },
    };
}

/** Shape one stored item as the envelope clients receive. */
function toEnvelope(orgId, item) {
    return {
        format: ENVELOPE_FORMAT,
        orgId,
        sequence: Number(item.DS),
        committedMicros: item.committedMicros,
        sourceEventIds: item.sourceEventIds,
        records: item.records,
    };
}

/**
 * Build the response body for one Query page.
 *
 * @param request the parsed request
 * @param items unmarshalled items, in sequence order
 * @param lastEvaluatedKey the Query's LastEvaluatedKey, or undefined
 */
function buildDistPageBody(request, items, lastEvaluatedKey) {
    return {
        pageIndex: request.pageIndex,
        pageSize: request.pageSize,
        fromSequence: request.fromSequence,
        toSequence: request.toSequence,
        envelopes: items.map((item) => toEnvelope(request.orgId, item)),
        continuationToken: lastEvaluatedKey
            ? encodeContinuationToken(lastEvaluatedKey)
            : null,
    };
}

/**
 * A response is immutable when it ends at the page's last sequence, or at the
 * size limit with a continuation token. A response that ends because no more
 * envelopes exist yet (the tail) is not.
 */
function isImmutableDistPage(body) {
    if (body.continuationToken) return true;
    const last = body.envelopes[body.envelopes.length - 1];
    return Boolean(last) && last.sequence === body.toSequence;
}

/**
 * True when envelopes the request should have returned are gone: nothing came
 * back, or the sequences do not run on from where the Query started. Sequences
 * are contiguous as written, so for an archived event a hole means expiry.
 */
function hasExpiredEnvelopes(request, envelopes) {
    if (envelopes.length === 0) return true;
    const first = request.startKey
        ? Number(request.startKey.DS.N) + 1
        : request.fromSequence;
    return envelopes.some((envelope, i) => envelope.sequence !== first + i);
}

function distCacheControl(body, { archivedExpired = false } = {}) {
    if (archivedExpired) return `public, max-age=${ARCHIVED_MAX_AGE_SECONDS}`;
    if (isImmutableDistPage(body)) {
        return `public, max-age=${IMMUTABLE_MAX_AGE_SECONDS}, immutable`;
    }
    return `public, max-age=${TAIL_MAX_AGE_SECONDS}`;
}

module.exports = {
    ENVELOPE_FORMAT,
    IMMUTABLE_MAX_AGE_SECONDS,
    TAIL_MAX_AGE_SECONDS,
    ARCHIVED_MAX_AGE_SECONDS,
    distPartition,
    encodeContinuationToken,
    auditContinuationToken,
    parseDistPageRequest,
    toEnvelope,
    buildDistPageBody,
    isImmutableDistPage,
    hasExpiredEnvelopes,
    distCacheControl,
};

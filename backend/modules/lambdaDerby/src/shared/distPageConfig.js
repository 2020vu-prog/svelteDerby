"use strict";

/**
 * Page geometry for the `getDist` route, shared by the backend and the
 * frontend so both compute the same page boundaries.
 *
 * A page holds `pageSize` consecutive envelopes. Page `pageIndex` (zero-based)
 * covers sequences `pageIndex*pageSize+1 .. (pageIndex+1)*pageSize`.
 *
 * The server answers only the sizes listed in DIST_PAGE_SIZES. To tune the
 * size, add the new value here, ship a client that sends it, and remove the
 * old value only after the minimum client version excludes clients that still
 * send it.
 */
const DIST_PAGE_SIZES = [32];

/** The size this client build requests. Must be in DIST_PAGE_SIZES. */
const CLIENT_DIST_PAGE_SIZE = 32;

/** First and last sequence of a page. */
function distPageRange(pageIndex, pageSize) {
    return {
        fromSequence: pageIndex * pageSize + 1,
        toSequence: (pageIndex + 1) * pageSize,
    };
}

/** Zero-based index of the page that holds `sequence` (a positive integer). */
function distPageIndexOf(sequence, pageSize) {
    return Math.floor((sequence - 1) / pageSize);
}

module.exports = {
    DIST_PAGE_SIZES,
    CLIENT_DIST_PAGE_SIZE,
    distPageRange,
    distPageIndexOf,
};

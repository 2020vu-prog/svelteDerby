"use strict";

const {
    CLIENT_DIST_PAGE_SIZE,
} = require("../modules/lambdaDerby/src/shared/distPageConfig.js");

/**
 * All of an event's distributed records, newest first, read through `getDist`
 * pages.
 *
 * @param {function(object): Promise<object>} getDistPage Calls `getDist` with
 * the given query parameters and returns the response body.
 */
async function fetchDistRecords(getDistPage, { orgId, orgIz }) {
    const records = [];
    let continuationToken;
    for (let pageIndex = 0; ;) {
        const body = await getDistPage({
            orgId,
            orgIz,
            pageIndex,
            pageSize: CLIENT_DIST_PAGE_SIZE,
            ...(continuationToken ? { continuationToken } : {}),
        });
        if (!Array.isArray(body?.envelopes)) {
            throw new Error(`getDist failed: ${JSON.stringify(body)}`);
        }
        for (const envelope of body.envelopes) {
            records.push(...(envelope.records ?? []));
        }
        continuationToken = body.continuationToken;
        if (continuationToken) continue;
        if (body.envelopes.length < CLIENT_DIST_PAGE_SIZE) break;
        pageIndex++;
    }
    return records.reverse();
}

module.exports = { fetchDistRecords };

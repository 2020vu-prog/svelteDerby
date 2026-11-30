"use strict";
const log = require("loglevel");
const RoutePermission = require("./shared/RoutePermission.js");
const {
    parseDistPageRequest,
    buildDistPageBody,
    distCacheControl,
} = require("./distPage.js");

/**
 * The `getDist` route: sequence-aligned pages of v2 distribution envelopes.
 * See docs/TODO/DynamoMainBatchedDistributionProposal.md ("Page and replay
 * route").
 */
class DistPageService {
    constructor(ddbUtils) {
        this.ddbUtils = ddbUtils;
    }

    registerRoutes(router, { buildResponse }) {
        router.register("/getDist", {
            permission: RoutePermission.ANONYMOUS,
            allowFrozen: true,
            handler: async (event, context) => {
                const { body, cacheControl } = await this.getPage(
                    event.queryStringParameters,
                    context
                );
                return buildResponse(body, cacheControl);
            },
        });
        return router;
    }

    /**
     * @returns {{body: object, cacheControl: (string|undefined)}} A response
     * body, with `statusCode` set on an error body, and its Cache-Control.
     */
    async getPage(queryStringParameters, context) {
        const parsed = parseDistPageRequest(queryStringParameters);
        if (!parsed.ok) {
            return { body: { statusCode: 400, error: parsed.error } };
        }
        const { request } = parsed;
        let page;
        try {
            page = await this.ddbUtils.ddbQueryDistPage(request);
        } catch (err) {
            log.error("getDist query failed", err);
            return { body: { statusCode: 500, error: "Query Dist Failed" } };
        }
        const body = buildDistPageBody(
            request,
            page.items,
            page.lastEvaluatedKey
        );
        // An archived event whose envelopes have expired loads from
        // archive.json instead.
        const archivedEmpty =
            body.envelopes.length === 0 &&
            Boolean(context && context.config && context.config.archived);
        if (archivedEmpty) {
            body.archived = true;
        }
        return {
            body,
            cacheControl: distCacheControl(body, { archivedEmpty }),
        };
    }
}

module.exports = DistPageService;

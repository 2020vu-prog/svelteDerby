const DistPageService = require("../modules/lambdaDerby/src/DistPageService.js");
const ApiRouter = require("../modules/lambdaDerby/src/ApiRouter.js");
const RoutePermission = require("../modules/lambdaDerby/src/shared/RoutePermission.js");

const qsp = (extra = {}) => ({
    orgId: "Test.1",
    orgIz: "kcMO",
    pageIndex: "0",
    pageSize: "32",
    ...extra,
});
const item = (sequence) => ({
    DS: sequence,
    committedMicros: sequence,
    sourceEventIds: [],
    records: [],
});
const items = (from, to) => {
    const out = [];
    for (let s = from; s <= to; s++) out.push(item(s));
    return out;
};
function build(queryResult) {
    const ddbUtils = {
        ddbQueryDistPage: jest.fn(async () => queryResult),
    };
    return { ddbUtils, service: new DistPageService(ddbUtils) };
}

describe("DistPageService.getPage", () => {
    test("400 for an invalid request, without querying", async () => {
        const { ddbUtils, service } = build({ items: [] });
        const r = await service.getPage(qsp({ pageSize: "7" }));
        expect(r.body.statusCode).toBe(400);
        expect(r.cacheControl).toBeUndefined();
        expect(ddbUtils.ddbQueryDistPage).not.toHaveBeenCalled();
    });

    test("passes the parsed request to the query", async () => {
        const { ddbUtils, service } = build({ items: [] });
        await service.getPage(qsp({ pageIndex: "2", throughSequence: "70" }));
        expect(ddbUtils.ddbQueryDistPage).toHaveBeenCalledWith(
            expect.objectContaining({
                orgId: "Test.1",
                fromSequence: 65,
                toSequence: 96,
                throughSequence: 70,
            })
        );
    });

    test("a complete page is immutable", async () => {
        const { service } = build({ items: items(1, 32) });
        const r = await service.getPage(qsp());
        expect(r.body.envelopes).toHaveLength(32);
        expect(r.cacheControl).toContain("immutable");
    });

    test("the tail page gets a short max-age", async () => {
        const { service } = build({ items: items(1, 3) });
        const r = await service.getPage(qsp());
        expect(r.cacheControl).toMatch(/^public, max-age=\d$/);
    });

    test("a response cut at the size limit carries a token and is immutable", async () => {
        const { service } = build({
            items: items(1, 10),
            lastEvaluatedKey: { DP: { S: "v2#Test.1" }, DS: { N: "10" } },
        });
        const r = await service.getPage(qsp());
        expect(typeof r.body.continuationToken).toBe("string");
        expect(r.cacheControl).toContain("immutable");
    });

    test("an archived event with no envelopes reports archived", async () => {
        const { service } = build({ items: [] });
        const r = await service.getPage(qsp(), {
            config: { archived: "true" },
        });
        expect(r.body.archived).toBe(true);
        expect(r.cacheControl).toMatch(/max-age=60$/);
    });

    const archived = { config: { archived: "true" } };

    test.each([
        ["only the final envelope survives", [item(25)]],
        ["an envelope inside the page is gone", [item(1), item(3)]],
        ["the survivor ends the page", [item(32)]],
    ])("an archived event reports archived when %s", async (_, found) => {
        const { service } = build({ items: found });
        const r = await service.getPage(qsp(), archived);
        expect(r.body.archived).toBe(true);
        expect(r.cacheControl).toBe("public, max-age=60");
    });

    test("an archived event with all its envelopes is served normally", async () => {
        const { service } = build({ items: items(33, 40) });
        const r = await service.getPage(qsp({ pageIndex: "1" }), archived);
        expect(r.body.archived).toBeUndefined();
    });

    test("a continuation is checked from where the token left off", async () => {
        const { service } = build({ items: items(11, 12) });
        const continuationToken = Buffer.from(
            JSON.stringify({ DP: { S: "v2#Test.1" }, DS: { N: "10" } })
        ).toString("base64url");
        const r = await service.getPage(qsp({ continuationToken }), archived);
        expect(r.body.archived).toBeUndefined();
    });

    test("a gap in a live event is not marked archived", async () => {
        const { service } = build({ items: [item(25)] });
        const r = await service.getPage(qsp(), { config: {} });
        expect(r.body.archived).toBeUndefined();
    });

    test("an empty page of a live event is not marked archived", async () => {
        const { service } = build({ items: [] });
        const r = await service.getPage(qsp(), { config: {} });
        expect(r.body.archived).toBeUndefined();
    });

    test("500 when the query fails", async () => {
        const ddbUtils = {
            ddbQueryDistPage: jest.fn().mockRejectedValue(new Error("boom")),
        };
        const r = await new DistPageService(ddbUtils).getPage(qsp());
        expect(r.body.statusCode).toBe(500);
    });
});

describe("DistPageService.registerRoutes", () => {
    test("registers an anonymous, frozen-allowed /getDist and serves it", async () => {
        const { service } = build({ items: items(1, 32) });
        const buildResponse = (body, cacheControl = "no-cache") => ({
            statusCode: body.statusCode || 200,
            headers: { "Cache-Control": cacheControl },
            body: JSON.stringify(body),
        });
        const router = new ApiRouter({
            pathPrefix: "/app",
            authenticate: async () => ({ email: "Anonymous" }),
            authorize: () => true,
            loadContext: async () => ({
                orgId: "Test.1",
                orgIz: "kcMO",
                defaultTTL: 1,
                config: {},
            }),
            buildResponse,
            isFrozen: () => false,
            log: { debug() {} },
        });
        service.registerRoutes(router, { buildResponse });

        expect(router.list()).toEqual([
            {
                path: "/getDist",
                permission: RoutePermission.ANONYMOUS.toString(),
                public: false,
            },
        ]);
        const response = await router.dispatch({
            path: "/app/getDist",
            queryStringParameters: qsp(),
        });
        expect(response.statusCode).toBe(200);
        expect(response.headers["Cache-Control"]).toContain("immutable");
    });
});

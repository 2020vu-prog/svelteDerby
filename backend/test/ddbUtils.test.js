const DdbUtils = require("../modules/lambdaDerby/src/DdbUtils.js");
const EntityFactory = require("../modules/lambdaDerby/src/shared/EntityFactory.js");
const requestContext = require("../modules/lambdaDerby/src/RequestContext.js");
const {
    marshall,
} = require("../modules/lambdaDerby/src/node_modules/@aws-sdk/util-dynamodb");

function buildDdbUtils() {
    const ddbUtils = new DdbUtils(
        { send: jest.fn() },
        { send: jest.fn() },
        { send: jest.fn() }
    );
    ddbUtils.flushedRequests = [];
    ddbUtils.flushBulkRequests = async (requests) => {
        ddbUtils.flushedRequests.push(...requests);
        return requests.length;
    };
    return ddbUtils;
}

describe("DdbUtils addSingle", () => {
    afterEach(() => {
        requestContext.reset();
    });

    test("uses request-scoped EntityFactory", async () => {
        const requestFactory = new EntityFactory({
            orgId: "requestEvent",
            by: "requestUser",
        });
        const ddbUtils = buildDdbUtils();
        requestContext.setEntityFactory(requestFactory);

        const result = await ddbUtils.addSingle({
            PK: ":RS",
            SK: "standing1",
            cn: ["101", "102"],
        });

        expect(result.status).toBe("ok");
        expect(result.entity.PK).toBe("requestEvent:RS");
        expect(result.entity.by).toBe("requestUser");
        expect(ddbUtils.flushedRequests[0].PutRequest.Item.PK.S).toBe(
            "requestEvent:RS"
        );
        expect(ddbUtils.flushedRequests[0].PutRequest.Item.M).toBeUndefined();
    });

    test("uses scoped EntityFactory override from RequestContext", async () => {
        const overrideFactory = new EntityFactory({
            orgId: "overrideEvent",
            by: "overrideUser",
        });
        const ddbUtils = buildDdbUtils();

        const result = await requestContext.withEntityFactory(
            overrideFactory,
            () =>
                ddbUtils.addSingle({
                    PK: ":RS",
                    SK: "standing1",
                    cn: ["101", "102"],
                })
        );

        expect(result.status).toBe("ok");
        expect(result.entity.PK).toBe("overrideEvent:RS");
        expect(result.entity.by).toBe("overrideUser");
        expect(ddbUtils.flushedRequests[0].PutRequest.Item.PK.S).toBe(
            "overrideEvent:RS"
        );
        expect(ddbUtils.flushedRequests[0].PutRequest.Item.M).toBeUndefined();
    });

    test("keeps overlapping async EntityFactory contexts isolated", async () => {
        const ddbUtils = buildDdbUtils();
        const factoryA = new EntityFactory({
            orgId: "eventA",
            by: "userA",
        });
        const factoryB = new EntityFactory({
            orgId: "eventB",
            by: "userB",
        });

        const writeStanding = (factory, delayMs) =>
            requestContext.withEntityFactory(factory, async () => {
                await new Promise((resolve) => setTimeout(resolve, delayMs));
                return ddbUtils.addSingle({
                    PK: ":RS",
                    SK: "standing1",
                    cn: ["101", "102"],
                });
            });

        const [resultA, resultB] = await Promise.all([
            writeStanding(factoryA, 5),
            writeStanding(factoryB, 0),
        ]);

        expect(resultA.entity.PK).toBe("eventA:RS");
        expect(resultA.entity.by).toBe("userA");
        expect(resultB.entity.PK).toBe("eventB:RS");
        expect(resultB.entity.by).toBe("userB");
    });
});

describe("DdbUtils unmarshalling", () => {
    test("uses shared unmarshalling for array and keyed object results", () => {
        const ddbUtils = buildDdbUtils();
        const data = {
            Items: [
                marshall({
                    PK: "event1:RS",
                    SK: "standing1",
                    cn: ["101", "102"],
                }),
                marshall({
                    PK: "event1:RS",
                    SK: "standing2",
                    cn: ["103", "104"],
                }),
            ],
        };

        const arrayResult = ddbUtils.unmarshallResultsToArray(data);
        const objectResult = ddbUtils.unmarshallResultsToObject(data, "SK");

        expect(arrayResult).toEqual([
            { PK: "event1:RS", SK: "standing1", cn: ["101", "102"] },
            { PK: "event1:RS", SK: "standing2", cn: ["103", "104"] },
        ]);
        expect(objectResult).toEqual({
            standing1: { PK: "event1:RS", SK: "standing1", cn: ["101", "102"] },
            standing2: { PK: "event1:RS", SK: "standing2", cn: ["103", "104"] },
        });
    });
});

describe("DdbUtils event config lookup", () => {
    test("loads and caches event config using explicit organization and event IDs", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.flushEventCache();
        const eventKey = "IL:CHI2:IL:CHI2.2323d";
        const eventConfig = {
            orgIz: "IL:CHI2",
            orgId: "IL:CHI2.2323d",
            name: "Race",
        };
        ddbUtils.ddbQueryEventConfig = jest
            .fn()
            .mockResolvedValue({ [eventKey]: eventConfig });

        expect(
            await ddbUtils.getEventConfigByIds({
                orgIz: eventConfig.orgIz,
                orgId: eventConfig.orgId,
            })
        ).toEqual(eventConfig);
        expect(
            await ddbUtils.getEventConfigByIds({
                orgIz: eventConfig.orgIz,
                orgId: eventConfig.orgId,
            })
        ).toEqual(eventConfig);
        expect(ddbUtils.ddbQueryEventConfig).toHaveBeenCalledTimes(1);
        expect(ddbUtils.ddbQueryEventConfig).toHaveBeenCalledWith(eventKey);
        ddbUtils.flushEventCache();
    });
});

describe("DdbUtils ddbQueryDistPage", () => {
    const {
        marshall: marshallItem,
    } = require("../modules/lambdaDerby/src/node_modules/@aws-sdk/util-dynamodb");
    const request = {
        orgId: "Test.1",
        fromSequence: 97,
        toSequence: 128,
        startKey: null,
    };
    beforeEach(() => {
        process.env.DistDbTable = "DistTable";
    });

    test("issues one consistent, ascending range query on the v2 partition", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddbClient.send.mockResolvedValue({
            Items: [
                marshallItem({
                    DP: "v2#Test.1",
                    DS: 97,
                    committedMicros: 5,
                    records: [{ PK: "Test.1:RP", SK: "1" }],
                }),
            ],
            LastEvaluatedKey: { DP: { S: "v2#Test.1" }, DS: { N: "97" } },
        });

        const page = await ddbUtils.ddbQueryDistPage(request);

        const params = ddbUtils.ddbClient.send.mock.calls[0][0].input;
        expect(params.TableName).toBe("DistTable");
        expect(params.KeyConditionExpression).toBe(
            "DP = :dp and DS BETWEEN :lo and :hi"
        );
        expect(params.ExpressionAttributeValues).toEqual({
            ":dp": { S: "v2#Test.1" },
            ":lo": { N: "97" },
            ":hi": { N: "128" },
        });
        expect(params.ConsistentRead).toBe(true);
        expect(params.ScanIndexForward).toBe(true);
        expect(params.Limit).toBeUndefined();
        expect(params.ExclusiveStartKey).toBeUndefined();
        expect(page.items[0].DS).toBe(97);
        expect(page.lastEvaluatedKey).toEqual({
            DP: { S: "v2#Test.1" },
            DS: { N: "97" },
        });
    });

    test("passes the audited start key through unchanged", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddbClient.send.mockResolvedValue({ Items: [] });
        const startKey = { DP: { S: "v2#Test.1" }, DS: { N: "100" } };

        const page = await ddbUtils.ddbQueryDistPage({ ...request, startKey });

        const params = ddbUtils.ddbClient.send.mock.calls[0][0].input;
        expect(params.ExclusiveStartKey).toBe(startKey);
        expect(page.items).toEqual([]);
        expect(page.lastEvaluatedKey).toBeUndefined();
    });

    test("propagates a DynamoDB error", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddbClient.send.mockRejectedValue(new Error("boom"));
        await expect(ddbUtils.ddbQueryDistPage(request)).rejects.toThrow(
            "boom"
        );
    });
});

describe("DdbUtils open events", () => {
    const now = Math.floor(Date.now() / 1000);
    const page = (items) => ({ Items: items.map((item) => marshall(item)) });
    const orgPage = page([
        { PK: "OrgConfig", SK: "alpha" },
        { PK: "OrgConfig", SK: "beta" },
    ]);

    test("writes an entry that expires when the event freezes", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddbPut = jest.fn();

        await ddbUtils.putOpenEvent({
            orgIz: "alpha",
            orgId: "alpha.1",
            name: "Spring",
            TTL: now + 7200,
        });

        expect(ddbUtils.ddbPut).toHaveBeenCalledWith({
            PK: "OpenEvent",
            SK: "alpha:alpha.1",
            orgIz: "alpha",
            name: "Spring",
            TTL: now + 3600,
        });
    });

    test("writes no entry for an event that has already frozen", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddbPut = jest.fn();

        await ddbUtils.putOpenEvent({ orgIz: "alpha", TTL: now + 1800 });
        await ddbUtils.putOpenEvent({ orgIz: "alpha" });

        expect(ddbUtils.ddbPut).not.toHaveBeenCalled();
    });

    test("adds entries to their organizations", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddbClient.send
            .mockResolvedValueOnce(orgPage)
            .mockResolvedValueOnce(
                page([
                    {
                        PK: "OpenEvent",
                        SK: "alpha:alpha.1",
                        name: "A",
                        TTL: now,
                    },
                    { PK: "OpenEvent", SK: "gone:gone.1", name: "G", TTL: now },
                ])
            );

        const orgs = await ddbUtils.ddbQueryOrgConfig();

        expect(orgs.alpha.openEvents).toEqual([{ name: "A", freezesAt: now }]);
        expect(orgs.beta.openEvents).toBeUndefined();
        expect(orgs.gone).toBeUndefined();
    });

    test("matches organizations whose ids contain colons", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddbClient.send
            .mockResolvedValueOnce(
                page([
                    { PK: "OrgConfig", SK: "IL" },
                    { PK: "OrgConfig", SK: "IL:CHI2" },
                ])
            )
            .mockResolvedValueOnce(
                page([
                    {
                        PK: "OpenEvent",
                        SK: "IL:CHI2:IL:CHI2.9c49b",
                        orgIz: "IL:CHI2",
                        name: "New",
                        TTL: now,
                    },
                    {
                        PK: "OpenEvent",
                        SK: "IL:CHI2:IL:CHI2.ff0a3",
                        name: "Old",
                        TTL: now,
                    },
                ])
            );

        const orgs = await ddbUtils.ddbQueryOrgConfig();

        expect(orgs["IL:CHI2"].openEvents.map((e) => e.name)).toEqual([
            "New",
            "Old",
        ]);
        expect(orgs.IL.openEvents).toBeUndefined();
    });

    test("still lists organizations when the entry query fails", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddbClient.send
            .mockResolvedValueOnce(orgPage)
            .mockRejectedValueOnce(new Error("throttled"));

        const orgs = await ddbUtils.ddbQueryOrgConfig();

        expect(Object.keys(orgs)).toEqual(["alpha", "beta"]);
        expect(orgs.alpha.openEvents).toBeUndefined();
    });
});

describe("race notes", () => {
    const key = { PK: "eventA:RP", SK: "55" };
    const update = (ddbUtils) =>
        ddbUtils.ddocClient.send.mock.calls[0][0].input;

    test("adding one leaves the rest of the race alone and keeps its time", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddocClient.send.mockResolvedValue({
            Attributes: { ...key, at: 2000, rAt: 1000, notes: [{ id: "n1" }] },
        });

        const race = await ddbUtils.appendRaceNote(key, { id: "n1" });

        expect(update(ddbUtils)).toMatchObject({
            Key: key,
            UpdateExpression:
                "SET rAt = if_not_exists(rAt, #at), #at = :now, notes = list_append(if_not_exists(notes, :none), :added)",
            ConditionExpression:
                "attribute_exists(PK) AND attribute_not_exists(del)",
        });
        expect(race).toMatchObject({ at: 2000, raceAt: 1000 });
        race.preWrite(); // any other save is a change to the race itself
        expect(race.raceAt).toBe(race.at);
    });

    test("changing or removing one requires it to still be there", async () => {
        const ddbUtils = buildDdbUtils();
        const gone = Object.assign(new Error(), {
            name: "ConditionalCheckFailedException",
        });
        ddbUtils.ddocClient.send.mockRejectedValue(gone);

        expect(
            await ddbUtils.removeRaceNote(key, { index: 1, id: "n1" })
        ).toBeNull();
        expect(update(ddbUtils).ConditionExpression).toMatch(
            /notes\[1\]\.id = :id$/
        );
        expect(update(ddbUtils).UpdateExpression).toMatch(
            / REMOVE notes\[1\]$/
        );
        expect(
            await ddbUtils.editRaceNote(key, { index: 0, id: "n1", text: "x" })
        ).toBeNull();
    });

    test("other failures are not hidden", async () => {
        const ddbUtils = buildDdbUtils();
        ddbUtils.ddocClient.send.mockRejectedValue(new Error("throttled"));

        await expect(
            ddbUtils.appendRaceNote(key, { id: "n1" })
        ).rejects.toThrow("throttled");
    });

    test("finds a race's phases across every page", async () => {
        const ddbUtils = buildDdbUtils();
        const page = (SK, LastEvaluatedKey) => ({
            Items: [marshall({ PK: "eventA:RP", SK, rs: "1", phr: [1, 2] })],
            LastEvaluatedKey,
        });
        ddbUtils.ddbClient.send
            .mockResolvedValueOnce(page("10", { PK: { S: "x" } }))
            .mockResolvedValueOnce(page("20"));

        const found = await ddbUtils.ddbQueryFinishedRpByRs("eventA", "1");

        expect(found.map(({ SK }) => SK)).toEqual(["10", "20"]);
    });
});

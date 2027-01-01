const EventConfigService = require("../modules/lambdaDerby/src/EventConfigService.js");

const ORG_IZ = "Org1";
const ORG_ID = "Org1.abc";
const SAVED_ENV = {};

beforeEach(() => {
    for (const key of ["AddEventSnsArn", "DeployEnvironment"]) {
        SAVED_ENV[key] = process.env[key];
    }
    process.env.AddEventSnsArn = "arn:aws:sns:topic";
    process.env.DeployEnvironment = "test";
    jest.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
    jest.restoreAllMocks();
    for (const [key, value] of Object.entries(SAVED_ENV)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
});

function build(overrides = {}) {
    const entityFactory = {
        copyWith: jest.fn((changes) => ({ copiedWith: changes })),
    };
    const ddbUtils = {
        ddbQueryPkSk: jest.fn(async () => ({
            paUri: "orgpa",
            defaultTTL: 600,
        })),
        getEventConfigByIds: jest.fn(async () => null),
        addSingle: jest.fn(async (json) => ({ status: "ok", entity: json })),
        addBulk: jest.fn(async ({ bulk }) => ({
            status: "ok",
            count: bulk.length,
        })),
        flushEventCache: jest.fn(),
        putOpenEvent: jest.fn(async () => {}),
        ...overrides,
    };
    const requestContext = {
        getEntityFactory: jest.fn(() => entityFactory),
        setEntityFactory: jest.fn(),
        withEntityFactory: jest.fn((factory, fn) => fn()),
    };
    const logUtils = { persistLogMessage: jest.fn(async () => ({})) };
    const snsClient = { send: jest.fn(async () => ({ MessageId: "m" })) };
    const timerConfigService = { addTimerConfig: jest.fn(async () => ({})) };
    const announce = { submitToPolly: jest.fn(async () => ({})) };
    const refreshUserDisplayNamesFromOrgPerm = jest.fn(async () => ({
        status: "ok",
    }));
    const service = new EventConfigService({
        ddbUtils,
        snsClient,
        logUtils,
        requestContext,
        timerConfigService,
        newAnnounceResults: () => announce,
        orgUserService: { refreshUserDisplayNamesFromOrgPerm },
    });
    return {
        service,
        ddbUtils,
        requestContext,
        entityFactory,
        logUtils,
        snsClient,
        timerConfigService,
        announce,
        refreshUserDisplayNamesFromOrgPerm,
    };
}

const newOrg = {
    orgIz: "NEW:1",
    orgName: " New Org ",
    lcl1: "false",
    pendingRule: "1Pair",
    paUri: "u",
    defaultTTL: 172800,
    powerUserEmail: " p@x.com ",
    powerUserDisplayName: "Pat",
};
const noOrg = { ddbQueryPkSk: jest.fn(async () => null) };

describe("addOrg", () => {
    test("saves the organization with its power user, outside any event", async () => {
        const { service, ddbUtils, entityFactory } = build(noOrg);

        await expect(service.addOrg({ ...newOrg })).resolves.toEqual({
            status: "ok",
            orgIz: "NEW:1",
        });

        expect(entityFactory.copyWith).toHaveBeenCalledWith({
            orgIz: "NEW:1",
            orgId: undefined,
            TTL: undefined,
        });
        expect(ddbUtils.addBulk).toHaveBeenCalledWith({
            bulk: [
                {
                    PK: "NEW:1:OrgPerm",
                    SK: "p@x.com",
                    displayName: "Pat",
                    roleList: ["power"],
                },
                {
                    PK: "OrgConfig",
                    SK: "NEW:1",
                    orgName: "New Org",
                    lcl1: "false",
                    pendingRule: "1Pair",
                    paUri: "u",
                    defaultTTL: 172800,
                },
            ],
        });
    });

    test.each([
        ["orgIz", undefined],
        ["orgIz", "has space"],
        ["orgIz", "has.dot"],
        ["orgName", " "],
        ["orgName", undefined],
        ["powerUserEmail", undefined],
        ["powerUserEmail", "nobody"],
        ["powerUserDisplayName", " "],
        ["lcl1", "maybe"],
        ["pendingRule", "2Race"],
        ["defaultTTL", 60],
        ["defaultTTL", "86400"],
    ])("rejects %s = %j", async (field, value) => {
        const { service, ddbUtils } = build(noOrg);

        await expect(
            service.addOrg({ ...newOrg, [field]: value })
        ).resolves.toMatchObject({ statusCode: 400 });
        expect(ddbUtils.addBulk).not.toHaveBeenCalled();
    });

    test("keeps events for 14 days unless told otherwise", async () => {
        const { service, ddbUtils } = build(noOrg);

        await service.addOrg({ ...newOrg, defaultTTL: undefined });

        expect(ddbUtils.addBulk.mock.calls[0][0].bulk[1].defaultTTL).toBe(
            14 * 86400
        );
    });

    test("does not overwrite an existing organization", async () => {
        const { service, ddbUtils } = build();

        await expect(service.addOrg({ ...newOrg })).resolves.toMatchObject({
            statusCode: 409,
        });
        expect(ddbUtils.addBulk).not.toHaveBeenCalled();
    });

    test("reports a failed write", async () => {
        const { service } = build({
            ...noOrg,
            addBulk: jest.fn(async () => ({ status: "ok", count: 0 })),
        });

        await expect(service.addOrg({ ...newOrg })).resolves.toMatchObject({
            statusCode: 500,
        });
    });
});

describe("updateOrg", () => {
    test("changes only the supplied options", async () => {
        const { service, ddbUtils } = build();

        await expect(
            service.updateOrg({ orgIz: ORG_IZ, orgName: "N", paUri: "" })
        ).resolves.toMatchObject({ status: "ok" });
        expect(ddbUtils.addBulk).toHaveBeenCalledWith({
            bulk: [
                {
                    PK: "OrgConfig",
                    SK: ORG_IZ,
                    orgName: "N",
                    paUri: "",
                    defaultTTL: 600,
                },
            ],
        });
    });

    test("cleans the required checks", async () => {
        const { service, ddbUtils } = build();

        await service.updateOrg({
            orgIz: ORG_IZ,
            blockChecks: [
                " Wheel pins checked ",
                "",
                "Helmets on",
                "Helmets on",
            ],
        });

        expect(ddbUtils.addBulk.mock.calls[0][0].bulk[0].blockChecks).toEqual([
            "Wheel pins checked",
            "Helmets on",
        ]);
    });

    test("rejects a missing organization and an empty name", async () => {
        const missing = build(noOrg);
        await expect(
            missing.service.updateOrg({ orgIz: ORG_IZ, orgName: "N" })
        ).resolves.toMatchObject({ statusCode: 404 });
        expect(missing.ddbUtils.addBulk).not.toHaveBeenCalled();

        await expect(
            build().service.updateOrg({ orgIz: ORG_IZ, orgName: "" })
        ).resolves.toMatchObject({ statusCode: 400 });
    });
});

describe("addNewEventPushSns", () => {
    test("publishes the new event to the configured topic", async () => {
        const { service, snsClient } = build();

        await service.addNewEventPushSns(ORG_ID, { orgIz: ORG_IZ, name: "N" });

        const command = snsClient.send.mock.calls[0][0];
        expect(command.input).toEqual({
            Message: "new event for org: Org1\nName: N",
            TopicArn: "arn:aws:sns:topic",
            Subject: "RR1 [test] new event",
            MessageAttributes: {
                orgId: { DataType: "String", StringValue: ORG_ID },
            },
        });
    });

    test("a failed publish is logged, not thrown", async () => {
        const { service, snsClient } = build();
        snsClient.send.mockRejectedValue(new Error("sns down"));

        await expect(
            service.addNewEventPushSns(ORG_ID, { orgIz: ORG_IZ })
        ).resolves.toBeUndefined();
    });
});

describe("updateEventConfig", () => {
    const update = {
        orgIz: ORG_IZ,
        orgId: ORG_ID,
        paUri: "p",
        pendingRule: "1Race",
        lcl1: "true",
        name: "New",
    };

    test("reports a missing event", async () => {
        const { service, ddbUtils } = build();

        await expect(service.updateEventConfig({ ...update })).resolves.toEqual(
            {
                statusCode: 404,
                error: "Event config not found",
            }
        );
        expect(ddbUtils.addSingle).not.toHaveBeenCalled();
    });

    test("copies only the editable fields, flushes the cache, and refreshes names", async () => {
        const { service, ddbUtils, refreshUserDisplayNamesFromOrgPerm } = build(
            {
                getEventConfigByIds: jest.fn(async () => ({
                    orgIz: ORG_IZ,
                    orgId: ORG_ID,
                    paUri: "old",
                    name: "Old",
                    keep: 1,
                })),
            }
        );

        const result = await service.updateEventConfig({ ...update });

        expect(ddbUtils.getEventConfigByIds).toHaveBeenCalledWith({
            orgIz: ORG_IZ,
            orgId: ORG_ID,
        });
        expect(ddbUtils.flushEventCache).toHaveBeenCalledTimes(1);
        expect(ddbUtils.addSingle).toHaveBeenCalledWith({
            orgIz: ORG_IZ,
            orgId: ORG_ID,
            paUri: "p",
            pendingRule: "1Race",
            lcl1: "true",
            name: "New",
            keep: 1,
        });
        expect(refreshUserDisplayNamesFromOrgPerm).toHaveBeenCalledWith({
            orgIz: ORG_IZ,
            orgId: ORG_ID,
        });
        expect(result.userDisplayNameResult).toEqual({ status: "ok" });
    });

    test.each([
        ["keeps the checks when the client sends none", undefined, ["Old"]],
        ["replaces the checks", ["New"], ["New"]],
        ["clears the checks", [], []],
    ])("%s", async (name, blockChecks, expected) => {
        const { service, ddbUtils } = build({
            getEventConfigByIds: jest.fn(async () => ({
                orgIz: ORG_IZ,
                orgId: ORG_ID,
                blockChecks: ["Old"],
            })),
        });

        await service.updateEventConfig({ ...update, blockChecks });

        expect(ddbUtils.addSingle.mock.calls[0][0].blockChecks).toEqual(
            expected
        );
    });
});

describe("addEventConfig", () => {
    const event = (body) => ({ body: JSON.stringify(body) });
    const newEvent = { orgIz: ORG_IZ, orgId: ORG_ID, name: "E" };

    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date("2026-10-03T12:00:00Z"));
    });
    afterEach(() => jest.useRealTimers());

    test("records the new event as open", async () => {
        const { service, ddbUtils } = build();

        await service.addEventConfig(event(newEvent));

        const nowSeconds = Date.parse("2026-10-03T12:00:00Z") / 1000;
        expect(ddbUtils.putOpenEvent).toHaveBeenCalledWith(
            expect.objectContaining({ ...newEvent, TTL: nowSeconds + 600 })
        );
    });

    test("saves the event with the org's paUri and a ttl from its default", async () => {
        const { service, ddbUtils, requestContext, entityFactory } = build();

        await service.addEventConfig(event(newEvent));

        const nowSeconds = Date.parse("2026-10-03T12:00:00Z") / 1000;
        expect(ddbUtils.ddbQueryPkSk).toHaveBeenCalledWith("OrgConfig", ORG_IZ);
        expect(entityFactory.copyWith).toHaveBeenCalledWith({
            orgId: ORG_ID,
            TTL: nowSeconds + 600,
        });
        expect(requestContext.setEntityFactory).toHaveBeenCalledTimes(1);
        expect(ddbUtils.addSingle).toHaveBeenCalledWith({
            ...newEvent,
            PK: "EventConfig",
            SK: "Org1:Org1.abc",
            paUri: "orgpa",
            blockChecks: [],
            TTL: nowSeconds + 600,
        });
    });

    test("keeps a paUri supplied by the caller", async () => {
        const { service, ddbUtils } = build();

        await service.addEventConfig(event({ ...newEvent, paUri: "mine" }));

        expect(ddbUtils.addSingle.mock.calls[0][0].paUri).toBe("mine");
    });

    test("takes omitted options from the org, and keeps supplied ones", async () => {
        const org = {
            ddbQueryPkSk: jest.fn(async () => ({
                paUri: "orgpa",
                lcl1: false,
                pendingRule: "1Pair",
            })),
        };
        const omitted = build(org);
        await omitted.service.addEventConfig(event(newEvent));
        expect(omitted.ddbUtils.addSingle.mock.calls[0][0]).toMatchObject({
            paUri: "orgpa",
            lcl1: "false",
            pendingRule: "1Pair",
        });

        const options = { paUri: "", lcl1: "true", pendingRule: "1Race" };
        const supplied = build(org);
        await supplied.service.addEventConfig(
            event({ ...newEvent, ...options })
        );
        expect(supplied.ddbUtils.addSingle.mock.calls[0][0]).toMatchObject(
            options
        );
    });

    test.each([
        ["copies the org's checks", undefined, ["Org check"]],
        ["keeps checks set on the event", ["Mine"], ["Mine"]],
        ["keeps an event's emptied list", [], []],
    ])("%s", async (name, blockChecks, expected) => {
        const { service, ddbUtils } = build({
            ddbQueryPkSk: jest.fn(async () => ({
                blockChecks: ["Org check"],
            })),
        });

        await service.addEventConfig(event({ ...newEvent, blockChecks }));

        expect(ddbUtils.addSingle.mock.calls[0][0].blockChecks).toEqual(
            expected
        );
    });

    test("an org without a default ttl gets one day", async () => {
        const { service, ddbUtils } = build({
            ddbQueryPkSk: jest.fn(async () => ({ paUri: "orgpa" })),
        });

        await service.addEventConfig(event(newEvent));

        const nowSeconds = Date.parse("2026-10-03T12:00:00Z") / 1000;
        expect(ddbUtils.addSingle.mock.calls[0][0].TTL).toBe(
            nowSeconds + 86400
        );
    });

    test("logs, refreshes names, announces, and creates the default timer config", async () => {
        const {
            service,
            logUtils,
            snsClient,
            timerConfigService,
            refreshUserDisplayNamesFromOrgPerm,
        } = build();

        const result = await service.addEventConfig(event(newEvent));

        const logged = logUtils.persistLogMessage.mock.calls[0][0];
        expect(logged).toMatchObject({
            orgId: ORG_ID,
            message: "Added event: E",
            level: "debug",
            detail: { orgIz: ORG_IZ, orgId: ORG_ID, name: "E" },
        });
        // getSourceName is stack-derived: it names this file's service
        expect(logged.source).toMatch(/^EventConfigService\.js:/);
        expect(refreshUserDisplayNamesFromOrgPerm).toHaveBeenCalledWith({
            orgIz: ORG_IZ,
            orgId: ORG_ID,
        });
        expect(snsClient.send).toHaveBeenCalledTimes(1);
        expect(timerConfigService.addTimerConfig).toHaveBeenCalledWith(
            expect.objectContaining({ PK: "EventConfig" }),
            true
        );
        expect(result.userDisplayNameResult).toEqual({ status: "ok" });
    });

    test("still creates the timer config when the announcement fails", async () => {
        const { service, snsClient, timerConfigService } = build();
        snsClient.send.mockRejectedValue(new Error("sns down"));

        await service.addEventConfig(event(newEvent));

        expect(timerConfigService.addTimerConfig).toHaveBeenCalledTimes(1);
    });
});

describe("addParticipant2", () => {
    const driver = { orgId: ORG_ID, number: 7, name: "Racer" };

    test("saves a participant record without requesting speech", async () => {
        const { service, ddbUtils, announce } = build({
            ddbQueryPkSk: jest.fn(async () => null),
        });

        await service.addParticipant2({ ...driver });

        expect(announce.submitToPolly).not.toHaveBeenCalled();
        expect(ddbUtils.addSingle).toHaveBeenCalledWith({
            ...driver,
            PK: ":PTCP",
        });
    });

    test("a routine edit keeps the driver's QR-code delegation grants", async () => {
        const { service, ddbUtils } = build({
            ddbQueryPkSk: jest.fn(async () => ({ maintainerHashes: ["h"] })),
        });

        await service.addParticipant2({ ...driver });

        expect(ddbUtils.ddbQueryPkSk).toHaveBeenCalledWith(
            `${ORG_ID}:PTCP`,
            "7"
        );
        expect(ddbUtils.addSingle.mock.calls[0][0].maintainerHashes).toEqual([
            "h",
        ]);
    });

    test("explicit grants win, and a driver without a number is not looked up", async () => {
        const explicit = build({
            ddbQueryPkSk: jest.fn(async () => ({ maintainerHashes: ["old"] })),
        });
        await explicit.service.addParticipant2({
            ...driver,
            maintainerHashes: ["new"],
        });
        expect(explicit.ddbUtils.ddbQueryPkSk).not.toHaveBeenCalled();
        expect(
            explicit.ddbUtils.addSingle.mock.calls[0][0].maintainerHashes
        ).toEqual(["new"]);

        const noNumber = build();
        await noNumber.service.addParticipant2({
            ...driver,
            number: undefined,
        });
        expect(noNumber.ddbUtils.ddbQueryPkSk).not.toHaveBeenCalled();
    });
});

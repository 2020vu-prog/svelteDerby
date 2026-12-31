const ApiRaceStanding = require("../modules/lambdaDerby/src/ApiRaceStanding.js");
const EntityFactory = require("../modules/lambdaDerby/src/shared/EntityFactory.js");

const ORG = "Test.org";
const RS_KEY = "chart1:03";
const ef = new EntityFactory({});

const standing = (extra = {}) =>
    ef.build({
        PK: `${ORG}:RS`,
        SK: RS_KEY,
        orgId: ORG,
        cn: ["100", "109"],
        ...extra,
    });
const onBlocks = (extra = {}) =>
    ef.build({
        PK: `${ORG}:RP`,
        SK: "55",
        orgId: ORG,
        cn: ["100", "109"],
        pt: "R",
        pl: "A",
        rs: RS_KEY,
        ...extra,
    });

function build({ rs = standing(), blocks = [] } = {}) {
    const ddbUtils = {
        ddbQueryPkSk: jest.fn(async () => rs),
        ddbQueryRpNextOnBlocks: jest.fn(async () => blocks),
        addSingle: jest.fn(async (entity) => ({ status: "ok", entity })),
    };
    const logUtils = { persistLogMessage: jest.fn(async () => {}) };
    const api = new ApiRaceStanding(ddbUtils, {}, logUtils, {});
    const remove = (tgtName) =>
        api.deleteRaceStanding({ orgId: ORG, SK: RS_KEY, tgtName });
    return { ddbUtils, logUtils, remove };
}

describe("deleteRaceStanding", () => {
    test("refuses to delete the A phase while the B phase is on the blocks", async () => {
        const { ddbUtils, logUtils, remove } = build({
            rs: standing({ ph1: [0, 5000] }),
            blocks: [onBlocks({ pl: "B", cn: ["109", "100"] })],
        });

        expect(await remove("A-Phase")).toEqual({
            status: "error",
            error: "Cannot delete: the B phase of this race is on the blocks. Delete it from the blocks first.",
        });
        expect(ddbUtils.ddbQueryRpNextOnBlocks).toHaveBeenCalledWith({
            orgId: ORG,
        });
        expect(ddbUtils.addSingle).not.toHaveBeenCalled();
        expect(logUtils.persistLogMessage).not.toHaveBeenCalled();
    });

    test("refuses to delete a pending race while its A phase is on the blocks", async () => {
        const { ddbUtils, remove } = build({ blocks: [onBlocks()] });

        expect(await remove("Pending")).toEqual({
            status: "error",
            error: "Cannot delete: the A phase of this race is on the blocks. Delete it from the blocks first.",
        });
        expect(ddbUtils.addSingle).not.toHaveBeenCalled();
    });

    test.each([
        ["Pending", {}, { del: true }],
        ["A-Phase", { ph1: [0, 5000] }, {}],
        ["B-Phase", { ph1: [0, 5000], ph2: [0, 7000] }, { ph1: [0, 5000] }],
    ])(
        "deletes %s when another race is on the blocks",
        async (tgtName, results, expected) => {
            const { ddbUtils, logUtils, remove } = build({
                rs: standing(results),
                blocks: [onBlocks({ rs: "chart1:04" })],
            });

            expect((await remove(tgtName)).status).toBe("ok");
            const { ph1, ph2, del } = ddbUtils.addSingle.mock.calls[0][0];
            expect({ ph1, ph2, del }).toEqual(expected);
            expect(logUtils.persistLogMessage).toHaveBeenCalledTimes(1);
        }
    );

    test("a trial run on the blocks, linked to no race, does not prevent deletes", async () => {
        const { remove } = build({
            blocks: [onBlocks({ pt: "T", pl: undefined, rs: undefined })],
        });

        expect((await remove("Pending")).status).toBe("ok");
    });

    test("reports a missing race without checking the blocks", async () => {
        const { ddbUtils, remove } = build({ rs: null });

        expect((await remove("Pending")).error).toMatch(/Not found/);
        expect(ddbUtils.ddbQueryRpNextOnBlocks).not.toHaveBeenCalled();
    });
});

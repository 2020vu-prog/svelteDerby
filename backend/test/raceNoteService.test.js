const ApiRaceStanding = require("../modules/lambdaDerby/src/ApiRaceStanding.js");
const RaceNoteService = require("../modules/lambdaDerby/src/RaceNoteService.js");
const EntityFactory = require("../modules/lambdaDerby/src/shared/EntityFactory.js");
const {
    hasPermission,
} = require("../modules/lambdaDerby/src/shared/PermissionLookup.js");
const RoleName = require("../modules/lambdaDerby/src/shared/RoleName.js");

const ORG = "Org1.abc";
const ef = new EntityFactory({});
const AUTHOR = {
    orgId: ORG,
    email: "a@example.com",
    roleList: ["registration"],
};
const OTHER = {
    orgId: ORG,
    email: "b@example.com",
    roleList: ["registration"],
};
const POWER = { orgId: ORG, email: "p@example.com", roleList: ["power"] };

// Keeps records by key, as DynamoDB does, and builds real entities.
function build(...records) {
    const table = new Map();
    records.forEach((r) => table.set(`${r.PK}|${r.SK}`, r));
    const read = (pk, sk) => {
        const found = table.get(`${pk}|${sk}`);
        return found ? ef.build(structuredClone(found)) : null;
    };
    const changeNotes = ({ PK, SK }, change) => {
        const entity = read(PK, SK);
        entity.notes = change(entity.notes || []);
        table.set(`${PK}|${SK}`, { ...entity });
        return entity;
    };
    const ddbUtils = {
        getEntityFactory: () => ef,
        ddbQueryPkSk: jest.fn(async (pk, sk) => read(pk, sk)),
        ddbQueryFinishedRpByRs: jest.fn(async (orgId, rs) =>
            [...table.values()]
                .filter((r) => r.rs === rs)
                .map((r) => ef.build(r))
        ),
        addSingle: jest.fn(async (json) => {
            const entity = ef.build(json);
            entity.preWrite();
            table.set(`${entity.PK}|${entity.SK}`, { ...entity });
            return { status: "ok", entity };
        }),
        appendRaceNote: jest.fn(async (key, note) =>
            changeNotes(key, (notes) => [...notes, note])
        ),
        editRaceNote: jest.fn(async (key, { index, text }) =>
            changeNotes(key, (notes) =>
                notes.with(index, { ...notes[index], text })
            )
        ),
        removeRaceNote: jest.fn(async (key, { index }) =>
            changeNotes(key, (notes) => notes.toSpliced(index, 1))
        ),
    };
    const textsOn = (suffix, sk) =>
        (table.get(`${ORG}:${suffix}|${sk}`).notes || []).map((n) => n.text);
    return { ddbUtils, table, textsOn, service: new RaceNoteService(ddbUtils) };
}
const race = (extra = {}) => ({
    PK: `${ORG}:RS`,
    SK: "chartX:03",
    orgId: ORG,
    cn: ["100", "109"],
    at: 1234,
    ...extra,
});
const onRace = { targetType: "RS", targetKey: "chartX:03" };

describe("addNote", () => {
    test("adds it to the race, after the ones it has", async () => {
        const { service, ddbUtils } = build(race({ notes: [{ id: "1" }] }));

        const rc = await service.addNote(
            { ...onRace, text: "  rerun after a protest " },
            AUTHOR
        );

        expect(rc.status).toBe("ok");
        expect(rc.entity.notes).toMatchObject([
            { id: "1" },
            {
                text: "rerun after a protest",
                kind: "user",
                createdBy: ef.getHashFromEmail(AUTHOR.email),
            },
        ]);
        // Saving the whole race could undo a finish time.
        expect(ddbUtils.addSingle).not.toHaveBeenCalled();
    });

    test.each([
        ["an unknown target type", { targetType: "PTCP", text: "x" }],
        ["a missing target", { targetKey: undefined, text: "x" }],
        ["a race that does not exist", { targetKey: "nope", text: "x" }],
        ["blank text", { text: "  " }],
        ["text that is not a string", { text: { a: 1 } }],
        ["text that is too long", { text: "x".repeat(501) }],
    ])("refuses %s", async (_, extra) => {
        const { service, ddbUtils } = build(race());

        const rc = await service.addNote({ ...onRace, ...extra }, AUTHOR);

        expect(rc.status).toBe("error");
        expect(ddbUtils.appendRaceNote).not.toHaveBeenCalled();
    });

    test.each([
        ["a deleted race", { del: true }, /not found/],
        ["a race full of notes", { notes: Array(20).fill({}) }, /at most 20/],
    ])("refuses %s", async (_, extra, error) => {
        const { service } = build(race(extra));

        expect(
            (await service.addNote({ ...onRace, text: "x" }, AUTHOR)).error
        ).toMatch(error);
    });
});

describe("changing notes", () => {
    async function withNote() {
        const built = build(race({ notes: [{ id: "other", text: "other" }] }));
        const { entity } = await built.service.addNote(
            { ...onRace, text: "first" },
            AUTHOR
        );
        const texts = () => built.textsOn("RS", "chartX:03");
        return { ...built, texts, ref: { ...onRace, id: entity.notes[1].id } };
    }

    test.each([
        ["the author", AUTHOR],
        ["a power user", POWER],
    ])("%s can edit and delete a note", async (_, who) => {
        const { service, ref, texts } = await withNote();

        await service.updateNote({ ...ref, text: "second" }, who);
        expect(texts()).toEqual(["other", "second"]);
        await service.deleteNote(ref, who);
        expect(texts()).toEqual(["other"]);
        expect(
            (await service.updateNote({ ...ref, text: "x" }, who)).error
        ).toBe("Note not found.");
    });

    test("another writer cannot", async () => {
        const { service, ref, texts } = await withNote();

        expect(
            (await service.updateNote({ ...ref, text: "x" }, OTHER)).error
        ).toMatch(/cannot edit/);
        expect((await service.deleteNote(ref, OTHER)).error).toMatch(
            /cannot delete/
        );
        expect(texts()).toEqual(["other", "first"]);
    });

    test("automatic notes are never edited, and only power users delete them", async () => {
        const { service } = build(
            race({ notes: [{ id: "1", kind: "deadHeat", text: "tie" }] })
        );
        const ref = { ...onRace, id: "1" };

        expect(
            (await service.updateNote({ ...ref, text: "x" }, POWER)).error
        ).toMatch(/cannot edit/);
        expect((await service.deleteNote(ref, AUTHOR)).error).toMatch(
            /cannot delete/
        );
        expect((await service.deleteNote(ref, POWER)).status).toBe("ok");
    });

    test("says so when the race changed in between", async () => {
        const { service, ddbUtils, ref } = await withNote();
        ddbUtils.removeRaceNote.mockResolvedValue(null);

        expect((await service.deleteNote(ref, AUTHOR)).error).toMatch(
            /Try again/
        );
    });
});

test("a failed automatic note does not fail what it describes", async () => {
    const { service, ddbUtils } = build();
    ddbUtils.appendRaceNote.mockRejectedValue(new Error("throttled"));
    ddbUtils.ddbQueryFinishedRpByRs.mockRejectedValue(new Error("throttled"));

    await service.addAutomaticNote(race(), "delete", "x");
    await service.noteRemovedPhases(race(), { A: [1, 2] }, "delete", "x");
});

// A phase of the race; B phases are run, and stored, in the opposite lanes.
const phase = (SK, pl, phr) => ({
    PK: `${ORG}:RP`,
    SK,
    orgId: ORG,
    rs: "chartX:03",
    pl,
    phr,
});

test("notes only the phases whose results the race had", async () => {
    const { service, textsOn } = build(
        phase("10", "A", [0, 5]), // removed earlier, with the same result
        phase("20", "A", [0, 5]),
        phase("30", "B", [0, 7])
    );

    await service.noteRemovedPhases(
        race(),
        { A: [0, 5], B: [7, 0] },
        "deadHeat",
        "tie"
    );

    expect(["10", "20", "30"].map((sk) => textsOn("RP", sk))).toEqual([
        [],
        ["tie"],
        ["tie"],
    ]);
});

test("describes which car won each phase of a dead heat", () => {
    const standing = (ph1, ph2) =>
        ef.build({ ...race(), ph1, ph2, PK: `${ORG}:RS` });

    expect(
        RaceNoteService.describeDeadHeat(
            standing([1000000, 3500000], [4500000, 2000000])
        )
    ).toBe("Dead heat (A: 100 by 2.500 s, B: 109 by 2.500 s).");
    expect(RaceNoteService.describeDeadHeat(standing([5, 5], [7, 7]))).toBe(
        "Dead heat (A: tied, B: tied)."
    );
});

test("every note route requires the note permission", () => {
    const routes = {};
    build().service.registerRoutes(
        { register: (path, route) => (routes[path] = route.permission.name) },
        { buildResponse: (x) => x }
    );

    expect(routes).toEqual({
        "/addRaceNote": "CanAddNote",
        "/updateRaceNote": "CanAddNote",
        "/deleteRaceNote": "CanAddNote",
    });
});

test.each([
    [RoleName.POWER, true],
    [RoleName.STARTER, false],
    [RoleName.REGISTRATION, true],
    [RoleName.STARTER_LIMITED, false],
    [RoleName.VIDEO, false],
    [RoleName.ANNOUNCER, false],
])("role %s can write notes: %s", (role, expected) => {
    expect(hasPermission([role], "CanAddNote")).toBe(expected);
});

describe("deleting from a race standing", () => {
    async function remove(tgtName, standing, request) {
        const built = build(
            race(standing),
            phase("20", "A", [0, 5]),
            phase("30", "B", [0, 7])
        );
        // Nothing on the blocks, for the check added in SD-199.
        built.ddbUtils.ddbQueryRpNextOnBlocks = jest.fn(async () => []);
        const logUtils = { persistLogMessage: jest.fn(async () => {}) };
        const api = new ApiRaceStanding(
            built.ddbUtils,
            {},
            logUtils,
            {},
            built.service
        );
        const rc = await api.deleteRaceStanding({
            orgId: ORG,
            SK: "chartX:03",
            tgtName,
            ...request,
        });
        expect(rc.status).toBe("ok");
        return {
            race: built.textsOn("RS", "chartX:03"),
            A: built.textsOn("RP", "20"),
            B: built.textsOn("RP", "30"),
        };
    }
    const both = { ph1: [0, 5], ph2: [7, 0] };
    const noted = { reason: " wrong cars ", noteReason: true };

    test("notes the reason on the race and the removed phase", async () => {
        expect(await remove("B-Phase", both, noted)).toEqual({
            race: ["Deleted B-Phase: wrong cars"],
            A: [],
            B: ["Removed from its race: wrong cars"],
        });
    });

    test("always notes the removed phase, without a reason not to be noted", async () => {
        expect(
            await remove("A-Phase", { ph1: [0, 5] }, { reason: "private" })
        ).toEqual({ race: [], A: ["Removed from its race."], B: [] });
    });

    test("deleting a pending race adds no note", async () => {
        expect(await remove("Pending", {}, noted)).toEqual({
            race: [],
            A: [],
            B: [],
        });
    });
});

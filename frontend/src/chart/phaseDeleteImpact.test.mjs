import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { findAdvancedHeats, getCleanupRequests } from "./phaseDeleteImpact.js";

const require = createRequire(import.meta.url);
const EntityFactory = require("../../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");
const ef = new EntityFactory({});

const progress = {
    "01": { WinnerDest: "03A", LoserDest: "04A" },
    "02": { WinnerDest: "03B", LoserDest: "04B" },
    "03": { WinnerDest: "(AWINS?Place1:05B)", LoserDest: "(AWINS?Place2:05A)" },
    "04": { WinnerDest: "Place3", LoserDest: "OUT" },
    "05": { WinnerDest: "Place1", LoserDest: "Place2" },
};
const car = (ptcp) => ({ status: "ptcp", ptcp });
const bye = { status: "bye", ptcp: "" };
const results = { ph1: [0, 5000], ph2: [0, 5000] };

// Car 101 is in lane 1 and wins, unless the results say otherwise.
function find(heat, positions, races = {}, blocks, won = results) {
    const build = (suffix, map, key) =>
        map[key] &&
        ef.build({ PK: `e:${suffix}`, SK: `c:${key}`, ...map[key] });
    return findAdvancedHeats({
        progress,
        heat,
        standing: build("RS", { [heat]: { cn: ["101", "102"], ...won } }, heat),
        getBracketPos: async (key) =>
            positions[key] &&
            build("Bp", { [key]: { pos: positions[key] } }, key),
        getStanding: async (key) => build("RS", races, key),
        isOnBlocks: (key) => key === blocks,
    });
}

test("reports each destination's race state", async () => {
    const positions = {
        "03": { A: car("101"), B: car("103") },
        "04": { A: car("102"), B: car("104") },
    };
    const cn = ["101", "103"];
    const states = async (races, blocks) =>
        (await find("01", positions, races, blocks)).map((h) => h.state);

    assert.deepEqual(await states({}), ["none", "none"]);
    assert.deepEqual(await states({ "03": { cn } }), ["pending", "none"]);
    assert.deepEqual(await states({ "03": { cn, del: true } }), [
        "none",
        "none",
    ]);
    assert.deepEqual(await states({ "03": { cn, ph1: [0, 1] } }), [
        "results",
        "none",
    ]);
    assert.deepEqual(await states({ "04": { cn, ...results } }), [
        "none",
        "results",
    ]);
    assert.deepEqual(await states({ "03": { cn } }, "03"), [
        "onBlocks",
        "none",
    ]);
});

test("ignores empty slots and cars from elsewhere", async () => {
    assert.deepEqual(await find("01", {}), []);
    assert.deepEqual(
        await find("01", {
            "03": { A: car(""), B: car("101") },
            "04": { A: car("109") },
        }),
        []
    );
});

const lane2Wins = { ph1: [5000, 0], ph2: [5000, 0] };
const places = {
    Place1: { Place1: car("101") },
    Place2: { Place2: car("102") },
};
const runoff = { A: car("101"), B: car("102") };
const names = (heats) => heats.map(({ heat }) => heat);

test("finds the places when a championship heat needed no runoff", async () => {
    // The winner is in slot A, in either lane.
    assert.deepEqual(names(await find("03", { "03": runoff, ...places })), [
        "Place1",
        "Place2",
    ]);
    assert.deepEqual(
        names(
            await find(
                "03",
                { "03": { A: car("102"), B: car("101") }, ...places },
                {},
                undefined,
                lane2Wins
            )
        ),
        ["Place1", "Place2"]
    );
});

test("leaves a finished runoff's places alone", async () => {
    const positions = { "03": runoff, "05": runoff };
    const cn = ["101", "102"];
    const findRunoff = (extra, race) =>
        find(
            "03",
            { ...positions, ...extra },
            { "05": { cn, ...race } },
            undefined,
            lane2Wins
        );
    const entry = { heat: "05", slots: ["B", "A"], cars: ["102", "101"] };

    assert.deepEqual(await findRunoff({}, {}), [
        { ...entry, state: "pending" },
    ]);
    assert.deepEqual(await findRunoff(places, results), [
        { ...entry, state: "results" },
    ]);
    // The runoff itself does own the places.
    assert.deepEqual(names(await find("05", { ...positions, ...places })), [
        "Place1",
        "Place2",
    ]);
});

test("follows a car that a bye passed on, later heats first", async () => {
    const heats = await find("01", {
        "04": { A: car("102"), B: bye },
        Place3: { Place3: car("102") },
    });
    assert.deepEqual(
        heats.map(({ heat }) => heat),
        ["Place3", "04"]
    );
});

test("deletes a pending race before emptying its slots", () => {
    const empty = { status: "ptcp", ptcp: "" };
    const heat = (heat, slots, state) => ({ heat, slots, state, cars: [] });
    assert.deepEqual(
        getCleanupRequests(
            "c",
            [
                heat("05", ["A", "B"], "pending"),
                heat("Place3", ["Place3"], "none"),
                heat("06", ["A"], "results"),
                heat("07", ["A"], "onBlocks"),
            ],
            "why"
        ),
        [
            [
                "/deleteRaceStanding",
                { SK: "c:05", tgtName: "Pending", reason: "why" },
            ],
            [
                "/addChartPosition",
                { chartId: "c", heatNumber: "05", pos: { A: empty, B: empty } },
            ],
            [
                "/addChartPosition",
                { chartId: "c", heatNumber: "Place3", pos: { Place3: empty } },
            ],
        ]
    );
});

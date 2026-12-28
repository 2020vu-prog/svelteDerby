import { describe, it, expect } from "vitest";
import { getEventStats } from "#src/eventStats.js";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";

const factory = new EntityFactory({});
const build = (eid, rows) =>
    Object.fromEntries(
        rows.map((row) => [row.SK, factory.build({ PK: `E${eid}`, ...row })])
    );

describe("event stats", () => {
    it("counts drivers, races and phases, ignoring deleted records", () => {
        const stats = getEventStats({
            driverMap: { 1: {}, 2: {}, 3: {} },
            standingsMap: build(":RS", [
                { SK: "1", cn: ["1", "2"], ph1: [0, 9000], ph2: [4000, 0] },
                { SK: "2", cn: ["2", "1"], ph1: [0, 3000], ph2: [1000, 0] },
                { SK: "3", cn: ["1", "3"], ph1: [0, 1000] },
                {
                    SK: "4",
                    cn: ["1", "3"],
                    ph1: [0, 1],
                    ph2: [1, 0],
                    del: true,
                },
            ]),
            racePhaseMap: build(":RP", [
                { SK: "3000", cn: ["2", "1"], phr: [0, 5000] },
                { SK: "1000", cn: ["1", "2"], phr: [0, 9000] },
                { SK: "4000", cn: ["1", "3"] },
                { SK: "9000", cn: ["3", "1"], phr: [0, 1], del: true },
            ]),
            charts: [{}, { del: true }],
        });

        expect(stats).toEqual({
            drivers: 3,
            driversRaced: 2,
            racesCompleted: 2,
            racesPending: 1,
            phasesTimed: 2,
            charts: 1,
            lanes: {
                lane1: { wins: 2, averageMs: 7 },
                lane2: { wins: 0, averageMs: null },
                ties: 0,
                overallMs: 7,
            },
            firstPhaseAt: 1000,
            lastPhaseAt: 3000,
        });
    });

    it("compares lanes over two-car races only", () => {
        const cn = ["1", "2"];
        const { lanes } = getEventStats({
            driverMap: {},
            standingsMap: {},
            charts: [],
            racePhaseMap: build(":RP", [
                { SK: "1", cn, pt: "R", phr: [0, 10000] },
                { SK: "2", cn, pt: "R", phr: [20000, 0] },
                { SK: "3", cn, pt: "R", phr: [41000, 0] },
                { SK: "4", cn, pt: "R", phr: [0, 0] },
                // not counted: a trial run, a bye run, and an empty lane
                { SK: "5", cn, pt: "T", phr: [0, 90000] },
                { SK: "6", cn, pt: "Y", phr: [0, 90000] },
                { SK: "7", cn: ["1", ""], pt: "R", phr: [0, 90000] },
            ]),
        });
        expect(lanes).toEqual({
            lane1: { wins: 1, averageMs: 10 },
            lane2: { wins: 2, averageMs: 31 },
            ties: 1,
            overallMs: -13, // (10 - 20 - 41 + 0) / 4
        });
    });

    it("handles an event with no data", () => {
        const stats = getEventStats({
            driverMap: {},
            standingsMap: {},
            racePhaseMap: {},
            charts: [],
        });
        expect(stats).toMatchObject({
            drivers: 0,
            lanes: { ties: 0, overallMs: null },
        });
        expect(stats.firstPhaseAt).toBeUndefined();
    });
});

import "fake-indexeddb/auto";
import { describe, it, expect } from "vitest";
import { db } from "#src/eventDb.js";
import {
    formatDuration,
    getRaceTimings,
    loadRaceHistory,
} from "#src/raceTimings.js";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";

const factory = new EntityFactory({});
const bySk = (rows) =>
    Object.fromEntries(rows.map((row) => [row.SK, factory.build(row)]));
const RS = "E:RS";
const RP = "E:RP";
const ph = [0, 1000];
const race = (SK, extra) => ({ PK: RS, SK, cn: ["1", "2"], ...extra });
const phase = (SK, rs, pl, extra) => ({
    PK: RP,
    SK: String(SK),
    rs,
    pl,
    cn: ["1", "2"],
    phr: ph,
    ...extra,
});

describe("race timings", () => {
    it("averages the steps of each race from its first pending version", () => {
        const timings = getRaceTimings({
            charts: [],
            standingsMap: bySk([
                race("1000", { ph1: ph, ph2: ph, at: 9999 }),
                race("c1:01", { ph1: ph, at: 9999 }),
            ]),
            racePhaseMap: bySk([
                phase(3000, "1000", "A"),
                // corrected later: `at` is not when it finished
                phase(7000, "1000", "B", { at: 90000 }),
                phase(6000, "c1:01", "A"),
                phase(8000, "c1:01", "B", { phr: undefined }),
            ]),
            history: [
                race("1000", { at: 1000 }),
                race("1000", { at: 4000, ph1: ph }),
                race("c1:01", { at: 2000 }),
                phase(7000, "1000", "B", { at: 7000, phr: undefined }),
                phase(7000, "1000", "B", { at: 8000 }),
                phase(7000, "1000", "B", { at: 90000 }),
            ],
        });
        expect(timings).toEqual({
            pendingToFirstMs: 3000, // 2000 and 4000
            firstToSecondMs: 4000,
            pendingToCompleteMs: 7000,
            chartCreatedToFirstMs: null,
            chartFirstToLastMs: null,
        });
    });

    it("times the pair that counted when a race is run again", () => {
        const { firstToSecondMs } = getRaceTimings({
            charts: [],
            history: [],
            standingsMap: bySk([race("c1:01", { ph1: ph, ph2: ph })]),
            racePhaseMap: bySk([
                phase(1000, "c1:01", "A"),
                phase(2000, "c1:01", "B"),
                phase(5000, "c1:01", "A"),
                phase(8000, "c1:01", "B"),
            ]),
        });
        expect(firstToSecondMs).toBe(3000);
    });

    it("averages visible charts, and first to last only once finished", () => {
        const done = { ph1: ph, ph2: ph };
        const timings = getRaceTimings({
            charts: [{ SK: "c1" }, { SK: "c2" }, { SK: "c3", del: true }],
            history: [
                { PK: "E:Bmd", SK: "c1", at: 500 },
                { PK: "E:Bmd", SK: "c1", at: 900 }, // renamed
                { PK: "E:Bmd", SK: "c2", at: 8500 },
                { PK: "E:Bmd", SK: "c3", at: 1 },
            ],
            standingsMap: bySk([
                race("c1:01", done),
                race("c2:01", done),
                race("c2:02"),
                race("c3:01", done),
            ]),
            racePhaseMap: bySk([
                phase(1000, "c1:01", "A", { Bp: "c1:01" }),
                phase(6000, "c1:01", "B", { Bp: "c1:01" }),
                phase(10000, "c2:01", "A", { Bp: "c2:01" }),
                phase(11000, "c2:01", "B", { Bp: "c2:01" }),
                phase(20000, "c3:01", "A", { Bp: "c3:01" }),
                phase(21000, "c3:01", "B", { Bp: "c3:01" }),
            ]),
        });
        expect(timings.chartCreatedToFirstMs).toBe(1000); // 500 and 1500
        expect(timings.chartFirstToLastMs).toBe(5000);
    });

    it("loads every version of the event's races, phases and charts, and nothing else", async () => {
        await db.EventHistory.bulkPut([
            { PK: RS, SK: "c1:01", at: 1 },
            { PK: RS, SK: "c1:01", at: 2 },
            { PK: RP, SK: "1000", at: 3 },
            { PK: "E:PTCP", SK: "7", at: 4 },
            { PK: "E2:RS", SK: "1", at: 5 },
            { PK: "E:Bmd", SK: "c1", at: 6 },
        ]);
        const history = await loadRaceHistory(db, "E");
        expect(history.map((version) => version.at)).toEqual([1, 2, 3, 6]);
    });

    it("formats durations", () => {
        expect([45000, 245000, 3599600, 7800000].map(formatDuration)).toEqual([
            "45s",
            "4m 05s",
            "1h 00m",
            "2h 10m",
        ]);
    });
});

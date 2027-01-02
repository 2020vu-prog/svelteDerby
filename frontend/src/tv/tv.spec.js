import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
    getChartView,
    getFilledSlots,
    getHeatSlots,
    getTourStops,
} from "#src/tv/tvChartView.js";
import { getCarStatuses } from "#src/tv/tvCarStatus.js";
import { countLines, shareLines } from "#src/tv/tvLines.js";
import { getRecentResults, getRotation, getTvFocus } from "#src/tv/tvRaces.js";
import { normalizeTvSettings, tvChartIds } from "#src/tv/tvSettings.js";
import { getEntityFactory } from "#src/utils.js";

const factory = getEntityFactory();
const standing = (SK, at, { ph1, ph2, ...rest } = {}) =>
    factory.build({
        PK: "Test:RS",
        SK,
        at,
        cn: ["101", "102"],
        ph1,
        ph2,
        Bp: SK,
        ...rest,
    });
const byKey = (...races) =>
    Object.fromEntries(races.map((race) => [race.SK, race]));
const A_WINS = [0, 33000];
const B_WINS = [50000, 0];

describe("settings", () => {
    it("shows every panel for the whole race by default", () => {
        expect(normalizeTvSettings(undefined)).toEqual({
            orgId: "",
            chartIds: [],
            title: "",
            panels: { blocks: true, results: true, bracket: true },
            bracketSide: "right",
            bracketStats: true,
            qrCode: true,
            tourDelay: 10,
            tourPause: 6,
            bracketTime: 0,
        });
    });

    it("replaces values it does not know", () => {
        const settings = normalizeTvSettings({
            panels: { results: false, clock: true },
            bracketSide: "top",
        });
        expect(settings.panels).toEqual({
            blocks: true,
            results: false,
            bracket: true,
        });
        expect(settings.bracketSide).toBe("right");
    });

    it("forgets the bracket in a different event", () => {
        const settings = normalizeTvSettings({ orgId: "one", chartIds: ["c"] });
        expect(tvChartIds(settings, "one")).toEqual(["c"]);
        expect(tvChartIds(settings, "two")).toEqual([]);
    });
});

describe("recent results", () => {
    const races = byKey(
        standing("c:01", 10, { ph1: A_WINS }),
        standing("c:02", 30, { ph1: A_WINS, ph2: B_WINS }),
        standing("d:01", 20, { ph1: A_WINS }),
        standing("c:03", 40),
        standing("c:04", 50, { ph1: A_WINS, del: true })
    );
    const keys = (list) => list.map((race) => race.SK);

    it("lists races with results, newest first", () => {
        expect(keys(getRecentResults(races, []))).toEqual([
            "c:02",
            "d:01",
            "c:01",
        ]);
        expect(keys(getRecentResults(races, [], 1))).toEqual(["c:02"]);
    });

    it("keeps to the chosen brackets", () => {
        expect(keys(getRecentResults(races, ["c", "d"]))).toEqual([
            "c:02",
            "d:01",
            "c:01",
        ]);
        expect(keys(getRecentResults(races, ["c"]))).toEqual(["c:02", "c:01"]);
    });

    it("sorts by when the race was run, not when it was edited", () => {
        const edited = { ...races["c:01"], at: 99, raceAt: 10 };
        edited.hasResults = () => true;
        expect(getRecentResults({ edited, b: races["c:02"] }, [])[0].SK).toBe(
            "c:02"
        );
    });
});

describe("focus", () => {
    const races = byKey(
        standing("c:01", 10, { ph1: A_WINS }),
        standing("d:07", 20, { ph1: A_WINS }),
        standing("adhoc", 30, { ph1: A_WINS, Bp: undefined })
    );
    const phase = { bracketPos: "d:08" };

    it("follows the race on the blocks", () => {
        expect(getTvFocus(phase, races, [])).toEqual({
            chartId: "d",
            heatId: "08",
            onBlocks: true,
        });
    });

    it("uses the latest bracket result while the blocks hold none", () => {
        const latest = { chartId: "d", heatId: "07", onBlocks: false };
        expect(getTvFocus(undefined, races, [])).toEqual(latest);
        expect(getTvFocus({ pt: "Trial" }, races, [])).toEqual(latest);
    });

    it("stays on the chosen bracket", () => {
        expect(getTvFocus(phase, races, ["c"])).toEqual({
            chartId: "c",
            heatId: "01",
            onBlocks: false,
        });
        expect(getTvFocus(phase, races, ["e"])).toEqual({
            chartId: "e",
            heatId: "",
            onBlocks: false,
        });
    });
});

describe("rotation", () => {
    const brackets = [
        { SK: "c", bracketName: "Stock" },
        { SK: "d", bracketName: "Masters" },
        { SK: "e", bracketName: "Empty" },
        { SK: "f", bracketName: "Gone", del: true },
    ];
    const pos = { A: { ptcp: "101" } };
    const positions = [
        { SK: "c:01", pos },
        { SK: "d:01", pos },
        { SK: "e:01", pos: { A: { disp: "bye" } } },
        { SK: "f:01", pos },
    ];

    it("takes the brackets with cars by name", () => {
        expect(getRotation(brackets, positions, [])).toEqual(["d", "c"]);
    });

    it("keeps to the chosen brackets", () => {
        expect(getRotation(brackets, positions, ["c", "e"])).toEqual(["c"]);
    });
});

describe("car statuses", () => {
    const pos = (A, B) => ({
        A: { ptcp: A, disp: "ptcp" },
        B: B && { ptcp: B, disp: "ptcp" },
    });

    it("gives each car the color of its next heat", () => {
        const statuses = getCarStatuses(
            [
                // The winner's later heat may be listed first.
                { SK: "c:05", pos: pos("101") },
                { SK: "c:01", pos: pos("101", "102") },
                { SK: "c:", pos: pos("102") },
                { SK: "c:02", pos: pos("103", "104") },
                { SK: "c:03", pos: pos("105", "106") },
                { SK: "c:04", pos: pos("107", "108") },
                { SK: "c:Place3", pos: pos("109") },
                { SK: "c:06", del: true, pos: pos("110") },
            ],
            byKey(
                standing("c:01", 1, { ph1: A_WINS, ph2: A_WINS }),
                standing("c:02", 2),
                standing("c:03", 3, { ph1: A_WINS }),
                standing("c:04", 4, { ph1: [0, 33000], ph2: [33000, 0] })
            )
        );
        expect(statuses).toEqual({
            101: "waiting",
            102: "complete",
            103: "ready",
            104: "ready",
            105: "phaseOneComplete",
            106: "phaseOneComplete",
            107: "ready",
            108: "ready",
            109: "complete",
        });
    });
});

describe("lines of cars", () => {
    it("counts wrapped lines", () => {
        expect(countLines([], 100)).toBe(1);
        expect(countLines([50, 50], 100)).toBe(1);
        expect(countLines([60, 50, 50, 10], 100)).toBe(3);
        expect(countLines([150, 20], 100)).toBe(2);
    });

    const share = (...needs) =>
        shareLines(
            needs.map(([numbers, names]) => ({ numbers, names })),
            4
        ).map(({ lines, named }) => `${lines}${named ? " named" : ""}`);

    it("gives spare lines to showing every car first", () => {
        expect(share([6, 20])).toEqual(["4"]);
        expect(share([5, 20], [2, 6])).toEqual(["2", "2"]);
        expect(share([3, 9], [2, 2], [1, 3], [4, 8])).toHaveLength(4);
    });

    it("then shows names where they fit", () => {
        expect(share([1, 4])).toEqual(["4 named"]);
        expect(share([1, 3], [1, 2])).toEqual(["1", "2 named"]);
        expect(share([2, 5], [1, 1])).toEqual(["2", "1 named"]);
    });
});

describe("chart view", () => {
    const charts = [
        ["AASBD/Single/06single", 1650, 1275],
        ["AASBD/Single/64single", 1800, 5800],
        ["AASBD/Double/64double", 6900, 7000],
        ["NDR/N48double", 4148, 1978],
    ];
    const panels = [
        { width: 1100, height: 980 },
        { width: 740, height: 480 },
    ];

    it.each(charts)("keeps every heat of %s in view", (name, width, height) => {
        const { imgPositions, progress } = JSON.parse(
            readFileSync(
                resolve("../backend/s3ChartData", `${name}.combined.json`),
                "utf8"
            )
        );
        const image = { width, height };
        for (const heatId of Object.keys(progress)) {
            const slots = getHeatSlots(imgPositions, heatId);
            expect(slots, heatId).toHaveLength(2);
            for (const panel of panels) {
                const view = getChartView(panel, image, slots);
                for (const slot of slots) {
                    const x = view.x + slot.left * view.scale;
                    const y = view.y + slot.top * view.scale;
                    const where = heatId;
                    expect(x, where).toBeGreaterThanOrEqual(-1);
                    expect(y, where).toBeGreaterThanOrEqual(-1);
                    expect(
                        x + slot.width * view.scale,
                        where
                    ).toBeLessThanOrEqual(panel.width + 1);
                    expect(
                        y + slot.height * view.scale,
                        where
                    ).toBeLessThanOrEqual(panel.height + 1);
                }
            }
        }
    });

    it.each(charts)("shows all the cars of %s", (name, width, height) => {
        const { imgPositions, progress } = JSON.parse(
            readFileSync(
                resolve("../backend/s3ChartData", `${name}.combined.json`),
                "utf8"
            )
        );
        const slots = Object.keys(progress).flatMap((heatId) =>
            getHeatSlots(imgPositions, heatId)
        );
        for (const panel of panels) {
            const scale = panel.width / 600;
            const start = { x: 0, y: 0 };
            const stops = getTourStops(
                panel,
                { width, height },
                slots,
                start,
                scale
            );
            for (const slot of slots) {
                const isSeen = stops.some(({ x, y }) => {
                    const left = x + slot.left * scale;
                    const top = y + slot.top * scale;
                    return (
                        left >= -1 &&
                        top >= -1 &&
                        left + slot.width * scale <= panel.width + 1 &&
                        top + slot.height * scale <= panel.height + 1
                    );
                });
                expect(isSeen, JSON.stringify(slot)).toBe(true);
            }
        }
    });

    it("finds the cars in unfinished heats and final places", () => {
        const at = (left) => ({ left, top: 0 });
        const imgPositions = {
            "01A": at(1),
            "01B": at(2),
            "02A": at(3),
            "03A": at(4),
            "04A": at(5),
            Place1: at(6),
            Place2: at(7),
        };
        const pos = { A: { ptcp: "101" } };
        const filled = getFilledSlots(
            imgPositions,
            [
                { SK: "c:01", pos: { ...pos, B: { disp: "bye" } } },
                { SK: "c:02", del: true, pos },
                { SK: "c:03", pos },
                { SK: "c:04", pos },
                { SK: "c:Place1", pos },
            ],
            byKey(
                standing("c:03", 10, { ph1: A_WINS, ph2: A_WINS }),
                standing("c:04", 20, { ph1: A_WINS })
            )
        );
        expect(filled.map((slot) => slot.left)).toEqual([1, 5, 6]);
    });

    it("skips the empty part of a chart", () => {
        const slot = (left, top) => ({ left, top, width: 175, height: 30 });
        const near = [slot(50, 50), slot(50, 100)];
        const far = [slot(2700, 1800)];
        const stops = getTourStops(
            { width: 600, height: 500 },
            { width: 3000, height: 2000 },
            [...far, ...near],
            { x: 0, y: 0 },
            1
        );
        expect(stops).toEqual([
            { x: 0, y: 0 },
            { x: -2400, y: -1500 },
        ]);
    });

    it("shows the whole chart, centered, without a heat", () => {
        const view = getChartView(
            { width: 1000, height: 500 },
            { width: 1000, height: 1000 },
            []
        );
        expect(view).toEqual({ scale: 0.5, x: 250, y: 0 });
    });
});

import { cleanup, render, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import PaInfo from "#src/PaInfo.svelte";
import { db } from "#src/eventDb.js";
import { formatRecord } from "#src/paInfo.js";
import { getBracketSummaries, getRaceOutcomes } from "#src/paInfoBrackets.js";
import {
    doRefreshBlocks,
    driverMap,
    nextOnBlockKey,
    racePhaseMap,
    standingsMap,
} from "#src/stores.js";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";
import chart from "../../backend/s3ChartData/AASBD/Double/06double.combined.json";

const build = (json) => new EntityFactory({}).build(json);
const won = [0, 50000];
const lost = [50000, 0];
const slot = (ptcp, disp = "ptcp") => ({ ptcp, disp });
const bp = (heat, pos, extra = {}) => ({ SK: `c:${heat}`, pos, ...extra });
// A chart race; `cn` is in lane order.
const rs = (heat, cn, ph1, ph2) =>
    build({ PK: "e:RS", SK: `c:${heat}`, Bp: `c:${heat}`, cn, ph1, ph2 });
const blocks = (heat, cn, extra = {}) =>
    build({ PK: "e:RP", SK: "1000", Bp: `c:${heat}`, cn, pl: "A", ...extra });
const byId = (...list) => Object.fromEntries(list.map((s) => [s.SK, s]));
const chartData = (...positions) => ({
    brackets: [{ SK: "c", bracketName: "Stock" }],
    positions,
    progress: { c: chart.progress },
});
const drivers = { 3: { number: "3", name: "Cam" } };

describe("getRaceOutcomes", () => {
    it("names the next heat and a known opponent", () => {
        // Heat 01 sends its winner to 03A and its loser to 05A.
        const charts = chartData(
            bp("01", { A: slot("1"), B: slot("2") }),
            bp("03", { B: slot("3") })
        );
        expect(
            getRaceOutcomes(blocks("01", ["2", "1"]), "1", charts, drivers)
        ).toEqual([
            { label: "Win", text: "Heat 03 vs. 3 Cam" },
            { label: "Lose", text: "Heat 05" },
        ]);
    });

    it("says where each car went once the race is decided", () => {
        const charts = chartData(bp("07", { A: slot("1"), B: slot("2") }));
        // Car 2 starts in lane 1 and wins.
        const race = rs("07", ["2", "1"], won, won);
        const next = (car) => getRaceOutcomes(race, car, charts, {});
        expect(next("2")).toEqual([{ label: "Next", text: "Heat 09" }]);
        // 4th place, which the trophy badge shows.
        expect(next("1")).toEqual([]);
    });

    it("keeps both outcomes while phase B is still to run", () => {
        const charts = chartData(bp("01", { A: slot("1"), B: slot("2") }));
        const race = rs("01", ["1", "2"], won);
        expect(
            getRaceOutcomes(race, "1", charts, {}).map(({ label }) => label)
        ).toEqual(["Win", "Lose"]);
    });

    it("leaves out the places that the header badge shows", () => {
        const at = (heat) =>
            getRaceOutcomes(
                blocks(heat, ["1", "2"]),
                "1",
                chartData(bp(heat, { A: slot("1"), B: slot("2") })),
                {}
            );
        expect(at("07")).toEqual([{ label: "Win", text: "Heat 09" }]);
        expect(at("502")).toEqual([]);
    });

    it("resolves the first championship heat for each slot", () => {
        const charts = chartData(bp("10", { A: slot("1"), B: slot("2") }));
        const outcomes = (car) =>
            getRaceOutcomes(blocks("10", ["2", "1"]), car, charts, {});
        const text = "Heat 11 for 1st/2nd";
        expect(outcomes("1")).toEqual([{ label: "Lose", text }]);
        expect(outcomes("2")).toEqual([{ label: "Win", text }]);
    });

    it("mentions byes and heats that won't run", () => {
        const charts = chartData(
            bp("01", { A: slot("1"), B: slot("2") }),
            bp("03", { B: { disp: "bye" } }),
            bp("05", {}, { wontRun: true })
        );
        expect(
            getRaceOutcomes(blocks("01", ["1", "2"]), "1", charts, {})
        ).toEqual([
            { label: "Win", text: "Heat 03, a bye" },
            { label: "Lose", text: "Heat 05, which won't run" },
        ]);
    });

    it("is empty for races that advance nobody", () => {
        const charts = chartData(bp("01", { A: slot("1"), B: slot("2") }));
        const trial = blocks("01", ["1", "2"], { pt: "Trial" });
        const adhoc = build({ PK: "e:RP", SK: "1", cn: ["1", "2"] });
        expect(getRaceOutcomes(trial, "1", charts, {})).toEqual([]);
        expect(getRaceOutcomes(adhoc, "1", charts, {})).toEqual([]);
        expect(getRaceOutcomes(undefined, "1", charts, {})).toEqual([]);
    });
});

describe("getBracketSummaries", () => {
    it("separates contenders, cars racing for a place, and decided places", () => {
        const charts = chartData(
            bp("10", { A: slot("1"), B: slot("2") }),
            bp("502", { A: slot("5"), B: slot("10") }),
            bp("07", { A: slot("3"), B: slot("2") }),
            bp("Place4", { Place4: slot("3") }),
            bp("01", { A: slot("1"), B: { disp: "bye", ptcp: ":bye:" } })
        );
        const standings = byId(rs("07", ["2", "3"], won, won));
        expect(getBracketSummaries(charts, standings)).toEqual([
            {
                chartId: "c",
                name: "Stock",
                total: 5,
                contenders: ["1", "2"],
                others: ["5", "10"],
                places: [{ place: 4, carNumber: "3" }],
            },
        ]);
    });

    it("leaves out forfeited cars and heats that won't run", () => {
        const charts = chartData(
            bp("03", { A: slot("1"), B: slot("2", "forfeit") }),
            bp("502", { A: slot("5"), B: slot("6") }, { wontRun: true }),
            bp("08", { A: slot("1") })
        );
        const [summary] = getBracketSummaries(charts, {});
        expect(summary).toMatchObject({
            total: 4,
            contenders: ["1"],
            others: [],
        });
    });

    it("lists the current chart first, finished ones last, and skips empty ones", () => {
        const racing = (id) => ({ SK: `${id}:01`, pos: { A: slot("1") } });
        const charts = {
            brackets: ["a", "b", "c", "d", "e"].map((SK) => ({
                SK,
                bracketName: SK,
                del: SK === "e",
            })),
            positions: [
                { SK: "a:Place1", pos: { Place1: slot("1") } },
                racing("b"),
                racing("c"),
                racing("e"),
            ],
            progress: {},
        };
        expect(
            getBracketSummaries(charts, {}, "c").map(({ name }) => name)
        ).toEqual(["c", "b", "a"]);
    });
});

it("words records for reading aloud", () => {
    expect(formatRecord({ raced: 4, won: 3, tied: 0 })).toBe("3 won, 1 lost");
    expect(formatRecord({ raced: 3, won: 1, tied: 1 })).toBe(
        "1 won, 1 lost, 1 tied"
    );
    expect(formatRecord({ raced: 0, won: 0, tied: 0 })).toBe("");
});

describe("PaInfo", () => {
    const clear = async () => {
        await Promise.all(db.tables.map((table) => table.clear()));
        for (const store of [driverMap, racePhaseMap, standingsMap]) {
            store.set({});
        }
        nextOnBlockKey.set("");
        doRefreshBlocks.set(0);
    };
    beforeEach(clear);
    afterEach(async () => {
        cleanup();
        await clear();
    });

    it("shows records, outcomes, brackets and event totals", async () => {
        await db.BracketMetaData.put({
            SK: "c",
            bracketName: "Stock",
            jsonPath: "06.json",
        });
        await db.BmdJson.put({ SK: "c", ...chart });
        await db.BracketPos.bulkPut([
            bp("01", { A: slot("1"), B: slot("2") }),
            bp("03", { A: slot("1"), B: slot("3") }),
            bp("05", { A: slot("2") }),
        ]);
        driverMap.set({
            1: { number: "1", name: "Ann", pName: "AN" },
            2: { number: "2", name: "Bo" },
            ...drivers,
        });
        standingsMap.set(byId(rs("01", ["1", "2"], won, won)));
        racePhaseMap.set({
            900: blocks("01", ["1", "2"], { SK: "900", phr: won }),
            1000: blocks("03", ["1", "3"]),
        });
        nextOnBlockKey.set("1000");
        render(PaInfo);

        const next = within(
            screen.getByRole("region", { name: "Next on Blocks" })
        );
        expect(await next.findAllByText("Heat 08")).toHaveLength(2);
        const ann = within(next.getByLabelText("Lane 1: car 1"));
        expect(ann.getByText("1 won, 0 lost")).toBeTruthy();
        expect(ann.getByText("2 won, 0 lost")).toBeTruthy();
        expect(ann.getByText("AN")).toBeTruthy();
        const cam = within(next.getByLabelText("Lane 2: car 3"));
        expect(cam.getByText("None finished yet")).toBeTruthy();

        const finish = within(
            screen.getByRole("region", { name: "Most Recent Finish" })
        );
        expect(finish.getByText("Heat 03 vs. 3 Cam")).toBeTruthy();

        expect(screen.getByText("3 of 3 still racing")).toBeTruthy();
        const event = within(
            screen.getByRole("region", { name: "Event so far" })
        );
        expect(event.getByText("Drivers").nextElementSibling.textContent).toBe(
            "3"
        );
        const lanes = within(
            screen.getByRole("region", { name: "Phase wins by lane" })
        );
        const figure = (label) =>
            lanes.getByText(label).parentElement.textContent;
        expect(figure("Lane 1")).toContain("by 050 on average");
        expect(figure("Lane 2")).not.toContain("average");
        expect(figure("Average phase")).toContain("Lane 1 by 050");
        expect(lanes.queryByText("Ties")).toBeNull();
    });

    it("renders with nothing loaded", () => {
        render(PaInfo);
        expect(screen.getByText("Starting blocks are empty.")).toBeTruthy();
        expect(screen.queryByText("Brackets")).toBeNull();
        expect(screen.queryByText("Phase wins by lane")).toBeNull();
    });
});

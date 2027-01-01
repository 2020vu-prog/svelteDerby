import { describe, expect, it } from "vitest";
import { getChartInfo, getDivision } from "#src/chart/chartInfo.js";

describe("getDivision", () => {
    it.each([
        ["Sat AM Stock", "Stock"],
        ["Sun Super Stock", "Super Stock"],
        ["sat pm superstock", "Super Stock"],
        ["Sat PM SS", "SS"],
        ["Sun Double Masters", "Masters"],
        ["Sat AM Legacy", ""],
        ["Class A", ""],
        ["Stockton Open", ""],
        [undefined, ""],
    ])("%s gives '%s'", (name, division) => {
        expect(getDivision(name)).toBe(division);
    });
});

describe("getChartInfo", () => {
    const at = (hour, minute) => new Date(2026, 5, 20, hour, minute).getTime();
    const time = (ms) =>
        new Date(ms).toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
        });
    const car = (ptcp) => ({ status: "ptcp", ptcp });
    const bye = { status: "bye" };
    const position = (heat, A, B) => ({ SK: `c1:${heat}`, pos: { A, B } });
    const phase = (heat, ms, extra) => ({
        SK: String(ms),
        Bp: `c1:${heat}`,
        phr: [0, 1],
        ...extra,
    });
    const raced = {
        chartId: "c1",
        bracketPositions: [
            position("01", car("101"), car("102")),
            position("02", car("101"), car("102")),
        ],
        racePhases: [
            phase("02", at(11, 5)),
            phase("01", at(9, 14)),
            phase("01", at(9, 20)),
        ],
    };

    it("leaves everything but the city and division blank before racing", () => {
        expect(
            getChartInfo({
                chartId: "c1",
                chartName: "Sat Stock",
                orgName: "Akron",
            })
        ).toEqual({
            RaceCity: "Akron",
            Division: "Stock",
            Date: "",
            StartTime: "",
            EndTime: "",
            CarCount: "",
        });
    });

    it("gives the date, first and last times, and each car once", () => {
        expect(getChartInfo(raced)).toMatchObject({
            Date: new Date(at(9, 14)).toLocaleDateString(),
            StartTime: time(at(9, 14)),
            EndTime: time(at(11, 5)),
            CarCount: "2",
        });
    });

    it("moves the end time forward as races are run", () => {
        const next = phase("03", at(11, 30), { phr: undefined });
        expect(
            getChartInfo({
                ...raced,
                racePhases: [...raced.racePhases, next],
            })
        ).toMatchObject({
            StartTime: time(at(9, 14)),
            EndTime: time(at(11, 30)),
        });
    });

    it("does not count a bye as a car", () => {
        const info = getChartInfo({
            ...raced,
            bracketPositions: [position("01", car("101"), bye)],
        });
        expect(info.CarCount).toBe("1");
    });

    it("ignores deleted races and other charts", () => {
        const info = getChartInfo({
            ...raced,
            racePhases: [
                ...raced.racePhases,
                phase("01", at(8, 0), { del: true }),
                phase("01", at(7, 0), { Bp: "c10:01" }),
                phase("01", at(6, 0), { Bp: undefined }),
            ],
            bracketPositions: [
                ...raced.bracketPositions,
                { SK: "c10:01", pos: { A: car("999") } },
            ],
        });
        expect(info.StartTime).toBe(time(at(9, 14)));
        expect(info.CarCount).toBe("2");
    });
});

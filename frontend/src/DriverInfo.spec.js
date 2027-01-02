import { cleanup, render, waitFor, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import DriverInfo from "#src/DriverInfo.svelte";
import {
    getDriverPlacements,
    getDriverRaces,
    getDriverStats,
} from "#src/driverInfo.js";
import { db } from "#src/eventDb.js";
import { doRefreshBlocks, driverMap, standingsMap } from "#src/stores.js";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";

// ph1/ph2 are microsecond pairs; ph[1] - ph[0] > 0 means the first car won.
const rs = (SK, cn, ph1, ph2, extra = {}) =>
    new EntityFactory({}).build({ PK: "e:RS", SK, cn, ph1, ph2, ...extra });
const byId = (...list) => Object.fromEntries(list.map((s) => [s.SK, s]));
const won = (ms) => [0, ms * 1000];
const lost = (ms) => [ms * 1000, 0];

describe("getDriverStats", () => {
    it("counts phases and heats from either lane", () => {
        const map = byId(
            rs("1", ["42", "7"], won(100), won(50)),
            rs("2", ["7", "42"], won(30), lost(80))
        );
        expect(getDriverStats(map, "42")).toEqual({
            phases: {
                raced: 4,
                won: 3,
                tied: 0,
                winPercentage: 75,
                averageWinTime: 77,
            },
            heats: {
                raced: 2,
                won: 2,
                tied: 0,
                winPercentage: 100,
                averageWinTime: 100,
            },
        });
        expect(getDriverStats(map, "7").heats.won).toBe(0);
    });

    it("does not count a heat until both phases have results", () => {
        const map = byId(
            rs("1", ["42", "7"], won(100)),
            rs("2", ["42", "7"]),
            rs("3", ["42", "7"], won(10), won(10), { del: true })
        );
        const { phases, heats } = getDriverStats(map, "42");
        expect(phases).toMatchObject({ raced: 1, won: 1 });
        expect(heats).toMatchObject({ raced: 0, averageWinTime: null });
    });

    it("counts ties as raced but not won, and keeps them out of the average", () => {
        const map = byId(
            rs("1", ["42", "7"], won(20), lost(20)),
            rs("2", ["42", "7"], [5, 5], won(60))
        );
        const { phases, heats } = getDriverStats(map, "42");
        expect(phases).toMatchObject({
            raced: 4,
            won: 2,
            tied: 1,
            averageWinTime: 40,
        });
        expect(heats).toMatchObject({
            raced: 2,
            won: 1,
            tied: 1,
            averageWinTime: 60,
        });
    });

    it("matches car numbers stored as numbers, but never partially", () => {
        const map = byId(rs("1", [42, 7], won(10), won(10)));
        expect(getDriverStats(map, "42").heats.won).toBe(1);
        expect(getDriverStats(map, "4").heats.raced).toBe(0);
        expect(getDriverStats(map, undefined).heats.raced).toBe(0);
    });
});

describe("getDriverPlacements", () => {
    const brackets = ["a", "b", "c", "d"].map((SK) => ({
        SK,
        bracketName: `Chart ${SK}`,
    }));
    const bp = (SK, at, ptcp = "42") => ({ SK, at, pos: { A: { ptcp } } });
    const results = (positions, map = {}) =>
        getDriverPlacements(positions, brackets, map, "42").map(
            ({ bracketName, result }) => `${bracketName}: ${result}`
        );

    it("reports a placement, Still Racing or Entered for each chart", () => {
        expect(
            results(
                [
                    bp("c:1", 4),
                    bp("a:Place2", 3),
                    bp("a:1", 1),
                    bp("b:1", 2),
                    bp("d:1", 5, "7"),
                ],
                byId(rs("b:1", ["42", "7"], won(10), null, { Bp: "b:1" }))
            )
        ).toEqual([
            "Chart a: 2nd Place",
            "Chart b: Still Racing",
            "Chart c: Entered",
        ]);
    });

    describe("after winning or losing heat 1", () => {
        const heat1 = rs("a:1", ["42", "7"], won(10), won(10), { Bp: "a:1" });
        const after = (positions, ...standings) =>
            results([bp("a:1", 1), ...positions], byId(heat1, ...standings));
        const next = (B, A = { ptcp: "42" }) => ({
            SK: "a:2",
            at: 2,
            pos: { A, B },
        });

        it("is Still Racing while the next heat is undecided", () => {
            const expected = ["Chart a: Still Racing"];
            expect(after([next(undefined)])).toEqual(expected);
            expect(after([next({ ptcp: "9" })])).toEqual(expected);
            const tied = rs("a:2", ["42", "9"], won(5), lost(5), { Bp: "a:2" });
            expect(after([next({ ptcp: "9" })], tied)).toEqual(expected);
        });

        it("is Raced once no heat is left", () => {
            const expected = ["Chart a: Raced"];
            const out = { SK: "a:", at: 3, pos: { OUT: { ptcp: "42" } } };
            const loss = rs("a:2", ["42", "9"], lost(5), lost(5), {
                Bp: "a:2",
            });
            expect(after([])).toEqual(expected);
            expect(after([out])).toEqual(expected);
            expect(after([next({ ptcp: "9" }), out], loss)).toEqual(expected);
            expect(
                after([next(undefined, { ptcp: "42", status: "forfeit" })])
            ).toEqual(expected);
        });

        it("ignores a heat won on a bye", () => {
            const bye = next({ status: "bye" });
            expect(after([bye])).toEqual(["Chart a: Raced"]);
            expect(
                after([bye, { SK: "a:3", at: 3, pos: { B: { ptcp: "42" } } }])
            ).toEqual(["Chart a: Still Racing"]);
        });
    });

    it("keeps the placement when an earlier heat is updated afterwards", () => {
        expect(results([bp("a:Place1", 1), bp("a:1", 9)])).toEqual([
            "Chart a: 1st Place",
        ]);
    });

    it("handles places past 8th, unknown charts and empty positions", () => {
        expect(
            results([
                bp("a:Place11", 1),
                bp("b:Place22", 2),
                bp("missing:1", 3),
                { SK: "c:1", at: 4 },
                { SK: "d:1", at: 5, pos: { A: null } },
            ])
        ).toEqual(["Chart a: 11th Place", "Chart b: 22nd Place"]);
    });
});

describe("getDriverRaces", () => {
    it("splits the driver's races into pending and finished, newest first", () => {
        const map = byId(
            rs("1", ["42", "7"], won(100), won(50), { at: 1 }),
            rs("2", ["9", "42"], won(20), lost(20), { at: 2 }),
            rs("3", ["42", "7"], undefined, undefined, { at: 3 }),
            rs("4", ["42", "7"], won(10), undefined, { at: 4 }),
            rs("5", ["7", "8"], won(10), won(10), { at: 5 }),
            rs("6", ["42", "8"], undefined, undefined, { at: 6, del: true })
        );
        const { pending, history } = getDriverRaces(map, "42");
        expect(pending.map((s) => s.SK)).toEqual(["4", "3"]);
        expect(history.map((s) => s.SK)).toEqual(["2", "1"]);
    });
});

describe("DriverInfo", () => {
    beforeEach(async () => {
        await Promise.all([db.BracketMetaData.clear(), db.BracketPos.clear()]);
        driverMap.set({
            42: { number: "42", name: "Ada", spon: "ACME" },
            7: { number: "7", name: "Bob" },
        });
        standingsMap.set({});
        doRefreshBlocks.set(0);
    });
    afterEach(cleanup);

    it("updates when results and placements arrive", async () => {
        const view = render(DriverInfo, { params: { number: "42" } });
        const heats = within(view.getByRole("region", { name: "Heats" }));
        expect(view.getByText("Ada")).toBeInTheDocument();
        expect(view.getByText("ACME")).toBeInTheDocument();
        expect(heats.getByText(/0 of 0/)).toBeInTheDocument();
        await view.findByText(/not been entered in any charts/);
        expect(view.container).not.toHaveTextContent(/beta/i);

        await db.BracketMetaData.put({ SK: "a", bracketName: "Stock" });
        await db.BracketPos.put({
            SK: "a:Place1",
            at: 1,
            pos: { A: { ptcp: "42" } },
        });
        standingsMap.set(byId(rs("1", ["42", "7"], won(100), won(50))));
        doRefreshBlocks.set(1);

        await waitFor(() =>
            expect(heats.getByText(/1 of 1/)).toHaveTextContent("Won: 1 of 1")
        );
        expect(heats.getByText(/150/)).toBeInTheDocument();
        expect(await view.findByText(/1st Place/)).toHaveTextContent(
            "Stock: 1st Place"
        );
    });

    it("shows placements, then pending, then race history", async () => {
        await db.BracketMetaData.put({ SK: "a", bracketName: "Stock" });
        await db.BracketPos.bulkPut([
            { SK: "a:1", at: 1, pos: { A: { ptcp: "42" }, B: { ptcp: "7" } } },
            { SK: "a:3", at: 3, pos: { A: { ptcp: "42" }, B: { ptcp: "9" } } },
        ]);
        const heat1 = rs("a:1", ["42", "7"], won(100), won(50), {
            Bp: "a:1",
            at: 1,
        });
        const heat3 = (at, ph1, ph2) =>
            rs("a:3", ["42", "9"], ph1, ph2, { Bp: "a:3", at });
        standingsMap.set(byId(heat1, heat3(2, won(120))));
        const view = render(DriverInfo, { params: { number: "42" } });

        const link = await view.findByRole("link", {
            name: "Stock: Still Racing",
        });
        expect(link).toHaveAttribute("href", "#/chartDetail/a");
        expect(
            view
                .getAllByRole("region")
                .map((region) => region.getAttribute("aria-label"))
        ).toEqual([
            "Phases",
            "Heats",
            "Placements",
            "Pending/In Progress",
            "Race History",
        ]);
        const pending = view.getByRole("region", {
            name: "Pending/In Progress",
        });
        const history = view.getByRole("region", { name: "Race History" });
        await waitFor(() =>
            expect(pending).toHaveTextContent("Stock -- Heat: 3")
        );
        expect(pending).toHaveTextContent("A: 120");
        expect(history).toHaveTextContent("Overall: 150");
        expect(history).not.toHaveTextContent("A: 120");

        // The card moves over once phase B finishes.
        standingsMap.set(byId(heat1, heat3(3, won(120), won(60))));
        await waitFor(() => expect(history).toHaveTextContent("Overall: 180"));
        expect(pending).toHaveTextContent("No pending races.");
    });

    it("follows a change of driver", async () => {
        standingsMap.set(byId(rs("1", ["42", "7"], won(100), won(50))));
        const view = render(DriverInfo, { params: { number: "42" } });
        await view.rerender({ params: { number: "7" } });
        expect(view.container.querySelector(".driver")).toHaveTextContent(
            "7 Bob"
        );
        expect(
            within(view.getByRole("region", { name: "Heats" })).getByText(
                /0 of 1/
            )
        ).toBeInTheDocument();
    });

    it("points to the driver list when no driver is given", () => {
        const view = render(DriverInfo, { params: null });
        expect(view.getByRole("link", { name: "driver list" })).toHaveAttribute(
            "href",
            "#/drivers"
        );
    });
});

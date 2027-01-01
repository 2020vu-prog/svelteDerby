import { cleanup, fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({ bmd: [], bp: [], rs: [], post: null }));

vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));
vi.mock("#src/routes/frontendPermissions.js", async () => {
    const { readable } = await import("svelte/store");
    return {
        createPermissionStore: () => readable(true),
        RoutePermission: {},
    };
});
vi.mock("#src/eventDb.js", () => {
    const table = (name) => ({
        toArray: async () => structuredClone(data[name]),
        get: async (sk) =>
            structuredClone(data[name].find(({ SK }) => SK === sk)),
        where: () => ({
            startsWith: (prefix) => {
                const rows = data[name].filter(({ SK }) =>
                    SK.startsWith(prefix)
                );
                return {
                    filter: (match) => ({
                        count: async (done) => done(rows.filter(match).length),
                    }),
                };
            },
        }),
    });
    return {
        db: {
            BracketMetaData: table("bmd"),
            BracketPos: table("bp"),
            RaceStanding: table("rs"),
            BmdJson: {
                get: async () => structuredClone(data.chartJson),
                put: vi.fn(),
                delete: vi.fn(),
            },
        },
        localConfigDb: {},
        putUserPreference: vi.fn(),
        getUserPreference: vi.fn(() => null),
    };
});
vi.mock("#src/PieProgress.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));
vi.mock("#src/RaceStanding.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));

import ChartFill from "#src/ChartFill.svelte";
import ChartList2 from "#src/ChartList2.svelte";
import ChartPosition from "#src/ChartPosition.svelte";
import { get } from "svelte/store";
import { pop } from "svelte-spa-router";
import { axios } from "#src/stores.js";
import { augmentChartState } from "#src/utils.js";

const heat = (WinnerDest, LoserDest) => ({
    "#Round": "1",
    WinnerDest,
    LoserDest,
});
const racer = (ptcp) => ({ status: "ptcp", ptcp });
const done = (SK) => ({
    PK: "org:RS",
    SK,
    cn: ["101", "102"],
    ph1: [0, 1],
    ph2: [0, 1],
});

beforeEach(() => {
    vi.clearAllMocks();
    data.bmd = [{ SK: "c", at: 1, bracketName: "Chart", jsonPath: "c.json" }];
    data.bp = [];
    data.rs = [];
    data.chartJson = {
        seeds: ["01A", "01B", "02A", "02B"],
        imgPositions: {},
        progress: {
            "01": heat("03A", "04A"),
            "02": heat("03B", "04B"),
            "03": heat("Place1", "Place2"),
            "04": heat("Place3", "Place4"),
        },
    };
    data.post = vi.fn(async () => ({ data: { status: "ok" } }));
    get(axios).post = data.post;
});
afterEach(cleanup);

describe("chart list progress", () => {
    it("leaves out heats marked as won't run", async () => {
        data.rs = [done("c:01")];
        data.bp = [{ SK: "c:04", pos: {}, wontRun: true }];
        const view = render(ChartList2);
        expect(await view.findByText(/2\/6\s+Phases Done/)).toBeInTheDocument();
    });

    it("completes once every other heat has run", async () => {
        data.rs = [done("c:01"), done("c:02"), done("c:03")];
        data.bp = [
            {
                SK: "c:04",
                pos: { A: racer("101"), B: { status: "bye" } },
                wontRun: true,
            },
        ];
        const view = render(ChartList2);
        expect(
            await view.findByText(/^\s*6\s+Phases Done/)
        ).toBeInTheDocument();
    });

    it("subtracts an unused championship runoff only once", async () => {
        data.chartJson.progress["03"] = heat(
            "(AWINS?Place1:05B)",
            "(AWINS?Place2:05A)"
        );
        data.chartJson.progress["05"] = heat("Place1", "Place2");
        data.rs = [done("c:01")];
        data.bp = [{ SK: "c:05", pos: {}, wontRun: true }];
        const view = render(ChartList2);
        // No asterisk: the extra heat is known not to run.
        expect(await view.findByText(/2\/8\s+Phases Done/)).toBeInTheDocument();
    });
});

describe("chart slots", () => {
    const state = (letter) =>
        augmentChartState(data.chartJson, "c", "04", letter);

    it("say won't run until a car arrives", async () => {
        data.bp = [{ SK: "c:04", pos: { A: racer("101") }, wontRun: true }];
        expect(await state("A")).toMatchObject({ bracketClass: "wontRun" });
        expect((await state("A")).posHtml).toContain("101");
        expect(await state("B")).toMatchObject({
            bracketClass: "wontRun",
            posHtml: " - Won't run",
        });
    });
});

describe("random fill", () => {
    it("is still offered when only won't-run marks are saved", async () => {
        data.bp = [{ SK: "c:04", pos: { A: racer("") }, wontRun: true }];
        const view = render(ChartFill, { params: { chartId: "c" } });
        expect(await view.findByText("Select Drivers")).toBeInTheDocument();
    });

    it("is not offered once a marked heat has a car", async () => {
        data.bp = [{ SK: "c:04", pos: { A: racer("101") }, wontRun: true }];
        const view = render(ChartFill, { params: { chartId: "c" } });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(view.queryByText("Select Drivers")).not.toBeInTheDocument();
    });
});

describe("heat screen", () => {
    async function open(chartPosition = "04") {
        const view = render(ChartPosition, {
            params: { chartId: "c", chartPosition },
        });
        await new Promise((resolve) => setTimeout(resolve, 20));
        return view;
    }
    const update = async (view) => {
        await fireEvent.click(view.getByRole("button", { name: "Update" }));
        return data.post.mock.calls.at(-1)[1];
    };

    it("sends the mark when it is checked", async () => {
        const view = await open();
        expect(view.getByLabelText("Won't run:")).toHaveAccessibleDescription(
            /no pending race/
        );
        await fireEvent.click(view.getByLabelText("Won't run:"));
        expect(await update(view)).toMatchObject({
            heatNumber: "04",
            wontRun: true,
        });
    });

    it("sends false when it is unchecked", async () => {
        data.bp = [{ PK: "org:Bp", SK: "c:04", pos: {}, wontRun: true }];
        const view = await open();
        expect(view.getByLabelText("Won't run:")).toBeChecked();
        await fireEvent.click(view.getByLabelText("Won't run:"));
        expect((await update(view)).wontRun).toBe(false);
    });

    it("leaves the mark out when only cars change", async () => {
        const view = await open();
        expect(await update(view)).not.toHaveProperty("wontRun");
    });

    it("stays open and can be retried when the backend refuses", async () => {
        data.post.mockResolvedValueOnce({ data: { error: "has a race" } });
        const view = await open();
        await update(view);
        await waitFor(() =>
            expect(
                view.getByRole("button", { name: "Update" })
            ).not.toBeDisabled()
        );
        expect(pop).not.toHaveBeenCalled();
    });

    it.each(["01", "02"])("has no mark for seed heat %s", async (heat) => {
        // 02 has a seed in only one position.
        data.chartJson.seeds = ["01A", "01B", "02B"];
        const view = await open(heat);
        expect(view.queryByLabelText("Won't run:")).not.toBeInTheDocument();
    });

    it("has no mark for a final place", async () => {
        const view = await open("Place3");
        expect(view.queryByLabelText("Won't run:")).not.toBeInTheDocument();
    });
});

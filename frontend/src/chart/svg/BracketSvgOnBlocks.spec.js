import { cleanup, fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { writable } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    doRefreshBlocks: writable(0),
    nextOnBlockKey: writable({}),
    racePhaseMap: writable({}),
    standingsMap: writable({}),
}));
vi.mock("#src/utils.js", () => ({
    parseHeatPos: vi.fn((position) => [position, position]),
    augmentChartState: vi.fn(async () => ({
        posHtml: " - 42 Driver",
        bracketClass: "ready",
        rsFromDexie: {},
    })),
    getHeatResultParts: vi.fn(() => []),
}));

import BracketSvg from "#src/chart/svg/BracketSvg.svelte";
import { buildPrintableSvg } from "#src/chart/svg/printSvg.js";
import { nextOnBlockKey, racePhaseMap, standingsMap } from "#src/stores.js";

const chartJson = {
    progress: {
        1: { WinnerDest: "2A", LoserDest: "OUT" },
        2: { WinnerDest: "Place1", LoserDest: "OUT" },
    },
    imgPositions: {
        "1A": { left: 20, top: 100 },
        "1B": { left: 20, top: 160 },
        "2A": { left: 220, top: 100 },
        "2B": { left: 220, top: 160 },
        Place1: { left: 420, top: 100 },
    },
};
const frames = (view) => [...view.container.querySelectorAll(".blocks-frame")];

beforeEach(() => {
    standingsMap.set({ "c:1": { phase1Results: [0, 1], at: 9 } });
    racePhaseMap.set({ 5: { rs: "c:1", phaseLiteral: "B", classKey: "5" } });
    nextOnBlockKey.set("5");
});
afterEach(cleanup);

it("borders the heat on the blocks while its column is shown", async () => {
    const view = render(BracketSvg, { chartId: "c", chartJson });
    // The statuses arrive with the default column visibility, which would undo
    // an earlier click.
    await waitFor(() =>
        expect(
            view.container.querySelector(".column-control.ready")
        ).not.toBeNull()
    );

    const heat = view.getByText("Heat 1").closest(".heat");
    const [x, y] = heat
        .getAttribute("transform")
        .match(/[\d.]+/g)
        .map(Number);
    expect(frames(view)).toHaveLength(1);
    const rect = frames(view)[0].querySelector("rect");
    expect(Number(rect.getAttribute("x"))).toBe(x - 4.5);
    expect(Number(rect.getAttribute("y"))).toBe(y - 4.5);

    await fireEvent.click(
        view.container.querySelectorAll(".column-control")[0]
    );
    expect(view.queryByText("Heat 1")).toBeNull();
    expect(frames(view)).toHaveLength(0);
});

it("leaves other charts unmarked and clears when the blocks empty", async () => {
    const other = render(BracketSvg, { chartId: "other", chartJson });
    await waitFor(() => expect(other.getByText("Heat 1")).toBeInTheDocument());
    expect(frames(other)).toHaveLength(0);
    cleanup();

    const view = render(BracketSvg, { chartId: "c", chartJson });
    await waitFor(() => expect(frames(view)).toHaveLength(1));
    nextOnBlockKey.set({});
    await waitFor(() => expect(frames(view)).toHaveLength(0));
});

it("is left out of printed charts", async () => {
    const view = render(BracketSvg, { chartId: "c", chartJson });
    await waitFor(() => expect(frames(view)).toHaveLength(1));
    const printed = buildPrintableSvg(
        view.container.querySelector(".svg-bracket svg"),
        "http://localhost/"
    );
    expect(printed.querySelector(".blocks-frame")).toBeNull();
});

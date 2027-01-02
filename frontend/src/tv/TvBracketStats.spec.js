import { cleanup, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { standingsMap } from "#src/stores.js";
import TvBracketStats from "#src/tv/TvBracketStats.svelte";
import { getEntityFactory } from "#src/utils.js";

const factory = getEntityFactory();
const race = (SK, cn, rest = {}) =>
    factory.build({ PK: "Test:RS", SK, Bp: SK, at: 1, cn, ...rest });
const slots = (A, B) => ({
    A: { ptcp: A, disp: "ptcp" },
    ...(B && { B: { ptcp: B, disp: "ptcp" } }),
});
const progress = {
    "01": { WinnerDest: "03A", LoserDest: "OUT" },
    "02": { WinnerDest: "03B", LoserDest: "OUT" },
    "03": { WinnerDest: "Place1", LoserDest: "Place2" },
};
const charts = (chartId, ...positions) => ({
    chartId,
    brackets: [{ SK: chartId, bracketName: "Stock" }],
    positions: positions.map(([heat, pos]) => ({
        SK: `${chartId}:${heat}`,
        pos,
    })),
    progress: { [chartId]: progress },
});
const first = [
    ["01", slots("101", "102")],
    ["02", slots("103", "104")],
];
const final = ["03", slots("101", "103")];
const done = { ph1: [0, 33000], ph2: [0, 33000] };

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    standingsMap.set({});
});

const colorOf = (view, car) => view.getByText(car).parentElement.className;

it("waits for the next heat to be created before changing", async () => {
    const before = {
        "c:01": race("c:01", ["101", "102"], done),
        "c:02": race("c:02", ["103", "104"], { ph1: [0, 33000] }),
    };
    standingsMap.set(before);
    const view = render(TvBracketStats, { charts: charts("c", ...first) });
    await tick();
    expect(colorOf(view, "103")).toContain("phaseOneComplete");

    // The result comes first, which alone would show 103 as out.
    const after = { ...before, "c:02": race("c:02", ["103", "104"], done) };
    standingsMap.set(after);
    await vi.advanceTimersByTimeAsync(1000);
    expect(colorOf(view, "103")).toContain("phaseOneComplete");

    await view.rerender({ charts: charts("c", ...first, final) });
    await vi.advanceTimersByTimeAsync(1000);
    standingsMap.set({ ...after, "c:03": race("c:03", ["101", "103"]) });
    await vi.advanceTimersByTimeAsync(2500);
    expect(colorOf(view, "103")).toContain("phaseOneComplete");

    await vi.advanceTimersByTimeAsync(600);
    expect(colorOf(view, "103")).toContain("ready");
    expect(colorOf(view, "104")).toContain("complete");
});

it("is not held up by updates that change nothing here", async () => {
    standingsMap.set({});
    const view = render(TvBracketStats, { charts: charts("c", ...first) });
    await tick();
    const ready = { "c:01": race("c:01", ["101", "102"]) };
    for (let i = 0; i < 4; i++) {
        standingsMap.set({ ...ready, other: race("other", ["7", "8"]) });
        await vi.advanceTimersByTimeAsync(1000);
    }
    expect(colorOf(view, "101")).toContain("ready");
});

it("changes at once to another bracket", async () => {
    const view = render(TvBracketStats, { charts: charts("c", ...first) });
    await view.rerender({ charts: charts("d", ["01", slots("201", "202")]) });
    expect(view.getByText("201")).toBeInTheDocument();
    expect(view.queryByText("101")).toBeNull();
});

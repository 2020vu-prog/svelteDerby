import { cleanup, render } from "@testing-library/svelte";
import { afterEach, describe, it, expect, vi } from "vitest";
import { writable } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    developerMode: writable(false),
    carFilter: writable(""),
    pushMessage: vi.fn(),
    raceConfig: writable({}),
    chartClickLoggerId: writable(""),
    chartClickLoggerShow: writable(false),
    getChartCacheKey: vi.fn(() => "cacheKey"),
    spinnerPanelBusy: writable(false),
    doRefreshBlocks: writable(0),
    driverMap: writable({}),
    theme: writable("blue"),
    nowDate: writable(new Date()),
}));
vi.mock("#src/eventDb.js", () => ({
    db: {
        BracketMetaData: {
            get: vi.fn(() =>
                Promise.resolve({
                    bracketName: "Test Chart",
                    imgPath: "NDR/N04double.png",
                })
            ),
        },
    },
}));
vi.mock("#src/utils.js", () => ({
    parseHeatPos: vi.fn((position) => [
        position.replace(/[A-Z]$/i, ""),
        position.slice(-1),
    ]),
    filterMatches: vi.fn(() => true),
    sleep: vi.fn(() => Promise.resolve()),
    getChartJson: vi.fn(() =>
        Promise.resolve({
            imgSize: { height: 1700, width: 2200 },
            imgPositions: {},
            seeds: ["01A", "01B"],
            progress: {},
        })
    ),
    augmentChartState: vi.fn(() => Promise.resolve({})),
}));
vi.mock("#src/storedb.js", async () => {
    const { writable } = await import("svelte/store");
    return { persistable: () => writable(0) };
});
vi.mock("#src/CarFilter.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));
vi.mock("#src/chart/svg/BracketSvg.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));
vi.mock("#src/ChartHotSpot.svelte", async () => ({
    default: (await import("#src/testing/HotSpotStub.svelte")).default,
}));
vi.mock("#src/ChartClickLogger.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));
vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));
vi.mock("axios", () => ({ default: {} }));

import ChartDetail from "#src/ChartDetail.svelte";
import ChartDetailCardList from "#src/ChartDetailCardList.svelte";
import ChartSvgPrototype from "#src/chart/svg/ChartSvgPrototype.svelte";
import { db } from "#src/eventDb.js";

afterEach(cleanup);

const dice = { name: "Randomly filled: show how" };

// Selecting the chart title cycles through these.
describe.each([
    ["image", ChartDetail],
    ["card", ChartDetailCardList],
    ["SVG", ChartSvgPrototype],
])("the %s chart view", (_, view) => {
    const open = () => render(view, { params: { chartId: "chart-1" } });

    it("shows the dice beside the name of a randomly filled chart", async () => {
        db.BracketMetaData.get.mockResolvedValueOnce({
            bracketName: "Test Chart",
            imgPath: "NDR/N04double.png",
            fill: {
                at: 1,
                seeds: [42, 0, 1],
                drivers: ["101"],
                order: ["101"],
            },
        });
        const { findByText, findByRole } = open();

        const title = await findByText("Chart Name: Test Chart");
        const button = await findByRole("button", dice);
        expect(title.closest("h3").nextElementSibling).toBe(button);
    });

    it("shows no dice when no random fill was recorded", async () => {
        const { findByText, queryByRole } = open();

        await findByText("Chart Name: Test Chart");
        await new Promise((resolve) => setTimeout(resolve));
        expect(queryByRole("button", dice)).toBeNull();
    });
});

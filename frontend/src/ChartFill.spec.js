import { cleanup, fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { get } from "svelte/store";

vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));
vi.mock("#src/eventDb.js", () => ({
    db: {
        BracketMetaData: {
            get: vi.fn(async () => ({
                SK: "chart-1",
                at: 1700000000000,
                bracketName: "Stock",
                del: false,
            })),
        },
        BracketPos: {
            where: () => ({
                startsWith: () => ({ count: (callback) => callback(0) }),
            }),
        },
    },
}));
vi.mock("#src/stores.js", async () => {
    const { writable } = await import("svelte/store");
    return {
        axios: writable({ post: vi.fn() }),
        raceConfig: writable({ baseUrl: "/api", orgId: "e1", orgIz: "Org" }),
        pushMessage: vi.fn(),
        selectedDriverList: writable(["101", "102", "103"]),
        selectedDriverMap: writable({}),
        theme: writable("blue"),
    };
});
vi.mock("#src/utils.js", () => ({
    getChartJson: vi.fn(async () => ({ seeds: ["01A", "01B", "02A", "02B"] })),
    sleep: vi.fn(async () => {}),
}));
// The real one animates with matchMedia, which jsdom lacks.
vi.mock("#src/PieProgress.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));

import { replace } from "svelte-spa-router";
import ChartFill from "#src/ChartFill.svelte";
import { axios, pushMessage } from "#src/stores.js";

const post = get(axios).post;

beforeEach(() => {
    vi.clearAllMocks();
    post.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

async function fillChart() {
    const view = render(ChartFill, { params: { chartId: "chart-1" } });
    await fireEvent.click(await view.findByText(/Fill Chart With/));
}

it("saves the draw, then fills the positions from it", async () => {
    await fillChart();
    await waitFor(() =>
        expect(replace).toHaveBeenCalledWith("/ChartDetail/chart-1")
    );

    const [[url, chart], ...positionCalls] = post.mock.calls;
    expect(url).toBe("/api/addChart");
    expect(chart).toMatchObject({
        SK: "chart-1",
        bracketName: "Stock",
        del: false,
        fill: { method: "random", drivers: ["101", "102", "103"] },
    });
    expect(chart.fill.seeds.slice(0, 2)).toEqual([42, 1700000000000]);

    const filled = {};
    for (const [positionUrl, { heatNumber, pos }] of positionCalls) {
        expect(positionUrl).toBe("/api/addChartPosition");
        for (const ab of ["A", "B"]) {
            filled[heatNumber + ab] = pos[ab].ptcp ?? pos[ab].status;
        }
    }
    const [first, second, third] = chart.fill.order;
    expect(filled).toEqual({
        "01A": first,
        "01B": second,
        "02A": third,
        "02B": "bye",
    });
});

it.each([
    // The shared axios instance rejects with the text of a response error.
    ["is refused", "No", () => post.mockRejectedValue("No")],
    ["fails", "offline", () => post.mockRejectedValue(new Error("offline"))],
])("fills nothing when saving the draw %s", async (_, reason, arrange) => {
    arrange();
    await fillChart();

    await waitFor(() =>
        expect(pushMessage).toHaveBeenCalledWith({
            type: "error",
            text: `Chart not filled, the draw could not be saved: ${reason}`,
        })
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
});

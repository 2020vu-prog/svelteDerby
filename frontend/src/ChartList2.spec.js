import { cleanup, fireEvent, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const permission = vi.hoisted(() => ({ canAddChart: true }));

vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));
vi.mock("#src/routes/frontendPermissions.js", async () => {
    const { readable } = await import("svelte/store");
    return {
        createPermissionStore: () => readable(permission.canAddChart),
        RoutePermission: { CAN_ADD_CHART: "CAN_ADD_CHART" },
    };
});
vi.mock("#src/eventDb.js", () => ({
    db: {
        BracketMetaData: { toArray: vi.fn() },
        BracketPos: { toArray: vi.fn() },
        RaceStanding: { toArray: vi.fn(() => Promise.resolve([])) },
    },
}));
vi.mock("#src/stores.js", async () => {
    const { writable } = await import("svelte/store");
    return {
        developerMode: writable(false),
        theme: writable("blue"),
        driverMap: writable({}),
        doRefreshBlocks: writable(0),
        standingsMap: writable({}),
    };
});
vi.mock("#src/utils.js", () => ({
    safeGetAt: vi.fn(),
    getChartJson: vi.fn(() => Promise.resolve(undefined)),
}));
vi.mock("#src/chart/ChartViewSelection.js", () => ({
    getSelectedChartView: () => ({ path: "/chartDetail" }),
}));

import { push } from "svelte-spa-router";
import ChartList2 from "#src/ChartList2.svelte";
import { db } from "#src/eventDb.js";
import { doRefreshBlocks } from "#src/stores.js";

beforeEach(() => {
    vi.clearAllMocks();
    permission.canAddChart = true;
    db.BracketMetaData.toArray.mockImplementation(async () => [
        { SK: "aaa", at: 1, bracketName: "Empty", jsonPath: "a.json" },
        { SK: "bbb", at: 2, bracketName: "Filled", jsonPath: "b.json" },
    ]);
    db.BracketPos.toArray.mockResolvedValue([{ SK: "bbb:01", pos: {} }]);
});
afterEach(cleanup);

it("offers the random fill only on charts with no positions", async () => {
    const view = render(ChartList2);

    const dice = await view.findByTestId("chart-fill");
    expect(view.getByText("Filled")).toBeInTheDocument();
    await fireEvent.click(dice);

    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/ChartFill/aaa");
});

it("removes the random fill once the chart gets a position", async () => {
    const view = render(ChartList2);
    await view.findByTestId("chart-fill");

    db.BracketPos.toArray.mockResolvedValue([
        { SK: "aaa:01", pos: {} },
        { SK: "bbb:01", pos: {} },
    ]);
    doRefreshBlocks.set(1);

    await waitFor(() =>
        expect(view.queryByTestId("chart-fill")).not.toBeInTheDocument()
    );
});

it("never offers the random fill without permission to add charts", async () => {
    permission.canAddChart = false;
    const view = render(ChartList2);

    await view.findByText("Empty");
    await new Promise((resolve) => setTimeout(resolve));
    expect(view.queryByTestId("chart-fill")).not.toBeInTheDocument();
});

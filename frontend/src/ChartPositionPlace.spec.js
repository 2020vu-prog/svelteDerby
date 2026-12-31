import { render, fireEvent, waitFor, cleanup } from "@testing-library/svelte";
import { afterEach, describe, it, expect, vi } from "vitest";

const { post } = vi.hoisted(() => ({
    post: vi.fn(() => Promise.resolve({ data: { status: "ok" } })),
}));
vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));
vi.mock("#src/routes/frontendPermissions.js", async () => {
    const { readable } = await import("svelte/store");
    return {
        createPermissionStore: () => readable(true),
        RoutePermission: { CHART_POSITION: "CHART_POSITION" },
    };
});
vi.mock("#src/eventDb.js", () => ({
    db: {
        BracketPos: { get: vi.fn(() => Promise.resolve(undefined)) },
        BracketMetaData: { get: vi.fn(() => Promise.resolve(undefined)) },
        RaceStanding: { get: vi.fn(() => Promise.resolve(undefined)) },
    },
}));
vi.mock("#src/stores.js", async () => {
    const { writable } = await import("svelte/store");
    return {
        raceConfig: writable({ orgId: "org.1", orgIz: "org", baseUrl: "" }),
        driverMap: writable({ 101: { name: "Ava" } }),
        doRefreshBlocks: writable(0),
        pushMessage: vi.fn(),
        axios: writable({ post }),
        nextOnBlockKey: writable(""),
        racePhaseMap: writable({}),
        theme: writable("blue"),
    };
});
vi.mock("#src/utils.js", () => ({
    participantValid: (ptcp) => ptcp && ptcp.toString().length >= 1,
    participantFocusCompletion: (ptcp) => ptcp && ptcp.toString().length == 3,
}));
vi.mock("#src/RaceStanding.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));

import ChartPosition from "#src/ChartPosition.svelte";
import { db } from "#src/eventDb.js";

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

async function open(chartPosition, pos) {
    if (pos) {
        db.BracketPos.get.mockResolvedValueOnce({
            PK: "org.1:Bp",
            SK: `chart-1:${chartPosition}`,
            pos,
        });
    }
    const view = render(ChartPosition, {
        params: { chartId: "chart-1", chartPosition },
    });
    // Let the async onMount work settle.
    await new Promise((resolve) => setTimeout(resolve, 20));
    return view;
}

describe("ChartPosition for a final place", () => {
    it("shows the one car that took the place", async () => {
        const view = await open("Place1", {
            Place1: { status: "ptcp", ptcp: "101" },
        });

        expect(view.getByRole("heading")).toHaveTextContent(/^1st Place$/);
        expect(view.getAllByRole("textbox")).toHaveLength(1);
        expect(view.getByRole("textbox")).toHaveValue("101");
        expect(view.getByText("Ava")).toBeInTheDocument();
    });

    it("shows a place taken by a bye", async () => {
        const view = await open("Place2", { Place2: { status: "bye" } });

        expect(view.getByRole("combobox")).toHaveValue("bye");
    });

    it("saves the car under the place, not as A and B", async () => {
        const view = await open("Place3");
        await fireEvent.input(view.getByRole("textbox"), {
            target: { value: "101" },
        });
        const update = view.getByRole("button", { name: "Update" });
        await waitFor(() => expect(update).toHaveFocus());
        await fireEvent.click(update);

        await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
        expect(post).toHaveBeenCalledWith(
            "/addChartPosition",
            expect.objectContaining({
                heatNumber: "Place3",
                pos: { Place3: { status: "ptcp", ptcp: "101" } },
            })
        );
    });
});

it("ChartPosition still saves both cars of a heat", async () => {
    const view = await open("01", {
        A: { status: "ptcp", ptcp: "101" },
        B: { status: "ptcp", ptcp: "102" },
    });

    expect(view.getByText("Heat: 01")).toBeInTheDocument();
    await fireEvent.click(view.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1].pos).toEqual({
        A: { status: "ptcp", ptcp: "101" },
        B: { status: "ptcp", ptcp: "102" },
    });
});

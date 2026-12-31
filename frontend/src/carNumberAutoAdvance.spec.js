import { render, fireEvent, waitFor, cleanup } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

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
        BracketMetaData: { get: vi.fn(() => Promise.resolve(undefined)) },
        BracketPos: { get: vi.fn(() => Promise.resolve(undefined)) },
        RaceStanding: { get: vi.fn(() => Promise.resolve(undefined)) },
    },
}));
vi.mock("#src/stores.js", async () => {
    const { writable } = await import("svelte/store");
    return {
        raceConfig: writable({}),
        driverMap: writable({}),
        doRefreshBlocks: writable(0),
        pushMessage: vi.fn(),
        axios: writable({}),
        nextOnBlockKey: writable(""),
        defaultPhaseType: writable("R"),
        theme: writable("blue"),
    };
});
vi.mock("#src/utils.js", () => ({
    participantValid: (ptcp) => ptcp && ptcp.toString().length >= 1,
    participantFocusCompletion: (ptcp) => ptcp && ptcp.toString().length == 3,
    getRaceTypeEmoji: () => "",
    getChartJson: vi.fn(),
}));
vi.mock("#src/RaceStanding.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));
vi.mock("#src/AuditBlocks.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));

import ChartPosition from "#src/ChartPosition.svelte";
import RaceStandingAdd from "#src/RaceStandingAdd.svelte";
import { db } from "#src/eventDb.js";
import { getChartJson } from "#src/utils.js";

afterEach(cleanup);

// fireEvent.input sends no key events, like paste, dictation and some
// on-screen keyboards.
describe.each([
    {
        name: "ChartPosition",
        component: ChartPosition,
        params: { chartId: "chart-1", chartPosition: "1" },
        first: "Car 1",
        second: "Car 2",
        submit: "Update",
    },
    {
        name: "RaceStandingAdd",
        component: RaceStandingAdd,
        params: { type: "RaceStanding" },
        first: "Lane 1",
        second: "Lane 2",
        submit: "Add",
    },
])("$name car number auto-advance", (screen) => {
    let first, second, submit;
    const enter = (input, value) =>
        fireEvent.input(input, { target: { value } });

    beforeEach(async () => {
        const view = render(screen.component, { params: screen.params });
        // Let the async onMount work settle.
        await new Promise((resolve) => setTimeout(resolve));
        first = view.getByPlaceholderText(screen.first);
        second = view.getByPlaceholderText(screen.second);
        submit = view.getByRole("button", { name: screen.submit });
        // Both screens start on the first car number.
        await waitFor(() => expect(first).toHaveFocus());
    });

    it("moves to the second car, then to submit, on three digits", async () => {
        await enter(first, "10");
        expect(first).toHaveFocus();
        await enter(first, "101");
        await waitFor(() => expect(second).toHaveFocus());
        await enter(second, "202");
        await waitFor(() => expect(submit).toHaveFocus());
    });

    it("returns to submit after the second car is corrected", async () => {
        await enter(first, "101");
        await enter(second, "202");
        await waitFor(() => expect(submit).toHaveFocus());

        second.focus();
        await enter(second, "203");
        await waitFor(() => expect(submit).toHaveFocus());
    });
});

describe("ChartPosition starting focus", () => {
    afterEach(() => {
        window.location.hash = "";
    });

    async function open(clickedOn, pos) {
        window.location.hash = `#/ChartPosition/chart-1/1?clickedOn=${clickedOn}`;
        db.BracketPos.get.mockResolvedValueOnce({
            PK: "org:Bp",
            SK: "chart-1:1",
            pos,
        });
        const view = render(ChartPosition, {
            params: { chartId: "chart-1", chartPosition: "1" },
        });
        // Let the async onMount work settle.
        await new Promise((resolve) => setTimeout(resolve, 20));
        return {
            first: view.getByPlaceholderText("Car 1"),
            second: view.getByPlaceholderText("Car 2"),
        };
    }
    const saved = { ptcp: "101", status: "ptcp" };

    it("is the clicked slot", async () => {
        const { second } = await open("1B", { A: saved });
        expect(second).toHaveFocus();
    });

    it("is the first car when the link names no slot", async () => {
        const { first } = await open("Place1", {});
        expect(first).toHaveFocus();
    });

    it.each(["A", "B"])("is nothing when slot %s has a car", async (slot) => {
        const { first, second } = await open(`1${slot}`, { [slot]: saved });
        expect(slot === "A" ? first : second).toHaveValue("101");
        expect(document.body).toHaveFocus();
    });
});

describe("ChartPosition seed marking", () => {
    async function open(chartJson) {
        db.BracketMetaData.get.mockResolvedValueOnce({ SK: "chart-1" });
        getChartJson.mockResolvedValueOnce(chartJson);
        const view = render(ChartPosition, {
            params: { chartId: "chart-1", chartPosition: "03" },
        });
        // Let the async onMount work settle.
        await new Promise((resolve) => setTimeout(resolve, 20));
        return ["Car 1", "Car 2"].map((label) =>
            view.getByPlaceholderText(label)
        );
    }

    it("marks only the slot that is a seed", async () => {
        const [first, second] = await open({ seeds: ["01A", "03B"] });
        expect(first.closest(".card")).not.toHaveClass("seed");
        expect(first).not.toHaveAttribute("title");
        expect(second.closest(".card")).toHaveClass("seed");
        expect(second).toHaveAttribute("title", "Seed");
    });

    it("marks nothing when the chart data is unavailable", async () => {
        const inputs = await open(undefined);
        for (const input of inputs) {
            expect(input.closest(".card")).not.toHaveClass("seed");
        }
    });
});

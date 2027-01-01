import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { writable } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    doRefreshBlocks: writable(0),
    getOrgName: vi.fn(() => "Akron"),
    orgMap: writable({ AK: { orgName: "Akron" } }),
    raceConfig: writable({ orgIz: "AK" }),
    refreshOrgMap: vi.fn(),
}));
vi.mock("#src/eventDb.js", () => {
    const empty = { toArray: vi.fn(async () => []) };
    return {
        db: { RacePhase: empty, BracketPos: empty },
    };
});

import ChartInfoOverlay from "#src/chart/ChartInfoOverlay.svelte";

afterEach(cleanup);

const setup = (props) => {
    const view = render(ChartInfoOverlay, {
        chartId: "c1",
        chartName: "Sat Stock",
        positions: {
            RaceCity: { left: 10, top: 20, width: 300 },
            Division: { left: 400, top: 20, width: 300, label: "Division:" },
            StartTime: { left: 10, top: 60, label: "Start:" },
        },
        ...props,
    });
    return (field) => view.container.querySelector(`[data-field='${field}']`);
};

it("shows known values, with a label only where one is given", () => {
    const field = setup();
    expect(field("RaceCity")).toHaveTextContent(/^Akron$/);
    expect(field("Division")).toHaveTextContent(/^Division: Stock$/);
    // No races yet: no value, so no stray label either.
    expect(field("StartTime")).toBeNull();
});

it("shows unknown fields by name while editing, and drags them", async () => {
    const field = setup({ isEditing: true });
    expect(field("StartTime")).toHaveTextContent("Start: StartTime");

    await fireEvent.mouseDown(field("StartTime"), { clientX: 0, clientY: 0 });
    await fireEvent.mouseMove(window, { clientX: 5, clientY: 7 });
    await fireEvent.mouseUp(window, { clientX: 5, clientY: 7 });

    expect(field("StartTime").style.left).toBe("15px");
    expect(field("StartTime").style.top).toBe("67px");
});

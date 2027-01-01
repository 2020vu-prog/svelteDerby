import { render, fireEvent, waitFor, cleanup } from "@testing-library/svelte";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { get } from "svelte/store";

vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));
vi.mock("#src/eventDb.js", () => ({
    db: { EventConfig: { get: vi.fn() } },
}));
vi.mock("#src/stores.js", async () => {
    const { writable } = await import("svelte/store");
    return {
        raceConfig: writable({}),
        orgMap: writable({}),
        refreshOrgMap: vi.fn(),
        setCacheKey: vi.fn(),
        driverMap: writable({}),
        pushMessage: vi.fn(),
        axios: writable({ post: vi.fn() }),
        nextOnBlockKey: writable(""),
        defaultPhaseType: writable("R"),
        theme: writable("blue"),
    };
});
vi.mock("#src/utils.js", () => ({
    participantValid: (ptcp) => ptcp && ptcp.toString().length >= 1,
    participantFocusCompletion: (ptcp) => ptcp && ptcp.toString().length == 3,
    getRaceTypeEmoji: () => "",
}));
vi.mock("#src/AuditBlocks.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));

import EventAdd from "#src/EventAdd.svelte";
import RaceStandingAdd from "#src/RaceStandingAdd.svelte";
import { axios, orgMap, raceConfig, refreshOrgMap } from "#src/stores.js";
import { db } from "#src/eventDb.js";

const event = { orgIz: "Org", orgId: "Org.1", baseUrl: "/app" };
const orgs = { Org: { blockChecks: ["Wheel pins checked", "Helmets on"] } };
const settle = () => new Promise((resolve) => setTimeout(resolve));
const post = () => get(axios).post;

beforeEach(() => {
    vi.clearAllMocks();
    post().mockResolvedValue({ data: {} });
    raceConfig.set(event);
    orgMap.set({});
    refreshOrgMap.mockImplementation(async () => {
        orgMap.set(orgs);
        return orgs;
    });
});
afterEach(cleanup);

describe("Add Blocks", () => {
    async function open(type, blockChecks) {
        raceConfig.set({ ...event, blockChecks });
        const view = render(RaceStandingAdd, { params: { type } });
        await settle();
        const enter = (lane, value) =>
            fireEvent.input(view.getByPlaceholderText(lane), {
                target: { value },
            });
        await enter("Lane 1", "101");
        await enter("Lane 2", "102");
        return { view, add: view.getByRole("button", { name: "Add" }) };
    }

    it("enables Add only once every check is ticked", async () => {
        const { view, add } = await open("RacePhase", ["Road", "Pins"]);
        const road = view.getByLabelText("Road");
        expect(add).toBeDisabled();
        await waitFor(() => expect(road).toHaveFocus());

        await fireEvent.click(road);
        expect(add).toBeDisabled();
        await fireEvent.click(view.getByLabelText("Pins"));
        expect(add).toBeEnabled();
        await fireEvent.click(road);
        expect(add).toBeDisabled();

        await fireEvent.click(road);
        await fireEvent.click(add);
        expect(post()).toHaveBeenCalledWith("/app/addBlocks", {
            orgId: "Org.1",
            orgIz: "Org",
            cn: ["101", "102"],
            pt: "R",
        });
    });

    it.each([
        ["an event without checks", "RacePhase", undefined],
        ["a pending race", "RaceStanding", ["Road"]],
    ])("asks for none on %s", async (name, type, blockChecks) => {
        const { view, add } = await open(type, blockChecks);
        expect(view.queryByRole("checkbox")).toBeNull();
        expect(add).toBeEnabled();
    });
});

describe("event settings", () => {
    async function openNew() {
        const view = render(EventAdd, {
            params: { orgIz: "Org", mode: "Add" },
        });
        const box = view.getByLabelText(/Required checks/);
        await waitFor(() =>
            expect(box).toHaveValue("Wheel pins checked\nHelmets on")
        );
        const name = view.getByPlaceholderText("Event Name");
        await fireEvent.input(name, { target: { value: "Spring" } });
        await fireEvent.keyUp(name);
        return { view, box };
    }
    const submitted = () => post().mock.calls[0][1];

    it("leaves an unedited org list for the backend to copy", async () => {
        const { view } = await openNew();
        await fireEvent.click(view.getByRole("button", { name: "Add" }));
        expect(submitted()).not.toHaveProperty("blockChecks");
    });

    it("doesn't drop the org's checks when they fail to load", async () => {
        refreshOrgMap.mockResolvedValue({});
        const view = render(EventAdd, {
            params: { orgIz: "Org", mode: "Add" },
        });
        await waitFor(() =>
            expect(view.getByLabelText(/Required checks/)).toBeEnabled()
        );
        const name = view.getByPlaceholderText("Event Name");
        await fireEvent.input(name, { target: { value: "Spring" } });
        await fireEvent.keyUp(name);
        await fireEvent.click(view.getByRole("button", { name: "Add" }));
        expect(submitted()).not.toHaveProperty("blockChecks");
    });

    it("sends a new event's own list, even when emptied", async () => {
        const { view, box } = await openNew();
        await fireEvent.input(box, { target: { value: "" } });
        await fireEvent.click(view.getByRole("button", { name: "Add" }));
        expect(submitted().blockChecks).toEqual([]);
    });

    it("loads and saves an existing event's list", async () => {
        db.EventConfig.get.mockResolvedValue({
            name: "Race",
            lcl1: "true",
            blockChecks: ["Mine"],
        });
        const view = render(EventAdd, {
            params: { orgIz: "Org", mode: "Update" },
        });
        const box = view.getByLabelText(/Required checks/);
        await waitFor(() => expect(box).toHaveValue("Mine"));
        await fireEvent.input(box, { target: { value: "Mine\n\n Two " } });
        await fireEvent.keyUp(view.getByDisplayValue("Race"));
        await fireEvent.click(view.getByRole("button", { name: "Update" }));
        expect(submitted().blockChecks).toEqual(["Mine", "Two"]);
    });
});

import { render, cleanup, fireEvent } from "@testing-library/svelte";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { writable } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    driverMap: writable({ 100: { number: "100" } }),
    standingsMap: writable({}),
    racePhaseMap: writable({}),
    raceConfig: writable({ orgId: "event1", orgIz: "TestOrg" }),
    roleMap: writable({}),
    userEmail: writable("user@example.com"),
    userId: writable("user"),
    axios: writable({ post: vi.fn() }),
    pushMessage: vi.fn(),
    developerMode: writable(false),
    theme: writable("blue"),
    doRefreshBlocks: writable(0),
    deliveryEnvelopeCount: writable(3),
    orgMap: writable({ TestOrg: {} }),
    getOrgName: () => "Test Organization",
    refreshOrgMap: vi.fn(),
}));
vi.mock("#src/eventDb.js", () => ({
    db: {
        EventConfig: { toArray: vi.fn() },
        BracketMetaData: { toArray: async () => [] },
        EventHistory: {
            count: async () => 42,
            where: () => ({ between: () => ({ toArray: async () => [] }) }),
        },
    },
}));
vi.mock("svelte-spa-router", () => ({ push: vi.fn() }));

import EventInfoPage from "#src/EventInfoPage.svelte";
import { db } from "#src/eventDb.js";
import { push } from "svelte-spa-router";
import { roleMap } from "#src/stores.js";
import RoleName from "../../backend/modules/lambdaDerby/src/shared/RoleName.js";

const setRoles = (...roles) =>
    roleMap.set({ "user@example.com": { TestOrg: roles } });

beforeEach(() => {
    vi.clearAllMocks();
    db.EventConfig.toArray.mockResolvedValue([
        { name: "Test Derby", orgIz: "TestOrg", TTL: 1800000000 },
    ]);
});
afterEach(cleanup);

describe("event info page", () => {
    it("shows event details, but no privileged controls, to everyone", async () => {
        setRoles(RoleName.REGISTRATION);
        const view = render(EventInfoPage);
        expect(await view.findByText("Test Derby")).toBeTruthy();
        expect(view.getByText("Registered: 1")).toBeTruthy();
        expect(view.getByText(/contains 42 database updates/)).toBeTruthy();
        expect(view.queryByRole("button", { name: "Edit event" })).toBeNull();
        expect(view.queryByText("Import")).toBeNull();
        expect(view.getByRole("button", { name: "Share" })).toBeTruthy();
        // race phases only
        expect(view.getByText("Export")).toBeTruthy();
        expect(view.getByText("Race Phases")).toBeTruthy();
        expect(view.queryByText("Elapsed Times")).toBeNull();
        expect(view.queryByRole("button", { name: "JSON" })).toBeNull();
    });

    it("lets a power user edit the event and transfer drivers", async () => {
        setRoles(RoleName.POWER);
        const view = render(EventInfoPage);
        expect(await view.findByText("Import")).toBeTruthy();
        expect(view.getByText("Elapsed Times")).toBeTruthy();
        // one to import drivers, one to export them
        expect(view.getAllByRole("button", { name: "JSON" })).toHaveLength(2);
        await fireEvent.click(view.getByRole("button", { name: "Edit event" }));
        expect(push).toHaveBeenCalledWith("/eventAdd/TestOrg/Update");
    });

    it("says so when no event is selected", async () => {
        db.EventConfig.toArray.mockResolvedValue([]);
        setRoles();
        const view = render(EventInfoPage);
        expect(await view.findByText("No event is selected.")).toBeTruthy();
    });
});

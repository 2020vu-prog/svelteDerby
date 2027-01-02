import { render, fireEvent, cleanup } from "@testing-library/svelte";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { writable, get } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    nextOnBlockKey: writable(""),
    racePhaseMap: writable({}),
    doRefreshBlocks: writable(0),
    raceConfig: writable({ orgIz: "Test", orgId: "", baseUrl: "/app" }),
    getCacheKey: vi.fn(() => "cache"),
    clearOldStatusMessages: writable(false),
    pushMessage: vi.fn(),
    axios: writable({ get: vi.fn() }),
    recentRefreshMs: writable(0),
    theme: writable("blue"),
    refreshOrgMap: vi.fn(),
    getOrgName: vi.fn((orgIz) => orgIz),
    orgMap: writable({ Test: {} }),
    roleMap: writable({}),
    userEmail: writable(""),
}));
vi.mock("#src/eventDb.js", () => ({ db: {}, dbReset: vi.fn() }));
vi.mock("#src/utils.js", () => ({ refreshOrgRoles: vi.fn() }));
vi.mock("svelte-spa-router", () => ({ replace: vi.fn() }));
vi.mock("#src/routes/routerStores.js", () => ({
    location: writable("/es/Test"),
    querystring: writable(""),
}));

import EventSelection from "#src/EventSelection.svelte";
import { axios } from "#src/stores.js";

const activeAt = new Date(2026, 4, 21, 12).getTime();
const archivedAt = new Date(2026, 3, 9, 12).getTime();

beforeEach(() => {
    get(axios).get.mockResolvedValue({
        data: {
            "Test:a": { orgId: "a", name: "Active Rally", at: activeAt },
            "Test:b": {
                orgId: "b",
                name: "Old Rally",
                at: archivedAt,
                archived: "true",
            },
        },
    });
});
afterEach(cleanup);

const badges = (view) =>
    [...view.container.querySelectorAll(".badge")].map((badge) =>
        badge.textContent.trim().replace(/\s+/g, " ")
    );

it("labels an active event's date as updated and an archived one's as archived", async () => {
    const view = render(EventSelection, { params: { orgIz: "Test" } });

    await view.findByText("Active Rally");
    expect(badges(view)).toEqual([
        `Updated ${new Date(activeAt).toLocaleDateString()}`,
    ]);
    expect(view.container.querySelector(".badge").style.backgroundColor).toBe(
        "blue"
    );

    await fireEvent.click(
        view.getByRole("button", { name: "View Archived Races" })
    );
    await view.findByText("Old Rally");
    expect(badges(view)).toEqual([
        `Archived ${new Date(archivedAt).toLocaleDateString()}`,
    ]);
    expect(view.container.querySelector(".badge").style.backgroundColor).toBe(
        ""
    );
});

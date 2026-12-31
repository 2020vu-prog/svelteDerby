import { render, cleanup } from "@testing-library/svelte";
import { afterEach, it, expect, vi } from "vitest";

vi.mock("#src/stores.js", async () => {
    const { writable } = await import("svelte/store");
    const orgMap = writable({});
    return {
        orgMap,
        raceConfig: writable({}),
        developerMode: writable(false),
        userEmail: writable(""),
        theme: writable("blue"),
        getCacheKey: vi.fn(),
        getOrgName: (orgIz) => orgIz,
        refreshOrgMap: vi.fn(),
    };
});
vi.mock("#src/utils.js", () => ({ refreshOrgRoles: vi.fn() }));
vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));

import OrgSelection from "#src/OrgSelection.svelte";
import { orgMap, userEmail } from "#src/stores.js";
import { refreshOrgRoles } from "#src/utils.js";

afterEach(cleanup);

const now = Math.floor(Date.now() / 1000);

it("lists organizations with open events first", async () => {
    orgMap.set({
        alpha: {},
        beta: { openEvents: [{ name: "Spring", freezesAt: now + 600 }] },
        gamma: { openEvents: [{ name: "Old", freezesAt: now - 600 }] },
    });
    const view = render(OrgSelection);

    await view.findByText("Open now");
    expect(view.getByText("1 open event")).toBeTruthy();
    expect(view.getByText("Spring")).toBeTruthy();
    expect(view.queryByText("Old")).toBeNull();
    const text = view.container.textContent;
    expect(text.indexOf("beta")).toBeLessThan(text.indexOf("alpha"));
    expect(text.indexOf("alpha")).toBeLessThan(text.indexOf("gamma"));
});

it("shows a plain list when nothing is open", async () => {
    orgMap.set({ alpha: {} });
    const view = render(OrgSelection);

    await view.findByText("alpha");
    expect(view.queryByText("Open now")).toBeNull();
    expect(view.queryByText("All other organizations")).toBeNull();
});

it("loads global roles for a logged-in user", async () => {
    userEmail.set("me@x.com");
    render(OrgSelection);
    expect(refreshOrgRoles).toHaveBeenCalledWith("*");
});

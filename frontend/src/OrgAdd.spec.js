import { render, fireEvent, waitFor, cleanup } from "@testing-library/svelte";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { get, writable } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    raceConfig: writable({ baseUrl: "/api" }),
    axios: writable({ post: vi.fn() }),
    theme: writable("blue"),
    orgMap: writable({}),
    refreshOrgMap: vi.fn(),
    setCacheKey: vi.fn(),
    pushMessage: vi.fn(),
}));
vi.mock("svelte-spa-router", () => ({ pop: vi.fn() }));

import OrgAdd from "#src/OrgAdd.svelte";
import { axios, pushMessage, refreshOrgMap } from "#src/stores.js";
import { pop } from "svelte-spa-router";

const { post } = get(axios);
const type = (input, value) => fireEvent.input(input, { target: { value } });

beforeEach(() => {
    vi.clearAllMocks();
    post.mockResolvedValue({ data: { status: "ok" } });
});
afterEach(cleanup);

it("requires a power user to add an organization", async () => {
    const view = render(OrgAdd);
    const button = view.getByRole("button", { name: "Add" });
    await type(view.getByPlaceholderText("IL:CHI2"), "NEW");
    await type(view.getByPlaceholderText("Organization Name"), "New Org");
    expect(button.disabled).toBe(true);

    await type(view.getByPlaceholderText("Display Name"), "Pat");
    expect(view.getByPlaceholderText("user@example.com").value).toBe("");
    expect(button.disabled).toBe(true);

    await type(view.getByPlaceholderText("user@example.com"), "p@x.com");
    await fireEvent.click(button);
    expect(post).toHaveBeenCalledWith("/api/addOrg", {
        orgIz: "NEW",
        orgName: "New Org",
        paUri: "",
        lcl1: "true",
        pendingRule: "1Race",
        defaultTTL: 14 * 86400,
        blockChecks: [],
        powerUserEmail: "p@x.com",
        powerUserDisplayName: "Pat",
    });
    await waitFor(() => expect(pop).toHaveBeenCalled());
});

it("loads and updates an existing organization", async () => {
    refreshOrgMap.mockResolvedValue({
        "IL:A": {
            orgName: "Old",
            lcl1: "false",
            pendingRule: "1Pair",
            paUri: "pa",
            defaultTTL: 172800,
            blockChecks: ["Wheel pins checked"],
        },
    });
    const view = render(OrgAdd, { params: { orgIz: "IL:A" } });
    await type(await view.findByDisplayValue("Old"), "Renamed");
    const checks = view.getByLabelText(/Required checks/);
    expect(checks).toHaveValue("Wheel pins checked");
    await type(checks, "Wheel pins checked\n\n Helmets on ");
    await fireEvent.click(view.getByRole("button", { name: "Update" }));
    expect(post).toHaveBeenCalledWith("/api/updateOrg", {
        orgIz: "IL:A",
        orgName: "Renamed",
        paUri: "pa",
        lcl1: "false",
        pendingRule: "1Pair",
        defaultTTL: 172800,
        blockChecks: ["Wheel pins checked", "Helmets on"],
    });
});

it("offers no form when the organization can't be loaded", async () => {
    refreshOrgMap.mockResolvedValue({});
    const view = render(OrgAdd, { params: { orgIz: "IL:A" } });
    await view.findByText("Unable to load organization [IL:A].");
    expect(view.queryByRole("button")).toBeNull();
});

it("shows the server's error and keeps the form", async () => {
    refreshOrgMap.mockResolvedValue({ "IL:A": { orgName: "Old" } });
    post.mockRejectedValue({
        response: { data: { error: "Organization not found" } },
    });
    const view = render(OrgAdd, { params: { orgIz: "IL:A" } });
    await view.findByDisplayValue("Old");
    await fireEvent.click(view.getByRole("button", { name: "Update" }));
    await waitFor(() =>
        expect(pushMessage).toHaveBeenCalledWith({
            text: "Organization [Update] failed: Organization not found",
            type: "error",
        })
    );
    expect(pop).not.toHaveBeenCalled();
    expect(view.getByDisplayValue("Old")).toBeTruthy();
});

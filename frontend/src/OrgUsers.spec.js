import {
    fireEvent,
    render,
    screen,
    waitFor,
    within,
} from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pop, push } from "svelte-spa-router";
import { get } from "svelte/store";
import OrgUserAdd from "#src/OrgUserAdd.svelte";
import OrgUserList from "#src/OrgUserList.svelte";
import { buildRoleTree } from "#src/roleHierarchy.js";
import { axios, raceConfig } from "#src/stores.js";

vi.mock("svelte-spa-router", async (original) => ({
    ...(await original()),
    pop: vi.fn(),
    push: vi.fn(),
}));

const zoe = { SK: "zoe@example.com", dn: "Zoe", roleList: ["starterLimited"] };
const old = { SK: "old@example.com" };
const edit = (user) =>
    render(OrgUserAdd, { params: { b64User: btoa(JSON.stringify(user)) } });

beforeEach(() => {
    vi.restoreAllMocks();
    pop.mockClear();
    push.mockClear();
    raceConfig.set({ orgIz: "Org", orgId: "Org.event", baseUrl: "/app" });
});

describe("OrgUserList", () => {
    it("lists users by name with their roles, and opens one to edit", async () => {
        vi.spyOn(get(axios), "get").mockResolvedValue({ data: [zoe, old] });
        const { container } = render(OrgUserList);
        await screen.findByText("Zoe");

        const names = [...container.querySelectorAll("b")];
        expect(names.map((name) => name.textContent)).toEqual([
            "old@example.com",
            "Zoe",
        ]);
        const rows = container.querySelectorAll(".user-row");
        expect(within(rows[1]).getByText("Starter Limited")).toBeTruthy();
        expect(screen.getByText("No roles")).toBeTruthy();
        expect(screen.getAllByText(/Email hash: \S+/)).toHaveLength(2);

        await fireEvent.click(screen.getByText("Zoe"));
        expect(push).toHaveBeenCalledWith(
            `/orgUserAdd/${btoa(JSON.stringify(zoe))}`
        );
    });

    it("says when the users cannot be loaded", async () => {
        vi.spyOn(get(axios), "get").mockRejectedValue(new Error("offline"));
        render(OrgUserList);
        expect(
            await screen.findByText("Unable to load the users.")
        ).toBeTruthy();
    });
});

describe("OrgUserAdd", () => {
    it("saves the checked roles", async () => {
        const post = vi.spyOn(get(axios), "post").mockResolvedValue({});
        edit(zoe);
        const limited = await screen.findByLabelText("Starter Limited");
        await waitFor(() => expect(limited.checked).toBe(true));
        expect(screen.getByLabelText("Email").disabled).toBe(true);

        await fireEvent.click(screen.getByLabelText("Video"));
        await fireEvent.click(limited);
        await fireEvent.click(screen.getByRole("button", { name: "Update" }));

        await waitFor(() => expect(pop).toHaveBeenCalledOnce());
        expect(post).toHaveBeenCalledOnce();
        expect(post.mock.calls[0][1]).toMatchObject({
            email: "zoe@example.com",
            displayName: "Zoe",
            roleList: ["video"],
        });
        expect(post.mock.calls[0][1].TTL).toBeUndefined();
    });

    it("turns the button into Delete, and allows a retry after a failure", async () => {
        const post = vi
            .spyOn(get(axios), "post")
            .mockRejectedValue(new Error("offline"));
        edit(zoe);
        await fireEvent.click(await screen.findByLabelText("Delete this user"));
        const button = screen.getByRole("button", { name: "Delete" });
        await fireEvent.click(button);

        expect(post.mock.calls[0][1].TTL).toBe(999);
        await waitFor(() => expect(button.disabled).toBe(false));
        expect(pop).not.toHaveBeenCalled();
    });
});

describe("role outline", () => {
    const outline = (nodes) =>
        Object.fromEntries(
            nodes.map((node) => [node.role, outline(node.includes)])
        );
    const find = (nodes, role) =>
        nodes.find((node) => node.role === role) ||
        nodes.map((node) => find(node.includes, role)).find(Boolean);

    it("nests each role under the roles that include it", () => {
        const tree = buildRoleTree();
        expect(outline(tree)).toEqual({
            power: {
                registration: { Announcer: {}, starterLimited: {} },
                starter: { starterLimited: {} },
                video: {},
            },
        });
        expect(find(tree, "starter").adds).toEqual(["CanDeleteBlocks"]);
        expect(find(tree, "starterLimited").adds).toEqual(["CanAddBlocks"]);
        expect(find(tree, "power").adds).not.toContain("CanAddBlocks");
    });

    it("lets a new user's email be typed", () => {
        render(OrgUserAdd);
        expect(screen.getByLabelText("Email").disabled).toBe(false);
        expect(screen.getByText("What does each role include?")).toBeTruthy();
        expect(screen.getByText(/Can Manage Events/)).toBeTruthy();
    });
});

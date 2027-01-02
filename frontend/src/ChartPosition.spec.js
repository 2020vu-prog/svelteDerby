import {
    render,
    fireEvent,
    waitFor,
    within,
    cleanup,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { get } from "svelte/store";

vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));
vi.mock("#src/routes/frontendPermissions.js", async () => {
    const { writable } = await import("svelte/store");
    const canDeleteStanding = writable(true);
    const canDeleteBlocks = writable(true);
    const stores = {
        CAN_DELETE_STANDING: canDeleteStanding,
        CAN_DELETE_BLOCKS: canDeleteBlocks,
    };
    return {
        canDeleteStanding,
        canDeleteBlocks,
        createPermissionStore: (permission) =>
            stores[permission] || writable(true),
        RoutePermission: {
            CHART_POSITION: "CHART_POSITION",
            CAN_DELETE_STANDING: "CAN_DELETE_STANDING",
            CAN_DELETE_BLOCKS: "CAN_DELETE_BLOCKS",
        },
    };
});
vi.mock("#src/eventDb.js", () => ({
    db: {
        BracketMetaData: { get: vi.fn(async () => undefined) },
        BracketPos: { get: vi.fn() },
        RaceStanding: { get: vi.fn() },
    },
}));
vi.mock("#src/stores.js", async () => {
    const { writable } = await import("svelte/store");
    return {
        raceConfig: writable({
            orgId: "event1",
            orgIz: "org",
            baseUrl: "/api",
        }),
        driverMap: writable({
            101: { name: "Alice" },
            202: { name: "Bob" },
        }),
        doRefreshBlocks: writable(0),
        pushMessage: vi.fn(),
        axios: writable({ post: vi.fn() }),
        theme: writable("blue"),
        nextOnBlockKey: writable(""),
        racePhaseMap: writable({}),
    };
});
vi.mock("#src/utils.js", () => ({
    participantValid: (ptcp) => ptcp && ptcp.toString().length >= 1,
    participantFocusCompletion: () => false,
    getChartJson: vi.fn(),
}));
vi.mock("#src/RaceStanding.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));

import ChartPosition from "#src/ChartPosition.svelte";
import {
    axios,
    nextOnBlockKey,
    pushMessage,
    racePhaseMap,
    raceConfig,
} from "#src/stores.js";
import {
    canDeleteBlocks,
    canDeleteStanding,
} from "#src/routes/frontendPermissions.js";
import { db } from "#src/eventDb.js";
import { pop } from "svelte-spa-router";

const standing = (cn, extra) => ({
    PK: "event1:RS",
    SK: "chart-1:1",
    Bp: "chart-1:1",
    cn,
    ...extra,
});

function setBlocks(rs) {
    racePhaseMap.set(rs ? { 55: { SK: "55", rs } } : {});
    nextOnBlockKey.set(rs ? "55" : "");
}

describe("ChartPosition", () => {
    let post;

    beforeEach(() => {
        vi.clearAllMocks();
        post = get(axios).post;
        canDeleteStanding.set(true);
        canDeleteBlocks.set(true);
        setBlocks(null);
        raceConfig.update((config) => ({ ...config, pendingRule: "1Race" }));
        post.mockResolvedValue({ data: {} });
        db.RaceStanding.get.mockResolvedValue(undefined);
        db.BracketPos.get.mockResolvedValue({
            PK: "event1:Bp",
            SK: "chart-1:1",
            pos: {
                A: { ptcp: "101", status: "ptcp" },
                B: { ptcp: "202", status: "ptcp" },
            },
        });
    });
    afterEach(cleanup);

    async function open() {
        const view = render(ChartPosition, {
            params: { chartId: "chart-1", chartPosition: "1" },
        });
        const first = view.getByPlaceholderText(/^Car (Number )?1$/);
        await waitFor(() => expect(first).toHaveValue("101"));
        return {
            view,
            first,
            second: view.getByPlaceholderText(/^Car (Number )?2$/),
            selects: view.getAllByRole("combobox"),
            update: () =>
                fireEvent.click(view.getByRole("button", { name: "Update" })),
        };
    }
    const setCar = (input, value) =>
        fireEvent.input(input, { target: { value } });

    async function expectSaved(view) {
        await waitFor(() => expect(pop).toHaveBeenCalledTimes(1));
        expect(post).toHaveBeenCalledTimes(1);
        expect(view.queryByRole("dialog")).toBeNull();
    }

    it.each([
        [0, "Alice", "Bob"],
        [1, "Bob", "Alice"],
    ])("hides the driver name of slot %i on a bye", async (i, name, other) => {
        const { view, selects } = await open();
        const choose = (value) =>
            fireEvent.change(selects[i], { target: { value } });
        expect(view.getByText(name)).toBeInTheDocument();
        await choose("forfeit");
        expect(view.getByText(name)).toBeInTheDocument();
        await choose("bye");
        expect(view.queryByText(name)).toBeNull();
        expect(view.getByText(other)).toBeInTheDocument();
        // The car number is kept, so the name returns with it.
        await choose("ptcp");
        expect(view.getByText(name)).toBeInTheDocument();
    });

    it("saves without asking when the heat has no race", async () => {
        const { view, first, update } = await open();
        await setCar(first, "303");
        await update();
        await expectSaved(view);
    });

    it("saves without asking when the race was deleted", async () => {
        db.RaceStanding.get.mockResolvedValue(
            standing(["101", "202"], { del: true })
        );
        const { view, first, update } = await open();
        await setCar(first, "303");
        await update();
        await expectSaved(view);
    });

    it("ignores lane order when the cars are the same", async () => {
        db.RaceStanding.get.mockResolvedValue(standing(["202", "101"]));
        const { view, update } = await open();
        await update();
        await expectSaved(view);
    });

    it("saves a forfeit without asking when the heat has no race", async () => {
        const { view, selects, update } = await open();
        await fireEvent.change(selects[1], { target: { value: "forfeit" } });
        await update();
        await expectSaved(view);
    });

    it.each([
        ["pending", {}, "because of the forfeit or bye. Its cars also can't"],
        [
            "complete",
            { ph1: [0, 1000], ph2: [0, 1000] },
            "because of the forfeit or bye, regardless of the race's result.",
        ],
    ])(
        "asks when a car in a %s race forfeits",
        async (state, results, text) => {
            db.RaceStanding.get.mockResolvedValue(
                standing(["101", "202"], results)
            );
            const { view, selects, update } = await open();
            await fireEvent.change(selects[1], {
                target: { value: "forfeit" },
            });
            await update();

            const dialog = await view.findByRole("dialog");
            expect(dialog).toHaveTextContent(
                `a ${state} race standing with cars 101 and 202, but you are marking 202 as forfeited.`
            );
            expect(dialog).toHaveTextContent(text);
            expect(dialog).not.toHaveTextContent("result will be reapplied");
            expect(post).not.toHaveBeenCalled();
            await fireEvent.click(
                view.getByRole("button", { name: "Update anyway" })
            );
            await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
            expect(post.mock.calls[0][1].pos.B.status).toBe("forfeit");
        }
    );

    it("shows a forfeit together with a changed car", async () => {
        db.RaceStanding.get.mockResolvedValue(standing(["101", "202"]));
        const { view, first, selects, update } = await open();
        await setCar(first, "303");
        await fireEvent.change(selects[1], { target: { value: "forfeit" } });
        await update();
        expect(await view.findByRole("dialog")).toHaveTextContent(
            "setting the chart to 303 and 202 (forfeit)."
        );
    });

    it("asks first, and saves nothing on cancel", async () => {
        db.RaceStanding.get.mockResolvedValue(standing(["101", "202"]));
        const { view, first, update } = await open();
        await setCar(first, "303");
        await update();

        const dialog = await view.findByRole("dialog");
        expect(dialog).toHaveTextContent("101 and 202");
        expect(dialog).toHaveTextContent("303 and 202");
        await fireEvent.click(view.getByRole("button", { name: "Cancel" }));
        await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
        expect(post).not.toHaveBeenCalled();
        expect(first).toHaveValue("303");
    });

    it.each([
        ["pending", {}],
        ["partially complete", { ph1: [0, 1000] }],
        ["complete", { ph1: [0, 1000], ph2: [0, 1000] }],
    ])("describes a %s race standing", async (state, results) => {
        db.RaceStanding.get.mockResolvedValue(
            standing(["101", "202"], results)
        );
        const { view, first, update } = await open();
        await setCar(first, "303");
        await update();
        expect(await view.findByRole("dialog")).toHaveTextContent(
            `already has a ${state} race standing with cars 101 and 202, but you are setting the chart to 303 and 202.`
        );
    });

    async function openDialog(results = {}) {
        db.RaceStanding.get.mockResolvedValue(
            standing(["101", "202"], results)
        );
        const { view, first, update } = await open();
        await setCar(first, "303");
        await update();
        return view.findByRole("dialog");
    }
    const ph1 = [0, 1000];
    const ph2 = [0, 1000];
    const oneRace = "can't be added to any other race";
    const onePair = "can't be paired in another race";
    const readvance = "result will be reapplied";

    it.each([
        ["1Race", {}, oneRace],
        [undefined, {}, oneRace], // the backend's default
        ["1Pair", {}, onePair],
        ["1Pair", { ph1 }, onePair],
        ["1Race", { ph1, ph2 }, readvance],
        ["1Pair", { ph1, ph2 }, readvance],
    ])("explains rule %s with results %j", async (rule, results, expected) => {
        raceConfig.update((config) => ({ ...config, pendingRule: rule }));
        const dialog = await openDialog(results);
        for (const text of [oneRace, onePair, readvance]) {
            if (text === expected) expect(dialog).toHaveTextContent(text);
            else expect(dialog).not.toHaveTextContent(text);
        }
    });

    it.each([
        // race, first chart car, highlighted in the race, in the chart
        [["101", "202"], "303", ["101"], ["303"]],
        [["202", "101"], "303", ["101"], ["303"]], // lanes swapped
        [["101", "202"], "202", ["101"], ["202"]], // same car twice
        [["101", "202"], "", ["101"], ["(none)"]],
        [["404", "505"], "303", ["404", "505"], ["303", "202"]],
    ])("highlights changes from race %j", async (cn, car, removed, added) => {
        db.RaceStanding.get.mockResolvedValue(standing(cn));
        const { view, first, update } = await open();
        await setCar(first, car);
        await update();
        const dialog = await view.findByRole("dialog");
        const texts = (selector) =>
            [...dialog.querySelectorAll(selector)].map((el) => el.textContent);
        expect(texts("strong.text-danger")).toEqual(removed);
        expect(texts("strong.text-success")).toEqual(added);
    });

    const deleteButtons = (dialog) =>
        [...dialog.querySelectorAll("li button")].map((el) =>
            el.textContent.trim()
        );
    const button = (dialog, name) =>
        within(dialog).getByRole("button", { name });

    it.each([
        [{}, null, [["/deleteRaceStanding", "chart-1:1", "Pending"]]],
        [{}, "chart-1:2", [["/deleteRaceStanding", "chart-1:1", "Pending"]]],
        [
            { ph1 },
            "chart-1:1",
            [
                ["/deleteRacePhase", "55", "Blocks"],
                ["/deleteRaceStanding", "chart-1:1", "A-Phase"],
                ["/deleteRaceStanding", "chart-1:1", "Pending"],
            ],
        ],
        [
            { ph1, ph2 },
            null,
            [
                ["/deleteRaceStanding", "chart-1:1", "B-Phase"],
                ["/deleteRaceStanding", "chart-1:1", "A-Phase"],
                ["/deleteRaceStanding", "chart-1:1", "Pending"],
            ],
        ],
    ])(
        "deletes step by step, then updates (results %j, blocks %s)",
        async (results, blocks, steps) => {
            setBlocks(blocks);
            const dialog = await openDialog(results);
            expect(deleteButtons(dialog)).toHaveLength(steps.length);

            for (const [i, [endpoint, SK, tgtName]] of steps.entries()) {
                expect(button(dialog, "Update anyway")).toBeEnabled();
                const [first, ...later] = dialog.querySelectorAll("li button");
                later.forEach((el) => expect(el).toBeDisabled());
                await fireEvent.click(first);
                await waitFor(() =>
                    expect(deleteButtons(dialog)).toHaveLength(
                        steps.length - i - 1
                    )
                );
                expect(post).toHaveBeenCalledTimes(i + 1);
                expect(post).toHaveBeenLastCalledWith(
                    `/api${endpoint}`,
                    expect.objectContaining({ orgId: "event1", SK, tgtName })
                );
            }

            expect(dialog).not.toHaveTextContent("If you update anyway");
            await fireEvent.click(button(dialog, "Update"));
            await waitFor(() => expect(pop).toHaveBeenCalledTimes(1));
            expect(post).toHaveBeenCalledTimes(steps.length + 1);
            expect(post.mock.lastCall[0]).toBe("/api/addChartPosition");
            expect(post.mock.lastCall[1].pos.A.ptcp).toBe("303");
        }
    );

    it("deletes a race once when clicked twice", async () => {
        const dialog = await openDialog();
        const first = dialog.querySelector("li button");
        fireEvent.click(first);
        fireEvent.click(first);
        await waitFor(() => expect(deleteButtons(dialog)).toEqual([]));
        expect(post).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["reports an error", () => ({ data: { error: "Invalid request" } })],
        ["fails", () => Promise.reject(new Error("offline"))],
    ])("keeps the step when a delete %s", async (_, respond) => {
        post.mockImplementation(async () => respond());
        const dialog = await openDialog();
        await fireEvent.click(button(dialog, "Delete the pending race"));
        await waitFor(() =>
            expect(button(dialog, "Delete the pending race")).toBeEnabled()
        );
        expect(button(dialog, "Update anyway")).toBeEnabled();
        expect(post).toHaveBeenCalledTimes(1);
    });

    it("offers only the deletes the user may do", async () => {
        setBlocks("chart-1:1");
        canDeleteStanding.set(false);
        let dialog = await openDialog({ ph1 });
        expect(deleteButtons(dialog)).toEqual([
            "Delete the race on the blocks",
        ]);
        expect(dialog).toHaveTextContent("ask someone who does");
        cleanup();

        canDeleteStanding.set(true);
        canDeleteBlocks.set(false);
        dialog = await openDialog();
        expect(deleteButtons(dialog)).toEqual(["Delete the pending race"]);
        expect(button(dialog, "Delete the pending race")).toBeDisabled();
    });

    it("can be saved again after the backend reports an error", async () => {
        post.mockResolvedValue({ data: { error: "Pending already exists" } });
        const { update } = await open();
        await update();
        await waitFor(() => expect(pushMessage).toHaveBeenCalledTimes(1));
        await update();
        await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
        expect(pop).not.toHaveBeenCalled();
    });

    it("saves once when the user confirms", async () => {
        db.RaceStanding.get.mockResolvedValue(standing(["101", "202"]));
        const { view, first, update } = await open();
        await setCar(first, "303");
        await update();

        const confirm = await view.findByRole("button", {
            name: "Update anyway",
        });
        await fireEvent.click(confirm);
        await fireEvent.click(confirm);
        await waitFor(() => expect(pop).toHaveBeenCalledTimes(1));
        expect(post).toHaveBeenCalledTimes(1);
        expect(post.mock.calls[0][1].pos.A.ptcp).toBe("303");
    });

    it("asks when a car is cleared or replaced by a bye", async () => {
        db.RaceStanding.get.mockResolvedValue(standing(["101", "202"]));
        const { view, first, selects, update } = await open();
        await setCar(first, "");
        await fireEvent.change(selects[1], { target: { value: "bye" } });
        await update();
        expect(await view.findByRole("dialog")).toHaveTextContent(
            "(none) and (none)"
        );
        expect(post).not.toHaveBeenCalled();
    });

    it("uses the race as it is when saving, not when opened", async () => {
        const { view, first, update } = await open();
        await setCar(first, "303");
        db.RaceStanding.get.mockResolvedValue(standing(["101", "202"]));
        await update();
        await view.findByRole("dialog");
        expect(post).not.toHaveBeenCalled();
    });
});

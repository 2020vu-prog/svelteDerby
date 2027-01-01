import { render, fireEvent, waitFor, cleanup } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { get } from "svelte/store";

vi.mock("svelte-spa-router", () => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("#src/routes/routerStores.js", async () => {
    const { readable } = await import("svelte/store");
    return { location: readable("/RsList/History") };
});
vi.mock("#src/routes/frontendPermissions.js", async () => {
    const { readable } = await import("svelte/store");
    return {
        createPermissionStore: () => readable(true),
        RoutePermission: {},
    };
});
vi.mock("#src/stores.js", async () => {
    const { writable } = await import("svelte/store");
    return {
        theme: writable("blue"),
        driverMap: writable({}),
        axios: writable({ post: vi.fn() }),
        raceConfig: writable({ orgId: "e", orgIz: "o", baseUrl: "/api" }),
        pushMessage: vi.fn(),
        nextOnBlockKey: writable(""),
        racePhaseMap: writable({}),
    };
});
vi.mock("#src/utils.js", () => ({ getChartJson: vi.fn() }));
vi.mock("#src/eventDb.js", () => {
    const table = () => ({ get: vi.fn() });
    return {
        db: {
            RaceStanding: table(),
            BracketPos: table(),
            BracketMetaData: table(),
        },
    };
});

import ComponentToolBar from "#src/ComponentToolBar.svelte";
import { axios, pushMessage } from "#src/stores.js";
import { getChartJson } from "#src/utils.js";
import { db } from "#src/eventDb.js";

const race = (SK, extra) => ({
    PK: "e:RS",
    SK,
    Bp: SK,
    cn: ["101", "102"],
    ...extra,
});
const ph1 = [0, 5000];
const ph2 = [0, 5000];
const fill = (table, rows) =>
    db[table].get.mockImplementation(async (key) =>
        rows.find(({ SK }) => SK === key)
    );
const post = () => get(axios).post;
const posted = () =>
    post().mock.calls.map(([url, { SK, heatNumber, tgtName }]) =>
        [url, SK || heatNumber, tgtName].filter(Boolean).join(" ")
    );

beforeEach(() => {
    vi.clearAllMocks();
    post().mockResolvedValue({ data: { status: "ok" } });
    getChartJson.mockResolvedValue({
        progress: { "01": { WinnerDest: "03A", LoserDest: "04A" } },
    });
    fill("BracketMetaData", [{ SK: "c" }]);
    fill("BracketPos", [
        { PK: "e:Bp", SK: "c:03", pos: { A: { ptcp: "101" } } },
        { PK: "e:Bp", SK: "c:04", pos: { A: { ptcp: "102" } } },
    ]);
});
afterEach(cleanup);

async function openDialog(standings) {
    fill("RaceStanding", standings);
    const view = render(ComponentToolBar, {
        dbName: "RaceStanding",
        dbKey: standings[0].SK,
        timerLink: "",
        bracketLink: "",
        cn: ["101", "102"],
    });
    await fireEvent.click(view.getByText("Delete"));
    await view.findByText("Confirm delete?");
    return view;
}
const complete = race("c:01", { ph1, ph2 });

it("cleans up the later heats, then deletes the B phase", async () => {
    const view = await openDialog([complete, race("c:03")]);
    expect(
        view.getByText(/from heat 03 and delete its pending race/)
    ).toBeInTheDocument();
    await fireEvent.click(view.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(pushMessage).toHaveBeenCalled());
    expect(posted()).toEqual([
        "/api/deleteRaceStanding c:03 Pending",
        "/api/addChartPosition 03",
        "/api/addChartPosition 04",
        "/api/deleteRaceStanding c:01 B-Phase",
    ]);
});

it("only deletes the B phase when the cleanup is unchecked", async () => {
    const view = await openDialog([complete, race("c:03")]);
    await fireEvent.click(view.getByRole("checkbox"));
    await fireEvent.click(view.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(pushMessage).toHaveBeenCalled());
    expect(posted()).toEqual(["/api/deleteRaceStanding c:01 B-Phase"]);
});

it("warns about a heat with results and leaves it alone", async () => {
    const view = await openDialog([complete, race("c:03", { ph1 })]);
    expect(view.getByRole("alert")).toHaveTextContent(
        "Car 101 already raced in heat 03"
    );
    await fireEvent.click(view.getByRole("button", { name: "Delete anyway" }));
    await waitFor(() => expect(pushMessage).toHaveBeenCalled());
    expect(posted()).toEqual([
        "/api/addChartPosition 04",
        "/api/deleteRaceStanding c:01 B-Phase",
    ]);
});

it("keeps the B phase when a cleanup step fails", async () => {
    post().mockResolvedValue({ data: { error: "Invalid request" } });
    const view = await openDialog([complete, race("c:03")]);
    await fireEvent.click(view.getByRole("button", { name: "Delete" }));
    await waitFor(() =>
        expect(pushMessage).toHaveBeenCalledWith(
            expect.objectContaining({ type: "error" })
        )
    );
    expect(posted()).toEqual(["/api/deleteRaceStanding c:03 Pending"]);
});

it("says so when the chart cannot be loaded", async () => {
    getChartJson.mockResolvedValue(undefined);
    const view = await openDialog([complete]);
    expect(view.getByText(/could not be loaded/)).toBeInTheDocument();
    await fireEvent.click(view.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(posted()).toHaveLength(1));
});

it.each([
    ["an ad hoc race", { SK: "55", PK: "e:RS", cn: ["101", "102"], ph1, ph2 }],
    ["an A phase", race("c:01", { ph1 })],
])("does not mention the chart for %s", async (_, standing) => {
    const view = await openDialog([standing]);
    expect(view.queryByRole("checkbox")).toBeNull();
    expect(getChartJson).not.toHaveBeenCalled();
});

import {
    cleanup,
    fireEvent,
    render,
    waitFor,
    within,
} from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The real one reads a file that only a build or devEnv.sh creates.
vi.mock("#src/stores.js", async (importOriginal) => ({
    ...(await importOriginal()),
    getChartCacheKey: () => "cacheKey",
}));
vi.mock("svelte-spa-router", () => ({ push: vi.fn(), replace: vi.fn() }));

import { push, replace } from "svelte-spa-router";
import TvSetup from "#src/TvSetup.svelte";
import TvView from "#src/TvView.svelte";
import { db } from "#src/eventDb.js";
import {
    driverMap,
    nextOnBlockKey,
    raceConfig,
    doRefreshBlocks,
    racePhaseMap,
    standingsMap,
    tvSettings,
} from "#src/stores.js";
import { getEntityFactory } from "#src/utils.js";

const factory = getEntityFactory();
const chart = {
    progress: {
        "01": { WinnerDest: "03A", LoserDest: "OUT" },
        "02": { WinnerDest: "03B", LoserDest: "OUT" },
        "03": { WinnerDest: "Place1", LoserDest: "Place2" },
    },
    seeds: ["01A", "01B", "02A", "02B"],
    imgPositions: {
        "01A": { left: 20, top: 100 },
        "01B": { left: 20, top: 160 },
        "02A": { left: 20, top: 260 },
        "02B": { left: 20, top: 320 },
        "03A": { left: 220, top: 180 },
        "03B": { left: 220, top: 240 },
    },
};

beforeEach(async () => {
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
    raceConfig.set({ orgId: "Test", orgIz: "T" });
    tvSettings.set({});
    driverMap.set({
        101: { name: "Ava" },
        102: { name: "Ben" },
        103: { name: "Cora" },
    });
    await db.BracketMetaData.bulkPut([
        { SK: "c", bracketName: "Stock" },
        { SK: "d", bracketName: "Masters" },
        { SK: "gone", bracketName: "Hidden", del: true },
    ]);
    await db.BmdJson.bulkPut([
        { SK: "c", ...chart },
        { SK: "d", ...chart },
    ]);
    const phase = factory.build({
        PK: "Test:RP",
        SK: "9",
        cn: ["102", "101"],
        rs: "c:01",
        Bp: "c:01",
        pl: "B",
        pt: "R",
    });
    racePhaseMap.set({ 9: phase });
    nextOnBlockKey.set("9");
    doRefreshBlocks.set(1);
    standingsMap.set({
        "c:01": factory.build({
            PK: "Test:RS",
            SK: "c:01",
            at: 5,
            cn: ["101", "102"],
            ph1: [0, 33000],
            Bp: "c:01",
        }),
    });
});
afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
});

it("shows the race cards and the chart being raced", async () => {
    const view = render(TvView);
    await waitFor(() => expect(view.getByAltText("Stock")).toBeInTheDocument());

    const blocks = view.getByRole("region", { name: "Next On Blocks" });
    await waitFor(() => expect(blocks).toHaveTextContent(/102\s*Ben/));
    expect(blocks).toHaveTextContent(/101\s*Ava\s*A: 033/);
    const results = view.getByRole("region", { name: "Recent Results" });
    expect(results.querySelectorAll(".card")).toHaveLength(1);
    expect(results).toHaveTextContent(/101\s*Ava\s*A: 033/);
    expect(view.container.querySelectorAll(".on-blocks")).toHaveLength(2);
});

it("names the chosen brackets and does not call the blocks empty", async () => {
    tvSettings.set({ orgId: "Test", chartIds: ["d"] });
    const view = render(TvView);
    expect(
        await view.findByRole("heading", { level: 1, name: "Masters" })
    ).toBeInTheDocument();
    await waitFor(() =>
        expect(view.getByAltText("Masters")).toBeInTheDocument()
    );

    expect(
        view.getByText(/No race from the brackets shown here/)
    ).toBeInTheDocument();
    expect(view.queryByText("Starting Blocks are empty")).toBeNull();
    expect(view.getByText("No results yet")).toBeInTheDocument();
    expect(view.container.querySelector(".on-blocks")).toBeNull();
});

it("keeps the bracket names under a title of one's own", async () => {
    tvSettings.set({ orgId: "Test", chartIds: ["d"], title: "Finals" });
    const view = render(TvView);
    const title = view.getByRole("heading", { level: 1, name: "Finals" });
    await waitFor(() =>
        expect(title.parentElement).toHaveTextContent("Masters")
    );
});

it("puts the latest result in place of empty blocks", async () => {
    const view = render(TvView);
    const blocks = () => view.queryByRole("region", { name: "Next On Blocks" });
    expect(blocks()).toBeInTheDocument();
    expect(view.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Live Race Results"
    );

    nextOnBlockKey.set({});
    await waitFor(() => expect(blocks()).toBeNull());
    expect(
        view.getByRole("region", { name: "Recent Results" })
    ).toHaveTextContent(/101\s*Ava\s*A: 033/);

    nextOnBlockKey.set("9");
    await waitFor(() => expect(blocks()).toBeInTheDocument());
});

it("leaves out panels that are turned off", () => {
    tvSettings.set({ panels: { blocks: false, bracket: false } });
    const view = render(TvView);

    expect(view.getAllByRole("region")).toHaveLength(1);
    expect(
        view.getByRole("region", { name: "Recent Results" })
    ).toBeInTheDocument();
});

it("keeps a finished race up until its result arrives", async () => {
    const view = render(TvView);
    const blocks = () => view.queryByRole("region", { name: "Next On Blocks" });
    await waitFor(() => expect(blocks()).toHaveTextContent(/102\s*Ben/));

    let phases, standings;
    racePhaseMap.subscribe((value) => (phases = value))();
    standingsMap.subscribe((value) => (standings = value))();
    racePhaseMap.set({
        9: factory.build({ ...phases[9], phr: [33000, 0], at: 6 }),
    });
    nextOnBlockKey.set({});
    await tick();
    expect(blocks()).toBeInTheDocument();

    standingsMap.set({
        "c:01": factory.build({
            ...standings["c:01"],
            at: 7,
            ph2: [33000, 0],
        }),
    });
    await tick();
    expect(blocks()).toBeNull();
    expect(
        view.getByRole("region", { name: "Recent Results" })
    ).toHaveTextContent(/Overall/);
});

it("lists every car of a large bracket", async () => {
    const cars = Array.from({ length: 30 }, (_, i) => String(201 + i));
    await db.BracketPos.bulkPut(
        cars.map((ptcp, i) => ({
            SK: `c:${String(i + 1).padStart(2, "0")}`,
            pos: { A: { ptcp, disp: "ptcp" } },
        }))
    );
    const view = render(TvView);
    const stats = await view.findByRole("region", { name: "Bracket stats" });
    for (const car of cars) expect(stats).toHaveTextContent(car);
    await db.BracketPos.clear();
});

it("shows a QR code for the event unless it is turned off", async () => {
    const view = render(TvView);
    const code = () => view.queryByRole("img", { name: /QR code/ });
    await waitFor(() => expect(code()?.querySelector("svg")).toBeTruthy());
    expect(
        view.getByText("Scan to view live results on your phone")
    ).toBeInTheDocument();

    tvSettings.set({ panels: { bracket: false } });
    await waitFor(() => expect(code()).toBeInTheDocument());
    tvSettings.set({ qrCode: false });
    await waitFor(() => expect(code()).toBeNull());
});

it("returns to the setup screen", async () => {
    const view = render(TvView);
    await fireEvent.click(view.getByRole("button", { name: "Exit TV view" }));
    expect(replace).toHaveBeenCalledWith("/tvSetup");
});

it("fills the screen and saves the chosen brackets", async () => {
    const requestFullscreen = vi.fn().mockResolvedValue();
    document.documentElement.requestFullscreen = requestFullscreen;
    const view = render(TvSetup);
    await fireEvent.click(await view.findByLabelText("Masters"));
    await fireEvent.click(view.getByLabelText("Stock"));
    expect(view.getByLabelText("The whole race")).not.toBeChecked();
    expect(view.queryByText("Hidden")).toBeNull();

    await fireEvent.click(view.getByRole("button", { name: "Start" }));

    expect(requestFullscreen).toHaveBeenCalled();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/tv"));
    let saved;
    tvSettings.subscribe((value) => (saved = value))();
    expect(saved).toMatchObject({ orgId: "Test", chartIds: ["d", "c"] });
    delete document.documentElement.requestFullscreen;
});

it("fills in the title from the brackets until it is changed", async () => {
    let saved;
    const stop = tvSettings.subscribe((value) => (saved = value));
    const view = render(TvSetup);
    const title = view.getByLabelText("Title at the top");
    expect(title).toHaveValue("Live Race Results");
    await fireEvent.click(await view.findByLabelText("Masters"));
    expect(title).toHaveValue("Masters");
    await fireEvent.click(view.getByLabelText("Stock"));
    expect(title).toHaveValue("Masters, Stock");

    await fireEvent.change(title, { target: { value: "Finals" } });
    expect(saved).toMatchObject({ chartIds: ["d", "c"], title: "Finals" });
    await fireEvent.change(title, { target: { value: "" } });
    expect(saved.title).toBe("");
    expect(title).toHaveValue("Masters, Stock");
    stop();
});

it("opens even where the browser refuses full screen", async () => {
    const view = render(TvSetup);
    await fireEvent.click(view.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/tv"));
});

it("leaves full screen alone when opened from an iPad Home Screen", async () => {
    const requestFullscreen = vi.fn().mockResolvedValue();
    document.documentElement.requestFullscreen = requestFullscreen;
    navigator.standalone = true;
    const setup = render(TvSetup);
    await fireEvent.click(setup.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/tv"));
    expect(requestFullscreen).not.toHaveBeenCalled();
    cleanup();

    const view = render(TvView);
    expect(view.queryByRole("button", { name: "Full screen" })).toBeNull();
    delete navigator.standalone;
    delete document.documentElement.requestFullscreen;
});

it("needs at least one panel", async () => {
    const view = render(TvSetup);
    const show = view.getByRole("group", { name: "Show" });
    for (const name of ["Next on blocks", "Recent results", "Bracket"])
        await fireEvent.click(within(show).getByLabelText(name));
    expect(view.getByRole("button", { name: "Start" })).toBeDisabled();
});

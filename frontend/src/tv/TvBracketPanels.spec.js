import { cleanup, render } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db } from "#src/eventDb.js";
import { doRefreshBlocks } from "#src/stores.js";
import TvBracketPanels from "#src/tv/TvBracketPanels.svelte";

// The real one reads a file that only a build or devEnv.sh creates.
vi.mock("#src/stores.js", async (importOriginal) => ({
    ...(await importOriginal()),
    getChartCacheKey: () => "cacheKey",
}));

// jsdom has no layout, so give everything a size.
const sizes = {
    clientWidth: 2000,
    clientHeight: 300,
    offsetWidth: 3000,
    offsetHeight: 2000,
};
const originals = {};

beforeEach(async () => {
    for (const [name, value] of Object.entries(sizes)) {
        for (const proto of [Element.prototype, HTMLElement.prototype]) {
            const own = Object.getOwnPropertyDescriptor(proto, name);
            if (!own) continue;
            originals[name] = [proto, own];
            Object.defineProperty(proto, name, {
                configurable: true,
                get: () => value,
            });
        }
    }
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
    const imgPositions = {
        "01A": { left: 20, top: 100 },
        "01B": { left: 20, top: 160 },
        "09A": { left: 20, top: 400 },
        "09B": { left: 20, top: 460 },
    };
    const chart = { progress: {}, seeds: [], imgPositions };
    await db.BracketMetaData.bulkPut([
        { SK: "c", bracketName: "Stock" },
        { SK: "d", bracketName: "Masters" },
    ]);
    await db.BmdJson.bulkPut([
        { SK: "c", ...chart },
        { SK: "d", ...chart },
    ]);
    const pos = { A: { ptcp: "101", disp: "ptcp" } };
    await db.BracketPos.bulkPut(
        ["c:01", "c:09", "d:01"].map((SK) => ({ SK, pos }))
    );
    doRefreshBlocks.set(1);
});
afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    for (const [name, [proto, own]] of Object.entries(originals))
        Object.defineProperty(proto, name, own);
    await db.BracketPos.clear();
});

const result = { chartId: "c", heatId: "01", onBlocks: false };
const props = { showQrCode: false, tourDelay: 0.05, tourPause: 0.05 };

/** Loads each chart image as it appears, and lists what is shown. */
function watch(view) {
    const seen = [];
    const timer = setInterval(() => {
        const img = view.container.querySelector("img");
        if (!img) return;
        if (!img.dataset.loaded) {
            img.dataset.loaded = "1";
            img.dispatchEvent(new Event("load"));
        }
        const { transform } = img.parentElement.style;
        const now = `${img.alt} ${transform}`;
        if (transform && seen.at(-1) !== now) seen.push(now);
    }, 5);
    return { seen, stop: () => clearInterval(timer) };
}

it("moves around each bracket in turn until a race is up", async () => {
    const view = render(TvBracketPanels, { focus: result, ...props });
    const { seen, stop } = watch(view);
    const names = () => seen.map((entry) => entry.split(" ")[0]);
    await vi.waitFor(
        () =>
            expect(names().join(" ")).toMatch(/^(Stock ?){2,}Masters.* Stock/),
        { timeout: 6000 }
    );

    await view.rerender({ focus: { ...result, chartId: "d", onBlocks: true } });
    await vi.waitFor(() => expect(names().at(-1)).toBe("Masters"));
    const { length } = seen;
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(names().slice(length).includes("Stock")).toBe(false);
    stop();
}, 10000);

it("keeps to the chosen brackets", async () => {
    const view = render(TvBracketPanels, {
        focus: result,
        chartIds: ["c"],
        ...props,
    });
    const { seen, stop } = watch(view);
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(2), {
        timeout: 6000,
    });
    expect(seen.every((entry) => entry.startsWith("Stock"))).toBe(true);
    stop();
}, 10000);

it("stays on each bracket for the time set", async () => {
    const view = render(TvBracketPanels, {
        focus: { ...result, chartId: "d" },
        ...props,
        bracketTime: 1,
    });
    const { seen, stop } = watch(view);
    const shows = (name) => () =>
        expect(seen.at(-1)?.startsWith(name)).toBe(true);
    await vi.waitFor(shows("Masters"));
    const start = Date.now();
    // Masters has one part, which would be over at once.
    await vi.waitFor(shows("Stock"), { timeout: 4000 });
    expect(Date.now() - start).toBeGreaterThan(900);
    stop();
}, 10000);

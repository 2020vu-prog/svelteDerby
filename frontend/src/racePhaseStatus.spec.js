import { cleanup, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";

vi.mock("#src/stores.js", () => ({
    doRefreshBlocks: writable(0),
    driverMap: writable({}),
    nextOnBlockKey: writable({}),
    racePhaseMap: writable({}),
    standingsMap: writable({}),
    theme: writable("blue"),
    carFilter: writable(""),
}));
vi.mock("#src/eventDb.js", () => ({ db: {} }));
vi.mock("svelte-spa-router", () => ({
    push: vi.fn(),
    pop: vi.fn(),
    replace: vi.fn(),
}));
vi.mock("#src/utils.js", () => ({
    safeGetAt: () => 0,
    fmtChartPosition: vi.fn(async () => ["Heat: 01", true]),
    getBracketLink: () => "",
    hhmmssFmt: () => "",
    getHistoryEntity: vi.fn(),
    isPendingNeeded: () => true,
    getRaceTypeEmoji: () => "",
    formatWinTime: (ms) => `${ms} ms`,
    parseHeatPos: (pos) => [pos.slice(0, -1), pos.slice(-1)],
    augmentChartState: vi.fn(async () => ({
        bracketClass: "ready",
        posHtml: "",
    })),
}));
vi.mock("#src/ComponentToolBar.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));
vi.mock("#src/CarAndDriver.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));

import {
    getRaceOnBlocks,
    getUnappliedPhaseKeys,
} from "#src/racePhaseStatus.js";
import { nextOnBlockKey, racePhaseMap, standingsMap } from "#src/stores.js";
import { getHistoryEntity } from "#src/utils.js";
import ChartDetailCardHeats from "#src/ChartDetailCardHeats.svelte";
import ChartHotSpot from "#src/ChartHotSpot.svelte";
import RacePhase from "#src/RacePhase.svelte";
import RaceStanding from "#src/RaceStanding.svelte";

const ef = new EntityFactory({});
const RACE = "chart:01";
const finished = [0, 5000000];
const byKey = (entities) =>
    Object.fromEntries(entities.map((entity) => [entity.classKey, entity]));

const standing = (extra = {}) =>
    ef.build({ PK: "e:RS", SK: RACE, at: 1000, cn: ["1", "2"], ...extra });
const phase = (SK, pl, extra = {}) =>
    ef.build({
        PK: "e:RP",
        SK,
        at: Number(SK) + 1,
        cn: pl === "A" ? ["1", "2"] : ["2", "1"],
        pt: "R",
        pl,
        rs: RACE,
        ...extra,
    });
const unapplied = (phases, rs = standing()) => [
    ...getUnappliedPhaseKeys(byKey(phases), byKey([rs])),
];
const onBlocks = (key, phases, rs = standing()) =>
    getRaceOnBlocks(key, byKey(phases), byKey([rs]));

afterEach(cleanup);

describe("getUnappliedPhaseKeys", () => {
    const a1 = phase("100", "A", { phr: finished });
    const a2 = phase("200", "A", { phr: finished });

    it("counts finished phases whose race has their result", () => {
        const b = phase("300", "B", { phr: finished });
        expect(
            unapplied([a1, b], standing({ ph1: finished, ph2: finished }))
        ).toEqual([]);
    });

    it("reports a phase deleted from its race", () => {
        expect(unapplied([a1])).toEqual(["100"]);
    });

    it("reports only the older phase after a rerun with identical times", () => {
        expect(unapplied([a1, a2], standing({ ph1: finished }))).toEqual([
            "100",
        ]);
    });

    it("compares phase keys as numbers", () => {
        const early = phase("99", "A", { phr: finished });
        expect(unapplied([early, a1], standing({ ph1: finished }))).toEqual([
            "99",
        ]);
    });

    it("reports both phases of a dead heat whose race was cleared", () => {
        const b = phase("300", "B", { phr: finished });
        expect(unapplied([a1, b])).toEqual(["100", "300"]);
    });

    it("reports phases of a deleted race", () => {
        expect(unapplied([a1], standing({ del: true }))).toEqual(["100"]);
    });

    it("waits for the race to be saved after a finish", () => {
        expect(unapplied([a1], standing({ at: 50 }))).toEqual([]);
        // The older phase is already superseded.
        expect(unapplied([a1, a2], standing({ at: 150 }))).toEqual(["100"]);
    });

    it("ignores phases on the blocks, runs with no race, and unloaded races", () => {
        expect(unapplied([phase("100", "A")])).toEqual([]);
        expect(
            unapplied([phase("100", "A", { rs: undefined, phr: finished })])
        ).toEqual([]);
        expect([...getUnappliedPhaseKeys(byKey([a1]), {})]).toEqual([]);
    });
});

describe("getRaceOnBlocks", () => {
    it("finds the race whose A phase is up", () => {
        expect(onBlocks("100", [phase("100", "A")])).toEqual({
            standingKey: RACE,
            appliedPhaseKey: null,
        });
    });

    it("finds the applied A phase, not an earlier one, while B is up", () => {
        const phases = [
            phase("99", "A", { phr: finished }), // same time, older
            phase("200", "A", { phr: finished }),
            phase("300", "B"),
        ];
        expect(onBlocks("300", phases, standing({ ph1: finished }))).toEqual({
            standingKey: RACE,
            appliedPhaseKey: "200",
        });
    });

    it("is null when no race needs what is on the blocks", () => {
        const a = phase("100", "A");
        const b = phase("100", "B");
        const trial = phase("100", "A", { rs: undefined, pt: "T" });
        expect(onBlocks({}, [a])).toBeNull(); // the app's empty blocks
        expect(onBlocks("N/A", [a])).toBeNull();
        expect(onBlocks("100", [trial])).toBeNull();
        expect(onBlocks("100", [b])).toBeNull(); // A was deleted under B
        expect(onBlocks("100", [a], standing({ del: true }))).toBeNull();
    });
});

describe("borders", () => {
    const setStores = (blocksKey, phases, rs) => {
        standingsMap.set(byKey([rs]));
        racePhaseMap.set(byKey(phases));
        nextOnBlockKey.set(blocksKey);
    };
    const old = phase("100", "A", { phr: finished });
    const applied = phase("200", "A", { phr: finished });
    const up = phase("300", "B");
    const race = standing({ ph1: finished });

    beforeEach(() => setStores("300", [old, applied, up], race));

    const marked = (view) => view.container.querySelectorAll(".onBlocks");
    const renderPhase = async (phaseKey, props = {}) => {
        const view = render(RacePhase, {
            phaseKey,
            at: 1,
            refreshTime: 1,
            ...props,
        });
        await vi.waitFor(() =>
            expect(view.container.querySelector(".card")).toBeTruthy()
        );
        return view;
    };

    it("borders only the A phase that counts toward the B phase that is up", async () => {
        for (const [phaseKey, count] of [
            ["300", 0], // on the blocks: already stands out
            ["200", 1],
            ["100", 0], // deleted from the race
        ]) {
            expect(marked(await renderPhase(phaseKey))).toHaveLength(count);
            cleanup();
        }
    });

    it("grays only the phase that no longer counts", async () => {
        const grayed = (view) => view.container.querySelectorAll(".unapplied");
        for (const [phaseKey, count] of [
            ["300", 0],
            ["200", 0],
            ["100", 1],
        ]) {
            expect(grayed(await renderPhase(phaseKey))).toHaveLength(count);
            cleanup();
        }
        getHistoryEntity.mockResolvedValue(old);
        const source = "EventHistory";
        expect(grayed(await renderPhase("100", { source }))).toHaveLength(0);
    });

    it("drops the border once the blocks are empty", async () => {
        const view = await renderPhase("200");
        expect(marked(view)).toHaveLength(1);
        setStores({}, [old, applied], race);
        await tick();
        expect(marked(view)).toHaveLength(0);
    });

    it("does not border past versions on the history page", async () => {
        getHistoryEntity.mockResolvedValue(applied);
        const source = "EventHistory";
        expect(marked(await renderPhase("200", { source }))).toHaveLength(0);
        cleanup();
        const view = render(RaceStanding, { standing: race, source });
        expect(marked(view)).toHaveLength(0);
    });

    it("borders the race on the blocks, and only that race", () => {
        const view = render(RaceStanding, { standing: race });
        expect(marked(view)).toHaveLength(1);
        cleanup();
        const other = render(RaceStanding, {
            standing: standing({ SK: "chart:02" }),
        });
        expect(marked(other)).toHaveLength(0);
    });

    it("borders both slots of the heat on the image chart", async () => {
        for (const [pos, count] of [
            ["01A", 1],
            ["01B", 1],
            ["02A", 0],
        ]) {
            const view = render(ChartHotSpot, {
                left: 1,
                top: 1,
                scale: 1,
                pos,
                chartId: "chart",
                chartJson: {},
            });
            await tick();
            expect(marked(view)).toHaveLength(count);
            cleanup();
        }
    });

    it("borders the heat in the card list", () => {
        const state = { bracketClass: "ready", posHtml: "" };
        const view = render(ChartDetailCardHeats, {
            chartId: "chart",
            heats: {
                "01": { Astate: state, Bstate: state },
                "02": { Astate: state, Bstate: state },
            },
        });
        expect(marked(view)).toHaveLength(1);
        expect(marked(view)[0].querySelectorAll(".overlay")).toHaveLength(2);
        expect(marked(view)[0]).toHaveTextContent("01A");
    });
});

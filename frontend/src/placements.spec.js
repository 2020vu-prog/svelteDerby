import { cleanup, render, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { bmdGet, bmdJsonGet, bracketPosGet } = vi.hoisted(() => ({
    bmdGet: vi.fn(),
    bmdJsonGet: vi.fn(),
    bracketPosGet: vi.fn(),
}));
vi.mock("#src/eventDb.js", () => ({
    db: {
        BracketMetaData: { get: bmdGet },
        BmdJson: { get: bmdJsonGet, put: vi.fn(), delete: vi.fn() },
        BracketPos: { get: bracketPosGet },
    },
    localConfigDb: {},
    putUserPreference: vi.fn(),
    getUserPreference: vi.fn(() => null),
}));
vi.mock("#src/CarAndDriver.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));
vi.mock("#src/CarAndDriverVertical.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));
vi.mock("#src/EllipsisButton.svelte", async () => ({
    default: (await import("#src/testing/EmptyComponent.svelte")).default,
}));

import PaInfo from "#src/PaInfo.svelte";
import RacePhase from "#src/RacePhase.svelte";
import RaceStanding from "#src/RaceStanding.svelte";
import { nextOnBlockKey, racePhaseMap, standingsMap } from "#src/stores.js";
import { getPlaceLabels } from "#src/utils.js";

const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

const progress = {
    "01": { HeatNumber: "01", WinnerDest: "07A", LoserDest: "05A" },
    "02": { HeatNumber: "02", WinnerDest: "03A", LoserDest: "OUT" },
    11: { HeatNumber: "11", WinnerDest: "13A", LoserDest: "Place4" },
    14: {
        HeatNumber: "14",
        Annotation: "Championship",
        WinnerDest: "(AWINS?Place1:15B)",
        LoserDest: "(AWINS?Place2:15A)",
    },
    15: { HeatNumber: "15", WinnerDest: "Place1", LoserDest: "Place2" },
    501: {
        HeatNumber: "501",
        Annotation: "Runoff 7/8",
        WinnerDest: "Place7",
        LoserDest: "Place8",
    },
};
const LANE_1_WINS = { ph1: [1000000, 3500000], ph2: [2000000, 4600000] };
const LANE_2_WINS = { ph1: [3500000, 1000000], ph2: [4600000, 2000000] };
const TIE = { ph1: [1000000, 2000000], ph2: [2000000, 1000000] };

const standing = (heat, props = {}) =>
    new EntityFactory({}).build({
        PK: "org:RS",
        SK: `bmd-1:${heat}`,
        Bp: `bmd-1:${heat}`,
        cn: ["101", "202"],
        at: 1,
        ...props,
    });

beforeEach(() => {
    bmdGet.mockResolvedValue({ SK: "bmd-1", bracketName: "Bracket A" });
    bmdJsonGet.mockResolvedValue({ imgPositions: {}, progress });
    bracketPosGet.mockResolvedValue({
        pos: { A: { ptcp: "101" }, B: { ptcp: "202" } },
    });
});
afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe("getPlaceLabels", () => {
    it.each([
        ["501", "W7/L8"],
        ["15", "W1/L2"],
        ["14", "W1/L2*"],
        ["11", "L4"],
        ["01", ""],
        ["02", ""],
        ["99", ""],
    ])("heat %s before results gives '%s'", async (heat, header) => {
        expect(await getPlaceLabels(standing(heat))).toEqual({
            header,
            cars: ["", ""],
            forcedSecondHeat: false,
        });
    });

    it.each([
        ["after one phase", { ph1: LANE_1_WINS.ph1 }, "W1/L2*", ["", ""]],
        ["when slot A wins", LANE_1_WINS, "", ["1st", "2nd"]],
        ["when slot B wins", LANE_2_WINS, "W1/L2*", ["", ""]],
        ["on a tie", TIE, "W1/L2*", ["", ""]],
        [
            "when slot A wins from lane 2",
            { ...LANE_2_WINS, cn: ["202", "101"] },
            "",
            ["2nd", "1st"],
        ],
    ])("first championship heat %s", async (_name, props, header, cars) => {
        expect(await getPlaceLabels(standing("14", props))).toEqual({
            header,
            cars,
            forcedSecondHeat: props === LANE_2_WINS,
        });
    });

    it("claims nothing when slot A's car is unknown", async () => {
        bracketPosGet.mockResolvedValue(undefined);
        expect(await getPlaceLabels(standing("14", LANE_2_WINS))).toEqual({
            header: "W1/L2*",
            cars: ["", ""],
            forcedSecondHeat: false,
        });
    });

    it("is empty for a race outside a bracket", async () => {
        expect(await getPlaceLabels(standing("1", { Bp: undefined }))).toEqual({
            header: "",
            cars: ["", ""],
            forcedSecondHeat: false,
        });
    });

    it("is empty when chart JSON is unavailable", async () => {
        bmdJsonGet.mockRejectedValue(new Error("no db"));
        expect((await getPlaceLabels(standing("501"))).header).toBe("");
    });
});

describe("RaceStanding header", () => {
    async function places(heat, props) {
        const { container } = render(RaceStanding, {
            standing: standing(heat, props),
        });
        await waitFor(() =>
            expect(container.textContent).toContain(`Heat: ${heat}`)
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
        return {
            header: container.querySelector(".card-title").textContent,
            muted: !!container.querySelector(".placeBadge.muted"),
            cars: [...container.querySelectorAll("li")].map(
                (car) =>
                    car.querySelector(".placeBadge")?.textContent.trim() ?? ""
            ),
        };
    }

    it.each([
        ["501", "lane 1 wins", LANE_1_WINS, ["🏆 7th", "🏆 8th"]],
        ["501", "lane 2 wins", LANE_2_WINS, ["🏆 8th", "🏆 7th"]],
        ["11", "only the loser is placed", LANE_1_WINS, ["", "🏆 4th"]],
        ["14", "slot A wins the title", LANE_1_WINS, ["🏆 1st", "🏆 2nd"]],
    ])(
        "heat %s moves places to badges: %s",
        async (heat, _name, props, cars) => {
            const shown = await places(heat, props);
            expect(shown.cars).toEqual(cars);
            expect(shown.header).not.toMatch(/🏆|Runoff|Championship/);
        }
    );

    it.each([
        ["no results", {}],
        ["one phase", { ph1: LANE_1_WINS.ph1 }],
        ["a tie", TIE],
    ])("shows a header badge after %s", async (_name, props) => {
        const shown = await places("501", props);
        expect(shown.cars).toEqual(["", ""]);
        expect(shown.header).toContain("🏆 W7/L8");
        expect(shown.muted).toBe(false);
    });

    it("grays the header badge when slot B forces a second final", async () => {
        const shown = await places("14", LANE_2_WINS);
        expect(shown.cars).toEqual(["", ""]);
        expect(shown.header).toContain("🏆 W1/L2*");
        expect(shown.muted).toBe(true);
    });

    it("adds nothing when no place is decided", async () => {
        const shown = await places("01", LANE_1_WINS);
        expect(shown.cars).toEqual(["", ""]);
        expect(shown.header).not.toContain("🏆");
    });
});

describe.each([false, true])(
    "RacePhase on the blocks, compressedLayout %s",
    (compressedLayout) => {
        async function show(heat, props) {
            const phase = new EntityFactory({}).build({
                PK: "org:RP",
                SK: "phase-1",
                Bp: `bmd-1:${heat}`,
                cn: ["101", "202"],
                pl: "A",
                at: 1,
                ...props,
            });
            racePhaseMap.set({ "phase-1": phase });
            nextOnBlockKey.set("phase-1");
            const { container } = render(RacePhase, {
                phaseKey: "phase-1",
                at: 1,
                refreshTime: 1,
                compressedLayout,
            });
            await waitFor(() =>
                expect(container.textContent).toContain(`Heat: ${heat}`)
            );
            return container;
        }

        it.each([
            ["501", "🏆 W7/L8"],
            ["14", "🏆 W1/L2*"],
            ["15", "🏆 W1/L2"],
        ])("shows the places at stake in heat %s", async (heat, label) => {
            const card = await show(heat);
            const badge = card.querySelector(".placeBadge");
            expect(badge.textContent.trim()).toBe(label);
            expect(card.textContent).not.toMatch(/Runoff|Championship/);
        });

        it.each([
            ["an unplaced heat", "01", {}],
            ["a trial run", "501", { pt: "T" }],
        ])("shows nothing for %s", async (_name, heat, props) => {
            const container = await show(heat, props);
            expect(container.querySelector(".placeBadge")).toBeNull();
        });
    }
);

describe("PaInfo", () => {
    const badges = (container) =>
        [...container.querySelectorAll(".race-section")].map((section) =>
            [...section.querySelectorAll(".placeBadge")].map((badge) =>
                badge.textContent.trim()
            )
        );

    it.each([
        ["the cars' places", "501", LANE_1_WINS, ["🏆 7th", "🏆 8th"]],
        ["a tie", "501", TIE, ["🏆 W7/L8"]],
        ["a forced second final", "14", LANE_2_WINS, ["🏆 W1/L2*"]],
        ["no places", "01", LANE_1_WINS, []],
    ])(
        "badges the next race, and %s on the finish",
        async (_name, heat, props, finish) => {
            racePhaseMap.set({
                "phase-1": new EntityFactory({}).build({
                    PK: "org:RP",
                    SK: "phase-1",
                    Bp: "bmd-1:15",
                    cn: ["101", "202"],
                    pl: "A",
                    at: 1,
                }),
            });
            nextOnBlockKey.set("phase-1");
            standingsMap.set({ done: standing(heat, props) });

            const { container } = render(PaInfo);

            await waitFor(() =>
                expect(container.textContent).toContain(`Heat: ${heat}`)
            );
            await waitFor(() =>
                expect(badges(container)).toEqual([["🏆 W1/L2"], finish])
            );
            expect(container.textContent).not.toMatch(/Runoff|Championship/);
            expect(!!container.querySelector(".placeBadge.muted")).toBe(
                heat === "14"
            );
        }
    );
});

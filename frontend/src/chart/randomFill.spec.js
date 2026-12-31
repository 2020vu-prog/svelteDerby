import { expect, it } from "vitest";
import {
    drawRandomFill,
    getChangedSlots,
    getDrawnSlots,
    replayShuffles,
} from "#src/chart/randomFill.js";

const drivers = ["101", "102", "103"];
const slots = ["01A", "01B", "02A", "02B"];

it("records a draw that can be repeated from its own seeds", () => {
    const fill = drawRandomFill(drivers, 1700000000000, 1700000009999);

    expect(fill).toMatchObject({
        method: "random",
        at: 1700000009999,
        seeds: [42, 1700000000000, 1700000009999],
        drivers,
    });
    expect([...fill.order].sort()).toEqual(drivers);
    expect(drawRandomFill(fill.drivers, fill.seeds[1], fill.seeds[2])).toEqual(
        fill
    );
});

it("replays a saved draw one shuffle at a time", () => {
    const fill = drawRandomFill(drivers, 1700000000000, 1700000009999);
    const steps = replayShuffles(fill);

    expect(steps).toHaveLength(3);
    // Each shuffle starts from the result of the one before.
    const [, second] = replayShuffles({
        drivers: steps[0],
        seeds: fill.seeds.slice(1),
    });
    expect(second).toEqual(steps[2]);
    expect(steps[2]).toEqual(fill.order);
    expect(fill.drivers).toEqual(drivers);
});

// The dialog describes this exact algorithm; if this fails, a saved draw no
// longer replays and the description may be wrong.
it("keeps giving the same order for the same seeds", () => {
    const cars = ["101", "102", "103", "104", "105", "106"];
    expect(
        replayShuffles({
            drivers: cars,
            seeds: [42, 1700000000000, 1700000009999],
        })
    ).toEqual([
        ["103", "105", "106", "104", "101", "102"],
        ["104", "103", "101", "106", "105", "102"],
        ["102", "104", "106", "103", "105", "101"],
    ]);
});

it.each([0, 1, 2])("lets seed %i change the final order", (index) => {
    const cars = ["101", "102", "103", "104", "105", "106"];
    const orders = new Set(
        Array.from({ length: 20 }, (_, i) => {
            const seeds = [42, 1700000000000, 1700000009999];
            seeds[index] += i;
            return replayShuffles({ drivers: cars, seeds }).at(-1).join();
        })
    );
    expect(orders.size).toBeGreaterThan(1);
});

it("gives different orders at different times", () => {
    const orders = new Set(
        Array.from({ length: 200 }, (_, i) =>
            drawRandomFill(
                drivers,
                1700000000000,
                1700000009999 + i
            ).order.join()
        )
    );
    expect(orders.size).toBe(6);
});

it("makes the positions left after the last car byes", () => {
    expect(getDrawnSlots({ order: ["103", "101", "102"] }, slots)).toEqual([
        { slot: "01A", car: "103" },
        { slot: "01B", car: "101" },
        { slot: "02A", car: "102" },
        { slot: "02B", car: undefined },
    ]);
});

it("finds positions that differ from the draw", () => {
    const drawn = getDrawnSlots({ order: drivers }, slots);
    const heat1 = {
        SK: "c:01",
        pos: {
            A: { status: "ptcp", ptcp: "101" },
            // A forfeit is still the car that was drawn.
            B: { status: "forfeit", ptcp: 102 },
        },
    };
    const heat2 = {
        SK: "c:02",
        pos: { A: { status: "ptcp", ptcp: "103" }, B: { status: "bye" } },
    };

    expect(getChangedSlots(drawn, [heat1, heat2])).toEqual([]);
    expect(getChangedSlots(drawn, [heat1])).toEqual(["02A", "02B"]);
    heat1.pos.A.ptcp = "999";
    heat2.pos.B = { status: "ptcp", ptcp: "104" };
    expect(getChangedSlots(drawn, [heat1, heat2])).toEqual(["01A", "02B"]);
});

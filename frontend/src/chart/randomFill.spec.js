import { expect, it } from "vitest";
import {
    drawRandomFill,
    getChangedSlots,
    getDrawnSlots,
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

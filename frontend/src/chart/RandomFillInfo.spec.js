import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";

const positions = vi.hoisted(() => ({ list: [] }));
vi.mock("#src/eventDb.js", () => ({
    db: {
        BracketPos: {
            where: () => ({
                startsWith: () => ({ toArray: async () => positions.list }),
            }),
        },
    },
}));

import RandomFillInfo from "#src/chart/RandomFillInfo.svelte";

afterEach(cleanup);

const props = {
    chartId: "chart-1",
    fill: {
        method: "random",
        at: 1700000009999,
        seeds: [42, 1700000000000, 1700000009999],
        drivers: ["101"],
        order: ["101"],
    },
    seedSlots: ["01A", "01B"],
};
const drawn = {
    SK: "chart-1:01",
    pos: { A: { status: "ptcp", ptcp: "101" }, B: { status: "bye" } },
};

async function openDetails(fill = props.fill) {
    const view = render(RandomFillInfo, { ...props, fill });
    expect(view.queryByRole("dialog")).toBeNull();
    await fireEvent.click(
        view.getByRole("button", { name: "Randomly filled: show how" })
    );
    await view.findByRole("dialog");
    return view;
}

it("shows the draw when the dice is selected", async () => {
    positions.list = [drawn];
    const view = await openDetails();

    expect(view.getByRole("row", { name: "01A 101" })).toBeInTheDocument();
    expect(view.getByRole("row", { name: "01B Bye" })).toBeInTheDocument();
    expect(view.queryByText(/no longer match/)).toBeNull();
    expect(view.getByText(/The chart defines the order/)).toHaveTextContent(
        "With 1 car in 2 positions, the byes have to be 01B."
    );
});

it("says which positions no longer match the draw", async () => {
    positions.list = [
        { ...drawn, pos: { ...drawn.pos, A: { status: "ptcp", ptcp: "202" } } },
    ];
    const view = await openDetails();

    expect(view.getByText(/no longer match the draw/)).toHaveTextContent(
        "01A."
    );
});

it("shows the seeds and confirms the draw can be repeated", async () => {
    positions.list = [drawn];
    const view = await openDetails();

    for (const seed of props.fill.seeds) {
        expect(view.getByText(String(seed))).toBeInTheDocument();
    }
    expect(view.getByText(/got the same order/)).toBeInTheDocument();
    const summary = view.getByText(/The draw is deterministic/);
    for (const time of props.fill.seeds.slice(1)) {
        expect(summary).toHaveTextContent(new Date(time).toLocaleString());
    }
});

it("says so when the saved order cannot be repeated", async () => {
    positions.list = [drawn];
    const view = await openDetails({ ...props.fill, order: ["999"] });

    expect(view.getByText(/gives a different order/)).toBeInTheDocument();
});

it("does not mention required byes when every position has a car", async () => {
    positions.list = [];
    const view = await openDetails({
        ...props.fill,
        drivers: ["101", "102"],
        order: ["101", "102"],
    });

    expect(view.queryByText(/the byes have to be/)).toBeNull();
});

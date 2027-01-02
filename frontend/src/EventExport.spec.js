import { render, fireEvent, waitFor, cleanup } from "@testing-library/svelte";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { readable, writable } from "svelte/store";
import { parse } from "csv-parse/sync";

vi.mock("#src/stores.js", () => ({
    driverMap: writable({}),
    racePhaseMap: writable({}),
    raceConfig: writable({}),
    pushMessage: vi.fn(),
    theme: writable("blue"),
}));
vi.mock("#src/eventDb.js", () => ({ db: {} }));
vi.mock("#src/utils.js", () => ({ downloadFile: vi.fn() }));
vi.mock("#src/routes/frontendPermissions.js", async (importOriginal) => ({
    ...(await importOriginal()),
    createPermissionStore: () => readable(true),
}));

import EventExport from "#src/EventExport.svelte";
import {
    driverMap,
    pushMessage,
    raceConfig,
    racePhaseMap,
} from "#src/stores.js";
import { downloadFile } from "#src/utils.js";

const finishBlocks = [
    { timerConfig: { seq: 100, timerName: "Ramp" }, gpsNoseMs: [1000, 1000] },
    { timerConfig: { seq: 200, timerName: "End" }, gpsNoseMs: [3500, 3750] },
];

const clickCsv = async (index) => {
    const view = render(EventExport);
    await fireEvent.click(view.getAllByRole("button", { name: "CSV" })[index]);
};
const downloaded = () => {
    const [filename, text] = downloadFile.mock.calls[0];
    return { filename, rows: parse(text, { columns: true }) };
};

beforeEach(() => {
    vi.clearAllMocks();
    raceConfig.set({
        orgId: "Org.1",
        orgIz: "Org",
        name: "Derby",
        baseUrl: "/app",
    });
    driverMap.set({
        7: { number: "7", name: "Al", maintainerHashes: ["h1", "h2"] },
    });
    racePhaseMap.set({
        1000: { SK: "1000", at: 1, cn: ["7", "8"], phr: [0, 2000] },
        2000: { SK: "2000", at: 2, cn: ["8", "7"], phr: [0, 3000] },
        3000: { SK: "3000", at: 3, cn: ["8", "7"] },
        4000: { SK: "4000", at: 4, cn: ["1", "2"], phr: [0, 1], del: true },
    });
});
afterEach(cleanup);

describe("event export", () => {
    it("exports drivers in the columns the import reads", async () => {
        await clickCsv(0);
        expect(downloaded()).toMatchObject({
            filename: "drivers-Derby.csv",
            rows: [
                { CarNumber: "7", ShortName: "Al", MaintainerHashes: "h1;h2" },
            ],
        });
    });

    it("exports only timed phases that were not deleted", async () => {
        await clickCsv(1);
        const { filename, rows } = downloaded();
        expect(filename).toBe("RR1-Phases-Org.1.csv");
        expect(rows.map((r) => [r.Lane1, r.Delta, r["Win Lane"]])).toEqual([
            ["7", "2", "Lane1"],
            ["8", "3", "Lane1"],
        ]);
    });

    const chooseFinishBlocks = async (text) => {
        const view = render(EventExport);
        const file = new File([text], "blocks.json");
        file.text = async () => text; // not implemented by jsdom
        await fireEvent.change(view.getByLabelText("Finish blocks file"), {
            target: { files: [file] },
        });
    };

    it("converts a finish blocks file to elapsed times for this event's phases", async () => {
        const fbList = JSON.stringify(finishBlocks);
        await chooseFinishBlocks(
            JSON.stringify([
                { SK: "1000", fbList },
                { SK: "from another event", fbList },
            ])
        );
        await waitFor(() => expect(downloadFile).toHaveBeenCalled());
        const { filename, rows } = downloaded();
        expect(filename).toBe("RR1-Elapsed-Org.1.csv");
        expect(rows.map((r) => [r.Lane, r.Car, r.Elapsed])).toEqual([
            ["1", "7", "2.500"],
            ["2", "8", "2.750"],
        ]);
    });

    it.each([
        ["has no matching phases", "[]"],
        ["is not JSON", "nope"],
    ])("reports an error when the file %s", async (_, text) => {
        await chooseFinishBlocks(text);
        await waitFor(() =>
            expect(pushMessage).toHaveBeenCalledWith(
                expect.objectContaining({ type: "error" })
            )
        );
        expect(downloadFile).not.toHaveBeenCalled();
    });
});

import { afterEach, describe, expect, it, vi } from "vitest";

const { bmdGet, bmdJsonGet } = vi.hoisted(() => ({
    bmdGet: vi.fn(),
    bmdJsonGet: vi.fn(),
}));
vi.mock("#src/eventDb.js", () => ({
    db: {
        BracketMetaData: { get: bmdGet },
        BmdJson: { get: bmdJsonGet, put: vi.fn(), delete: vi.fn() },
    },
    localConfigDb: {},
    putUserPreference: vi.fn(),
    getUserPreference: vi.fn(() => null),
}));

import { fmtChartPosition, getChartJson } from "#src/utils.js";

const bmd = { SK: "bmd-1", bracketName: "Bracket A", jsonPath: "a.json" };
const chartJson = {
    imgPositions: {},
    progress: {
        "01": { HeatNumber: "01", Annotation: "" },
        14: { HeatNumber: "14", Annotation: "Championship" },
        15: { HeatNumber: "15", Annotation: "Championship2" },
        16: { HeatNumber: "16" },
    },
};

afterEach(() => vi.clearAllMocks());

describe("fmtChartPosition", () => {
    it("names the bracket and heat, without the heat annotation", async () => {
        bmdGet.mockResolvedValue(bmd);
        bmdJsonGet.mockResolvedValue(chartJson);

        const [label] = await fmtChartPosition({ bracketPos: "bmd-1:15" });

        expect(label).toBe("Bracket A -- Heat: 15");
    });
});

describe("getChartJson", () => {
    it("shares one chart JSON load across concurrent calls", async () => {
        bmdJsonGet.mockResolvedValue(chartJson);

        const loads = await Promise.all([1, 2, 3].map(() => getChartJson(bmd)));

        expect(loads).toEqual([chartJson, chartJson, chartJson]);
        expect(bmdJsonGet).toHaveBeenCalledTimes(1);
    });

    it("does not reuse a finished load", async () => {
        bmdJsonGet.mockResolvedValue(chartJson);

        await getChartJson(bmd);
        await getChartJson(bmd);

        expect(bmdJsonGet).toHaveBeenCalledTimes(2);
    });
});

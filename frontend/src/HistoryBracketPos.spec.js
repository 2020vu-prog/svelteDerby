import { render, screen } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";
import HistoryBracketPos from "#src/HistoryBracketPos.svelte";
import { db } from "#src/eventDb.js";
import { driverMap } from "#src/stores.js";

const version = (pos) => ({
    PK: "Org.event:Bp",
    SK: "stock:03",
    at: 1767225600000,
    by: "racer@example.com",
    pos,
});

describe("HistoryBracketPos", () => {
    beforeEach(async () => {
        await db.BracketMetaData.clear();
        driverMap.set({ 101: { at: 1, name: "Ava" } });
    });

    it("titles the card with the chart and heat, and names the racers", async () => {
        await db.BracketMetaData.put({
            SK: "stock",
            at: 1,
            bracketName: "Super Stock",
        });
        // Cached, so the heat's annotation lookup does not use the network.
        await db.BmdJson.put({
            SK: "stock",
            imgPositions: {},
            progress: {},
        });
        render(HistoryBracketPos, {
            bp: version({
                A: { status: "ptcp", ptcp: "101" },
                B: { status: "forfeit", ptcp: "102" },
            }),
        });

        expect(await screen.findByText("Super Stock -- Heat: 03")).toBeTruthy();
        expect(screen.getByText("101")).toBeTruthy();
        expect(screen.getByText(/Ava/)).toBeTruthy();
        expect(screen.getByText("102")).toBeTruthy();
        expect(screen.getAllByText("Forfeit")).toHaveLength(1);
        expect(screen.getByText("User: racer@example.com")).toBeTruthy();
    });

    it("shows byes and empty places, and the heat when the chart is unknown", () => {
        render(HistoryBracketPos, {
            bp: version({
                A: { status: "bye", ptcp: "" },
                B: { status: "ptcp", ptcp: "" },
            }),
        });

        expect(screen.getByText("Heat: 03")).toBeTruthy();
        expect(screen.getByText("Bye")).toBeTruthy();
        expect(screen.getByText("No racer yet")).toBeTruthy();
    });

    it("shows a final place as one car, without empty A and B slots", async () => {
        await db.BracketMetaData.put({
            SK: "stock",
            at: 1,
            bracketName: "Super Stock",
        });
        render(HistoryBracketPos, {
            bp: {
                ...version({
                    Place1: { status: "ptcp", ptcp: "101" },
                    A: { status: "ptcp", ptcp: "" },
                    B: { status: "ptcp", ptcp: "" },
                }),
                SK: "stock:Place1",
            },
        });

        expect(
            await screen.findByText("Super Stock -- 1st Place")
        ).toBeTruthy();
        expect(screen.getByText("101")).toBeTruthy();
        expect(screen.queryByText(/Place1/)).toBeNull();
        expect(screen.queryByText("No racer yet")).toBeNull();
    });
});

import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writable } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    axios: writable({ post: vi.fn() }),
    pushMessage: vi.fn(),
    raceConfig: writable({ orgId: "E1", orgIz: "O1", baseUrl: "/app" }),
    racePhaseMap: writable({}),
    roleMap: writable({}),
    standingsMap: writable({}),
    theme: writable("blue"),
    userEmail: writable("me@example.com"),
}));
vi.mock("#src/eventDb.js", () => ({ db: {} }));
vi.mock("#src/utils.js", () => ({
    hhmmssFmt: () => "10:00:00",
    mmddyyFmt: () => "01/01/27",
}));

import RaceNoteEdit from "#src/RaceNoteEdit.svelte";
import RaceNotes from "#src/RaceNotes.svelte";
import { axios, pushMessage, roleMap, standingsMap } from "#src/stores.js";
const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

const ef = new EntityFactory({});
const note = (id, extra = {}) => ({
    id,
    createdAt: 1000,
    createdBy: ef.getHashFromEmail("me@example.com"),
    kind: "user",
    text: id,
    ...extra,
});
const showNotes = (...notes) =>
    standingsMap.set({ "c:03": { carNumbers: ["100", "109"], notes } });
const asRole = (role) => roleMap.set({ "me@example.com": { O1: [role] } });

const post = vi.fn();
beforeEach(() => {
    post.mockReset().mockResolvedValue({ data: { status: "ok" } });
    pushMessage.mockReset();
    axios.set({ post });
    asRole("registration");
    showNotes();
});
afterEach(cleanup);

describe("RaceNotes", () => {
    it("lists the notes, with their authors when asked", async () => {
        const race = { notes: [note("one"), note("two", { createdBy: "" })] };
        const { rerender } = render(RaceNotes, { race });
        const items = () =>
            screen.getAllByRole("listitem").map((li) => li.textContent.trim());

        expect(items()).toEqual(["one", "two"]);
        await rerender({ race, showAuthors: true });
        expect(items()[0]).toContain(race.notes[0].createdBy);
    });

    it("shows nothing for a race without notes", () => {
        render(RaceNotes, { race: {} });

        expect(screen.queryByRole("list")).toBeNull();
    });
});

describe("RaceNoteEdit", () => {
    const open = () =>
        render(RaceNoteEdit, {
            params: { targetType: "RS", targetKey: "c:03" },
        });
    const click = (name) =>
        fireEvent.click(screen.getByRole("button", { name }));
    const box = () => screen.getByRole("textbox");

    it("adds a note and empties the form", async () => {
        open();
        await fireEvent.input(box(), { target: { value: "protest" } });
        await click("Save");

        expect(post).toHaveBeenCalledWith("/app/addRaceNote", {
            orgId: "E1",
            orgIz: "O1",
            targetType: "RS",
            targetKey: "c:03",
            text: "protest",
        });
        await vi.waitFor(() => expect(box().value).toBe(""));
    });

    it("keeps the text when the backend refuses it", async () => {
        post.mockResolvedValue({ data: { status: "error", error: "No." } });
        open();
        await fireEvent.input(box(), { target: { value: "protest" } });
        await click("Save");

        await vi.waitFor(() =>
            expect(pushMessage).toHaveBeenCalledWith({
                text: "No.",
                type: "error",
            })
        );
        expect(box().value).toBe("protest");
    });

    it("edits an existing note", async () => {
        showNotes(note("n1", { text: "old" }));
        open();
        await click("Edit");
        expect(box().value).toBe("old");
        await fireEvent.input(box(), { target: { value: "new" } });
        await click("Save");

        expect(post).toHaveBeenCalledWith(
            "/app/updateRaceNote",
            expect.objectContaining({ id: "n1", text: "new" })
        );
    });

    it("asks for a second click before deleting", async () => {
        showNotes(note("n1"));
        open();
        await click("Delete");
        expect(post).not.toHaveBeenCalled();
        await click("Confirm delete");

        expect(post).toHaveBeenCalledWith(
            "/app/deleteRaceNote",
            expect.objectContaining({ id: "n1" })
        );
    });

    it("offers no changes to someone else's note, except to power users", async () => {
        showNotes(note("n1", { createdBy: "somebody" }));
        open();
        expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();

        asRole("power");
        expect(
            await screen.findByRole("button", { name: "Edit" })
        ).toBeTruthy();
    });

    it("lets power users delete, not edit, an automatic note", async () => {
        asRole("power");
        showNotes(note("n1", { kind: "deadHeat", createdBy: undefined }));
        open();

        expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
        expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
        expect(screen.getByText(/Automatic/)).toBeTruthy();
    });
});

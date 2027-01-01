import { describe, it, expect, vi, beforeEach } from "vitest";

const { dbReset } = vi.hoisted(() => ({ dbReset: vi.fn() }));
vi.mock("#src/eventDb.js", async (importOriginal) => ({
    ...(await importOriginal()),
    dbReset,
}));

import { RACE_CONFIG_PREF_KEY } from "#src/crossTabEvent.js";
import { getUserPreference, putUserPreference } from "#src/eventDb.js";
import {
    SELECTED_AT_KEY,
    SELECTION_MAX_AGE_MS,
    clearExpiredSelection,
} from "#src/selectionExpiry.js";

const event = { orgIz: "kcMO", orgId: "kcMO.2ff8b" };
const selected = () => getUserPreference(RACE_CONFIG_PREF_KEY);
const selectedAgo = (ms) => putUserPreference(SELECTED_AT_KEY, Date.now() - ms);

describe("clearExpiredSelection", () => {
    beforeEach(() => {
        localStorage.clear();
        dbReset.mockReset().mockResolvedValue();
        window.location.hash = "#/RpList";
        putUserPreference(RACE_CONFIG_PREF_KEY, event);
    });

    it("deselects an old event and routes to OrgSelection", async () => {
        putUserPreference("initialReloadRoute", "/RpList");
        selectedAgo(SELECTION_MAX_AGE_MS);
        await clearExpiredSelection();
        expect(selected()).toBeNull();
        expect(getUserPreference("initialReloadRoute")).toBeNull();
        expect(dbReset).toHaveBeenCalledOnce();
        expect(window.location.hash).toBe("#/orgSelection");
    });

    it("keeps a newer event", async () => {
        selectedAgo(SELECTION_MAX_AGE_MS - 60000);
        await clearExpiredSelection();
        expect(selected()).toEqual(event);
        expect(dbReset).not.toHaveBeenCalled();
        expect(window.location.hash).toBe("#/RpList");
    });

    it("starts counting for an event with no recorded time", async () => {
        await clearExpiredSelection();
        expect(selected()).toEqual(event);
        expect(getUserPreference(SELECTED_AT_KEY)).toBeGreaterThan(0);
    });

    it("still follows a shared event link", async () => {
        window.location.hash = "#/as/kcMO/kcMO.2ff8b";
        selectedAgo(SELECTION_MAX_AGE_MS);
        await clearExpiredSelection();
        expect(selected()).toBeNull();
        expect(window.location.hash).toBe("#/as/kcMO/kcMO.2ff8b");
    });
});

import { dbReset, getUserPreference, putUserPreference } from "#src/eventDb.js";
import { RACE_CONFIG_PREF_KEY } from "#src/crossTabEvent.js";

export const SELECTION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const SELECTED_AT_KEY = "eventSelectedAt";

export function markEventSelected() {
    putUserPreference(SELECTED_AT_KEY, Date.now());
}

/**
 * Deselects an event that was selected too long ago and routes to OrgSelection.
 * Runs before stores.js is imported, because the stores read localStorage once,
 * at load.
 */
export async function clearExpiredSelection() {
    const selectedAt = getUserPreference(SELECTED_AT_KEY);
    if (!selectedAt) {
        // Selected before this was tracked: start counting now.
        markEventSelected();
        return;
    }
    if (Date.now() - selectedAt < SELECTION_MAX_AGE_MS) return;

    localStorage.removeItem(SELECTED_AT_KEY);
    localStorage.removeItem(RACE_CONFIG_PREF_KEY);
    // RacePhaseList leaves its own route here, and App would go there instead.
    localStorage.removeItem("initialReloadRoute");
    // These links name their own event, so let them open it.
    if (!/^#\/(as|driverDelegate)\//.test(window.location.hash)) {
        window.history.replaceState(null, "", "#/orgSelection");
    }
    try {
        await dbReset(); // App would restore the event from here
    } catch (error) {
        console.warn("Unable to clear the expired event's data", error);
    }
}

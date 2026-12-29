/**
 * Written notices of the selected event. ("Announcement" means the spoken PA
 * kind throughout the app.)
 */
import log from "loglevel";
import { parse, toSeconds } from "iso8601-duration";
import { derived, readable } from "svelte/store";
import { db, getUserPreference, putUserPreference } from "#src/eventDb.js";
import { doRefreshBlocks, raceConfig } from "#src/stores.js";

/** A notice older than this does not pop up; it is only listed. */
export const FRESH_MS = 5 * 60 * 1000;
const EXPIRY_CHECK_MS = 10 * 1000;
/** Refreshes this close together are one: a first load replays old updates,
 * and a notice deleted later in the replay must not appear in between. */
const SETTLE_MS = 400;
const MAX_REMEMBERED = 500;

/** The event's notices that are neither deleted nor expired, newest first. */
export function selectActive(notices, orgId, now) {
    return notices
        .filter(
            (n) =>
                n.orgId === orgId &&
                !n.del &&
                !(n.expiresAt && n.expiresAt <= now)
        )
        .sort((a, b) => b.at - a.at);
}

/** Notices to pop up: recent, and not shown on this device yet. */
export function selectPopups(notices, { shown, now }) {
    return notices.filter(
        (n) => now - n.at < FRESH_MS && !shown.includes(n.SK)
    );
}

/** When an ISO 8601 duration such as PT90M, from now, ends (epoch ms). Null
 * if it is not a valid duration longer than zero. */
export function durationEnd(duration, now) {
    try {
        const ms = toSeconds(parse(duration.trim().toUpperCase())) * 1000;
        const end = Math.round(now + ms);
        const isDate = !Number.isNaN(new Date(end).getTime());
        return isDate && end > now ? end : null;
    } catch {
        return null;
    }
}

const storedNotices = derived(
    [doRefreshBlocks, raceConfig],
    (_, set) => {
        let current = true;
        const timer = setTimeout(async () => {
            try {
                const rows = await db.EventNotice.toArray();
                if (current) set(rows);
            } catch (err) {
                log.error("Unable to load notices:", err);
            }
        }, SETTLE_MS);
        return () => {
            current = false;
            clearTimeout(timer);
        };
    },
    []
);

/** The current time, updated every few seconds. */
export const now = readable(Date.now(), (set) => {
    set(Date.now());
    const interval = setInterval(() => set(Date.now()), EXPIRY_CHECK_MS);
    return () => clearInterval(interval);
});

/** Empty once the event is archived: notices are only for a live event. */
export const activeNotices = derived(
    [storedNotices, raceConfig, now],
    ([$stored, $raceConfig]) =>
        $raceConfig?.archived
            ? []
            : selectActive($stored, $raceConfig?.orgId, Date.now())
);

/** Notice ids this device remembers under `key`, read fresh so that tabs
 * share them. */
export const recallIds = (key) => getUserPreference(key) || [];

export function rememberIds(key, ids) {
    const known = recallIds(key);
    const added = ids.filter((id) => !known.includes(id));
    if (added.length === 0) return known;
    const all = [...known, ...added].slice(-MAX_REMEMBERED);
    try {
        putUserPreference(key, all);
    } catch (err) {
        log.warn("Unable to remember notices:", err);
    }
    return all;
}

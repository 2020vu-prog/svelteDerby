/**
 * @typedef {Object} TvSettings Saved per device.
 * @property {string} orgId Event the chosen brackets belong to.
 * @property {string[]} chartIds Brackets to show; none for the whole race.
 * @property {string} title Shown at the top; "" for defaultTvTitle.
 * @property {Record<string, boolean>} panels Which panels are shown, by ID.
 * @property {boolean} bracketStats Whether the bracket's stats are under it.
 * @property {boolean} qrCode Whether there is a QR code for the event.
 * @property {number} tourDelay Seconds without a race on the blocks before the
 *     chart starts moving.
 * @property {number} tourPause Seconds to stop at each part of a chart.
 * @property {number} bracketTime Seconds each bracket's turn lasts, or 0 to
 *     show every part of it once.
 * @property {"left"|"right"} bracketSide
 */

export const TV_PANELS = [
    { id: "blocks", label: "Next on blocks" },
    { id: "results", label: "Recent results" },
    { id: "bracket", label: "Bracket" },
];
export const TV_TOUR_DELAYS = [5, 10, 20, 30, 60];
export const TV_TOUR_PAUSES = [3, 6, 10, 15, 20, 30];
export const TV_BRACKET_TIMES = [0, 15, 30, 60, 120, 300];

const oneOf = (value, allowed, fallback) =>
    allowed.includes(value) ? value : fallback;

/**
 * Fills in anything missing or unknown in saved settings, which may come from
 * an older version of the app.
 *
 * @param {Partial<TvSettings>} [saved]
 * @returns {TvSettings}
 */
export function normalizeTvSettings(saved) {
    const from = saved || {};
    return {
        orgId: from.orgId || "",
        chartIds: Array.isArray(from.chartIds) ? from.chartIds : [],
        title: typeof from.title === "string" ? from.title : "",
        panels: Object.fromEntries(
            TV_PANELS.map(({ id }) => [id, from.panels?.[id] !== false])
        ),
        bracketStats: from.bracketStats !== false,
        qrCode: from.qrCode !== false,
        tourDelay: oneOf(Number(from.tourDelay), TV_TOUR_DELAYS, 10),
        tourPause: oneOf(Number(from.tourPause), TV_TOUR_PAUSES, 6),
        bracketTime: oneOf(Number(from.bracketTime), TV_BRACKET_TIMES, 0),
        bracketSide: oneOf(from.bracketSide, ["left", "right"], "right"),
    };
}

/** The brackets to show, ignoring any chosen while in a different event. */
export function tvChartIds(settings, orgId) {
    return settings.orgId === orgId ? settings.chartIds : [];
}

/** The person's own title, ignoring one given while in a different event. */
export function tvTitle(settings, orgId) {
    return settings.orgId === orgId ? settings.title : "";
}

/** The names of these brackets, for a title. */
export function bracketNames(brackets, chartIds) {
    return brackets
        .filter((bracket) => !bracket.del && chartIds.includes(bracket.SK))
        .map((bracket) => bracket.bracketName)
        .sort((a, b) => a.localeCompare(b))
        .join(", ");
}

/** The title when the person gave none, from the chosen brackets' names. */
export const defaultTvTitle = (names) => names || "Live Race Results";

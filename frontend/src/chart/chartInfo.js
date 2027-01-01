// Values for the chart's header blanks (race city, division, date, ...).
// Chart JSON says where each one goes, in `infoPositions`; everything shown is
// derived from data the app already has.

export const CHART_INFO_FIELDS = [
    "RaceCity",
    "Division",
    "Date",
    "StartTime",
    "EndTime",
    "CarCount",
];

// Checked in order, because "Super Stock" also contains "Stock".
const DIVISIONS = [
    ["Super Stock", /\bsuper\s*stock\b/i],
    ["SS", /\bss\b/i],
    ["Masters", /\bmasters\b/i],
    ["Stock", /\bstock\b/i],
];

export function getDivision(chartName = "") {
    return DIVISIONS.find(([, pattern]) => pattern.test(chartName))?.[0] || "";
}

const slotsOf = (bracketPos) =>
    ["A", "B"].map((slot) => bracketPos?.pos?.[slot]).filter(Boolean);
const dispositionOf = (slot) => slot.disp || slot.status;

const formatTime = (ms) =>
    new Date(ms).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
    });

// Records are the rows stored in Dexie. A value that is not known yet is "".
export function getChartInfo({
    chartId,
    chartName = "",
    orgName = "",
    racePhases = [],
    bracketPositions = [],
}) {
    const onChart = (key) => String(key || "").startsWith(`${chartId}:`);
    // A phase's SK is when it was put on the blocks. Unlike `at`, it does not
    // move when a result is corrected later.
    const phaseTimes = racePhases
        .filter((phase) => !phase.del && onChart(phase.Bp))
        .map((phase) => Number(phase.SK))
        .filter((time) => time > 0)
        .sort((a, b) => a - b);
    const start = phaseTimes[0];
    const end = phaseTimes[phaseTimes.length - 1];

    const cars = new Set();
    for (const bracketPos of bracketPositions) {
        if (bracketPos.del || !onChart(bracketPos.SK)) continue;
        for (const slot of slotsOf(bracketPos)) {
            if (slot.ptcp && dispositionOf(slot) !== "bye") {
                cars.add(String(slot.ptcp));
            }
        }
    }

    return {
        RaceCity: orgName,
        Division: getDivision(chartName),
        Date: start ? new Date(start).toLocaleDateString() : "",
        StartTime: start ? formatTime(start) : "",
        EndTime: end ? formatTime(end) : "",
        CarCount: cars.size ? String(cars.size) : "",
    };
}

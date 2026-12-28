import { timedPhases } from "#src/raceExports.js";

/** Every stored version of the event's races, phases and charts. */
export async function loadRaceHistory(db, orgId) {
    const versions = await Promise.all(
        [`${orgId}:RS`, `${orgId}:RP`, `${orgId}:Bmd`].map((pk) =>
            db.EventHistory.where("[PK+SK+at]")
                .between([pk, "", 0], [pk, "\uffff", Infinity])
                .toArray()
        )
    );
    return versions.flat();
}

/** Earliest `at` per record, over the versions that pass `accept`. */
function firstSeen(history, pkSuffix, accept) {
    const seen = new Map();
    for (const version of history) {
        if (!version.PK.endsWith(pkSuffix) || !accept(version)) continue;
        const known = seen.get(version.SK);
        if (known === undefined || version.at < known) {
            seen.set(version.SK, version.at);
        }
    }
    return seen;
}

function groupBy(items, getKey) {
    const groups = new Map();
    for (const item of items) {
        const key = getKey(item);
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(item);
    }
    return groups;
}

/** Average of the usable durations in ms, or null when there are none. */
function average(durations) {
    const usable = durations.filter((ms) => ms >= 0); // drops NaN too
    return usable.length
        ? usable.reduce((a, b) => a + b, 0) / usable.length
        : null;
}

const chartIdOf = (key) => (key?.includes(":") ? key.split(":")[0] : null);

/**
 * Average times between the steps of a race, in ms (null when unknown).
 *
 * A phase starts when it is put on the blocks, which is its SK. A race becomes
 * pending at its first version without results, and a phase finishes at its
 * first version with a time, so later corrections do not move either.
 *
 * @param {object} data
 * @param {Record<string, object>} data.standingsMap
 * @param {Record<string, object>} data.racePhaseMap
 * @param {object[]} data.charts BracketMetaData records
 * @param {object[]} data.history from loadRaceHistory
 */
export function getRaceTimings({
    standingsMap,
    racePhaseMap,
    charts,
    history,
}) {
    const pendingAt = firstSeen(history, ":RS", (rs) => !rs.ph1 && !rs.ph2);
    const finishedAt = firstSeen(history, ":RP", (rp) => rp.phr);
    const chartCreatedAt = firstSeen(history, ":Bmd", () => true);
    const startOf = (phase) => parseInt(phase.SK);

    const phases = timedPhases(racePhaseMap).sort(
        (a, b) => startOf(a) - startOf(b)
    );
    const races = Object.values(standingsMap).filter((rs) => !rs.del);
    const phasesByRace = groupBy(phases, (phase) => phase.rs);

    const pendingToFirst = [];
    const firstToSecond = [];
    const pendingToComplete = [];
    for (const race of races) {
        const racePhases = phasesByRace.get(race.SK) || [];
        const aPhases = racePhases.filter((phase) => phase.pl === "A");
        const lastB = racePhases.filter((phase) => phase.pl === "B").pop();
        const pending = pendingAt.get(race.SK);
        if (!aPhases.length) continue;

        pendingToFirst.push(startOf(aPhases[0]) - pending);
        if (!race.isComplete() || !lastB) continue;
        // a tied or deleted phase is run again; the last pair is what counted
        firstToSecond.push(startOf(lastB) - startOf(aPhases.at(-1)));
        pendingToComplete.push(
            (finishedAt.get(lastB.SK) ?? lastB.at) - pending
        );
    }

    // Charts still being raced would make first to last too short.
    const unfinished = new Set(
        races.filter((rs) => !rs.isComplete()).map((rs) => chartIdOf(rs.SK))
    );
    const phasesByChart = groupBy(phases, (phase) => chartIdOf(phase.Bp));
    const createdToFirst = [];
    const firstToLast = [];
    for (const chart of charts) {
        const chartPhases = phasesByChart.get(chart.SK);
        if (chart.del || !chartPhases) continue;
        const first = startOf(chartPhases[0]);
        createdToFirst.push(first - chartCreatedAt.get(chart.SK));
        if (chartPhases.length > 1 && !unfinished.has(chart.SK)) {
            firstToLast.push(startOf(chartPhases.at(-1)) - first);
        }
    }

    return {
        pendingToFirstMs: average(pendingToFirst),
        firstToSecondMs: average(firstToSecond),
        pendingToCompleteMs: average(pendingToComplete),
        chartCreatedToFirstMs: average(createdToFirst),
        chartFirstToLastMs: average(firstToLast),
    };
}

/** For example "45s", "4m 05s" or "2h 10m". */
export function formatDuration(ms) {
    const seconds = Math.round(ms / 1000);
    const pad = (n) => String(n).padStart(2, "0");
    if (seconds < 60) return `${seconds}s`;
    if (seconds < 3600) {
        return `${Math.floor(seconds / 60)}m ${pad(seconds % 60)}s`;
    }
    const minutes = Math.round(seconds / 60);
    return `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
}

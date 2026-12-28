import { timedPhases } from "#src/raceExports.js";

/**
 * Phase wins for each lane, and how far ahead its winners were on average.
 * Counts only phases between two cars where the winner matters, so not hot,
 * trial, fun or bye runs.
 */
function getLaneStats(timed) {
    // positive when lane 1 won
    const deltas = timed
        .filter((rp) => rp.pendingNeeded && rp.cn?.[0] && rp.cn?.[1])
        .map((rp) => rp.getPhaseDeltaMS())
        .filter(Number.isFinite);
    const average = (values) =>
        values.length
            ? Math.round(values.reduce((a, b) => a + b, 0) / values.length)
            : null;
    const forLane = (margins) => ({
        wins: margins.length,
        averageMs: average(margins),
    });
    return {
        lane1: forLane(deltas.filter((ms) => ms > 0)),
        lane2: forLane(deltas.filter((ms) => ms < 0).map((ms) => -ms)),
        ties: deltas.filter((ms) => ms === 0).length,
        // every phase averaged together, ties included: positive when lane 1
        // is ahead overall, negative when lane 2 is
        overallMs: average(deltas),
    };
}

/**
 * Summarizes the selected event from the data already in the browser.
 * Deleted records are ignored.
 *
 * @param {object} data
 * @param {Record<string, object>} data.driverMap
 * @param {Record<string, object>} data.standingsMap RaceStanding entities
 * @param {Record<string, object>} data.racePhaseMap RacePhase entities
 * @param {object[]} data.charts BracketMetaData records
 */
export function getEventStats({
    driverMap,
    standingsMap,
    racePhaseMap,
    charts,
}) {
    const races = Object.values(standingsMap).filter((rs) => !rs.del);
    const completed = races.filter((rs) => rs.isComplete());
    const timed = timedPhases(racePhaseMap);

    const racedCars = new Set(timed.flatMap((rp) => rp.cn || []).map(String));
    const drivers = Object.keys(driverMap);

    // A phase's SK is the epoch ms at which it was put on the blocks.
    const startTimes = timed
        .map((rp) => parseInt(rp.SK))
        .filter(Number.isFinite)
        .sort((a, b) => a - b);

    return {
        drivers: drivers.length,
        driversRaced: drivers.filter((number) => racedCars.has(number)).length,
        racesCompleted: completed.length,
        racesPending: races.length - completed.length,
        phasesTimed: timed.length,
        charts: charts.filter((chart) => !chart.del).length,
        lanes: getLaneStats(timed),
        firstPhaseAt: startTimes[0],
        lastPhaseAt: startTimes[startTimes.length - 1],
    };
}

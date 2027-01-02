import { isAwaitingHeat } from "#src/driverInfo.js";

/**
 * How each car's next heat stands in one bracket, named after the colors the
 * chart gives that heat:
 * - "waiting" (white): the heat still needs its other car
 * - "ready" (green): both cars are in, and nothing has been run
 * - "phaseOneComplete" (yellow): one phase has been run
 * - "complete" (gray): the car has no heat left, as it is placed or out
 *
 * @param {Object[]} positions The bracket's BracketPos rows.
 * @param {Record<string, Object>} standings RaceStanding entities by ID.
 * @returns {Record<string, "waiting"|"ready"|"phaseOneComplete"|"complete">}
 */
export function getCarStatuses(positions, standings) {
    const statuses = {};
    for (const bp of positions) {
        if (bp.del) continue;
        const saved = standings[bp.SK];
        const race = saved && !saved.del ? saved : undefined;
        for (const slot of Object.values(bp.pos || {})) {
            const car = slot?.ptcp;
            if (!car || [slot.disp, slot.status].includes("bye")) continue;
            if (!bp.wontRun && isAwaitingHeat(bp, race, car)) {
                statuses[car] = getHeatStatus(race);
            } else {
                statuses[car] ??= "complete";
            }
        }
    }
    return statuses;
}

function getHeatStatus(race) {
    if (!race) return "waiting";
    // A tied heat is run again from the start.
    if (race.isComplete() && race.isOverallTie()) return "ready";
    return race.ph1 || race.ph2 ? "phaseOneComplete" : "ready";
}

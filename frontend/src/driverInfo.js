/**
 * @typedef {Object} ResultSummary
 * @property {number} raced Results recorded, ties included.
 * @property {number} won Results won outright.
 * @property {number} tied Results where neither car won.
 * @property {number} winPercentage Share of `raced` that was won, 0-100.
 * @property {number|null} averageWinTime Mean winning margin in ms, or null without a win.
 */

/**
 * @typedef {Object} DriverPlacement
 * @property {string} chartId
 * @property {string} bracketName
 * @property {string} result "1st Place", "Still Racing", "Raced" or "Entered".
 */

const sameCar = (a, b) =>
    a !== undefined && a !== null && String(a) === String(b);

const getLane = (standing, carNumber) =>
    (standing.carNumbers || []).findIndex((cn) => sameCar(cn, carNumber)) + 1;

function getDriverStandings(standingsMap, carNumber) {
    return Object.values(standingsMap || {}).filter(
        (standing) =>
            standing && !standing.del && getLane(standing, carNumber) > 0
    );
}

/**
 * Summarizes signed win times, where positive means the driver won.
 *
 * @param {number[]} winTimes
 * @returns {ResultSummary}
 */
function summarize(winTimes) {
    const wins = winTimes.filter((ms) => ms > 0);
    const total = wins.reduce((sum, ms) => sum + ms, 0);
    return {
        raced: winTimes.length,
        won: wins.length,
        tied: winTimes.filter((ms) => ms === 0).length,
        winPercentage: winTimes.length
            ? (wins.length / winTimes.length) * 100
            : 0,
        averageWinTime: wins.length ? Math.round(total / wins.length) : null,
    };
}

/**
 * Computes a driver's phase and heat results from the race standings.
 *
 * Standings are used for phases too, rather than RacePhase records: undoing a
 * phase or rerunning a tied chart heat clears the standing's result but leaves
 * the old RacePhase behind. A heat counts once both of its phases have results.
 *
 * @param {Record<string, Object>} standingsMap RaceStanding entities by ID.
 * @param {string|number} carNumber
 * @returns {{phases: ResultSummary, heats: ResultSummary}}
 */
export function getDriverStats(standingsMap, carNumber) {
    const phases = [];
    const heats = [];
    for (const standing of getDriverStandings(standingsMap, carNumber)) {
        // Standing times are positive when the lane 1 car won.
        const sign = getLane(standing, carNumber) === 1 ? 1 : -1;
        if (standing.phase1Results) {
            phases.push(sign * standing.getPhaseWinTime(1));
        }
        if (standing.phase2Results) {
            phases.push(sign * standing.getPhaseWinTime(2));
        }
        if (standing.isComplete()) {
            heats.push(sign * standing.getPhaseWinTime(0));
        }
    }
    return { phases: summarize(phases), heats: summarize(heats) };
}

/**
 * Splits a driver's races into pending and finished, each newest first. A race
 * with only phase A run is pending.
 *
 * @param {Record<string, Object>} standingsMap RaceStanding entities by ID.
 * @param {string|number} carNumber
 * @returns {{pending: Object[], history: Object[]}} RaceStanding entities.
 */
export function getDriverRaces(standingsMap, carNumber) {
    const standings = getDriverStandings(standingsMap, carNumber).sort(
        (a, b) => b.at - a.at
    );
    return {
        pending: standings.filter((standing) => standing.isPending()),
        history: standings.filter((standing) => standing.isComplete()),
    };
}

function formatPlace(place) {
    const teens = place % 100 >= 11 && place % 100 <= 13;
    const suffix = (!teens && ["th", "st", "nd", "rd"][place % 10]) || "th";
    return `${place}${suffix} Place`;
}

const isUncontested = (slot) =>
    ["bye", "forfeit"].some((d) => slot?.disp === d || slot?.status === d);

/**
 * Whether the driver still has this heat to finish. A decided heat moves both
 * cars on to their next position, so an undecided one means they are still in.
 */
export function isAwaitingHeat(bp, standing, carNumber) {
    // Knocked-out cars are stored under an empty heat number (`chartId:`).
    if (!/^\d/.test(bp.SK.split(":")[1] || "")) return false;
    // A forfeit stays with the car as it moves on, so it never races again.
    // A bye or forfeit by the opponent decides the heat without a race.
    const slots = [bp.pos.A, bp.pos.B];
    if (!slots.some((slot) => sameCar(slot?.ptcp, carNumber))) return false;
    if (slots.some(isUncontested)) return false;
    // Tied heats are run again.
    return !standing?.isComplete() || standing.isOverallTie();
}

/**
 * Lists each chart the driver appears in with their placement. Without a
 * placement the result is "Entered" until a phase has run there, then "Still
 * Racing" while they have a heat to finish, and "Raced" once they do not.
 *
 * @param {Object[]} bracketPositions BracketPos rows, SK `chartId:heat` or `chartId:PlaceN`.
 * @param {Object[]} brackets BracketMetaData rows.
 * @param {Record<string, Object>} standingsMap RaceStanding entities by ID.
 * @param {string|number} carNumber
 * @returns {DriverPlacement[]} Charts in the order the driver reached them.
 */
export function getDriverPlacements(
    bracketPositions,
    brackets,
    standingsMap,
    carNumber
) {
    const names = new Map(brackets.map((b) => [b.SK, b.bracketName]));
    const chartStandings = getDriverStandings(standingsMap, carNumber).filter(
        (standing) => standing.Bp
    );
    const standingByHeat = new Map(chartStandings.map((s) => [s.Bp, s]));
    const activeCharts = new Set();
    const racedCharts = new Set(
        chartStandings
            .filter((standing) => standing.hasResults())
            .map((standing) => standing.Bp.split(":")[0])
    );

    const places = new Map();
    bracketPositions
        .filter(
            (bp) =>
                !bp.del &&
                Object.values(bp.pos || {}).some((slot) =>
                    sameCar(slot?.ptcp, carNumber)
                )
        )
        .sort((a, b) => a.at - b.at)
        .forEach((bp) => {
            const [chartId, position = ""] = bp.SK.split(":");
            // The chart's own record may not have arrived yet.
            if (!names.has(chartId)) return;
            if (isAwaitingHeat(bp, standingByHeat.get(bp.SK), carNumber)) {
                activeCharts.add(chartId);
            }
            const place = Number(position.match(/^Place(\d+)$/)?.[1]) || null;
            places.set(chartId, place ?? places.get(chartId) ?? null);
        });

    return [...places].map(([chartId, place]) => ({
        chartId,
        bracketName: names.get(chartId),
        result: place
            ? formatPlace(place)
            : !racedCharts.has(chartId)
              ? "Entered"
              : activeCharts.has(chartId)
                ? "Still Racing"
                : "Raced",
    }));
}

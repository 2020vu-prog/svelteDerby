// raceAt, where a race has it, ignores later edits such as notes.
const raceTime = (race) => Number(race.raceAt ?? race.at) || 0;

/** Splits a race's "chartId:heat" position; both are "" for other races. */
export function raceBracketPos(race) {
    const [chartId, heatId] = (race?.bracketPos || "").split(":");
    return heatId ? { chartId, heatId } : { chartId: "", heatId: "" };
}

/** Whether a race is in one of these brackets; every race is when none given. */
export const isInCharts = (race, chartIds) =>
    !chartIds.length || chartIds.includes(raceBracketPos(race).chartId);

/**
 * Races with at least an A phase result, newest first.
 *
 * @param {Record<string, Object>} standings RaceStanding entities by ID.
 * @param {string[]} chartIds Only these brackets, or [] for every race.
 */
export function getRecentResults(standings, chartIds, count = Infinity) {
    return Object.values(standings || {})
        .filter((race) => race && !race.del && race.hasResults?.())
        .filter((race) => isInCharts(race, chartIds))
        .sort((a, b) => raceTime(b) - raceTime(a))
        .slice(0, count);
}

/**
 * The bracket and heat to zoom in on: the race on the blocks, else the latest
 * result, considering only the chosen brackets when there are any.
 *
 * @returns {{chartId: string, heatId: string, onBlocks: boolean}}
 */
export function getTvFocus(phaseOnBlocks, standings, chartIds) {
    const onBlocks = raceBracketPos(phaseOnBlocks);
    if (onBlocks.heatId && isInCharts(phaseOnBlocks, chartIds)) {
        return { ...onBlocks, onBlocks: true };
    }
    const latest = getRecentResults(standings, chartIds).find(
        (race) => raceBracketPos(race).heatId
    );
    return latest
        ? { ...raceBracketPos(latest), onBlocks: false }
        : { chartId: chartIds[0] || "", heatId: "", onBlocks: false };
}

/**
 * The brackets to take turns showing while nothing is on the blocks: the chosen
 * ones, or all, that have cars in them, by name.
 *
 * @param {Object[]} brackets BracketMetaData rows.
 * @param {Object[]} positions BracketPos rows.
 * @param {string[]} chartIds
 * @returns {string[]} Chart IDs.
 */
export function getRotation(brackets, positions, chartIds) {
    const withCars = new Set(
        positions
            .filter(
                (bp) =>
                    !bp.del &&
                    Object.values(bp.pos || {}).some((slot) => slot?.ptcp)
            )
            .map((bp) => bp.SK.split(":")[0])
    );
    return brackets
        .filter(({ SK, del }) => !del && withCars.has(SK))
        .filter(({ SK }) => !chartIds.length || chartIds.includes(SK))
        .sort((a, b) => a.bracketName.localeCompare(b.bracketName))
        .map(({ SK }) => SK);
}

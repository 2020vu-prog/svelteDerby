const isBye = (ptcp) => (ptcp?.status || ptcp?.disp) === "bye";
const isSame = (a, b) =>
    a?.ptcp ? String(a.ptcp) === String(b?.ptcp) : isBye(a) && isBye(b);

// The slots a heat sent its cars to, as [heat, slot]: "05A" is ["05", "A"],
// "Place1" is ["Place1", "Place1"]. A championship heat's destination, like
// "(AWINS?Place1:11B)", depends on whether the car in slot A won: if not, both
// cars go to a runoff, and the places come from that runoff instead.
function getDestinations({ WinnerDest, LoserDest } = {}, aWins) {
    const names = `${WinnerDest} ${LoserDest}`
        .replace(/\(AWINS\?(\w+):(\w+)\)/g, aWins ? "$1" : "$2")
        .match(/Place\d+|\d+[AB]/g);
    return (names || []).map((name) =>
        name.startsWith("Place")
            ? [name, name]
            : [name.slice(0, -1), name.slice(-1)]
    );
}

/**
 * Finds what a finished heat put into the rest of its chart.
 *
 * Only reports slots that still hold one of the heat's cars, so slots that were
 * changed by hand are left alone. Follows cars that were passed on through
 * later heats by a bye or forfeit.
 *
 * @param progress the chart JSON's `progress`
 * @param heat the heat number, e.g. "03"
 * @param standing the heat's RaceStanding entity, with both phases' results
 * @param getBracketPos async (heat) => BracketPos entity, if any
 * @param getStanding async (heat) => RaceStanding entity, if any
 * @param isOnBlocks (heat) => whether the heat's race is on the blocks
 * @returns {Promise<{heat, slots, cars, state}[]>} later heats before the ones
 *   that feed them, so an interrupted cleanup can be found again. `state` is
 *   "none" (no race), "pending", "onBlocks" or "results".
 */
export async function findAdvancedHeats({
    progress,
    heat,
    standing,
    getBracketPos,
    getStanding,
    isOnBlocks,
}) {
    const found = new Map();
    const ordered = [];

    async function visit(fromHeat, movers, aWins) {
        const destinations = getDestinations(progress[fromHeat], aWins);
        for (const [destHeat, slot] of destinations) {
            const bracketPos = await getBracketPos(destHeat);
            const occupant = bracketPos?.pos?.[slot];
            if (!movers.some((mover) => isSame(mover, occupant))) continue;

            let entry = found.get(destHeat);
            if (!entry) {
                const destStanding = await getStanding(destHeat);
                let state = "none";
                if (destStanding && !destStanding.del) {
                    state = destStanding.hasResults() ? "results" : "pending";
                    if (isOnBlocks(destHeat)) state = "onBlocks";
                }
                entry = { heat: destHeat, slots: [], cars: [], state };
                found.set(destHeat, entry);
                const ceded = bracketPos.isReadyToCedeUncontested;
                if (ceded && state === "none") {
                    await visit(
                        destHeat,
                        [ceded.winner, ceded.loser],
                        ceded.winner.heatLetter === "A"
                    );
                }
                ordered.push(entry);
            }
            entry.slots.push(slot);
            if (occupant.ptcp) entry.cars.push(String(occupant.ptcp));
        }
    }

    const movers = standing.carNumbers.map((ptcp) => ({ ptcp }));
    const [winner, loser] = standing.isWinner(1, 0)
        ? movers
        : [...movers].reverse();
    const { A, B } = (await getBracketPos(heat))?.pos || {};
    await visit(heat, movers, isSame(winner, A) || isSame(loser, B));
    return ordered;
}

export const canCleanUp = ({ state }) =>
    state === "none" || state === "pending";

/**
 * The backend requests that take the cars back out of the given heats, as
 * [endpoint, body]. A heat's race goes before its slots: with the slots already
 * empty, a race that failed to delete would not be found again.
 */
export function getCleanupRequests(chartId, heats, reason) {
    return heats.filter(canCleanUp).flatMap(({ heat, slots, state }) => {
        const clearSlots = [
            "/addChartPosition",
            {
                chartId,
                heatNumber: heat,
                // How the chart position screen saves an empty slot.
                pos: Object.fromEntries(
                    slots.map((slot) => [slot, { status: "ptcp", ptcp: "" }])
                ),
            },
        ];
        if (state === "none") return [clearSlots];
        const deleteRace = [
            "/deleteRaceStanding",
            { SK: `${chartId}:${heat}`, tgtName: "Pending", reason },
        ];
        return [deleteRace, clearSlots];
    });
}

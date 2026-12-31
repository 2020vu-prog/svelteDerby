import prand from "pure-rand";

// Fisher-Yates, in place: for i from n-1 down to 1, swap item i with a random
// item j, 0 <= j <= i.
function shuffle(list, seed) {
    const generator = prand.xoroshiro128plus(seed);
    for (let i = list.length - 1; i >= 1; --i) {
        const j = prand.unsafeUniformIntDistribution(0, i, generator);
        [list[i], list[j]] = [list[j], list[i]];
    }
}

/**
 * Draws the drivers in random order. The result is saved with the chart, so
 * people can see how it was filled. The same drivers and seeds always give the
 * same order.
 *
 * @param {string[]} drivers
 * @param {number} chartAt when the chart was last saved, before this draw
 * @param {number} now
 */
export function drawRandomFill(drivers, chartAt, now) {
    const seeds = [42, chartAt, now];
    const order = replayShuffles({ drivers, seeds }).at(-1);
    return { method: "random", at: now, seeds, drivers: [...drivers], order };
}

/**
 * Re-runs a saved draw.
 *
 * @returns {string[][]} the order after each shuffle, one per seed
 */
export function replayShuffles({ drivers, seeds }) {
    const order = [...drivers];
    return seeds.map((seed) => {
        shuffle(order, seed);
        return [...order];
    });
}

/**
 * Pairs each starting position with the car drawn for it. Positions left over
 * once the cars run out are byes, with no car.
 *
 * @returns {{slot: string, car: string|undefined}[]}
 */
export function getDrawnSlots(fill, seedSlots) {
    return seedSlots.map((slot, i) => ({ slot, car: fill.order[i] }));
}

/**
 * Lists the starting positions that no longer hold what was drawn for them.
 *
 * @param {{slot: string, car: string|undefined}[]} drawnSlots
 * @param {{SK: string, pos: Object}[]} positions this chart's BracketPos records
 * @returns {string[]}
 */
export function getChangedSlots(drawnSlots, positions) {
    const posByHeat = new Map(
        positions.map((bp) => [bp.SK.split(":")[1], bp.pos])
    );
    return drawnSlots
        .filter(({ slot, car }) => {
            const current = posByHeat.get(slot.slice(0, -1))?.[slot.slice(-1)];
            return car
                ? String(current?.ptcp ?? "") !== String(car)
                : current?.status !== "bye";
        })
        .map(({ slot }) => slot);
}

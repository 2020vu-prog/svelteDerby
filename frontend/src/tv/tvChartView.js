// The size ChartHotSpot draws a slot at.
const SLOT_WIDTH = 175;
const SLOT_HEIGHT = 30;
const PADDING = 40;
// How much of the chart to show around a heat, in chart image pixels: enough for
// about three rounds.
const VISIBLE_WIDTH = 1100;

function slotAt(position) {
    return {
        left: Number.parseFloat(position.left),
        top: Number.parseFloat(position.top),
        width: SLOT_WIDTH,
        height: SLOT_HEIGHT,
    };
}

/** Where the heat's slots are on the chart image, or [] if it has none. */
export function getHeatSlots(imgPositions, heatId) {
    return ["A", "B"]
        .map((slot) => imgPositions?.[`${heatId}${slot}`])
        .filter(Boolean)
        .map(slotAt);
}

/**
 * Where the chart has cars that are not grayed out: slots of heats still to be
 * finished, and final places.
 *
 * @param {Record<string, {left: number, top: number}>} imgPositions
 * @param {Object[]} bracketPositions The chart's BracketPos rows.
 * @param {Record<string, Object>} standings RaceStanding entities by ID.
 */
export function getFilledSlots(imgPositions, bracketPositions, standings) {
    // ChartHotSpot grays a heat on the same terms.
    const isFinished = (race) =>
        Boolean(race && !race.del && race.hasResults() && race.isComplete());
    return bracketPositions
        .filter((bp) => !bp.del && !isFinished(standings[bp.SK]))
        .flatMap((bp) => {
            const position = bp.SK.split(":")[1] || "";
            return Object.entries(bp.pos || {})
                .filter(([, slot]) => slot?.ptcp)
                .map(([letter]) =>
                    /^Place/i.test(position) ? position : position + letter
                );
        })
        .map((id) => imgPositions[id])
        .filter(Boolean)
        .map(slotAt);
}

function boundsOf(slots) {
    return {
        left: Math.min(...slots.map((slot) => slot.left)),
        top: Math.min(...slots.map((slot) => slot.top)),
        right: Math.max(...slots.map((slot) => slot.left + slot.width)),
        bottom: Math.max(...slots.map((slot) => slot.top + slot.height)),
    };
}

/** Moves the slots to the panel's middle, but not past the chart's edges. */
function centerOn(panel, image, slots, scale) {
    const { left, top, right, bottom } = boundsOf(slots);
    const offset = (panelSize, imageSize, middle) => {
        const spare = panelSize - imageSize * scale;
        if (spare >= 0) return spare / 2;
        return Math.min(0, Math.max(spare, panelSize / 2 - middle * scale));
    };
    return {
        x: offset(panel.width, image.width, (left + right) / 2),
        y: offset(panel.height, image.height, (top + bottom) / 2),
    };
}

/**
 * How to scale and move the chart so a panel shows the part around one heat.
 * Shows the whole chart when there is no heat.
 *
 * @param {{width: number, height: number}} panel
 * @param {{width: number, height: number}} image
 * @param {ReturnType<typeof getHeatSlots>} slots
 * @returns {{scale: number, x: number, y: number}}
 */
export function getChartView(panel, image, slots) {
    const whole = Math.min(
        panel.width / image.width,
        panel.height / image.height
    );
    if (!slots.length) {
        const all = { left: 0, top: 0, ...image };
        return { scale: whole, ...centerOn(panel, image, [all], whole) };
    }

    const { left, top, right, bottom } = boundsOf(slots);
    // The two slots of a late heat can be far apart; keep both in view.
    const scale = Math.max(
        whole,
        Math.min(
            panel.width / VISIBLE_WIDTH,
            panel.width / (right - left + PADDING * 2),
            panel.height / (bottom - top + PADDING * 2)
        )
    );
    return { scale, ...centerOn(panel, image, slots, scale) };
}

/**
 * Where to move the chart, in order, to show every one of the given slots and
 * as little else as possible. Starts with the stop nearest the current view.
 *
 * @param {{width: number, height: number}} panel
 * @param {{width: number, height: number}} image
 * @param {ReturnType<typeof getFilledSlots>} slots
 * @param {{x: number, y: number}} start
 * @param {number} scale
 * @returns {{x: number, y: number}[]}
 */
export function getTourStops(panel, image, slots, start, scale) {
    const margin = PADDING / 2;
    const width = panel.width / scale - margin * 2;
    const height = panel.height / scale - margin * 2;
    const lefts = [...new Set(slots.map((slot) => slot.left))];
    const tops = [...new Set(slots.map((slot) => slot.top))];

    // Repeatedly take the panel-sized window that shows the most slots not yet
    // covered by another one.
    const stops = [];
    let left = slots;
    while (left.length) {
        let best = [left[0]];
        for (const x of lefts) {
            const inColumn = left.filter(
                (slot) => slot.left >= x && slot.left + slot.width <= x + width
            );
            if (inColumn.length <= best.length) continue;
            for (const y of tops) {
                const shown = inColumn.filter(
                    (slot) =>
                        slot.top >= y && slot.top + slot.height <= y + height
                );
                if (shown.length > best.length) best = shown;
            }
        }
        stops.push(centerOn(panel, image, best, scale));
        const covered = new Set(best);
        left = left.filter((slot) => !covered.has(slot));
    }

    const ordered = [];
    let from = start;
    while (stops.length) {
        const distance = (stop) => Math.hypot(stop.x - from.x, stop.y - from.y);
        stops.sort((a, b) => distance(a) - distance(b));
        from = stops.shift();
        ordered.push(from);
    }
    return ordered;
}

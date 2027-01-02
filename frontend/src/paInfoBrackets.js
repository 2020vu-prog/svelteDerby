import { isAwaitingHeat } from "#src/driverInfo.js";
import { ordinal } from "#src/timerColumns.js";

/**
 * @typedef {Object} ChartData Chart records, which live only in Dexie.
 * @property {Object[]} brackets BracketMetaData rows.
 * @property {Object[]} positions BracketPos rows, SK `chartId:heat` or `chartId:PlaceN`.
 * @property {Record<string, Object>} progress Each chart file's `progress`, by chart ID.
 */

/**
 * @typedef {Object} BracketSummary
 * @property {string} chartId
 * @property {string} name
 * @property {number} total Cars entered, not counting byes.
 * @property {string[]} contenders Cars that can still win the bracket.
 * @property {string[]} others Cars still racing, but only for a lower place.
 * @property {{place: number, carNumber: string}[]} places Places decided so far.
 */

const sameCar = (a, b) => a != null && b != null && String(a) === String(b);
const hasStatus = (slot, status) =>
    slot?.disp === status || slot?.status === status;
const parsePlace = (text) => Number(/^Place(\d+)$/i.exec(text)?.[1]) || null;

/** "(AWINS?Place1:11B)" goes to Place1 when slot A wins, and 11B otherwise. */
const destinationOptions = (destination = "") =>
    /^\(AWINS\?([^:]+):([^)]+)\)$/i.exec(destination)?.slice(1) || [
        destination,
    ];

function describeDestination(destination, chartId, charts, driverMap) {
    if (destination === "OUT") return "Eliminated";

    const [, heat, slot] = /^(\d+)([AB])$/.exec(destination) || [];
    if (!heat) return "";
    const position = charts.positions.find(
        (bp) => !bp.del && bp.SK === `${chartId}:${heat}`
    );
    if (position?.wontRun) return `Heat ${heat}, which won't run`;

    const next = charts.progress[chartId]?.[heat];
    const places = [next?.WinnerDest, next?.LoserDest]
        .map((dest) => parsePlace(destinationOptions(dest)[0]))
        .filter(Boolean);
    const decides =
        places.length === 2
            ? ` for ${places.map((place) => ordinal(place)).join("/")}`
            : "";
    const text = `Heat ${heat}${decides}`;
    const opponent = position?.pos?.[slot === "A" ? "B" : "A"];
    if (hasStatus(opponent, "bye")) return `${text}, a bye`;
    if (!opponent?.ptcp) return text;
    const name = driverMap[opponent.ptcp]?.name;
    const forfeited = hasStatus(opponent, "forfeit") ? " (forfeited)" : "";
    return `${text} vs. ${[opponent.ptcp, name].filter(Boolean).join(" ")}${forfeited}`;
}

/**
 * Says where a car goes after a chart race: after a win and after a loss while
 * the race is undecided, or just where it went once it is decided. Final places
 * are left out, because the race's trophy badges already show them.
 *
 * @param {Object|undefined} race RacePhase or RaceStanding entity.
 * @param {string|number|undefined} carNumber
 * @param {ChartData|undefined} charts
 * @param {Record<string, Object>} driverMap Participants by car number.
 * @returns {{label: string, text: string}[]} Empty for races not on a chart.
 */
export function getRaceOutcomes(race, carNumber, charts, driverMap) {
    // Trial, hot, fun and bye runs advance nobody.
    if (!charts || !race?.bracketPos || race.pendingNeeded === false) return [];
    const [chartId, heat] = race.bracketPos.split(":");
    const detail = charts.progress[chartId]?.[heat];
    const position = charts.positions.find(
        (bp) => !bp.del && bp.SK === race.bracketPos
    );
    const slot = ["A", "B"].find((ab) =>
        sameCar(position?.pos?.[ab]?.ptcp, carNumber)
    );
    if (!detail || !slot) return [];

    const textFor = (won) => {
        const options = destinationOptions(
            won ? detail.WinnerDest : detail.LoserDest
        );
        const slotAWins = (slot === "A") === won;
        return describeDestination(
            slotAWins ? options[0] : options[options.length - 1],
            chartId,
            charts,
            driverMap
        );
    };

    // A RacePhase has no isComplete: one phase never decides the race.
    const decided = race.isComplete?.() && !race.isOverallTie();
    const lane = race.carNumbers.findIndex((cn) => sameCar(cn, carNumber)) + 1;
    const outcomes = decided
        ? [{ label: "Next", text: textFor(race.isWinner(lane, 0)) }]
        : [
              { label: "Win", text: textFor(true) },
              { label: "Lose", text: textFor(false) },
          ];
    return outcomes.filter(({ text }) => text);
}

/** Whether winning every race from this heat on takes 1st place. */
function canReachFirst(progress, heat) {
    const seen = new Set();
    let heats = [heat];
    while (heats.length) {
        const next = [];
        for (const current of heats) {
            if (seen.has(current)) continue;
            seen.add(current);
            for (const option of destinationOptions(
                progress[current]?.WinnerDest
            )) {
                if (parsePlace(option) === 1) return true;
                const nextHeat = /^\d+/.exec(option)?.[0];
                if (nextHeat) next.push(nextHeat);
            }
        }
        heats = next;
    }
    return false;
}

const byCarNumber = (a, b) => a.localeCompare(b, undefined, { numeric: true });

/**
 * Summarizes who is left in each chart that has cars in it. The chart being
 * raced comes first, then the other unfinished charts, then the finished ones.
 *
 * @param {ChartData|undefined} charts
 * @param {Record<string, Object>} standingsMap RaceStanding entities by ID.
 * @param {string} [currentChartId]
 * @returns {BracketSummary[]}
 */
export function getBracketSummaries(charts, standingsMap, currentChartId) {
    if (!charts) return [];
    const standingByHeat = new Map(
        Object.values(standingsMap || {})
            .filter((standing) => standing && !standing.del && standing.Bp)
            .map((standing) => [standing.Bp, standing])
    );

    const summaries = charts.brackets
        .filter((bracket) => !bracket.del)
        .map((bracket) => {
            const chartId = bracket.SK;
            const progress = charts.progress[chartId];
            const entered = new Set();
            const contenders = new Set();
            const others = new Set();
            const places = [];

            for (const bp of charts.positions) {
                if (bp.del || !bp.SK.startsWith(`${chartId}:`)) continue;
                const heat = bp.SK.slice(chartId.length + 1);
                const cars = Object.values(bp.pos || {})
                    .filter((slot) => slot?.ptcp && !hasStatus(slot, "bye"))
                    .map((slot) => String(slot.ptcp));
                cars.forEach((car) => entered.add(car));

                const place = parsePlace(heat);
                if (place) {
                    cars.forEach((carNumber) =>
                        places.push({ place, carNumber })
                    );
                    continue;
                }
                if (bp.wontRun) continue;
                // Without the chart file there is no telling the groups apart.
                const group =
                    !progress || canReachFirst(progress, heat)
                        ? contenders
                        : others;
                cars.filter((car) =>
                    isAwaitingHeat(bp, standingByHeat.get(bp.SK), car)
                ).forEach((car) => group.add(car));
            }

            return {
                chartId,
                name: bracket.bracketName,
                total: entered.size,
                contenders: [...contenders].sort(byCarNumber),
                others: [...others].sort(byCarNumber),
                places: places.sort((a, b) => a.place - b.place),
            };
        })
        .filter((summary) => summary.total > 0);

    const rank = ({ chartId, contenders, others }) => {
        if (chartId === currentChartId) return 0;
        return contenders.length + others.length ? 1 : 2;
    };
    return summaries.sort(
        (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)
    );
}

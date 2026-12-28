import { recalcLaneData } from "#src/utilsElapsed.js";

/** Race phases that have finish times and were not deleted. */
export const timedPhases = (racePhaseMap) =>
    Object.values(racePhaseMap).filter((rp) => !rp.del && rp.phr);

/** Header row plus one row per timed phase. */
export function phaseCsvRows(phases) {
    return [
        ["At", "By", "Lane1", "Lane2", "Delta", "Win Lane", "Raw"],
        ...phases.map((rp) => {
            const result = (rp.phr[1] - rp.phr[0]) / 1000;
            return [
                new Date(rp.at).toLocaleString(),
                rp.by,
                rp.cn[0],
                rp.cn[1],
                result,
                result > 0 ? "Lane1" : "Lane2",
                rp.phr,
            ];
        }),
    ];
}

/**
 * Header row plus two rows (one per lane) for each phase with timer data.
 * The columns are the union of every phase's timers.
 *
 * @param {{phase: object, finishBlocks: object[]}[]} entries
 */
export function elapsedCsvRows(entries) {
    const lanes = entries.flatMap(({ phase, finishBlocks }) => {
        const [, { l1, l2 }] = recalcLaneData(finishBlocks, phase.cn);
        const loaded = new Date(parseInt(phase.SK)).toLocaleString();
        return [
            { ...l1, "000_Loaded": loaded },
            { ...l2, "000_Loaded": loaded },
        ];
    });
    const keys = [...new Set(lanes.flatMap(Object.keys))].sort();
    return [
        // the numeric prefix only orders the columns
        keys.map((key) => key.replace(/^\d\d\d_/, "")),
        ...lanes.map((lane) => keys.map((key) => lane[key])),
    ];
}

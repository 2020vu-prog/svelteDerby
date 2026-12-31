import { derived } from "svelte/store";
import { nextOnBlockKey, racePhaseMap, standingsMap } from "#src/stores.js";

/**
 * How race phases relate to the races (standings) they were run for.
 *
 * A race only takes a new A or B phase while it has no result for that letter,
 * and finishing the phase is the only thing that sets one. So a result a race
 * has now came from its newest finished phase of that letter. Older ones were
 * deleted from the race, or cleared for the rerun after a dead heat.
 */

const resultFor = (standing, letter) =>
    letter === "A" ? standing.phase1Results : standing.phase2Results;

const groupKey = (standingKey, letter) => `${standingKey}|${letter}`;

// Newest finished phase for each race and letter. Phase keys are the time the
// phase was put on the blocks.
function newestFinishedPhases(phases) {
    const newest = new Map();
    for (const phase of Object.values(phases)) {
        if (phase.del || !phase.rs || !phase.phaseResults) continue;
        const key = groupKey(phase.rs, phase.phaseLiteral);
        const current = newest.get(key);
        if (!current || Number(phase.classKey) > Number(current.classKey)) {
            newest.set(key, phase);
        }
    }
    return newest;
}

/**
 * Keys of the finished phases that no longer count toward their race.
 *
 * @returns {Set<string>}
 */
export function getUnappliedPhaseKeys(phases, standings) {
    const newest = newestFinishedPhases(phases);
    const unapplied = new Set();
    for (const phase of Object.values(phases)) {
        if (phase.del || !phase.rs || !phase.phaseResults) continue;
        const standing = standings[phase.rs];
        if (!standing) continue; // not loaded: nothing to compare with

        const letter = phase.phaseLiteral;
        const isNewest = newest.get(groupKey(phase.rs, letter)) === phase;
        if (isNewest && !standing.del && resultFor(standing, letter)) continue;
        // A finish saves the phase first and the race just after. Until the
        // race has been saved too, its missing result means nothing.
        if (isNewest && standing.at < phase.at) continue;

        unapplied.add(phase.classKey);
    }
    return unapplied;
}

/**
 * The race whose phase is on the blocks, or null when the blocks are empty,
 * hold a run with no race (trial, fun, hot, bye), or hold a phase the race
 * does not need next.
 *
 * @returns {?{standingKey: string, appliedPhaseKey: ?string}}
 *   `appliedPhaseKey` is the finished A phase that counts while B is up.
 */
export function getRaceOnBlocks(blocksKey, phases, standings) {
    const phase = typeof blocksKey === "string" ? phases[blocksKey] : null;
    const standing = phase?.rs && standings[phase.rs];
    if (!standing || standing.del) return null;

    const nextLetter = ["A", "B"].find((ab) => !resultFor(standing, ab));
    if (nextLetter !== phase.phaseLiteral) return null;

    const applied =
        nextLetter === "B" &&
        newestFinishedPhases(phases).get(groupKey(phase.rs, "A"));
    return {
        standingKey: phase.rs,
        appliedPhaseKey: applied ? applied.classKey : null,
    };
}

export const unappliedPhaseKeys = derived(
    [racePhaseMap, standingsMap],
    ([phases, standings]) => getUnappliedPhaseKeys(phases, standings)
);

export const raceOnBlocks = derived(
    [nextOnBlockKey, racePhaseMap, standingsMap],
    ([blocksKey, phases, standings]) =>
        getRaceOnBlocks(blocksKey, phases, standings)
);

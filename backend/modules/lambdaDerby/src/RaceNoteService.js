"use strict";

const crypto = require("crypto");
const log = require("loglevel");
const RoutePermission = require("./shared/RoutePermission.js");
const { hasPermission } = require("./shared/PermissionLookup.js");
const {
    MAX_NOTE_LENGTH,
    canDeleteNote,
    canEditNote,
} = require("./shared/raceNoteRules.js");

const TARGET_TYPES = ["RS", "RP"];
// Every version of a race is sent to clients with all of its notes.
const MAX_NOTES = 20;

const fail = (error) => ({ status: "error", error });

const fmtSeconds = (ms) => `${(ms / 1000).toFixed(3)} s`;

// "A: 100 by 2.500 s", from the race's lane order (the A phase lanes).
function fmtPhaseWin(standing, letter, phase) {
    const winTime = standing.getPhaseWinTime(phase);
    if (winTime === 0) return `${letter}: tied`;
    const winner = standing.carNumbers[winTime > 0 ? 0 : 1];
    return `${letter}: ${winner} by ${fmtSeconds(Math.abs(winTime))}`;
}

/** Describes a tied race. Call it before the results are cleared. */
function describeDeadHeat(standing) {
    return `Dead heat (${fmtPhaseWin(standing, "A", 1)}, ${fmtPhaseWin(standing, "B", 2)}).`;
}

/** @returns {RaceNote} see NotedRaceEntity in EntityFactory.js */
function createNote(kind, text, createdBy) {
    return {
        id: crypto.randomUUID().slice(0, 8),
        kind,
        text: text.slice(0, MAX_NOTE_LENGTH),
        createdAt: Date.now(),
        ...(createdBy && { createdBy }),
    };
}

/** The reason in a delete request, if the user chose to save it as a note. */
function getReasonToNote({ reason, noteReason }) {
    return noteReason === true ? String(reason || "").trim() : "";
}

// Phase keys are the time the phase was put on the blocks.
const newestFirst = (a, b) => Number(b.SK) - Number(a.SK);

/** Notes on race standings (RS) and race phases (RP), kept in those records. */
class RaceNoteService {
    constructor(ddbUtils) {
        this.ddbUtils = ddbUtils;
    }

    registerRoutes(router, { buildResponse }) {
        const register = (path, method) =>
            router.register(path, {
                permission: RoutePermission.CAN_ADD_NOTE,
                handler: async (event, context) =>
                    buildResponse(
                        await this[method](
                            JSON.parse(event.body || "{}"),
                            context
                        )
                    ),
            });
        register("/addRaceNote", "addNote");
        register("/updateRaceNote", "updateNote");
        register("/deleteRaceNote", "deleteNote");
        return router;
    }

    async addNote(json, context) {
        const text = this.parseText(json.text);
        if (text.error) return fail(text.error);

        const race = await this.findRace(json, context);
        if (!race) return fail("Cannot add a note. Race not found.");
        if ((race.notes || []).length >= MAX_NOTES) {
            return fail(`A race can have at most ${MAX_NOTES} notes.`);
        }
        const { emailHash } = this.getViewer(context);
        return this.respond(
            await this.ddbUtils.appendRaceNote(
                race,
                createNote("user", text.value, emailHash)
            )
        );
    }

    async updateNote(json, context) {
        const text = this.parseText(json.text);
        if (text.error) return fail(text.error);

        const found = await this.findNote(json, context);
        if (!found) return fail("Note not found.");
        if (!canEditNote(found.note, this.getViewer(context))) {
            return fail("You cannot edit this note.");
        }
        return this.respond(
            await this.ddbUtils.editRaceNote(found.race, {
                index: found.index,
                id: found.note.id,
                text: text.value,
            })
        );
    }

    async deleteNote(json, context) {
        const found = await this.findNote(json, context);
        if (!found) return fail("Note not found.");
        if (!canDeleteNote(found.note, this.getViewer(context))) {
            return fail("You cannot delete this note.");
        }
        return this.respond(
            await this.ddbUtils.removeRaceNote(found.race, {
                index: found.index,
                id: found.note.id,
            })
        );
    }

    /**
     * Adds a note on the app's own behalf. Never throws: the finish time or
     * delete it describes is already saved, and must not fail over its note.
     *
     * @param {{PK: string, SK: string}} race
     * @param {"deadHeat"|"delete"} kind
     */
    async addAutomaticNote(race, kind, text) {
        try {
            await this.ddbUtils.appendRaceNote(race, createNote(kind, text));
        } catch (err) {
            log.error("Unable to save automatic note:", race.SK, err);
        }
    }

    /**
     * Notes on phases that they no longer count toward their race. Never
     * throws, as addAutomaticNote.
     *
     * @param standing the RaceStanding they were removed from
     * @param {{A?: number[], B?: number[]}} removed the results it had
     */
    async noteRemovedPhases(standing, removed, kind, text) {
        if (!removed.A && !removed.B) return;
        try {
            const phases = (
                await this.ddbUtils.ddbQueryFinishedRpByRs(
                    standing.orgId,
                    standing.SK
                )
            ).sort(newestFirst);
            for (const [letter, results] of Object.entries(removed)) {
                if (!results) continue;
                // The race keeps B results in its own (A phase) lane order.
                const phr = letter === "B" ? [...results].reverse() : results;
                // An earlier run removed from the race has the same letter.
                const phase = phases.find(
                    (rp) =>
                        rp.phaseLiteral === letter &&
                        String(rp.phaseResults) === String(phr)
                );
                if (phase) await this.addAutomaticNote(phase, kind, text);
            }
        } catch (err) {
            log.error("Unable to note removed phases:", standing.SK, err);
        }
    }

    async findRace({ targetType, targetKey }, { orgId }) {
        if (!TARGET_TYPES.includes(targetType) || !targetKey) return null;
        const race = await this.ddbUtils.ddbQueryPkSk(
            `${orgId}:${targetType}`,
            String(targetKey)
        );
        return race && !race.del ? race : null;
    }

    async findNote(json, context) {
        const race = await this.findRace(json, context);
        const index = (race?.notes || []).findIndex(({ id }) => id === json.id);
        return index < 0 ? null : { race, index, note: race.notes[index] };
    }

    respond(race) {
        return race
            ? { status: "ok", entity: race }
            : fail("The race changed at the same moment. Try again.");
    }

    getViewer({ email, roleList }) {
        return {
            emailHash: this.ddbUtils.getEntityFactory().getHashFromEmail(email),
            isPower: hasPermission(roleList, RoutePermission.POWER.toString()),
        };
    }

    parseText(text) {
        const value = typeof text === "string" ? text.trim() : "";
        if (!value) return { error: "The note is empty." };
        if (value.length > MAX_NOTE_LENGTH) {
            return {
                error: `The note is longer than ${MAX_NOTE_LENGTH} characters.`,
            };
        }
        return { value };
    }
}

Object.assign(RaceNoteService, {
    createNote,
    describeDeadHeat,
    getReasonToNote,
});

module.exports = RaceNoteService;

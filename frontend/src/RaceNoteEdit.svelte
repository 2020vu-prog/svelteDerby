<script>
    import log from "loglevel";
    import {
        axios,
        pushMessage,
        raceConfig,
        racePhaseMap,
        standingsMap,
        userEmail,
    } from "#src/stores.js";
    import ByLine from "#src/ByLine.svelte";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import { Button } from "#src/ui/index.js";
    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";
    import { hhmmssFmt, mmddyyFmt } from "#src/utils.js";
    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");
    const {
        MAX_NOTE_LENGTH,
        canDeleteNote,
        canEditNote,
    } = require("../../backend/modules/lambdaDerby/src/shared/raceNoteRules.js");

    export let params = {};

    const isPower = createPermissionStore(RoutePermission.POWER);

    let text = "";
    let editingKey = null; // id of the note in the form; null adds a new one
    let deletingKey = null; // id of the note waiting for a second click
    let busy = false;

    $: race = (params.targetType === "RP" ? $racePhaseMap : $standingsMap)[
        params.targetKey
    ];
    $: notes = race?.notes || [];
    // Only decides which buttons to show. The backend checks again.
    $: viewer = {
        emailHash: new EntityFactory({}).getHashFromEmail($userEmail),
        isPower: $isPower,
    };

    /** @returns {Promise<boolean>} whether the backend accepted it */
    async function post(path, body, successText) {
        busy = true;
        try {
            const { data } = await $axios.post($raceConfig.baseUrl + path, {
                orgId: $raceConfig.orgId,
                orgIz: $raceConfig.orgIz,
                targetType: params.targetType,
                targetKey: params.targetKey,
                ...body,
            });
            if (data.status !== "ok") {
                pushMessage({
                    text: data.error || "Unable to save the note.",
                    type: "error",
                });
                return false;
            }
            pushMessage({ text: successText, type: "success" });
            return true;
        } catch (err) {
            log.error("RaceNoteEdit: request failed", err);
            pushMessage({ text: "Unable to save the note.", type: "error" });
            return false;
        } finally {
            busy = false;
        }
    }
    async function save() {
        const saved = editingKey
            ? await post(
                  "/updateRaceNote",
                  { id: editingKey, text },
                  "Note updated."
              )
            : await post("/addRaceNote", { text }, "Note added.");
        if (saved) stopEditing();
    }
    async function remove(note) {
        if (deletingKey !== note.id) {
            deletingKey = note.id;
            return;
        }
        deletingKey = null;
        const removed = await post(
            "/deleteRaceNote",
            { id: note.id },
            "Note deleted."
        );
        if (removed && editingKey === note.id) stopEditing();
    }
    function startEditing(note) {
        editingKey = note.id;
        text = note.text;
    }
    function stopEditing() {
        editingKey = null;
        text = "";
    }
</script>

<h4>
    Notes{#if race}: {race.carNumbers.join(" vs ")}{/if}
</h4>

{#if notes.length === 0}
    <p>No notes yet.</p>
{/if}
<ul class="list-group">
    {#each notes as note (note.id)}
        <li class="list-group-item">
            <div class="text">{note.text}</div>
            <small>
                {mmddyyFmt(note.createdAt)}
                {hhmmssFmt(note.createdAt)}
                {#if note.kind !== "user"}
                    Automatic
                {:else}
                    <ByLine entity={{ byH: note.createdBy }} />
                {/if}
                {#if note.editedAt}
                    (edited)
                {/if}
            </small>
            <div>
                {#if canEditNote(note, viewer)}
                    <Button
                        color="secondary"
                        disabled={busy}
                        on:click={() => startEditing(note)}>Edit</Button
                    >
                {/if}
                {#if canDeleteNote(note, viewer)}
                    <Button
                        color={deletingKey === note.id ? "danger" : "secondary"}
                        disabled={busy}
                        on:click={() => remove(note)}
                    >
                        {deletingKey === note.id ? "Confirm delete" : "Delete"}
                    </Button>
                {/if}
            </div>
        </li>
    {/each}
</ul>

<label for="raceNoteText">{editingKey ? "Edit note" : "Add a note"}</label>
<textarea
    id="raceNoteText"
    class="form-control"
    rows="3"
    maxlength={MAX_NOTE_LENGTH}
    bind:value={text}></textarea>
<div class="actions">
    <SpinnerButton
        disabled={busy || !text.trim()}
        spinning={busy}
        onClick={save}>Save</SpinnerButton
    >
    {#if editingKey}
        <Button color="secondary" on:click={stopEditing}>Cancel</Button>
    {/if}
</div>

<style>
    .text {
        overflow-wrap: anywhere;
        white-space: pre-line;
    }
    label {
        margin-top: 1rem;
    }
    .actions {
        margin-top: 0.5rem;
    }
</style>

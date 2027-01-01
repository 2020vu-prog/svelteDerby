<script>
    import ByLine from "#src/ByLine.svelte";

    export let race; // a RaceStanding or RacePhase
    export let showAuthors = false;
</script>

{#if race?.notes?.length > 0}
    <ul class="race-notes" aria-label="Notes">
        {#each race.notes as note (note.id)}
            <li>
                {note.text}
                {#if showAuthors && note.createdBy}
                    <small><ByLine entity={{ byH: note.createdBy }} /></small>
                {/if}
            </li>
        {/each}
    </ul>
{/if}

<style>
    .race-notes {
        margin: 0;
        padding: 6px 12px 6px 28px;
        background: #fff8dc;
        color: #333;
        text-align: left;
    }
    li {
        overflow-wrap: anywhere;
        white-space: pre-line;
    }
</style>

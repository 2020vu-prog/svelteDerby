<script>
    import RaceStanding from "#src/RaceStanding.svelte";
    import { getRecentResults } from "#src/tv/tvRaces.js";

    // Laid out as on a phone, then enlarged, so a card looks the same as there.
    const PHONE_WIDTH = 390;
    // A card with a sponsor for both drivers.
    const CARD_HEIGHT = 212;
    const GAP = 10;
    // More than fits on any screen; the rest is cut off.
    const MAX_RESULTS = 12;

    export let standings = {};
    export let chartIds = [];
    /** Height to size the cards for, so that they keep their size when the blocks
     *  panel opens and closes. 0 for the height there is. */
    export let sizeForHeight = 0;

    let width = 0;
    let height = 0;
    let panelHeight = 0;

    $: results = getRecentResults(standings, chartIds, MAX_RESULTS);
    $: roomFor = sizeForHeight
        ? sizeForHeight - (panelHeight - height)
        : height;
    // As large as leaves room for two cards, one above the other or side by side.
    $: scale =
        Math.max(
            Math.min(width / PHONE_WIDTH, roomFor / (CARD_HEIGHT * 2 + GAP)),
            Math.min(width / (PHONE_WIDTH * 2 + GAP), roomFor / CARD_HEIGHT)
        ) || 1;
    $: columns = Math.max(
        1,
        Math.floor((width / scale + GAP + 1) / (PHONE_WIDTH + GAP))
    );
</script>

<section
    class="tv-panel"
    aria-label="Recent Results"
    bind:clientHeight={panelHeight}
>
    <h2>Recent Results</h2>
    <div class="tv-fit" bind:clientWidth={width} bind:clientHeight={height}>
        <div
            class="results"
            style:width={`${width / scale}px`}
            style:height={`${height / scale}px`}
            style:transform={`scale(${scale})`}
            style:--columns={columns}
            style:--gap={`${GAP}px`}
        >
            {#each results as race (`${race.classKey}:${race.at}`)}
                <div class="result" data-race={race.classKey}>
                    <RaceStanding standing={race} />
                </div>
            {:else}
                <p>No results yet</p>
            {/each}
        </div>
    </div>
</section>

<style>
    /* Cards that reach below the panel are cut off at its edge. */
    .results {
        align-content: start;
        align-items: start;
        display: grid;
        gap: var(--gap);
        grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
        transform-origin: 0 0;
    }

    /* The empty strip under the heading text. */
    .result :global(.card-title) {
        margin-bottom: 0;
    }
</style>

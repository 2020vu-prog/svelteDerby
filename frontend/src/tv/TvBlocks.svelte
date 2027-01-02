<script>
    import { doRefreshBlocks } from "#src/stores.js";
    import RacePhase from "#src/RacePhase.svelte";
    import { fitContent } from "#src/tv/fitContent.js";

    /** The race on the blocks, if it is one to show. */
    export let phase = undefined;
    export let chartIds = [];
</script>

<section class="tv-panel blocks" aria-label="Next On Blocks">
    <h2>Next On Blocks</h2>
    <div class="tv-fit" use:fitContent>
        <div>
            {#if phase}
                {#key `${phase.classKey}:${phase.at}`}
                    <RacePhase
                        refreshTime={$doRefreshBlocks}
                        phaseKey={phase.classKey}
                        at={phase.at}
                        compressedLayout={true}
                    />
                {/key}
            {:else if chartIds.length}
                <p>No race from the brackets shown here is on the blocks.</p>
            {:else}
                <p>Starting Blocks are empty</p>
            {/if}
        </div>
    </div>
</section>

<style>
    /* Opens above the results, moving them down. */
    .blocks {
        animation: open 0.7s ease-out;
    }

    @keyframes open {
        from {
            flex-grow: 0;
            opacity: 0;
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .blocks {
            animation: none;
        }
    }
</style>

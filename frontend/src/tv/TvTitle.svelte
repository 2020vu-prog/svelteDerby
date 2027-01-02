<script>
    import { db } from "#src/eventDb.js";
    import { doRefreshBlocks } from "#src/stores.js";
    import { bracketNames, defaultTvTitle } from "#src/tv/tvSettings.js";

    /** Brackets being shown, or [] for the whole race. */
    export let chartIds = [];
    /** The person's own title, if they gave one. */
    export let title = "";

    let brackets = [];
    $: load($doRefreshBlocks);
    // Always said when races are being left out, even under another title.
    $: names = chartIds.length
        ? bracketNames(brackets, chartIds) || "Selected brackets only"
        : "";

    async function load() {
        brackets = await db.BracketMetaData.toArray();
    }
</script>

<header>
    <h1>{title || defaultTvTitle(names)}</h1>
    {#if title && names}<p>{names}</p>{/if}
</header>

<style>
    header {
        border-bottom: 0.15em solid #212529;
        padding: 0 8em 0.2em 0; /* clear of the live indicator */
    }

    h1 {
        font-size: 1.8em;
        font-weight: 700;
        line-height: 1.15;
        margin: 0;
    }

    p {
        font-size: 1em;
        margin: 0;
    }
</style>

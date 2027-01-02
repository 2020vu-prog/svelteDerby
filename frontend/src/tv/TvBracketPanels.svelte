<script>
    import { db } from "#src/eventDb.js";
    import { doRefreshBlocks } from "#src/stores.js";
    import { getChartJson } from "#src/utils.js";
    import { getRotation } from "#src/tv/tvRaces.js";
    import TvBracket from "#src/tv/TvBracket.svelte";
    import TvShare from "#src/tv/TvShare.svelte";
    import TvBracketStats from "#src/tv/TvBracketStats.svelte";

    /** From getTvFocus. */
    export let focus;
    /** Brackets to take turns showing, or [] for all. */
    export let chartIds = [];
    export let tourDelay = 10;
    export let tourPause = 6;
    export let bracketTime = 0;
    export let showStats = true;
    export let showQrCode = true;

    // While nothing is on the blocks the brackets take turns, starting with the
    // latest result's. Any new race or result goes back to that one.
    let rotation = [];
    let turn = "";
    $: loadRotation(chartIds, $doRefreshBlocks);
    $: focusKey = `${focus.chartId}:${focus.heatId}:${focus.onBlocks}`;
    $: resetTurn(focusKey);
    $: showing = turn
        ? { chartId: turn, heatId: "", onBlocks: false }
        : { ...focus, chartId: focus.chartId || rotation[0] || "" };

    function resetTurn() {
        turn = "";
    }

    async function loadRotation(ids) {
        const [brackets, positions] = await Promise.all([
            db.BracketMetaData.toArray(),
            db.BracketPos.toArray(),
        ]);
        if (ids === chartIds) rotation = getRotation(brackets, positions, ids);
    }

    /** Returns whether another bracket is taking over. */
    function showNext() {
        if (focus.onBlocks) return false;
        const index = rotation.indexOf(showing.chartId);
        const next = rotation[(index + 1) % rotation.length];
        if (!next || next === showing.chartId) return false;
        turn = next;
        return true;
    }

    // What getBracketSummaries needs, for the bracket showing only.
    let charts;
    let version = 0;
    // HotLoad saves chart positions before it bumps doRefreshBlocks.
    $: load(showing.chartId, $doRefreshBlocks);
    $: current = charts?.chartId === showing.chartId ? charts : undefined;

    async function load(chartId) {
        const thisLoad = ++version;
        if (!chartId) return;
        const [bracket, positions] = await Promise.all([
            db.BracketMetaData.get(chartId),
            db.BracketPos.where("SK").startsWith(`${chartId}:`).toArray(),
        ]);
        const json = bracket && (await getChartJson(bracket));
        if (thisLoad !== version) return;
        charts = {
            chartId,
            brackets: bracket ? [bracket] : [],
            positions,
            progress: { [chartId]: json?.progress },
        };
    }
</script>

<TvBracket
    focus={showing}
    positions={current?.positions}
    isTurn={Boolean(turn)}
    delayMs={tourDelay * 1000}
    pauseMs={tourPause * 1000}
    turnMs={bracketTime * 1000}
    onTourEnd={showNext}
/>
<div class="below" class:has-stats={showStats}>
    {#if showStats && current}
        <TvBracketStats charts={current} />
    {/if}
    {#if showQrCode}<TvShare />{/if}
</div>

<style>
    .below {
        align-items: center;
        display: flex;
        flex-shrink: 0;
        gap: 1em;
        justify-content: flex-end;
    }

    /* The QR code's height. Fixed, so that the chart above keeps its size. */
    .has-stats {
        min-height: 7.3em;
    }
</style>

<script>
    import { onDestroy } from "svelte";
    import { db } from "#src/eventDb.js";
    import {
        doRefreshBlocks,
        getChartCacheKey,
        standingsMap,
    } from "#src/stores.js";
    import { getChartJson } from "#src/utils.js";
    import ChartHotSpot from "#src/ChartHotSpot.svelte";
    import { chartImageWidthStyle } from "#src/chart/chartImage.js";
    import {
        getChartView,
        getFilledSlots,
        getHeatSlots,
        getTourStops,
    } from "#src/tv/tvChartView.js";

    // Time to move the chart by one panel width.
    const TOUR_MS_PER_PANEL = 5000;
    const JUMP_MS = 800;
    const MAX_MOVE_MS = 4000;

    /** From getTvFocus. */
    export let focus;
    /** BracketPos rows of the focused bracket, once loaded. */
    export let positions = undefined;
    /** Whether the bracket is only having its turn, so has nothing to wait for. */
    export let isTurn = false;
    /** How long the blocks are empty before the chart starts moving. */
    export let delayMs = 10000;
    /** How long to stop at each part of the chart. */
    export let pauseMs = 6000;
    /** How long to move around the chart, or 0 to show every part once. */
    export let turnMs = 0;
    /** Called when the chart's time is up. Returns whether to stop there. */
    export let onTourEnd = () => false;

    let chart;
    let failed = false;
    let panelWidth = 0;
    let panelHeight = 0;
    let imageWidth = 0;
    let imageHeight = 0;
    let version = 0;

    // The chart's details can arrive after the race itself.
    $: load(focus.chartId, $doRefreshBlocks);
    $: isLoaded = Boolean(chart) && chart.id === focus.chartId;
    $: slots = isLoaded
        ? getHeatSlots(chart.json.imgPositions, focus.heatId)
        : [];
    $: view =
        panelWidth && panelHeight && imageWidth && imageHeight
            ? getChartView(
                  { width: panelWidth, height: panelHeight },
                  { width: imageWidth, height: imageHeight },
                  slots
              )
            : undefined;

    // While the blocks hold no heat from this chart, move between the parts of
    // it that have cars in heats still to be finished.
    let tour;
    let shown;
    let tourTimer;
    // Kept when a change to the chart restarts the tour, so that a chart being
    // filled in does not hold up the others.
    let turnStart = { key: "", at: 0 };
    $: filled =
        isLoaded && positions
            ? getFilledSlots(chart.json.imgPositions, positions, $standingsMap)
            : [];
    // A string, so that unrelated race updates do not restart the tour.
    $: tourKey =
        isLoaded && view && positions && !focus.onBlocks
            ? [
                  chart.id,
                  isTurn,
                  focus.heatId,
                  panelWidth,
                  panelHeight,
                  imageWidth,
                  imageHeight,
                  ...filled.map((slot) => `${slot.left},${slot.top}`),
              ].join("|")
            : "";
    $: startTour(tourKey);
    // Until the next chart has loaded, the last one stays as it is.
    $: if (isLoaded || !chart) {
        shown = tour || (view && !isTurn && { ...view, ms: JUMP_MS });
    }
    onDestroy(() => clearTimeout(tourTimer));

    function startTour(key) {
        clearTimeout(tourTimer);
        tour = undefined;
        if (focus.onBlocks) turnStart = { key: "", at: 0 };
        if (
            !key ||
            window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        )
            return;

        const panel = { width: panelWidth, height: panelHeight };
        const image = { width: imageWidth, height: imageHeight };
        // Without a heat the whole chart is showing, so zoom in for the tour.
        const { scale } =
            slots.length || !filled.length
                ? view
                : getChartView(panel, image, filled.slice(0, 1));
        const stops = filled.length
            ? getTourStops(panel, image, filled, view, scale)
            : [view];

        const turnKey = `${chart.id}:${focus.heatId}:${isTurn}`;
        let from = view;
        let index = 0;
        function next() {
            if (turnStart.key !== turnKey) {
                turnStart = { key: turnKey, at: Date.now() };
            }
            const isOver = turnMs
                ? Date.now() - turnStart.at >= turnMs
                : index === stops.length;
            if (isOver) {
                if (onTourEnd()) return;
                turnStart.at = Date.now();
            }
            if (index === stops.length) index = 0;
            const isStart = isTurn && !tour;
            const to = stops[index++];
            const distance = Math.hypot(to.x - from.x, to.y - from.y);
            const ms = isStart
                ? 0
                : Math.min(
                      MAX_MOVE_MS,
                      Math.max(
                          JUMP_MS,
                          (distance / panelWidth) * TOUR_MS_PER_PANEL
                      )
                  );
            tour = { ...to, scale, ms };
            from = to;
            const left = turnMs ? turnStart.at + turnMs - Date.now() : Infinity;
            // Ends on time, but not in the middle of a move.
            tourTimer = setTimeout(
                next,
                Math.max(ms, Math.min(ms + pauseMs, left))
            );
        }
        if (isTurn) next();
        else tourTimer = setTimeout(next, delayMs);
    }

    // A chart that cannot be shown must not hold up the others.
    function skipChart() {
        clearTimeout(tourTimer);
        if (!focus.onBlocks) tourTimer = setTimeout(onTourEnd, pauseMs);
    }

    async function load(chartId) {
        const current = ++version;
        if (chart?.id === chartId) return;
        const metadata = chartId && (await db.BracketMetaData.get(chartId));
        const json = metadata && (await getChartJson(metadata));
        if (current !== version) return;
        failed = Boolean(chartId) && !json;
        if (failed) skipChart();
        imageWidth = 0;
        imageHeight = 0;
        chart = json && {
            id: chartId,
            name: metadata.bracketName,
            src: `/data/brackets/${metadata.imgPath}?cacheKey=${getChartCacheKey()}`,
            widthStyle: chartImageWidthStyle(metadata.imgPath),
            json,
        };
    }

    function measure(event) {
        imageWidth = event.currentTarget.offsetWidth;
        imageHeight = event.currentTarget.offsetHeight;
    }
</script>

<section class="tv-panel" aria-label="Bracket">
    <h2>{chart?.name || "Bracket"}</h2>
    <div
        class="window"
        bind:clientWidth={panelWidth}
        bind:clientHeight={panelHeight}
    >
        {#if chart}
            {#key chart.id}
                <div
                    class="chart"
                    class:appear={shown}
                    style:visibility={shown ? "visible" : "hidden"}
                    style:transition-duration={`${shown?.ms || 0}ms`}
                    style:transform={shown &&
                        `translate(${shown.x}px, ${shown.y}px) scale(${shown.scale})`}
                >
                    <img
                        src={chart.src}
                        alt={chart.name}
                        style={chart.widthStyle}
                        on:load={measure}
                        on:error={skipChart}
                    />
                    {#each Object.entries(chart.json.imgPositions) as [pos, { left, top }] (pos)}
                        <ChartHotSpot
                            chartJson={chart.json}
                            chartId={chart.id}
                            pos={pos}
                            left={left}
                            top={top}
                            scale={1}
                            isPannable={false}
                        />
                    {/each}
                    {#if focus.onBlocks}
                        {#each slots as slot}
                            <div
                                class="on-blocks"
                                style={`left: ${slot.left}px; top: ${slot.top}px; width: ${slot.width}px; height: ${slot.height}px`}
                            ></div>
                        {/each}
                    {/if}
                </div>
            {/key}
        {:else if failed}
            <p>This bracket could not be loaded.</p>
        {:else if !focus.chartId}
            <p>
                The bracket appears here once one of its heats is on the blocks.
            </p>
        {/if}
    </div>
</section>

<style>
    .window {
        border: 1px solid #ced4da;
        flex: 1;
        min-height: 0;
        overflow: hidden;
        position: relative;
    }

    .chart {
        left: 0;
        position: absolute;
        top: 0;
        transform-origin: 0 0;
        transition: transform ease-in-out;
        width: max-content;
    }

    .appear {
        animation: appear 0.5s;
    }

    @keyframes appear {
        from {
            opacity: 0;
        }
    }

    img {
        display: block;
        max-width: none;
    }

    .on-blocks {
        box-shadow:
            0 0 0 4px #ffc107,
            0 0 0 5px #212529;
        position: absolute;
        z-index: 3;
    }

    @media (prefers-reduced-motion: reduce) {
        .chart {
            transition: none !important;
        }
    }
</style>

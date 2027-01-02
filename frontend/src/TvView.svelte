<script>
    import { onMount, tick } from "svelte";
    import { replace } from "svelte-spa-router";
    import {
        nextOnBlockKey,
        raceConfig,
        racePhaseMap,
        standingsMap,
        tvSettings,
    } from "#src/stores.js";
    import TvBlocks from "#src/tv/TvBlocks.svelte";
    import TvResults from "#src/tv/TvResults.svelte";
    import TvBracketPanels from "#src/tv/TvBracketPanels.svelte";
    import TvLive from "#src/tv/TvLive.svelte";
    import {
        getRecentResults,
        getTvFocus,
        isInCharts,
    } from "#src/tv/tvRaces.js";
    import {
        enterFullscreen,
        exitFullscreen,
        isFullscreen,
        isHomeScreenApp,
        isIpadBrowser,
        keepScreenAwake,
    } from "#src/tv/tvScreen.js";
    import { playMorph, takeSnapshot } from "#src/tv/tvMorph.js";
    import TvShare from "#src/tv/TvShare.svelte";
    import TvTitle from "#src/tv/TvTitle.svelte";
    import {
        normalizeTvSettings,
        tvChartIds,
        tvTitle,
    } from "#src/tv/tvSettings.js";

    const CONTROLS_MS = 4000;
    // A finished race can leave the blocks just before its result arrives.
    const RESULT_WAIT_MS = 1500;

    let fullscreen = isFullscreen();
    let controlsShown = false;
    let hideTimer;

    let side;
    let sideHeight = 0;
    // What the panels show, which can lag behind the stores by RESULT_WAIT_MS.
    let shown = { phase: undefined, standings: {}, raceAt: undefined };
    let waitTimer;

    $: settings = normalizeTvSettings($tvSettings);
    $: panels = settings.panels;
    $: chartIds = tvChartIds(settings, $raceConfig.orgId);
    $: title = tvTitle(settings, $raceConfig.orgId);
    $: update($racePhaseMap, $nextOnBlockKey, $standingsMap, chartIds);
    // While the blocks are empty the results take their place, so the race that
    // just finished is at the top until the next one is added.
    $: showBlocks =
        panels.blocks &&
        (shown.phase ||
            !panels.results ||
            !getRecentResults(shown.standings, chartIds, 1).length);
    $: focus = getTvFocus(shown.phase, shown.standings, chartIds);
    $: hasSide = panels.blocks || panels.results;

    async function update(phases, onBlocksKey, standings, charts) {
        const onBlocks = phases[onBlocksKey];
        const phase =
            onBlocks && isInCharts(onBlocks, charts) ? onBlocks : undefined;
        const old = shown.phase;
        const leaves = old && old.classKey !== phase?.classKey;
        const awaitsResult =
            leaves &&
            old.rs &&
            phases[old.classKey]?.phaseResults &&
            standings[old.rs]?.at === shown.raceAt;
        if (awaitsResult && waitTimer !== "over") {
            waitTimer ??= setTimeout(() => {
                waitTimer = "over";
                update($racePhaseMap, $nextOnBlockKey, $standingsMap, chartIds);
            }, RESULT_WAIT_MS);
            return;
        }
        clearTimeout(waitTimer);
        waitTimer = undefined;

        const before = takeSnapshot(side, leaves && old.rs);
        shown = {
            phase,
            standings,
            // When the race was last changed before this phase was run.
            raceAt:
                phase && !leaves && old
                    ? shown.raceAt
                    : standings[phase?.rs]?.at,
        };
        await tick();
        playMorph(side, before);
    }

    function showControls() {
        controlsShown = true;
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => (controlsShown = false), CONTROLS_MS);
    }

    function handleFullscreenChange() {
        fullscreen = isFullscreen();
        showControls();
    }

    onMount(() => {
        const letScreenSleep = keepScreenAwake();
        const events = ["fullscreenchange", "webkitfullscreenchange"];
        events.forEach((name) =>
            document.addEventListener(name, handleFullscreenChange)
        );
        showControls();
        return () => {
            clearTimeout(hideTimer);
            clearTimeout(waitTimer);
            events.forEach((name) =>
                document.removeEventListener(name, handleFullscreenChange)
            );
            letScreenSleep();
            exitFullscreen();
        };
    });
</script>

<svelte:window
    on:pointermove={showControls}
    on:pointerdown={showControls}
    on:keydown={showControls}
/>

<!-- Covers the menus instead of removing them: live updates run from there.
     The panels are inert so a stray tap cannot leave this screen. -->
<div
    class="tv"
    class:idle={!controlsShown}
    class:beside-x={fullscreen && isIpadBrowser()}
>
    <TvTitle chartIds={chartIds} title={title} />
    <div
        class="panels"
        class:split={hasSide && panels.bracket}
        class:bracket-left={settings.bracketSide === "left"}
    >
        {#if hasSide}
            <div
                class="side"
                inert
                bind:this={side}
                bind:clientHeight={sideHeight}
            >
                {#if showBlocks}<TvBlocks
                        phase={shown.phase}
                        chartIds={chartIds}
                    />{/if}
                {#if panels.results}
                    <TvResults
                        standings={shown.standings}
                        chartIds={chartIds}
                        sizeForHeight={panels.blocks ? (sideHeight * 2) / 3 : 0}
                    />
                {/if}
                {#if settings.qrCode && !panels.bracket}<TvShare />{/if}
            </div>
        {/if}
        {#if panels.bracket}
            <div class="bracket" inert>
                <TvBracketPanels
                    focus={focus}
                    chartIds={chartIds}
                    tourDelay={settings.tourDelay}
                    tourPause={settings.tourPause}
                    bracketTime={settings.bracketTime}
                    showStats={settings.bracketStats}
                    showQrCode={settings.qrCode}
                />
            </div>
        {/if}
    </div>
    <TvLive />
    <div class="controls">
        {#if !fullscreen && !isHomeScreenApp()}
            <button type="button" on:click={enterFullscreen}>
                Full screen
            </button>
        {/if}
        <button type="button" on:click={() => replace("/tvSetup")}>
            Exit TV view
        </button>
    </div>
</div>

<style>
    .tv {
        background: white;
        display: flex;
        flex-direction: column;
        /* Sizes the headings and spacing to the screen. */
        font-size: min(1.6vw, 2.85vh);
        gap: 0.5em;
        inset: 0;
        overflow: hidden;
        padding: 0.5em;
        position: fixed;
        text-align: left;
        z-index: 1000;
    }

    /* Moves the title clear of the X that Safari adds on an iPad. */
    .beside-x > :global(header) {
        padding-left: 5rem;
    }

    .panels {
        display: grid;
        flex: 1;
        gap: 0.5em;
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: minmax(0, 1fr);
        min-height: 0;
    }

    .split {
        grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
    }

    .split.bracket-left {
        grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    }

    .bracket-left .bracket {
        order: -1;
    }

    .idle {
        cursor: none;
    }

    .side,
    .bracket {
        display: flex;
        flex-direction: column;
        gap: 0.5em;
        min-height: 0;
    }

    .tv :global(.tv-panel) {
        display: flex;
        flex: 1;
        flex-direction: column;
        min-height: 0;
    }

    .tv :global(.tv-panel + .tv-panel) {
        flex: 2;
    }

    .tv :global(.tv-panel h2) {
        max-width: calc(100% - 9em); /* clear of the live indicator */
        flex-shrink: 0;
        font-size: 1.2em;
        margin: 0 0 0.2em;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    /* The cards and chart are enlarged from the app's normal text size. */
    .tv :global(.tv-panel h2 + div) {
        font-size: 1rem;
    }

    .tv :global(.tv-fit) {
        flex: 1;
        min-height: 0;
        overflow: hidden;
    }

    .tv :global(.tv-fit .card:first-child) {
        margin-top: 0 !important;
    }

    /* Opens a card's menu, which a TV has no use for. */
    .tv :global(.fa-svelte) {
        display: none;
    }

    .controls {
        display: flex;
        gap: 0.5rem;
        position: absolute;
        right: 1rem;
        top: 3em;
        transition: opacity 0.2s;
    }

    .idle .controls {
        opacity: 0;
        pointer-events: none;
    }

    .controls button {
        background: #212529;
        border: 2px solid white;
        border-radius: 0.4rem;
        color: white;
        font-size: 1.1rem;
        margin: 0;
        padding: 0.6rem 1rem;
    }

    /* Tablets: the cards need more of the narrower screen. */
    @media (max-aspect-ratio: 3/2) {
        .split {
            grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
        }

        .split.bracket-left {
            grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
        }
    }

    @media (max-aspect-ratio: 1/1) {
        .tv {
            font-size: min(2.7vw, 1.8vh);
        }

        .split,
        .split.bracket-left {
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: repeat(2, minmax(0, 1fr));
        }

        .bracket-left .bracket {
            order: 0;
        }
    }
</style>

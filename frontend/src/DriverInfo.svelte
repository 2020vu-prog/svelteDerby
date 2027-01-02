<script>
    import log from "loglevel";
    import { spring } from "svelte/motion";
    import Pie from "#src/Pie.svelte";
    import RaceStanding from "#src/RaceStanding.svelte";
    import { db } from "#src/eventDb.js";
    import {
        developerMode,
        doRefreshBlocks,
        driverMap,
        standingsMap,
    } from "#src/stores.js";
    import { getSelectedChartView } from "#src/chart/ChartViewSelection.js";
    import { formatWinTime } from "#src/utils.js";
    import {
        getDriverPlacements,
        getDriverRaces,
        getDriverStats,
    } from "#src/driverInfo.js";

    export let params = {};

    $: number = params?.number;
    $: driver = number ? $driverMap[number] : undefined;
    $: stats = getDriverStats($standingsMap, number);

    // Charts live only in Dexie. HotLoad writes them there before it bumps
    // doRefreshBlocks, so each bump is the cue to read them again.
    let charts;
    $: loadCharts($doRefreshBlocks);
    let latestLoad = 0;
    async function loadCharts() {
        const thisLoad = ++latestLoad;
        try {
            const [brackets, positions] = await Promise.all([
                db.BracketMetaData.toArray(),
                db.BracketPos.toArray(),
            ]);
            if (thisLoad === latestLoad) charts = { brackets, positions };
        } catch (err) {
            log.error("DriverInfo: unable to load charts", err);
        }
    }
    $: placements =
        charts &&
        getDriverPlacements(
            charts.positions,
            charts.brackets,
            $standingsMap,
            number
        );

    $: races = getDriverRaces($standingsMap, number);
    $: raceGroups = [
        {
            title: "Pending/In Progress",
            standings: races.pending,
            empty: "No pending races.",
        },
        {
            title: "Race History",
            standings: races.history,
            empty: "No finished races yet.",
        },
    ];
    $: chartPath = getSelectedChartView($developerMode).path;

    const phasePercent = spring(0, { stiffness: 0.08, damping: 1 });
    const heatPercent = spring(0, { stiffness: 0.08, damping: 1 });
    $: phasePercent.set(stats.phases.winPercentage);
    $: heatPercent.set(stats.heats.winPercentage);

    $: summaries = [
        { label: "Phases", summary: stats.phases, percent: $phasePercent },
        { label: "Heats", summary: stats.heats, percent: $heatPercent },
    ];
</script>

<style>
    .driver-info {
        text-align: center;
        /* Lets the last card scroll clear of the floating help button, whose
           top edge is 128px above the bottom of the screen (RouteHelp). */
        padding-bottom: 136px;
    }
    .driver {
        font-size: xx-large;
    }
    .sponsor {
        font-size: large;
        font-weight: bold;
    }
    .summaries {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-evenly;
        gap: 1rem;
    }
    .entry {
        padding: 0.25rem 0.5rem;
    }
    .race {
        text-align: left;
    }
    h2 {
        font-size: 1.5rem;
    }
</style>

<div class="driver-info">
    {#if !number}
        <p>Select a driver from the <a href="#/drivers">driver list</a>.</p>
    {:else}
        <div class="driver">
            <b>{number}</b>
            {driver?.name || ""}
        </div>
        {#if driver?.spon}
            <div class="sponsor">{driver.spon}</div>
        {/if}
        {#if !driver && Object.keys($driverMap).length > 0}
            <p>This car number is not in the event's driver list.</p>
        {/if}
        <hr />
        <div class="summaries">
            {#each summaries as { label, summary, percent } (label)}
                <section aria-label={label}>
                    <h2>{label}</h2>
                    <Pie size={150} percent={percent} />
                    <div>
                        <strong>Won:</strong>
                        {summary.won} of {summary.raced}
                    </div>
                    {#if summary.tied}
                        <div><strong>Tied:</strong> {summary.tied}</div>
                    {/if}
                    <div>
                        <strong>Avg. Win Time:</strong>
                        {summary.averageWinTime === null
                            ? "--"
                            : formatWinTime(summary.averageWinTime)}
                    </div>
                </section>
            {/each}
        </div>
        <hr />
        <section aria-label="Placements">
            <h2>Placements</h2>
            {#if placements?.length}
                {#each placements as { chartId, bracketName, result } (chartId)}
                    <div class="entry">
                        <a href="#{chartPath}/{chartId}">
                            <strong>{bracketName}:</strong>
                            {result}
                        </a>
                    </div>
                {/each}
            {:else if placements}
                <p>This driver has not been entered in any charts.</p>
            {/if}
        </section>
        {#each raceGroups as { title, standings, empty } (title)}
            <hr />
            <section aria-label={title}>
                <h2>{title}</h2>
                <!-- Keyed on `at` too: a card only redraws results on remount. -->
                {#each standings as standing (`${standing.SK}/${standing.at}`)}
                    <div class="race">
                        <RaceStanding standing={standing} />
                    </div>
                {:else}
                    <p>{empty}</p>
                {/each}
            </section>
        {/each}
    {/if}
</div>

<script>
    import log from "loglevel";
    import { db } from "#src/eventDb.js";
    import { getDriverStats } from "#src/driverInfo.js";
    import { getEventStats } from "#src/eventStats.js";
    import {
        doRefreshBlocks,
        driverMap,
        nextOnBlockKey,
        racePhaseMap,
        standingsMap,
    } from "#src/stores.js";
    import PlacementBadge from "#src/PlacementBadge.svelte";
    import PaInfoBracket from "#src/PaInfoBracket.svelte";
    import PaInfoDriverCard from "#src/PaInfoDriverCard.svelte";
    import {
        getBracketSummaries,
        getRaceOutcomes,
    } from "#src/paInfoBrackets.js";
    import {
        formatWinTime,
        fmtChartPosition,
        getChartJson,
        getPlaceLabels,
        getRaceTypeEmoji,
        hhmmssFmt,
        isPendingNeeded,
    } from "#src/utils.js";
    import {
        getCarNumber,
        getCompletedRaceStatuses,
        getLatestCompletedStanding,
        getNextOnBlocksStatuses,
        getParticipant,
    } from "#src/paInfo.js";

    const NO_PLACES = { header: "", cars: ["", ""] };
    let nextRaceLabel = "";
    let completedRaceLabel = "";
    let nextRacePlaces = NO_PLACES;
    let completedRacePlaces = NO_PLACES;

    $: nextRace =
        ($nextOnBlockKey && $racePhaseMap[$nextOnBlockKey]) || undefined;
    $: completedRace = getLatestCompletedStanding($standingsMap);
    $: setRaceLabel(nextRace, "next");
    $: setRaceLabel(completedRace, "completed");

    async function setRaceLabel(race, target) {
        const [label] = race ? await fmtChartPosition(race) : [""];
        const places = race ? await getPlaceLabels(race) : NO_PLACES;
        if (target === "next" && race === nextRace) {
            nextRaceLabel = label;
            nextRacePlaces = places;
        }
        if (target === "completed" && race === completedRace) {
            completedRaceLabel = label;
            completedRacePlaces = places;
        }
    }

    // Charts live only in Dexie. HotLoad writes them there before it bumps
    // doRefreshBlocks, so each bump is the cue to read them again.
    let charts;
    let latestLoad = 0;
    $: loadCharts($doRefreshBlocks);
    async function loadCharts() {
        const thisLoad = ++latestLoad;
        try {
            const [brackets, positions] = await Promise.all([
                db.BracketMetaData.toArray(),
                db.BracketPos.toArray(),
            ]);
            const progress = Object.fromEntries(
                await Promise.all(
                    brackets
                        .filter((bracket) => !bracket.del && bracket.jsonPath)
                        .map(async (bracket) => [
                            bracket.SK,
                            (await getChartJson(bracket))?.progress,
                        ])
                )
            );
            if (thisLoad === latestLoad) {
                charts = { brackets, positions, progress };
            }
        } catch (err) {
            log.error("PaInfo: unable to load charts", err);
        }
    }

    $: currentChartId = (nextRace || completedRace)?.bracketPos?.split(":")[0];
    $: bracketSummaries = getBracketSummaries(
        charts,
        $standingsMap,
        currentChartId
    );
    $: eventStats = getEventStats({
        driverMap: $driverMap,
        standingsMap: $standingsMap,
        racePhaseMap: $racePhaseMap,
        charts: charts?.brackets || [],
    });
    $: eventFigures = [
        { label: "Drivers", value: eventStats.drivers },
        { label: "Have raced", value: eventStats.driversRaced },
        { label: "Heats finished", value: eventStats.racesCompleted },
        { label: "Heats pending", value: eventStats.racesPending },
    ];
    $: laneFigures = getLaneFigures(eventStats.lanes);

    function getLaneFigures({ lane1, lane2, ties, overallMs }) {
        if (overallMs === null) return []; // no phases to compare yet
        const forLane = (label, { wins, averageMs }) => ({
            label,
            value: wins,
            detail: wins ? `by ${formatWinTime(averageMs)} on average` : "",
        });
        const ahead = `Lane ${overallMs > 0 ? 1 : 2} by ${formatWinTime(Math.abs(overallMs))}`;
        return [
            forLane("Lane 1", lane1),
            forLane("Lane 2", lane2),
            ...(ties ? [{ label: "Ties", value: ties }] : []),
            { label: "Average phase", value: overallMs ? ahead : "Even" },
        ];
    }

    function getNextRaceBackground(race) {
        if (!race) return "#6c757d";
        if (!isPendingNeeded(race)) return "#b8860b";
        return race.rs ? "#198754" : "#b02a37";
    }

    function getPhaseIcon(race) {
        if (!race) return "";

        let icon = race.phaseResults ? "" : race.phaseLiteral;
        if (!isPendingNeeded(race)) icon = race.pt?.charAt(0) || icon;
        return getRaceTypeEmoji(icon) || icon;
    }

    function participantFor(race, lane) {
        return getParticipant($driverMap, getCarNumber(race, lane));
    }
</script>

<section class="pa-info">
    <h1>PA Info</h1>

    <section class="race-section" aria-labelledby="next-on-blocks-heading">
        <header
            class="race-header next-race-header"
            style:background={getNextRaceBackground(nextRace)}
        >
            <div>
                <h2 id="next-on-blocks-heading">Next on Blocks</h2>
                {#if nextRace}
                    <div>
                        {nextRaceLabel}
                        <PlacementBadge label={nextRacePlaces.header} />
                    </div>
                {/if}
            </div>
            {#if nextRace}
                <div class="race-meta">
                    <span class="phase-icon">{getPhaseIcon(nextRace)}</span>
                    <span>{hhmmssFmt(nextRace.at)}</span>
                </div>
            {/if}
        </header>

        {#if nextRace}
            <div class="lane-grid">
                {#each [1, 2] as lane}
                    <PaInfoDriverCard
                        lane={lane}
                        carNumber={getCarNumber(nextRace, lane)}
                        participant={participantFor(nextRace, lane)}
                        stats={getDriverStats(
                            $standingsMap,
                            getCarNumber(nextRace, lane)
                        )}
                        outcomes={getRaceOutcomes(
                            nextRace,
                            getCarNumber(nextRace, lane),
                            charts,
                            $driverMap
                        )}
                        isWinner={Boolean(nextRace.isWinner?.(lane, true))}
                        statuses={getNextOnBlocksStatuses(
                            nextRace,
                            lane,
                            $standingsMap,
                            formatWinTime
                        )}
                    />
                {/each}
            </div>
        {:else}
            <div class="empty-state">Starting blocks are empty.</div>
        {/if}
    </section>

    <section class="race-section" aria-labelledby="completed-race-heading">
        <header class="race-header completed-race-header">
            <div>
                <h2 id="completed-race-heading">Most Recent Finish</h2>
                {#if completedRace}
                    <div>
                        {completedRaceLabel}
                        <PlacementBadge
                            label={completedRacePlaces.header}
                            muted={completedRacePlaces.forcedSecondHeat}
                        />
                    </div>
                {/if}
            </div>
            {#if completedRace}
                <span>{hhmmssFmt(completedRace.at)}</span>
            {/if}
        </header>

        {#if completedRace}
            <div class="lane-grid">
                {#each [1, 2] as lane}
                    <PaInfoDriverCard
                        lane={lane}
                        carNumber={getCarNumber(completedRace, lane)}
                        place={completedRacePlaces.cars[lane - 1]}
                        participant={participantFor(completedRace, lane)}
                        stats={getDriverStats(
                            $standingsMap,
                            getCarNumber(completedRace, lane)
                        )}
                        outcomes={getRaceOutcomes(
                            completedRace,
                            getCarNumber(completedRace, lane),
                            charts,
                            $driverMap
                        )}
                        isWinner={Boolean(completedRace.isWinner?.(lane, 0))}
                        statuses={getCompletedRaceStatuses(
                            completedRace,
                            lane,
                            formatWinTime
                        )}
                    />
                {/each}
            </div>
        {:else}
            <div class="empty-state">No completed races.</div>
        {/if}
    </section>

    {#if bracketSummaries.length}
        <section class="info-section" aria-labelledby="brackets-heading">
            <h2 id="brackets-heading">Brackets</h2>
            {#each bracketSummaries as bracket (bracket.chartId)}
                <PaInfoBracket
                    bracket={bracket}
                    open={bracket.chartId === currentChartId}
                />
            {/each}
        </section>
    {/if}

    <section class="info-section" aria-labelledby="event-heading">
        <h2 id="event-heading">Event so far</h2>
        <dl class="event-figures">
            {#each eventFigures as { label, value } (label)}
                <div>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                </div>
            {/each}
        </dl>
    </section>

    {#if laneFigures.length}
        <section class="info-section" aria-labelledby="lanes-heading">
            <h2 id="lanes-heading">Phase wins by lane</h2>
            <dl class="event-figures">
                {#each laneFigures as { label, value, detail } (label)}
                    <div>
                        <dt>{label}</dt>
                        {#if detail}<dd class="detail">{detail}</dd>{/if}
                        <dd>{value}</dd>
                    </div>
                {/each}
            </dl>
        </section>
    {/if}
</section>

<style>
    .pa-info {
        margin: 0 auto;
        max-width: 80rem;
        padding: 1rem;
    }

    h1 {
        font-size: 1.35rem;
        margin: 0 0 0.5rem;
    }

    .race-section + .race-section,
    .info-section {
        margin-top: 1rem;
    }

    h2 {
        font-size: 1.35rem;
        margin: 0 0 0.5rem;
    }

    .event-figures {
        display: grid;
        gap: 0.5rem;
        grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
        margin: 0;
    }

    .event-figures > div {
        background: white;
        border: 1px solid #ced4da;
        border-radius: 0.4rem;
        color: #212529;
        display: flex;
        flex-direction: column-reverse;
        padding: 0.5rem 0.75rem;
        text-align: center;
    }

    .event-figures dt {
        color: #555;
        font-weight: 400;
    }

    .event-figures dd {
        font-size: 1.75rem;
        font-weight: 800;
        line-height: 1.2;
        margin: 0;
    }

    .event-figures dd.detail {
        font-size: 1rem;
        font-weight: 400;
    }

    .race-header {
        align-items: center;
        border-radius: 0.4rem 0.4rem 0 0;
        color: white;
        display: flex;
        justify-content: space-between;
        padding: 0.5rem 1rem;
    }

    .race-header h2 {
        font-size: 1.35rem;
        margin: 0;
    }

    .completed-race-header {
        background: #117a8b;
    }

    .race-meta {
        align-items: center;
        display: flex;
        gap: 0.75rem;
    }

    .phase-icon {
        font-size: 1.75rem;
        font-weight: 800;
    }

    .lane-grid {
        background: #e9ecef;
        display: grid;
        gap: 0.75rem;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        padding: 0.75rem;
    }

    .empty-state {
        background: #f8f9fa;
        border: 2px solid #ced4da;
        border-radius: 0 0 0.4rem 0.4rem;
        color: #555;
        font-size: 1.1rem;
        padding: 2rem 1rem;
        text-align: center;
    }

    @media (max-width: 640px) {
        .pa-info {
            padding: 0.5rem;
        }

        .lane-grid {
            grid-template-columns: 1fr;
            padding: 0.65rem;
        }

        .race-header {
            align-items: flex-start;
            gap: 0.5rem;
        }
    }
</style>

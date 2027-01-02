<script>
    import { onDestroy } from "svelte";
    import { standingsMap } from "#src/stores.js";
    import { getBracketSummaries } from "#src/paInfoBrackets.js";
    import { getCarStatuses } from "#src/tv/tvCarStatus.js";
    import { shareLines } from "#src/tv/tvLines.js";
    import TvTicker from "#src/tv/TvTicker.svelte";
    import { ordinal } from "#src/timerColumns.js";

    // Lines of cars that fit in the height TvBracketPanels gives this.
    const LINES = 4;
    // A result arrives before the cars' next heats are created. Until nothing has
    // changed for this long, the cars could be shown as waiting or out.
    const SETTLE_MS = 3000;

    /** ChartData for a single bracket. */
    export let charts;

    let shown;
    let latest = "";
    let settleTimer;
    let needs = {};

    $: update(getStats(charts, $standingsMap));
    $: shares = shareLines(
        (shown?.groups || []).map(
            ({ title }) => needs[title] || { numbers: 1, names: Infinity }
        ),
        LINES
    );
    onDestroy(() => clearTimeout(settleTimer));

    function update(stats) {
        // Most updates are about something else, and must not restart the wait.
        const key = JSON.stringify(stats);
        if (key === latest) return;
        latest = key;
        clearTimeout(settleTimer);
        if (!shown || shown.chartId !== stats.chartId) shown = stats;
        else settleTimer = setTimeout(() => (shown = stats), SETTLE_MS);
    }

    function getStats(data, standings) {
        const chartId = data.chartId;
        const [summary] = getBracketSummaries(data, standings);
        if (!summary) return { chartId, groups: [] };

        const { contenders, others, places, total } = summary;
        const statuses = getCarStatuses(data.positions, standings);
        const placed = new Set(places.map(({ carNumber }) => carNumber));
        const out = Object.keys(statuses).filter(
            (car) => statuses[car] === "complete" && !placed.has(car)
        );
        const toCars = (numbers) => numbers.map((carNumber) => ({ carNumber }));
        const racing = [...contenders, ...others].sort((a, b) =>
            a.localeCompare(b, undefined, { numeric: true })
        );
        return {
            chartId,
            statuses,
            total,
            groups: [
                {
                    title: "Racing",
                    count: `${racing.length} of ${total}`,
                    cars: toCars(racing),
                },
                {
                    title: "Places decided",
                    cars: places.map(({ place, carNumber }) => ({
                        prefix: `${ordinal(place)}: `,
                        carNumber,
                    })),
                },
                { title: "Out", cars: toCars(out) },
            ].filter(({ cars }) => cars.length),
        };
    }
</script>

{#if shown?.total}
    <section class="stats" aria-label="Bracket stats">
        {#each shown.groups as { title, count, cars }, index (title)}
            <h3>{title} ({count ?? cars.length})</h3>
            <TvTicker
                cars={cars}
                statuses={shown.statuses}
                named={shares[index].named}
                lines={shares[index].lines}
                onMeasure={(needed) => (needs = { ...needs, [title]: needed })}
            />
        {/each}
    </section>
{/if}

<style>
    .stats {
        align-items: center;
        display: grid;
        flex: 1;
        gap: 0.25em 0.6em;
        grid-template-columns: fit-content(6.5em) minmax(0, 1fr);
        min-width: 0;
    }

    h3 {
        color: #495057;
        font-size: 0.8em;
        font-weight: 700;
        line-height: 1.1;
        margin: 0;
    }
</style>

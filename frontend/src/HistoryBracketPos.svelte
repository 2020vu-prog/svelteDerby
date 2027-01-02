<script>
    import { push } from "svelte-spa-router";
    import { driverMap } from "#src/stores.js";
    import {
        fmtChartPosition,
        getBracketLink,
        hhmmssFmt,
        safeGetAt,
    } from "#src/utils.js";
    import ByLine from "#src/ByLine.svelte";
    import CarAndDriver from "#src/CarAndDriver.svelte";
    import {
        Badge,
        Card,
        CardBody,
        CardHeader,
        CardTitle,
    } from "#src/ui/index.js";
    import { db } from "#src/eventDb.js";
    import { ordinal } from "#src/timerColumns.js";

    export let bp;

    $: [chartId, heat] = bp.SK.split(":");
    // The shared helpers read a race's chart position from `bracketPos`.
    $: chartRef = { bracketPos: bp.SK };
    // A final place (Place1) holds one car, saved under the place's own name
    // instead of A or B.
    $: place = /^Place ?(\d+)$/.exec(heat)?.[1];
    // Places edited before SD-250 also have empty A and B slots.
    $: slots = Object.entries(bp.pos || {}).filter(
        ([name, { ptcp }]) => !place || name === heat || ptcp
    );
    $: title = place ? `${ordinal(place)} Place` : `Heat: ${heat}`;
    $: loadTitle(chartId, chartRef);

    async function loadTitle(id, ref) {
        // Without its chart, fmtChartPosition would call the heat "Adhoc".
        const chart = await db.BracketMetaData.get(id);
        if (!chart) return;
        const [label] = place
            ? [`${chart.bracketName} -- ${ordinal(place)} Place`]
            : await fmtChartPosition(ref);
        if (ref === chartRef) title = label;
    }
    function getStatus(position) {
        return position.status || position.disp;
    }
</script>
<style>
    .list-group-item {
        border-radius: 0;
    }
</style>

<Card class="mt-3 border border-info cjw-border-5">
    <CardHeader
        class="bg-info text-white"
        style="padding: 2px; border: 0; border-radius: 0"
    >
        <CardTitle style="align-items: center; padding: 0px 2px">
            <span on:click={() => push(getBracketLink(chartRef))}>{title}</span>
            <span class="spanRight">{hhmmssFmt(bp.at)}</span>
        </CardTitle>
    </CardHeader>
    <CardBody style="padding: 0px">
        <ul class="list-group">
            {#each slots as [name, position] (name)}
                <li class="list-group-item">
                    {#if position.ptcp && getStatus(position) !== "bye"}
                        <CarAndDriver
                            number={position.ptcp}
                            phaseLetter={name === heat ? "" : name}
                            phaseClass="btn-light"
                            at={safeGetAt($driverMap, position.ptcp)}
                        />
                        {#if getStatus(position) === "forfeit"}
                            <span class="spanRight">
                                <Badge pill class="bigText">Forfeit</Badge>
                            </span>
                        {/if}
                    {:else}
                        {#if name !== heat}
                            <button
                                type="button"
                                class="btn btn-light phase-icon-btn"
                            >
                                {name}
                            </button>
                        {/if}
                        {#if getStatus(position) === "bye"}
                            <b class="bigText">Bye</b>
                        {:else}
                            <span class="text-muted">No racer yet</span>
                        {/if}
                    {/if}
                </li>
            {/each}
        </ul>
        <ByLine entity={bp} />
    </CardBody>
</Card>

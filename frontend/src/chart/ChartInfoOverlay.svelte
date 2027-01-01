<script>
    import { onMount } from "svelte";
    import { db } from "#src/eventDb.js";
    import { pannable } from "#src/pannable.js";
    import {
        doRefreshBlocks,
        getOrgName,
        orgMap,
        raceConfig,
        refreshOrgMap,
    } from "#src/stores.js";
    import { getChartInfo } from "#src/chart/chartInfo.js";

    // { [field]: { left, top, width?, label? } }, in chart image pixels. A
    // label is set where the image has no printed one.
    export let positions = {};
    export let chartId;
    export let chartName = "";
    export let isEditing = false;

    const FONT_SIZE = 20;

    let records = {};
    $: loadRecords($doRefreshBlocks);
    $: orgName = $orgMap && getOrgName($raceConfig.orgIz);
    $: info = getChartInfo({
        chartId,
        chartName,
        orgName,
        ...records,
    });

    onMount(() => {
        if (!Object.keys($orgMap).length) refreshOrgMap();
    });

    async function loadRecords() {
        const [racePhases, bracketPositions] = await Promise.all([
            db.RacePhase.toArray(),
            db.BracketPos.toArray(),
        ]);
        records = { racePhases, bracketPositions };
    }

    function textFor(field, { label }, values, editing) {
        const value = values[field] || (editing ? field : "");
        return value && label ? `${label} ${value}` : value;
    }

    // Shrinks long text to the printed line, e.g. a long organization name.
    function fontSizeFor(text, width) {
        return width
            ? Math.min(FONT_SIZE, width / (text.length * 0.56))
            : FONT_SIZE;
    }

    function move(field, { dx, dy }) {
        positions[field].left += dx;
        positions[field].top += dy;
    }
</script>

<style>
    .chart-info {
        position: absolute;
        z-index: 2;
        height: 28px;
        line-height: 28px;
        white-space: nowrap;
        color: black;
        pointer-events: none;
    }

    .editing {
        outline: 1px dashed blue;
        cursor: move;
        pointer-events: auto;
    }
</style>

{#each Object.entries(positions) as [field, position] (field)}
    {@const text = textFor(field, position, info, isEditing)}
    {#if text}
        <div
            class="chart-info"
            class:editing={isEditing}
            data-field={field}
            style:left={`${position.left}px`}
            style:top={`${position.top}px`}
            style:width={position.width ? `${position.width}px` : undefined}
            style:font-size={`${fontSizeFor(text, position.width)}px`}
            use:pannable
            on:panmove={(event) => isEditing && move(field, event.detail)}
        >
            {text}
        </div>
    {/if}
{/each}

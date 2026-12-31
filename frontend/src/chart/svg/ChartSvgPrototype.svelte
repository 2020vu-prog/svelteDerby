<script>
    import { onMount } from "svelte";
    import { push } from "svelte-spa-router";
    import { db } from "#src/eventDb.js";
    import BracketSvg from "#src/chart/svg/BracketSvg.svelte";
    import ChartHeaderViewToggle from "#src/chart/ChartHeaderViewToggle.svelte";
    import { getChartJson } from "#src/utils.js";
    import { raceConfig, spinnerPanelBusy } from "#src/stores.js";

    export let params = {};

    let bracketMeta = {};
    let chartJson;
    let loadError = "";

    onMount(async () => {
        $spinnerPanelBusy = true;
        try {
            const metadata = await db.BracketMetaData.get(params.chartId);
            if (!metadata) {
                loadError = "Chart metadata was not found.";
                return;
            }
            bracketMeta = metadata;

            chartJson = await getChartJson(bracketMeta);
            if (!chartJson) {
                loadError = "Chart progression data was not found.";
                return;
            }
        } catch (error) {
            loadError = "Unable to load this chart.";
        } finally {
            $spinnerPanelBusy = false;
        }
    });

    function openChartPosition(detail) {
        const { heatId, slot, clickedOn = `${heatId}${slot}` } = detail;
        push(
            `/ChartPosition/${params.chartId}/${heatId}?clickedOn=${clickedOn}`
        );
    }
</script>

<ChartHeaderViewToggle
    chartId={params.chartId}
    title={`Chart Name: ${bracketMeta.bracketName || "Loading..."}`}
    fill={bracketMeta.fill}
    seedSlots={chartJson?.seeds}
/>

{#if loadError}
    <p>{loadError}</p>
{:else if chartJson}
    <BracketSvg
        chartJson={chartJson}
        chartId={params.chartId}
        imgPath={bracketMeta.imgPath}
        chartName={bracketMeta.bracketName}
        eventName={$raceConfig.name}
        onSlotClick={openChartPosition}
    />
{:else}
    <p>Loading chart...</p>
{/if}

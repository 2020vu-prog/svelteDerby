<script>
    /**
     * Public page about the selected event: sharing, its name and statistics,
     * plus import and export sections that each check their own permission.
     */
    import {
        deliveryEnvelopeCount,
        doRefreshBlocks,
        driverMap,
        raceConfig,
        racePhaseMap,
        standingsMap,
        theme,
    } from "#src/stores.js";
    import { db } from "#src/eventDb.js";
    import DriverImport from "#src/DriverImport.svelte";
    import EventExport from "#src/EventExport.svelte";
    import EventSharing from "#src/EventSharing.svelte";
    import { getEventStats } from "#src/eventStats.js";
    import {
        formatDuration,
        getRaceTimings,
        loadRaceHistory,
    } from "#src/raceTimings.js";
    import OrgName from "#src/OrgName.svelte";
    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";
    import { faEdit } from "@fortawesome/free-solid-svg-icons/faEdit";
    import Icon from "fa-svelte";
    import { push } from "svelte-spa-router";

    const canEditEvent = createPermissionStore(RoutePermission.POWER);
    const canImportDrivers = createPermissionStore(RoutePermission.POWER);

    let loaded = false;
    let eventConfig;
    let updateCount = 0;
    let charts = [];
    let history = [];

    const refreshDataFromDb = async () => {
        [eventConfig] = await db.EventConfig.toArray();
        updateCount = await db.EventHistory.count();
        charts = await db.BracketMetaData.toArray();
        history = eventConfig
            ? await loadRaceHistory(db, eventConfig.orgId)
            : [];
        loaded = true;
    };
    $: refreshDataFromDb($doRefreshBlocks);
    $: stats = getEventStats({
        driverMap: $driverMap,
        standingsMap: $standingsMap,
        racePhaseMap: $racePhaseMap,
        charts,
    });

    $: timings = getRaceTimings({
        standingsMap: $standingsMap,
        racePhaseMap: $racePhaseMap,
        charts,
        history,
    });

    const laneSummary = ({ wins, averageMs }) =>
        averageMs === null
            ? `${wins} wins`
            : `${wins} wins, by ${averageMs} ms on average`;

    const overallSummary = (ms) =>
        ms === 0 ? "even" : `Lane ${ms > 0 ? 1 : 2} wins by ${Math.abs(ms)} ms`;

    const formatTime = (epochMs) =>
        new Date(epochMs).toLocaleString([], {
            dateStyle: "medium",
            timeStyle: "short",
        });
</script>

{#snippet averageTime(label, ms)}
    {#if ms !== null}
        <h6>Average {label}: {formatDuration(ms)}</h6>
    {/if}
{/snippet}

<div class="eventInfo" style="--eventInfoTheme: {$theme}">
    <h1>Event Info & Sharing</h1>
    <hr />

    {#if eventConfig}
        <br />
        <h2>Sharing</h2>
        <hr />
        <EventSharing />

        <br />
        <h2>Name and Statistics</h2>
        <hr />

        <div>
            <h4>Event Name / Org Name</h4>
            {#if $canEditEvent}
                <button
                    type="button"
                    class="editEvent"
                    aria-label="Edit event"
                    on:click={() =>
                        push(
                            `/eventAdd/${encodeURIComponent($raceConfig.orgIz)}/Update`
                        )}
                >
                    <Icon icon={faEdit} />
                </button>
            {/if}
            <h6>
                <span>{eventConfig.name}</span>
                /
                <OrgName orgIz={eventConfig.orgIz} />
                [{eventConfig.orgIz}]
            </h6>
        </div>
        <hr />

        <div>
            <h4>Archive Details</h4>
            <h6>
                This event will archive at: {new Date(
                    eventConfig.TTL * 1000
                ).toLocaleString()}
            </h6>
        </div>
        <hr />

        <div>
            <h4>DB Count</h4>
            <h6>This event contains {updateCount} database updates.</h6>
            <h6>Delivery used {$deliveryEnvelopeCount} envelopes.</h6>
        </div>
        <hr />

        <div>
            <h4>Phases</h4>
            <h6>Completed Phases: {stats.phasesTimed}</h6>
            {#if stats.firstPhaseAt}
                <h6>First Phase: {formatTime(stats.firstPhaseAt)}</h6>
                <h6>Last Phase: {formatTime(stats.lastPhaseAt)}</h6>
            {/if}
            {@render averageTime(
                "First to Second Phase",
                timings.firstToSecondMs
            )}
        </div>
        <hr />

        <div>
            <h4>Phase Wins by Lane</h4>
            <h6>Lane 1: {laneSummary(stats.lanes.lane1)}</h6>
            <h6>Lane 2: {laneSummary(stats.lanes.lane2)}</h6>
            {#if stats.lanes.ties}
                <h6>Ties: {stats.lanes.ties}</h6>
            {/if}
            {#if stats.lanes.overallMs !== null}
                <h6>Average phase: {overallSummary(stats.lanes.overallMs)}</h6>
            {/if}
        </div>
        <hr />

        <div>
            <h4>Races</h4>
            <h6>Completed Races: {stats.racesCompleted}</h6>
            <h6>Pending Races: {stats.racesPending}</h6>
            {@render averageTime(
                "Pending to First Phase",
                timings.pendingToFirstMs
            )}
            {@render averageTime(
                "Pending to Heat Completion",
                timings.pendingToCompleteMs
            )}
        </div>
        <hr />

        <div>
            <h4>Drivers</h4>
            <h6>Registered: {stats.drivers}</h6>
            <h6>Raced: {stats.driversRaced}</h6>
        </div>
        <hr />

        <div>
            <h4>Charts</h4>
            <h6>Active: {stats.charts}</h6>
            {@render averageTime(
                "Creation to First Phase",
                timings.chartCreatedToFirstMs
            )}
            {@render averageTime(
                "First to Last Phase",
                timings.chartFirstToLastMs
            )}
        </div>
        <hr />

        {#if $canImportDrivers}
            <br />
            <h2>Import</h2>
            <hr />
            <DriverImport />
        {/if}

        <br />
        <h2>Export</h2>
        <hr />
        <EventExport />
    {:else if loaded}
        <p>No event is selected.</p>
    {/if}
</div>

<style>
    /* Room to scroll the last row above the floating help button. */
    .eventInfo {
        padding-bottom: 140px;
    }

    /* :global so the sections' own components share the page's look */
    .eventInfo :global(h4) {
        display: inline;
    }

    .eventInfo :global(hr) {
        border: 1px solid var(--eventInfoTheme);
    }

    .editEvent {
        background: none;
        border: 0;
        color: inherit;
        float: right;
        font-size: 28px;
        margin: 0 10px 0 0;
        padding: 0;
    }
</style>

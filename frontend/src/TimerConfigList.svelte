<script>
    import { Badge, Card } from "#src/ui/index.js";
    import { tutorial as Timer } from "@rr1.us/timer_protobuf";
    import { Base64 } from "js-base64";
    import { faStopwatch } from "@fortawesome/free-solid-svg-icons/faStopwatch";
    import Icon from "fa-svelte";
    import log from "loglevel";
    import { db } from "#src/eventDb.js";
    import { onMount } from "svelte";
    import { push } from "svelte-spa-router";
    import { location } from "#src/routes/routerStores.js";
    import { doRefreshBlocks, initialReloadRoute } from "#src/stores.js";
    import { timerTypeLabel } from "#src/timerTypes.js";
    import TimerPbHealth from "#src/TimerPbHealth.svelte";
    import SpinnerButton from "#src/SpinnerButton.svelte";

    let timers = null; // until loaded
    onMount(() => {
        $initialReloadRoute = $location;
    });
    $: refreshDataFromDb($doRefreshBlocks);

    async function refreshDataFromDb(trigger) {
        log.debug("tcl: refreshDataFromDb data:", trigger);
        const records = await db.TimerPbConfig.toArray();
        timers = records.map(decodeTimer).sort((a, b) => {
            return a.sortKey.localeCompare(b.sortKey);
        });
    }
    function decodeTimer(record) {
        const config = Timer.TimerConfig.decode(Base64.toUint8Array(record.pb));
        log.debug("tcl: decoded:", config);
        return {
            SK: record.SK,
            name: config.timerName,
            seq: config.seq,
            type: timerTypeLabel(config.sensorLogic),
            inactive: config.deleted,
            timerId: config.timerMqttClientId,
            sortKey: `${config.seq}-${config.timerName}`,
        };
    }
    const navToTcDetail = (timer) => {
        push(
            `/timerConfigElapsed?timerName=${timer.SK}&timerId=${timer.timerId}`
        );
    };
    function provisionWifi() {
        push("/provisionWifi");
    }
</script>

<h4>Race Timers</h4>
<p class="text-muted">
    The first timer you add is the finish line timer. Others can report elapsed
    times along the track. They are listed from the starting ramp to the finish
    line.
</p>

{#if timers}
    {#each timers as timer (timer.SK)}
        <Card class="mt-2 border border-info">
            <button
                type="button"
                class="timer-row"
                on:click={() => navToTcDetail(timer)}
            >
                <span class="timer-icon" class:inactive={timer.inactive}>
                    <Icon icon={faStopwatch} />
                </span>
                <span class="timer-details">
                    <span>
                        <b>{timer.name}</b>
                        {#if timer.inactive}
                            <Badge>Inactive</Badge>
                        {/if}
                    </span>
                    <span class="text-muted small">
                        Sequence {timer.seq} · {timer.type}
                    </span>
                </span>
            </button>
            <div class="timer-health">
                <TimerPbHealth timerName={timer.name} timerId={timer.timerId} />
            </div>
        </Card>
    {:else}
        <p>No timers yet.</p>
    {/each}
{/if}

<div class="mt-3">
    <SpinnerButton onClick={provisionWifi}>
        Setup Timer WiFi Instructions
    </SpinnerButton>
</div>

<style>
    .timer-row {
        align-items: center;
        background: transparent;
        border: 0;
        color: inherit;
        display: flex;
        gap: 0.75rem;
        margin: 0;
        padding: 0.5rem 0.75rem;
        text-align: left;
        width: 100%;
    }
    .timer-row:focus-visible {
        outline: 2px solid var(--bs-info);
    }
    .timer-icon {
        align-items: center;
        background-color: var(--bs-info);
        border-radius: 50%;
        color: white;
        display: flex;
        flex: none;
        height: 40px;
        justify-content: center;
        width: 40px;
    }
    .timer-icon.inactive {
        background-color: var(--bs-secondary);
    }
    .timer-details {
        display: flex;
        flex: 1;
        flex-direction: column;
        min-width: 0;
        overflow-wrap: anywhere;
    }
    .timer-health {
        overflow-wrap: anywhere;
        padding: 0 0.75rem 0.25rem;
    }
</style>

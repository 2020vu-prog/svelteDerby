<script>
    import log from "loglevel";
    import {
        Card,
        CardBody,
        CardHeader,
        CardTitle,
        Badge,
    } from "#src/ui/index.js";
    import { sleep, secondsToHHMMSS } from "#src/utils.js";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import { axios, raceConfig, pushMessage } from "#src/stores.js";
    import { onMount } from "svelte";
    const { v4: uuidv4 } = require("uuid");
    //    import { Jumper } from 'svelte-loading-spinners';

    // Called with the timer record that was chosen.
    export let onTimerSelected = () => {};
    export let activeTimerKey;
    export let isProtobuf;

    var activeTimerList = [];
    var loading = true; // until the first load finishes
    var refreshing = false;
    const testNone = true;

    onMount(async () => {
        log.debug("TimerSelection: ", activeTimerKey);
        getActiveTimers();
    });
    async function getActiveTimers() {
        log.debug("getActiveTimers:");
        refreshing = true;
        //await sleep(3000)

        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
        };

        const orgIz = $raceConfig.orgIz;
        const orgId = $raceConfig.orgId;
        const activeTimerUrl = isProtobuf
            ? `/getActivePbTimers?orgIz=${orgIz}&orgId=${orgId}`
            : `/getActiveTimers?orgIz=${orgIz}&orgId=${orgId}`;
        //const response = await axios.get($raceConfig.baseUrl + endPoint, {
        try {
            const tsLoadingKey = uuidv4();
            pushMessage({
                text: `loading ActiveTimers.`,
                type: "success",
                key: tsLoadingKey,
            });
            const response = await $axios.get(
                $raceConfig.baseUrl + activeTimerUrl
            );
            if (response.error) {
                log.debug("getActiveTimers:", response);
                //TODO: not working!?
                pushMessage({
                    text: `getActiveTimers Failed: ${response.error}.`,
                    type: "error",
                });
            } else {
                pushMessage({
                    text: `Loaded`,
                    TTL: 1, //delete msg!
                    type: "success",
                    key: tsLoadingKey,
                });
                activeTimerList = response.data;
                if (testNone && activeTimerList.length == 0) {
                    activeTimerList.push({
                        sha: "1234",
                        hostname: "none",
                        emoji: "❌",
                    });
                } else {
                    if (isProtobuf) {
                        activeTimerList.sort((b, a) =>
                            a.connectAt.localeCompare(b.connectAt)
                        );
                    }
                }
                log.debug("activeTimerList: ", activeTimerList);
                //TODO: refreshDataFromDb();
            }
        } catch (err) {
            pushMessage({
                text: "getActiveTimers error: " + err,
                type: "error",
            });
        } finally {
            loading = false;
            refreshing = false;
        }
    }
    async function clickActivateHost(timer) {
        log.debug("clickActivateHost dispatching.");
        onTimerSelected(timer);
    }

    const timerMatchCheck = (timerToCheck) => {
        if (isProtobuf) {
            return activeTimerKey && activeTimerKey === timerToCheck.clientId;
        } else {
            return timerShaMatchCheck(timerToCheck);
        }
    };
    const timerShaMatchCheck = (timerToCheck) => {
        if (activeTimerKey && timerToCheck.sha) {
            if (activeTimerKey === timerToCheck.sha) {
                log.debug("MATCH ", timerToCheck.sha, " ", activeTimerKey);
                return true;
            } else {
                log.debug(
                    "NOT A MATCH ",
                    timerToCheck.sha,
                    " ",
                    activeTimerKey
                );
                return false;
            }
        }
    };
    function getTimerId(activeTimer) {
        if (isProtobuf) {
            return activeTimer.clientId;
        } else {
            return activeTimer.sha;
        }
    }
    function getStatusColor(activeTimer) {
        if (activeTimer.disconnectAt) {
            return "var(--bs-danger)";
        }
        if (activeTimer.connectAt) {
            return "var(--bs-success)";
        }
        return "var(--bs-secondary)";
    }
    function getTimerEmoji(activeTimer) {
        if (activeTimer.emoji) {
            return activeTimer.emoji;
        }
        if (activeTimer.disconnectAt) {
            return "⬇️";
        }
        if (activeTimer.connectAt) {
            return "⬆️";
        }
        return "";
    }
    function getTimerStatus(activeTimer) {
        const uptime = getTimerUptime(activeTimer);
        if (!uptime) return "";
        return activeTimer.disconnectAt
            ? `Offline, was connected for ${uptime}`
            : `Connected for ${uptime}`;
    }
    function getTimerUptime(activeTimer) {
        if (!isProtobuf) {
            return "";
        }
        if (!activeTimer.connectAt) {
            return "";
        }
        let endTime = new Date().getTime();
        if (activeTimer.disconnectAt) {
            endTime = Date.parse(activeTimer.disconnectAt);
        }
        const beginTime = Date.parse(activeTimer.connectAt);
        let upSeconds = Math.floor((endTime - beginTime) / 1000);
        return secondsToHHMMSS(upSeconds);
    }
    function getTimerName(activeTimer) {
        if (isProtobuf) {
            return `${getTimerEmoji(activeTimer)} ${activeTimer.clientId}`;
        } else {
            return activeTimer.hostname;
        }
    }
    let currentViewMode = "Active";
    function isCurrentViewActive() {
        return currentViewMode === "Active";
    }
    function getInactiveMode(ignoredParamater) {
        return isCurrentViewActive() ? "Offline" : "Active";
    }
    function shouldDisplay(currentViewMode, activeTimer) {
        if (
            new Date() -
                Date.parse(activeTimer.disconnectAt || activeTimer.connectAt) <
            6 * 60 * 60 * 1000
        ) {
            return true;
        }
        if (activeTimer.disconnectAt) {
            return !isCurrentViewActive();
        }
        if (activeTimer.connectAt) {
            return true;
        }
        return false;
    }
</script>

<h4>Timer Selection</h4>
{#if loading}
    <SpinnerButton disabled="true" spinning="true">
        Loading Timers
    </SpinnerButton>
    <br />
{:else}
    <SpinnerButton onClick={getActiveTimers} spinning={refreshing}>
        Refresh Timers
    </SpinnerButton>
    <!-- keyed, so the checked radio follows its timer when a refresh reorders the list -->
    {#each activeTimerList as activeTimer (activeTimer.SK)}
        {#if shouldDisplay(currentViewMode, activeTimer)}
            <Card
                class="mt-2"
                style="border-left: 0.4rem solid {getStatusColor(activeTimer)}"
            >
                <CardBody class="d-flex align-items-center gap-3 py-2">
                    <input
                        type="radio"
                        class="m-0"
                        checked={timerMatchCheck(activeTimer)}
                        id={getTimerId(activeTimer)}
                        name="activeTimerOption"
                        on:click={() => clickActivateHost(activeTimer)}
                    />
                    <label class="timer-label" for={getTimerId(activeTimer)}>
                        {getTimerName(activeTimer)}
                        <span class="d-block text-muted small">
                            {activeTimer.ipAddress || ""}
                            {getTimerStatus(activeTimer)}
                        </span>
                    </label>
                </CardBody>
            </Card>
        {/if}
    {/each}
    {#if activeTimerList.length && !activeTimerList.some( (timer) => shouldDisplay(currentViewMode, timer) )}
        <p>No active timers.</p>
    {/if}
    <div class="mt-3">
        <SpinnerButton onClick={() => (currentViewMode = getInactiveMode())}>
            View {getInactiveMode(currentViewMode)} Timers
        </SpinnerButton>
    </div>

    {#if activeTimerList.length == 0}
        <br />
        Timers could not be loaded. Use Refresh Timers to try again.
        <br />
    {/if}
{/if}

<style>
    .timer-label {
        flex: 1;
        margin: 0;
        min-width: 0;
        overflow-wrap: anywhere;
    }
</style>

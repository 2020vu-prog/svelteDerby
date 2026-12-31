<script>
    import log from "loglevel";

    import SpinnerButton from "#src/SpinnerButton.svelte";
    import RaceStanding from "#src/RaceStanding.svelte";
    import {
        raceConfig,
        driverMap,
        doRefreshBlocks,
        pushMessage,
        axios,
    } from "#src/stores.js";
    import { push, pop, replace } from "svelte-spa-router";
    import { onMount, tick } from "svelte";
    import { querystring } from "#src/routes/routerStores.js";
    import { db } from "#src/eventDb.js";
    import { ordinal } from "#src/timerColumns.js";
    import {
        participantValid,
        participantFocusCompletion,
    } from "#src/utils.js";
    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";

    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

    export let params = {};
    var bposFromDexie = null;
    var rsFromDexie = null;
    const posForm = { A: {}, B: {} };
    // A final place (Place1) holds one car, saved under the place's own name
    // instead of A or B. The form uses its first car for it.
    $: place = /^Place ?(\d+)$/.exec(params.chartPosition)?.[1];
    $: slots = place ? ["A"] : ["A", "B"];
    $: slotKey = (ab) => (place ? params.chartPosition : ab);
    const canEditChartPosition = createPermissionStore(
        RoutePermission.CHART_POSITION
    );

    var submitDisabled = false;
    var submitSpinning = false;
    var submitFocused = false;

    var mounted = false;
    onMount(async () => {
        mounted = true;
        resetForm();
        await refreshChartFromDb();
        await tick();
        focusClickedField();
        await refreshStandingFromDb();
    });
    $: {
        refreshStandingFromDb($doRefreshBlocks);
    }
    $: {
        if (posForm.A.input) posForm.A.input.disabled = !$canEditChartPosition;
        if (posForm.B.input) posForm.B.input.disabled = !$canEditChartPosition;
        if (posForm.A.select)
            posForm.A.select.disabled = !$canEditChartPosition;
        if (posForm.B.select)
            posForm.B.select.disabled = !$canEditChartPosition;
    }
    // Start on the slot clicked in the chart (clickedOn=12B), unless it already
    // has a car. Links that name neither slot (Place1, or none at all) mean A.
    function focusClickedField() {
        const clickedOn = new URLSearchParams($querystring).get("clickedOn");
        const { carNumber, input } =
            posForm[clickedOn?.endsWith("B") ? "B" : "A"];
        if (!carNumber) {
            input?.focus();
        }
    }
    const refreshChartFromDb = async (trigger) => {
        log.debug("refreshChartFromDb data:", trigger);

        const jsonFromDexie = await db.BracketPos.get(
            `${params.chartId}:${params.chartPosition}`
        );
        log.debug("refreshChartFromDb gave:", jsonFromDexie);
        if (jsonFromDexie) {
            const entityFactory = new EntityFactory({});
            bposFromDexie = entityFactory.build(jsonFromDexie);
            slots.forEach((ab) => {
                posForm[ab].carNumber = bposFromDexie.getPtcpNumber(
                    slotKey(ab)
                );
                const status = bposFromDexie.getPtcpStatus(slotKey(ab));
                if (status) {
                    // don't update seedType to null!
                    posForm[ab].seedType = status;
                }
                updateInputUI(ab, posForm[ab].seedType);
            });

            log.debug("refreshChartFromDb form:", posForm);
        } else {
            bposFromDexie = null;
        }
    };

    /*
    $: {
        refreshStandingFromDb($doRefreshBlocks)
    }
    */
    const refreshStandingFromDb = async (trigger) => {
        log.debug("refreshStandingFromDb data:", trigger);

        const jsonFromDexie = await db.RaceStanding.get(
            `${params.chartId}:${params.chartPosition}`
        );
        log.debug("refreshStandingFromDb gave:", jsonFromDexie);
        if (jsonFromDexie) {
            const entityFactory = new EntityFactory({});
            rsFromDexie = entityFactory.build(jsonFromDexie);

            log.debug("refreshStandingFromDb form:", posForm);
        } else {
            rsFromDexie = null;
        }
    };

    async function handleSubmit() {
        log.debug("Adding:" + JSON.stringify(posForm));

        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            chartId: params.chartId,
            pos: {},
            heatNumber: params.chartPosition,
        };

        var validCount = 0;
        slots.forEach((ab) => {
            // this should probably happen on load
            if (!posForm[ab].seedType) {
                posForm[ab].seedType = "ptcp";
            }
            var seedObject = {
                status: posForm[ab].seedType,
                ptcp: "",
            };

            log.debug("Initialized seedObject:", seedObject);
            if (
                seedObject.status === "ptcp" ||
                seedObject.status === "forfeit"
            ) {
                if (!posForm[ab].carNumber) {
                    log.debug("allow empty preSeed:", posForm[ab]);
                    // let empty/null/undefined racers through bracket mgmt.  they may not be known yet.
                } else if (participantValid(posForm[ab].carNumber)) {
                    log.debug("valid preSeed:", posForm[ab]);

                    seedObject.ptcp = posForm[ab].carNumber.toString();
                } else {
                    log.debug("invalid preSeed:", posForm[ab]);
                    pushMessage({
                        text: `Invalid Participant: [${posForm[ab].carNumber}]`,
                        type: "error",
                    });
                    return; // return from closure [AB]
                }
            }

            if (
                (seedObject.ptcp && seedObject.status === "forfeit") ||
                seedObject.status === "bye" ||
                seedObject.status === "ptcp" // allow empty ptcp (waiting for bracket prgress)
            ) {
                log.debug("Good seedObject:", seedObject);
                req.pos[slotKey(ab)] = seedObject;
            } else {
                log.debug("Skip seedObject:", seedObject);
            }
            validCount++;
        });

        if (validCount < slots.length) {
            return;
        }

        submitSpinning = true;

        $axios
            .post($raceConfig.baseUrl + "/addChartPosition", req)
            .then((response) => {
                log.debug("addChartPosition axios success ", response);
                if (response.data.error) {
                    pushMessage({
                        text: response.data.error,
                        type: "error",
                    });
                } else {
                    pop();
                }
            })
            .catch((err) => {
                submitSpinning = false;
                log.debug("addChartPosition failed: " + err);
            });
    }

    const resetForm = () => {
        ["A", "B"].forEach((ab) => {
            posForm[ab].carNumber = "";
            posForm[ab].seedType = "ptcp";
        });
    };

    const getDriverName = (number) => {
        log.debug("gdn: " + number);
        if (number && $driverMap[number]) {
            return $driverMap[number].name;
        } else {
            return "";
        }
    };

    function updateInputUI(ab, value) {
        const displayStyle = value === "bye" ? "none" : "block";
        if (posForm[ab].input) {
            posForm[ab].input.style.display = displayStyle;
        }
    }

    const changeFocus = async (carNumber, seedIdentifier) => {
        log.debug("changeFocus ", seedIdentifier, " ", carNumber);
        if (participantFocusCompletion(carNumber)) {
            if (seedIdentifier == "A" && !place) {
                posForm.B.input.focus();
            } else {
                // SpinnerButton focuses when this turns true, so reset it first
                // to focus again after a correction.
                submitFocused = false;
                await tick();
                submitFocused = true;
            }
        }
    };
    function pushHistory() {
        const chartKey = `${params.chartId}:${params.chartPosition}`;
        push(`/historyList/${$raceConfig.orgId}:Bp/${chartKey}`);
    }
</script>

<style>
    .card {
        box-shadow: 0 4px 8px 0 rgba(0, 0, 0, 0.2);
        transition: 0.3s;
        width: min-content;
        border-radius: 5px;
    }

    .card:hover {
        box-shadow: 0 8px 16px 0 rgba(0, 0, 0, 0.2);
    }

    .container {
        padding: 2px 16px;
    }
</style>

<h2>
    {#if place}
        {ordinal(place)} Place
    {:else}
        Heat: {params.chartPosition}
    {/if}
</h2>
<form>
    <div class="card">
        <div class="container">
            <div id="seedADiv">
                {#if !place}
                    <h3>{params.chartPosition}A</h3>
                {/if}
                <select
                    bind:this={posForm.A.select}
                    bind:value={posForm.A.seedType}
                    on:change={() => updateInputUI("A", posForm.A.seedType)}
                    disabled
                >
                    <option value="ptcp">Racer</option>
                    <option value="bye">Bye</option>
                    <option value="forfeit">Forfeit</option>
                </select>
                <div id="seedACarInput">
                    <input
                        type="text"
                        pattern="\d*"
                        inputmode="numeric"
                        bind:this={posForm.A.input}
                        bind:value={posForm.A.carNumber}
                        placeholder="Car Number 1"
                        on:input={() => {
                            changeFocus(posForm.A.carNumber, "A");
                        }}
                        disabled
                    />
                    <p>{getDriverName(posForm.A.carNumber)}</p>
                </div>
            </div>
        </div>
    </div>

    <div class="card" style:display={place ? "none" : null}>
        <div class="container">
            <div id="seedBDiv">
                <h3>{params.chartPosition}B</h3>
                <select
                    bind:this={posForm.B.select}
                    bind:value={posForm.B.seedType}
                    on:change={() => updateInputUI("B", posForm.B.seedType)}
                    disabled
                >
                    <option value="ptcp">Racer</option>
                    <option value="bye">Bye</option>
                    <option value="forfeit">Forfeit</option>
                </select>
                <div id="seedBCarInput">
                    <input
                        type="text"
                        pattern="\d*"
                        inputmode="numeric"
                        bind:this={posForm.B.input}
                        bind:value={posForm.B.carNumber}
                        placeholder="Car Number 2"
                        on:input={() => {
                            changeFocus(posForm.B.carNumber, "B");
                        }}
                        disabled
                    />

                    <p>{getDriverName(posForm.B.carNumber)}</p>
                </div>
            </div>
        </div>
    </div>
    <br />
    <br />
    <br />

    <SpinnerButton onClick={pushHistory}>History</SpinnerButton>

    {#if $canEditChartPosition}
        <SpinnerButton
            disabled={submitDisabled}
            onClick={handleSubmit}
            spinning={submitSpinning}
            focused={submitFocused}
        >
            Update
        </SpinnerButton>
    {/if}

    {#if rsFromDexie}
        <br />
        <br />
        <RaceStanding standing={rsFromDexie} refresh={doRefreshBlocks} />
    {/if}
</form>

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
        nextOnBlockKey,
        racePhaseMap,
    } from "#src/stores.js";
    import { push, pop, replace } from "svelte-spa-router";
    import { onMount, tick } from "svelte";
    import { querystring } from "#src/routes/routerStores.js";
    import { db } from "#src/eventDb.js";
    import {
        participantValid,
        participantFocusCompletion,
    } from "#src/utils.js";
    import {
        Button,
        Modal,
        ModalBody,
        ModalFooter,
        ModalHeader,
    } from "#src/ui/index.js";
    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";

    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

    export let params = {};
    var bposFromDexie = null;
    var rsFromDexie = null;
    const posForm = { A: {}, B: {} };
    const canEditChartPosition = createPermissionStore(
        RoutePermission.CHART_POSITION
    );
    const canDeleteStanding = createPermissionStore(
        RoutePermission.CAN_DELETE_STANDING
    );
    const canDeleteBlocks = createPermissionStore(
        RoutePermission.CAN_DELETE_BLOCKS
    );

    var submitDisabled = false;
    var submitSpinning = false;
    var submitFocused = false;

    // Set when asking the user to confirm an update that disagrees with the
    // heat's race, see findStandingMismatch. Kept after closing, because the
    // dialog still shows it while fading out.
    var mismatch = null;
    var mismatchOpen = false;
    var deleting = false;
    $: nextStep = mismatch?.deleteSteps.find((step) => !step.done);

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
    // has a car. Links that name no slot (Place1, or none at all) mean A.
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
            ["A", "B"].forEach((ab) => {
                posForm[ab].carNumber = bposFromDexie.getPtcpNumber(ab);
                if (bposFromDexie.getPtcpStatus(ab)) {
                    // don't update seedType to null!
                    posForm[ab].seedType = bposFromDexie.getPtcpStatus(ab);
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
        ["A", "B"].forEach((ab) => {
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
                req.pos[ab] = seedObject;
            } else {
                log.debug("Skip seedObject:", seedObject);
            }
            validCount++;
        });

        if (validCount < 2) {
            return;
        }

        const found = await findStandingMismatch(req);
        if (found) {
            mismatch = found;
            mismatchOpen = true;
        } else {
            postChartPosition(req);
        }
    }

    // Compares the cars this update would leave in the heat with those in its
    // race, if it has one. Lane order is ignored: with "low car lane 1" the race
    // may list the same cars the other way around.
    async function findStandingMismatch(req) {
        // Read again, the race may have changed since the page was opened.
        await refreshStandingFromDb();
        if (!rsFromDexie || rsFromDexie.isDeleted) return null;

        const clean = (car) => String(car ?? "").trim();
        // The backend keeps the saved value of a slot missing from req.
        const slots = ["A", "B"].map(
            (ab) => req.pos[ab] || bposFromDexie?.getPtcpObject(ab) || {}
        );
        const hasStatus = (slot, status) =>
            slot.status === status || slot.disp === status;
        const chartCars = slots.map((slot) => clean(slot.ptcp));
        const raceCars = (rsFromDexie.carNumbers || []).map(clean);
        const forfeits = chartCars.filter((_, i) =>
            hasStatus(slots[i], "forfeit")
        );
        const sameCars =
            [...chartCars].sort().join() === [...raceCars].sort().join();
        // A forfeit advances the other car but leaves the race in place.
        if (sameCars && !forfeits.length) return null;

        // Mirrors BracketPos.isReadyToCedeUncontested: the backend advances a car
        // without a race once both slots are known and one is a forfeit or bye.
        const isUncontested = (slot) =>
            hasStatus(slot, "forfeit") || hasStatus(slot, "bye");
        const uncontested =
            slots.some(isUncontested) &&
            slots.every((slot) => isUncontested(slot) || clean(slot.ptcp));

        let raceState = "pending";
        if (rsFromDexie.isComplete()) {
            raceState = "complete";
        } else if (rsFromDexie.phase1Results || rsFromDexie.phase2Results) {
            raceState = "partially complete";
        }
        const onBlocks =
            $racePhaseMap[$nextOnBlockKey]?.rs === rsFromDexie.classKey;
        // The backend only accepts the standing's deletes in this order.
        const standingStep = (label, tgtName) => ({
            label,
            tgtName,
            endpoint: "/deleteRaceStanding",
            SK: rsFromDexie.classKey,
            allowed: $canDeleteStanding,
        });
        const deleteSteps = [
            onBlocks && {
                label: "race on the blocks",
                tgtName: "Blocks",
                endpoint: "/deleteRacePhase",
                SK: $nextOnBlockKey,
                allowed: $canDeleteBlocks,
            },
            rsFromDexie.phase2Results &&
                standingStep("B phase result", "B-Phase"),
            rsFromDexie.phase1Results &&
                standingStep("A phase result", "A-Phase"),
            standingStep("pending race", "Pending"),
        ].filter(Boolean);
        return {
            req,
            chartCars: markChanged(chartCars, raceCars),
            raceCars: markChanged(raceCars, chartCars),
            raceState,
            onBlocks,
            deleteSteps,
            sameCars,
            forfeits,
            uncontested,
        };
    }
    // Flags the cars that have no counterpart in the other list, in any order.
    function markChanged(cars, otherCars) {
        const unmatched = [...otherCars];
        return cars.map((car) => {
            const at = unmatched.indexOf(car);
            if (at >= 0) unmatched.splice(at, 1);
            return { car: car || "(none)", changed: at < 0 };
        });
    }

    function closeMismatch() {
        mismatchOpen = false;
    }
    async function runDeleteStep(step) {
        if (deleting) return;
        deleting = true;
        try {
            const { data } = await $axios.post(
                $raceConfig.baseUrl + step.endpoint,
                {
                    orgId: $raceConfig.orgId,
                    orgIz: $raceConfig.orgIz,
                    SK: step.SK,
                    tgtName: step.tgtName,
                    reason: "Changing the chart position",
                }
            );
            if (data.error) {
                pushMessage({ text: data.error, type: "error" });
            } else {
                step.done = true;
                mismatch = mismatch;
            }
        } catch (err) {
            // $axios has already shown the error.
            log.debug("runDeleteStep failed: ", err);
        } finally {
            deleting = false;
        }
    }
    function confirmMismatch() {
        // The dialog stays clickable while it fades out; only submit once.
        if (!mismatchOpen) return;
        closeMismatch();
        postChartPosition(mismatch.req);
    }

    function postChartPosition(req) {
        submitSpinning = true;

        $axios
            .post($raceConfig.baseUrl + "/addChartPosition", req)
            .then((response) => {
                log.debug("addChartPosition axios success ", response);
                if (response.data.error) {
                    submitSpinning = false;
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
            if (seedIdentifier == "A") {
                posForm.B.input.focus();
            } else if (seedIdentifier == "B") {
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

<Modal isOpen={mismatchOpen} toggle={closeMismatch}>
    <ModalHeader toggle={closeMismatch}>
        Warning: Creating a Data Inconsistency
    </ModalHeader>
    <ModalBody>
        <p>
            This heat already has a {mismatch.raceState} race standing with cars
            {#each mismatch.raceCars as { car, changed }, i}
                {i ? " and " : ""}{#if changed}<strong class="text-danger"
                        >{car}</strong
                    >{:else}{car}{/if}{/each}{mismatch.onBlocks
                ? " on the blocks"
                : ""}, but you are
            {#if mismatch.sameCars}
                marking <strong class="text-danger"
                    >{mismatch.forfeits.join(" and ")}</strong
                > as forfeited.
            {:else}
                setting the chart to
                {#each mismatch.chartCars as { car, changed }, i}
                    {i ? " and " : ""}{#if changed}<strong class="text-success"
                            >{car}</strong
                        >{:else}{car}{/if}{#if mismatch.forfeits.includes(car)}{" (forfeit)"}{/if}{/each}.
            {/if}
        </p>
        <p>
            {#if nextStep}
                Usually you should delete the race first, then update:
            {:else}
                The race is deleted. You can update the chart now.
            {/if}
        </p>
        <ol>
            {#each mismatch.deleteSteps as step}
                <li class="mb-2">
                    {#if step.done}
                        Deleted the {step.label}
                    {:else if step.allowed}
                        <Button
                            color="primary"
                            disabled={deleting || step !== nextStep}
                            on:click={() => runDeleteStep(step)}
                            >Delete the {step.label}</Button
                        >
                    {:else}
                        Delete the {step.label} (you don't have permission, ask someone
                        who does)
                    {/if}
                </li>
            {/each}
        </ol>
        {#if mismatch.raceState === "complete"}
            <p>Cars that already advanced stay in the chart.</p>
        {/if}
        {#if nextStep}
            <p>
                <strong>If you update anyway:</strong>
                {#if mismatch.uncontested}
                    Updating won't change that race standing, but a car will
                    advance because of the forfeit or bye{mismatch.raceState ===
                    "complete"
                        ? ", regardless of the race's result"
                        : ""}.
                {:else}
                    Updating won't change that race standing, and this heat
                    can't get a new one while it exists.
                {/if}
                {#if mismatch.raceState === "complete"}
                    {#if !mismatch.uncontested}
                        Its result will be reapplied, which can leave an empty
                        position later in the chart.
                    {/if}
                {:else if $raceConfig.pendingRule === "1Pair"}
                    Its cars also can't be paired in another race until it is
                    completed or deleted.
                {:else}
                    Its cars also can't be added to any other race until it is
                    completed or deleted.
                {/if}
            </p>
        {/if}
    </ModalBody>
    <ModalFooter>
        <Button color="secondary" on:click={closeMismatch}>Cancel</Button>
        {#if nextStep}
            <Button
                color="danger"
                disabled={deleting}
                on:click={confirmMismatch}>Update anyway</Button
            >
        {:else}
            <Button color="success" on:click={confirmMismatch}>Update</Button>
        {/if}
    </ModalFooter>
</Modal>

<h2>Heat: {params.chartPosition}</h2>
<form>
    <div class="card">
        <div class="container">
            <div id="seedADiv">
                <h3>{params.chartPosition}A</h3>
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
                    {#if posForm.A.seedType !== "bye"}
                        <p>{getDriverName(posForm.A.carNumber)}</p>
                    {/if}
                </div>
            </div>
        </div>
    </div>

    <div class="card">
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

                    {#if posForm.B.seedType !== "bye"}
                        <p>{getDriverName(posForm.B.carNumber)}</p>
                    {/if}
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

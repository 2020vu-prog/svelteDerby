<script>
    import log from "loglevel";

    import FormCard from "#src/FormCard.svelte";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import {
        axios,
        raceConfig,
        setCacheKey,
        pushMessage,
    } from "#src/stores.js";
    import { push, pop, replace } from "svelte-spa-router";
    import { onMount } from "svelte";
    const { v4: uuidv4 } = require("uuid");
    import { db } from "#src/eventDb.js";

    export let params = {};

    var mounted = false;
    let loadedEvent = null;

    function matchesSelectedEvent(
        event,
        routeParams = params,
        config = $raceConfig
    ) {
        return Boolean(
            event?.orgId &&
            routeParams.orgIz === event.orgIz &&
            event.orgIz === config.orgIz &&
            event.orgId === config.orgId
        );
    }
    $: updateTargetValid = matchesSelectedEvent(
        loadedEvent,
        params,
        $raceConfig
    );

    $: updateBlocked = params.mode === "Update" && !updateTargetValid;

    var submitDisabled = true;
    var submitSpinning = false;

    function isUpdateMode() {
        return params.mode === "Update";
    }
    function stringIsTrue(stringValue) {
        return stringValue.toLowerCase() == "true" ? true : false;
    }
    async function handleSubmit() {
        syncAddButton();
        if (
            submitDisabled ||
            (isUpdateMode() && !matchesSelectedEvent(loadedEvent))
        )
            return;

        log.debug("Adding:" + JSON.stringify(orgForm), " to: ", $raceConfig);
        const orgU = uuidv4().substring(0, 5);
        const orgIz = params.orgIz;
        if (!orgIz) {
            log.debug("Cannot add w/o org");
            return;
        }
        var orgId = "";
        var postPath = "";
        if (isUpdateMode()) {
            orgId = loadedEvent.orgId;
            postPath = "/updateEventConfig";
        } else {
            orgId = orgIz + "." + orgU;
            postPath = "/addEventConfig";
        }
        const req = {
            orgId: orgId,
            orgIz: orgIz,
            mode: params.mode,
            lcl1: String(orgForm.lcl1),
            pendingRule: orgForm.pending1Race ? "1Race" : "1Pair",
            name: orgForm.name,
            paUri: orgForm.paUri,
        };

        submitSpinning = true;

        $axios
            .post($raceConfig.baseUrl + postPath, req)
            .then((response) => {
                log.debug("addEventConfig axios success");
                pushMessage({
                    text: `Event [${params.mode}] Complete.`,
                    type: "success",
                });
                if (params.mode === "Add") {
                    setCacheKey(new Date().getTime()); // force disable cache to expose new event on local browser.
                    pop();
                } else {
                    replace("/");
                }
            })
            .catch((err) => {
                submitSpinning = false;
                log.debug("addEventConfig failed: " + err);
            });
        orgForm = getDefaultOrgForm();
    }
    var orgForm = {};
    const getDefaultOrgForm = () => {
        return {
            name: "",
            lcl1: true,
            pending1Race: true,
        };
    };
    orgForm = getDefaultOrgForm();
    onMount(async () => {
        log.debug(`EventAdd mode: ${params.mode}`);
        log.debug(`EventAdd orgIz: ${params.orgIz}`);
        await refreshDataFromDb();
        mounted = true;
    });
    async function refreshDataFromDb(trigger) {
        if (params.mode !== "Update") return;

        const target = { orgIz: params.orgIz, orgId: $raceConfig.orgId };
        if (!matchesSelectedEvent(target)) return;
        const eventKey = target.orgIz + ":" + target.orgId;
        log.debug("eventAdd: refreshDataFromDb key:", eventKey);

        const eventFromDexie = await db.EventConfig.get(eventKey);

        log.debug("eventAdd: refreshDataFromDb gave:", eventFromDexie);

        if (!eventFromDexie || !matchesSelectedEvent(target)) return;
        updateBoundVars(eventFromDexie);
        loadedEvent = target;
    }

    const updateBoundVars = async (eventFromDexie) => {
        Object.assign(orgForm, eventFromDexie);
        log.debug("EventAdd: updateBoundVars gave:", orgForm);
        orgForm.name = eventFromDexie.name;
        orgForm.lcl1 = stringIsTrue(eventFromDexie.lcl1);
        orgForm.pending1Race =
            eventFromDexie.pendingRule === "1Race" ? true : false;
        orgForm.paUri = eventFromDexie.paUri;
    };
    function syncAddButton() {
        if (isUpdateMode()) {
            submitDisabled = !matchesSelectedEvent(loadedEvent);
            return;
        }
        if (!mounted) {
            return;
        }
        if (orgForm.name != "" && orgForm.name != undefined) {
            log.debug("name: " + orgForm.name);
            submitDisabled = false;
        } else {
            submitDisabled = true;
        }
    }
</script>

<FormCard title="{params.mode} Event">
    {#if updateBlocked}
        <p>Select the event and reopen its edit page to load its settings.</p>
    {/if}

    <form hidden={updateBlocked}>
        <label class="mb-3">
            Name
            <input
                id="name"
                type="text"
                class="form-control"
                bind:value={orgForm.name}
                placeholder="Event Name"
                on:keyup={() => {
                    syncAddButton();
                }}
            />
        </label>
        <label class="mb-3">
            PA Channel (optional)
            <input
                type="text"
                class="form-control"
                bind:value={orgForm.paUri}
                placeholder="zello:channel name"
                on:keyup={() => {
                    syncAddButton();
                }}
            />
        </label>
        <label class="form-option mb-2">
            <input
                type="checkbox"
                id="lcl1"
                on:change={syncAddButton()}
                bind:checked={orgForm.lcl1}
            />
            <span>
                Lower car number in lane 1
                <span class="d-block text-muted small">
                    Sets the lanes when a race is added to pending.
                </span>
            </span>
        </label>
        <label class="form-option mb-3">
            <input
                type="checkbox"
                id="pending1Race"
                bind:checked={orgForm.pending1Race}
            />
            <span>
                One pending race per car
                <span class="d-block text-muted small">
                    When off, a car can wait in several races, but not twice
                    against the same car.
                </span>
            </span>
        </label>
        <div class="form-submit">
            <SpinnerButton
                disabled={submitDisabled}
                onClick={handleSubmit}
                spinning={submitSpinning}
            >
                {params.mode}
            </SpinnerButton>
        </div>
    </form>
</FormCard>

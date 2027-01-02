<script>
    import log from "loglevel";
    import { flatten, unflatten } from "flat";

    import {
        axios,
        raceConfig,
        pushMessage,
        doRefreshBlocks,
        mqttTimerTopic,
        initialReloadRoute,
    } from "#src/stores.js";
    import { getTimerPbConfig } from "#src/utils.js";
    import { tutorial as Timer } from "@rr1.us/timer_protobuf";
    import { push, replace, pop } from "svelte-spa-router";
    import { querystring } from "#src/routes/routerStores.js";
    import { onMount } from "svelte";
    import { db } from "#src/eventDb.js";
    import TimerPbHealth from "#src/TimerPbHealth.svelte";
    import FormCard from "#src/FormCard.svelte";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import TimerSelection from "#src/TimerSelection.svelte";
    import { Input } from "#src/ui/index.js";
    import { TIMER_TYPES } from "#src/timerTypes.js";
    import { Base64 } from "js-base64";

    var bar2 = true;
    var activeTimerList = [];
    var tcFromDexie = {};
    var activeTimerSha;
    var mounted = false;
    const searchParams = new URLSearchParams($querystring);
    const timerName = searchParams.get("timerName");
    const timerId = searchParams.get("timerId");
    const mode = timerName ? "Update" : "Add";
    var alignmentDisabled = true;

    var submitDisabled = false;
    var submitSpinning = false;
    var timerConfig = {};
    var pbForm = {};
    //loadDefaults();

    onMount(async () => {
        log.debug("tce mounted focus:", $querystring, timerName);
        log.debug("tce TimerPbConfig: initial timerTopic:", $mqttTimerTopic);

        loadInitialData();
        //$initialReloadRoute = $location
        mounted = true;
    });

    $: if (mounted) {
        syncStarterLane2(pbForm.timerConfigOpposedStarter_paddlesUp_0_pinState);
    }
    $: refreshDataFromDb($doRefreshBlocks);

    async function loadInitialData() {
        await loadDefaults();
        if (!timerName) {
            return;
        }
        const [timerPbConfig, tcFromDexie] = await getTimerPbConfig(timerName);

        if (tcFromDexie && timerPbConfig) {
            log.debug("tcinit timerPbConfig: 2:", timerPbConfig);
            const flatDb = flatten(timerPbConfig, { delimiter: "_" });
            log.debug("tcinit flatDb: 2:", flatDb);
            Object.assign(pbForm, flatDb);
            log.debug("tcinit merged: 2:", pbForm);
            pbForm.timerNameDisabled = true;
            pbForm.at = tcFromDexie.at; // server audits version on update!
            if (pbForm.timerMqttClientId) {
                alignmentDisabled = false;
            }
        }
        syncStarterLane2(pbForm.timerConfigOpposedStarter_paddlesUp_0_pinState);
    }
    async function finishTimerAlreadyExists() {
        const finish = await db.TimerPbConfig.get("Finish");
        log.debug("already:", finish);
        return finish;
    }
    async function loadDefaults() {
        //timerConfig = new Timer.TimerConfig()
        //timerConfig.timerName = "Finish"
        if (!(await finishTimerAlreadyExists())) {
            pbForm.timerName = "Finish";
            pbForm.timerNameDisabled = true;
            pbForm.seq = "900";
        } else {
            pbForm.timerNameDisabled = false;
        }
        pbForm.timerMqttClientId = "";
        pbForm.sensorLogic = Timer.SensorLogic.LanePhotoEyes;
        pbForm.useGpsTime = true;
        pbForm.orgId = $raceConfig.orgId;
        pbForm.orgIz = $raceConfig.orgIz;
        pbForm.deleted = false;
        pbForm.maxTrackSeconds = 120;
        //pbForm.timerConfigLanePhotoEye = new Timer.TimerConfigLanePhotoEye
        pbForm.timerConfigLanePhotoEye_clearMS = 7000;
        pbForm.timerConfigLanePhotoEye_minCarLenMS = 8;
        pbForm.timerConfigLanePhotoEye_maxCarLenMS = 800;
        pbForm.timerConfigLanePhotoEye_maxPerfCount = 2;
        //pbForm.timerConfigLanePhotoEye = new Timer.TimerConfigLanePhotoEye
        //pbForm.timerConfigOpposedStarter = new Timer.TimerConfigOpposedStarter

        //pbForm.timerConfigOpposedStarter_paddlesUp = []
        //pbForm.timerConfigOpposedStarter_paddlesUp.push(new Timer.TimerConfigOpposedPosition)
        //pbForm.timerConfigOpposedStarter_paddlesUp.push(new Timer.TimerConfigOpposedPosition)
        //pbForm.timerConfigOpposedStarter_paddlesUp.push(new Timer.TimerConfigOpposedPosition)
        pbForm.timerConfigOpposedStarter_paddlesUp_0_pinState =
            Timer.PinState.BLOCKED;
        pbForm.timerConfigOpposedStarter_paddlesUp_0_pinName =
            Timer.PinName.lane1;
        pbForm.timerConfigOpposedStarter_paddlesUp_1_pinState =
            Timer.PinState.CLEAR;
        pbForm.timerConfigOpposedStarter_paddlesUp_1_pinName =
            Timer.PinName.lane2;
        /*
            const q={}
            q.y=0
            q.x={}
            q.x.l=[]
            q.x.l[0]='pp'
            q.x.l[1]='clc'
            q.x.l[2]={}
            q.x.l[2].foo='bar'

        const x=flatten(q,{delimiter:"_"})
        log.debug("tcinit flat: ",x);
        log.debug("unflat",unflatten(x,{delimiter:"_"}))
        */

        //syncStarterLane2(paddlesUpLane1)
        pbForm.timerConfigOpposedStarter_maxTransitionMS = 49;

        pbForm.timerConfigLanePhotoEye_paddlesDropped_pinState =
            Timer.PinState.BLOCKED;

        log.debug("dflts:", pbForm);
        log.debug("unflat", unflatten(pbForm, { delimiter: "_" }));
        //const b = Timer.TimerConfig.encode(timerConfig).finish()
        //console.log(b)
        //console.log(timerConfig.toJSON())
    }

    function syncStarterLane2() {
        log.debug(
            "syncStarterLane2: param:",
            pbForm.timerConfigOpposedStarter_paddlesUp_0_pinState
        );
        if (
            pbForm.timerConfigOpposedStarter_paddlesUp_0_pinState ==
            Timer.PinState.CLEAR
        ) {
            pbForm.timerConfigOpposedStarter_paddlesUp_1_pinState =
                Timer.PinState.BLOCKED;
        } else {
            pbForm.timerConfigOpposedStarter_paddlesUp_1_pinState =
                Timer.PinState.CLEAR;
        }
        log.debug("unflat", unflatten(pbForm, { delimiter: "_" }));
        return;
        if (paddlesUpLane1 == Timer.PinState.ON) {
            paddlesUpLane2 = Timer.PinState.OFF;
        } else {
            paddlesUpLane2 = Timer.PinState.ON;
        }
        pbForm.timerConfigOpposedStarter.paddlesUp[0].pinState = paddlesUpLane1;
        pbForm.timerConfigOpposedStarter.paddlesUp[0].pinName =
            Timer.PinName.lane1;
        pbForm.timerConfigOpposedStarter.paddlesUp[1].pinState = paddlesUpLane2;
        pbForm.timerConfigOpposedStarter.paddlesUp[1].pinName =
            Timer.PinName.lane2;
    }
    async function refreshDataFromDb(trigger) {
        log.debug("TimerConfig: TODO: skipping refresh", trigger);
        log.debug("TimerConfig: refreshDataFromDb data:", trigger);

        tcFromDexie = await db.TimerConfig.get("TimerConfig");

        log.debug("TimerConfig: refreshDataFromDb gave:", tcFromDexie);

        Object.assign(timerConfig, tcFromDexie);

        //timerConfig.timerConfigLanePhotoEye.clearMS =
        //   timerConfig.timerConfigLanePhotoEye.clearMS;
        //timerConfig.maxCarLenMS = timerConfig.maxCarLenMS;
        //timerConfig.minCarLenMS = timerConfig.minCarLenMS;
        //timerConfig.maxPerfCount = timerConfig.maxPerfCount;
        /*
        if (tcFromDexie.sha) {
            activeTimerSha = tcFromDexie.sha;
            if (activeTimerList) {
                log.debug("TimerConfig: atl length:", activeTimerList.length);
                for (let ctimer of activeTimerList) {
                    log.debug("TimerConfig: consider:", ctimer);
                    if (tcFromDexie.sha === ctimer.sha) {
                        $mqttTimerTopic = ctimer.hostname;
                        log.debug(
                            "TimerConfig: set timerTopic:",
                            $mqttTimerTopic
                        );
                    } else {
                        log.debug("TimerConfig: mismatch:", ctimer);
                    }
                }
            } else {
                log.debug("TimerConfig: no atl.");
            }
        }
        */
        log.debug("timerConfig copied:", JSON.stringify(timerConfig));
    }
    function isFormValid() {
        if (!pbForm.timerName) {
            pushMessage({
                text: "TimerName required",
                type: "error",
            });
            return false;
        }
        //long names will mess with eplapsed tbl fmt!
        if (pbForm.timerName.length > 7) {
            pushMessage({
                text: "TimerName too long. [max 7 chars]",
                type: "error",
            });
            return false;
        }
        if (!pbForm.timerMqttClientId) {
            pushMessage({
                text: "Timer Selection required",
                type: "error",
            });
            return false;
        }
        if (!pbForm.seq) {
            pushMessage({
                text: "Timer Sequence required",
                type: "error",
            });
            return false;
        }
        if (parseInt(pbForm.seq) < 100 || parseInt(pbForm.seq) > 999) {
            pushMessage({
                text: "Timer Sequence must be n range of 100 - 999",
                type: "error",
            });
            return false;
        }
        return true;
    }
    async function handleSubmit() {
        log.debug("handleSubmit bound:", pbForm);
        if (!isFormValid()) {
            return;
        }
        pbForm.Foo = "bar";
        log.debug("handleSubmit bound:", pbForm);
        log.debug("handleSubmit bound str:", JSON.stringify(pbForm));
        const tcObject = unflatten(pbForm, { delimiter: "_" });
        log.debug("handleSubmit tcObject:", tcObject);
        var wtf = Timer.TimerConfig.create(tcObject);
        log.debug("wtf:", wtf);

        var payload = Timer.TimerConfig.create(tcObject);
        log.debug("handleSubmit copy: ", payload.toJSON());

        if (payload.sensorLogic == Timer.SensorLogic.LanePhotoEyes) {
            payload.timerConfigOpposedStarter = null;
            payload.timerConfigRampPhotoEye = null;
        }
        if (payload.sensorLogic == Timer.SensorLogic.OpposedStarterReeds) {
            payload.timerConfigLanePhotoEye = null;
            payload.timerConfigRampPhotoEye = null;
        }
        if (payload.sensorLogic == Timer.SensorLogic.RampPhotoEyes) {
            payload.timerConfigOpposedStarter = null;
            payload.timerConfigLanePhotoEye = null;
        }
        const c = Timer.TimerConfig.encode(payload).finish();
        log.debug("handleSubmit bin: ", c);
        log.debug("handleSubmit json slim: ", payload.toJSON());
        payload.orgId = $raceConfig.orgId;
        payload.orgIz = $raceConfig.orgIz;
        //const payloadWithPB=JSON.parse(payload.toJSON())
        const payloadWithPB = payload.toJSON();
        payloadWithPB.pb = Base64.fromUint8Array(c);
        payloadWithPB.at = pbForm.at; // appease server version audit.
        log.debug("handleSubmit json slim2: ", payloadWithPB);
        const z = Timer.TimerConfig.decode(c);
        console.log("handleSubmit roundtrip:", z);

        try {
            submitSpinning = true;
            const url = $raceConfig.baseUrl + "/timerPbConfig";
            const response = await $axios.post(url, payloadWithPB);
            if (response.error) {
                //TODO: not working!?
                pushMessage({
                    text: `TimerConfigElapsed Failed: ${response.error}.`,
                    type: "error",
                });
            } else {
                pushMessage({
                    text: `TimerConfigElapsed Processed.`,
                    type: "success",
                });
                pop();
            }
        } catch (error) {
            pushMessage({
                text: "TimerConfigElapsed error: " + error,
                type: "error",
            });
            log.debug(error);
        }
        submitSpinning = false;
    }
    async function handleTimerSelection(timer) {
        log.debug("handleTimerSelection timer:", timer);
        pbForm.timerMqttClientId = timer.clientId;
        //TODO: amplify issues with binary data :-(
        // "AMQJS0005E Internal error. Error Message: AMQJS0009E Malformed UTF data:
        // $mqttTimerTopic = `rr1Timer/${timer.clientId}`;
    }
</script>

<FormCard title="{mode} Timer">
    {#if timerName && timerId}
        <div class="mb-3">
            <SpinnerButton
                disabled={alignmentDisabled}
                onClick={() =>
                    push(
                        `/timerPbAlignment?timerName=${timerName}&timerId=${timerId}`
                    )}
            >
                Timer Alignment
            </SpinnerButton>
            <TimerPbHealth timerName={timerName} timerId={timerId} />
        </div>
    {/if}
    <form>
        <div class="fields">
            <label>
                Timer Name
                <Input
                    disabled={pbForm.timerNameDisabled}
                    type="text"
                    bind:value={pbForm.timerName}
                />
                <span class="hint">Up to 7 characters.</span>
            </label>
            <label>
                Timer Sequence
                <Input
                    disabled={pbForm.seqDisabled}
                    type="number"
                    bind:value={pbForm.seq}
                />
                <span class="hint"
                    >100-999. Lower is closer to the starting ramp, higher is
                    closer to the finish line.</span
                >
            </label>
            <label class="wide">
                Timer Type
                <Input type="select" bind:value={pbForm.sensorLogic}>
                    {#each TIMER_TYPES as { value, label }}
                        <option value={value}>{label}</option>
                    {/each}
                </Input>
            </label>
        </div>

        <label class="form-option mt-3">
            <input type="checkbox" bind:checked={pbForm.useGpsTime} />
            <span>
                Use GPS time
                <span class="hint"
                    >Needed for elapsed times. Turn it off for a timer with no
                    GPS module, or when GPS won't lock in; you then get only the
                    time difference at the finish.</span
                >
            </span>
        </label>
        <label class="form-option mt-2">
            <input type="checkbox" bind:checked={pbForm.deleted} />
            <span>
                Inactive
                <span class="hint">Marks a timer that isn't in use.</span>
            </span>
        </label>

        <h5 class="mt-4">Sensor Settings</h5>
        <div class="fields sensor">
            {#if pbForm.sensorLogic == Timer.SensorLogic.LanePhotoEyes}
                {#if pbForm.timerName == "Finish"}
                    <label>
                        Slowest Run (seconds)
                        <Input
                            type="number"
                            bind:value={pbForm.maxTrackSeconds}
                            placeholder="45"
                        />
                        <span class="hint"
                            >Longest time a car should take to run the track.
                            Only used for elapsed times.</span
                        >
                    </label>
                {/if}
                <label>
                    Clear Time (ms)
                    <Input
                        type="number"
                        bind:value={pbForm.timerConfigLanePhotoEye_clearMS}
                        placeholder="3000"
                    />
                    <span class="hint"
                        >How long a lane must be clear before the next car
                        counts.</span
                    >
                </label>
                <label>
                    Longest Car (ms)
                    <Input
                        type="number"
                        bind:value={pbForm.timerConfigLanePhotoEye_maxCarLenMS}
                        placeholder="700"
                    />
                    <span class="hint"
                        >Most time a car may take to pass the sensor.</span
                    >
                </label>
                <label>
                    Shortest Car (ms)
                    <Input
                        type="number"
                        bind:value={pbForm.timerConfigLanePhotoEye_minCarLenMS}
                        placeholder="300"
                    />
                    <span class="hint"
                        >Anything that passes faster is ignored.</span
                    >
                </label>
                <label>
                    Max Perfs
                    <Input
                        type="number"
                        bind:value={pbForm.timerConfigLanePhotoEye_maxPerfCount}
                        placeholder="1"
                    />
                    <span class="hint"
                        >Times the sensor may clear and block again while one
                        car passes.</span
                    >
                </label>
            {:else if pbForm.sensorLogic == Timer.SensorLogic.OpposedStarterReeds}
                <label>
                    Lane 1 With Paddles Up
                    <Input
                        type="select"
                        bind:value={
                            pbForm.timerConfigOpposedStarter_paddlesUp_0_pinState
                        }
                    >
                        <option value={Timer.PinState.BLOCKED}>Blocked</option>
                        <option value={Timer.PinState.CLEAR}>Clear</option>
                    </Input>
                </label>
                <label>
                    Lane 2 With Paddles Up
                    <Input
                        type="select"
                        disabled
                        bind:value={
                            pbForm.timerConfigOpposedStarter_paddlesUp_1_pinState
                        }
                    >
                        <option value={Timer.PinState.BLOCKED}>Blocked</option>
                        <option value={Timer.PinState.CLEAR}>Clear</option>
                    </Input>
                    <span class="hint">Always the opposite of lane 1.</span>
                </label>
                <label>
                    Max Transition (ms)
                    <Input
                        type="number"
                        bind:value={
                            pbForm.timerConfigOpposedStarter_maxTransitionMS
                        }
                        placeholder="50"
                    />
                </label>
            {:else if pbForm.sensorLogic == Timer.SensorLogic.RampPhotoEyes}
                <label>
                    Lane 1 With Paddles Down
                    <Input
                        type="select"
                        bind:value={
                            pbForm.timerConfigLanePhotoEye_paddlesDropped_pinState
                        }
                    >
                        <option value={Timer.PinState.BLOCKED}>Blocked</option>
                        <option value={Timer.PinState.CLEAR}>Clear</option>
                    </Input>
                </label>
            {/if}
        </div>

        <div class="mt-4">
            <TimerSelection
                isProtobuf="true"
                onTimerSelected={handleTimerSelection}
                activeTimerKey={pbForm.timerMqttClientId}
            />
        </div>

        <div class="form-submit mt-3">
            <SpinnerButton
                disabled={submitDisabled}
                onClick={handleSubmit}
                spinning={submitSpinning}
            >
                {mode}
            </SpinnerButton>
        </div>
    </form>
</FormCard>

<style>
    .fields {
        display: grid;
        gap: 1rem;
        grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    }
    .fields.sensor {
        grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    }
    .fields .wide {
        grid-column: 1 / -1;
    }
    .fields label {
        margin: 0;
    }
    .fields :global(select) {
        margin: 0.25rem 0 0;
    }
    .hint {
        color: #6c757d;
        display: block;
        font-size: 0.875em;
        margin-top: 0.25rem;
    }
</style>

<script>
    import log from "loglevel";

    import SpinnerButton from "#src/SpinnerButton.svelte";
    import { axios, raceConfig, pushMessage } from "#src/stores.js";
    import { push, pop, replace } from "svelte-spa-router";
    import { onMount } from "svelte";
    import { db } from "#src/eventDb.js";
    import {
        participantValid,
        participantFocusCompletion,
    } from "#src/utils.js";
    import { faQuestionCircle } from "@fortawesome/free-solid-svg-icons/faQuestionCircle";
    import WalkupLinkEditor from "#src/WalkupLinkEditor.svelte";
    import QRCode from "qrcode";

    import Icon from "fa-svelte";
    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

    export let params = {};
    var showPhoneticInfo = false;
    var mounted = false;
    var mode = "Add";
    var submitDisabled = true;
    var submitSpinning = false;
    var deleteSpinning = false;
    var speakSpinning = false;
    let walkupLinkValid = true;

    let delegateSpinning = false;
    let delegateQrSvg = "";
    let delegateLink = "";
    let delegateExpiresAt = 0;
    let maintainerHashes = [];
    let revokeSpinningHash = "";

    onMount(async () => {
        log.debug("mounted focus: ", params);

        mode = params.number ? "Update" : "Add";
        document.getElementById("carNumber").focus();
        mounted = true;
        await refreshDataFromDb();
        if (mode === "Update") {
            await refreshMaintainers();
        }
        syncAddButton();
    });

    async function delegateWalkup() {
        delegateSpinning = true;
        try {
            const response = await $axios.post(
                $raceConfig.baseUrl + "/createDriverDelegation",
                {
                    orgId: $raceConfig.orgId,
                    orgIz: $raceConfig.orgIz,
                    number: driverForm.carNumber,
                }
            );
            const { token, expiresAt } = response.data;
            delegateExpiresAt = expiresAt;
            delegateLink = `${window.location.origin}/#/driverDelegate/${$raceConfig.orgIz}/${$raceConfig.orgId}/${token}`;
            delegateQrSvg = await QRCode.toString(delegateLink, {
                type: "svg",
            });
        } catch (err) {
            log.debug("delegateWalkup failed: " + err);
            pushMessage({
                text: "Unable to create delegation link.",
                type: "error",
            });
        } finally {
            delegateSpinning = false;
        }
    }

    async function refreshMaintainers() {
        const ptcpFromDexie = await db.Participant.get(
            params.number.toString()
        );
        maintainerHashes = ptcpFromDexie
            ? ptcpFromDexie.maintainerHashes || []
            : [];
    }

    async function revokeMaintainer(hash) {
        revokeSpinningHash = hash;
        try {
            await $axios.post($raceConfig.baseUrl + "/revokeDriverMaintainer", {
                orgId: $raceConfig.orgId,
                orgIz: $raceConfig.orgIz,
                number: driverForm.carNumber,
                hash,
            });
            pushMessage({ text: "Maintainer revoked.", type: "success" });
            await refreshMaintainers();
        } catch (err) {
            log.debug("revokeMaintainer failed: " + err);
            pushMessage({
                text: "Unable to revoke maintainer.",
                type: "error",
            });
        } finally {
            revokeSpinningHash = "";
        }
    }

    async function refreshDataFromDb(trigger) {
        if (!params.number) return;

        log.debug("driverAdd: refreshDataFromDb data:", trigger);

        const ptcpFromDexie = await db.Participant.get(
            params.number.toString()
        );

        log.debug("driverAdd: refreshDataFromDb gave:", ptcpFromDexie);

        updateBoundVars(ptcpFromDexie);
    }
    const updateBoundVars = async (ptcpFromDexie) => {
        Object.assign(driverForm, ptcpFromDexie);
        log.debug("driverAdd: updateBoundVars gave:", driverForm);
        driverForm.carNumber = ptcpFromDexie.number;
        driverForm.driverName = ptcpFromDexie.name;
        driverForm.carSponsor = ptcpFromDexie.spon;
        driverForm.carNotes = ptcpFromDexie.notes;
        driverForm.sampa = ptcpFromDexie.sampa;
        driverForm.walkupLink = ptcpFromDexie.wLink;
    };
    async function handleSubmit() {
        log.debug(`handleSubmit: ${mode}` + JSON.stringify(driverForm));

        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            number: driverForm.carNumber,
            name: driverForm.driverName,
            spon: driverForm.carSponsor,
            notes: driverForm.carNotes,
            pName: driverForm.pName,
            pType: driverForm.pType ? driverForm.pType : undefined,
            wLink: driverForm.walkupLink,
        };

        const newPtcp = driverForm.carNumber;
        const url = $raceConfig.baseUrl + "/addParticipant";
        submitSpinning = true;
        try {
            const response = await $axios.post(url, req);
            pushMessage({
                text: `Driver [${newPtcp}] Added.`,
                type: "success",
            });
            pop();
        } catch (error) {
            submitSpinning = false;
            pushMessage({
                text: "driverAdd failed: " + error,
                type: "error",
            });
            //log.debug("driverAdd failed: " + err)
        }
    }

    async function deleteParticipant() {
        const number = driverForm.carNumber;
        if (!window.confirm(`Delete driver [${number}]?`)) return;

        deleteSpinning = true;
        try {
            const response = await $axios.post(
                $raceConfig.baseUrl + "/deleteParticipant",
                {
                    orgId: $raceConfig.orgId,
                    orgIz: $raceConfig.orgIz,
                    number,
                }
            );
            if (response.data.status !== "ok") {
                throw new Error(response.data.error || "Delete failed");
            }
            pushMessage({
                text: `Driver [${number}] Deleted.`,
                type: "success",
            });
            pop();
        } catch (error) {
            deleteSpinning = false;
            pushMessage({
                text: "driver delete failed: " + error,
                type: "error",
            });
        }
    }

    const driverForm = { pType: undefined };

    const changeFocus = (carNumber, textboxIdentifier) => {
        if (textboxIdentifier == "A") {
            if (participantFocusCompletion(carNumber)) {
                document.getElementById("driverName").focus();
            }
        }
        syncAddButton();
    };

    const syncAddButton = () => {
        if (!mounted) {
            return;
        }
        if (driverForm.carNumber && driverForm.driverName) {
            if (
                participantValid(driverForm.carNumber) &&
                driverForm.driverName.toString() != ""
            ) {
                submitDisabled = false;
                log.debug("sync add button SYNC");
            } else {
                submitDisabled = true;
                log.debug("sync add button FAIL");
            }
        } else {
            submitDisabled = true;
            log.debug("sync add button FAIL");
        }
    };
    function getLocalSSML() {
        var mockUpDriverObject = {
            number: Number(driverForm.carNumber),
            name: driverForm.driverName,
            pName: driverForm.pName,
            pType: driverForm.pType,
            PK: ":PTCP",
        };
        const entityFactory = new EntityFactory({});
        var ptcpEntity = entityFactory.build(mockUpDriverObject);
        return ptcpEntity.ssmlName;
    }
    async function requestSpeech() {
        speakSpinning = true;

        const ssml = `<speak>Driver name is ${getLocalSSML()}</speak>`;
        log.debug("requesting speech");
        log.debug(`handleSubmit: ${mode}` + JSON.stringify(driverForm));

        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            ssml: ssml,
        };

        const newPtcp = driverForm.carNumber;
        const url = $raceConfig.baseUrl + "/requestTts";
        try {
            const response = await $axios.post(url, req);
            log.debug("speech: ", response);
            pushMessage({
                text: `Speech Processed.`,
                type: "success",
            });
            const audio = new Audio(`/${response.data.speechMp3}`);
            audio.onended = function () {
                speakSpinning = false;
            };
            audio.play();
        } catch (error) {
            pushMessage({
                text: "speak failed: " + error,
                type: "error",
            });
            //log.debug("driverAdd failed: " + err)
        } finally {
        }
    }
</script>

<h3>{mode} Driver</h3>

<form>
    <label>
        Car Number:
        <input
            id="carNumber"
            type="text"
            pattern="\d*"
            inputmode="numeric"
            bind:value={driverForm.carNumber}
            placeholder="Car Number"
            disabled={mode === "Update"}
            on:keyup={() => {
                changeFocus(driverForm.carNumber, "A");
            }}
        />
    </label>
    <label>
        Driver Name:
        <input
            id="driverName"
            type="text"
            bind:value={driverForm.driverName}
            placeholder="Driver Name"
            on:keyup={() => {
                changeFocus(null, "B");
            }}
        />
    </label>
    <label>
        Car Sponsor:
        <input
            id="carSponsor"
            type="text"
            bind:value={driverForm.carSponsor}
            placeholder="Car Sponsor"
        />
    </label>
    <label>
        Notes:
        <textarea
            id="carNotes"
            bind:value={driverForm.carNotes}
            placeholder="Driver Notes"></textarea>
    </label>
    <label>
        Phonetic Name Type:
        <select bind:value={driverForm.pType}>
            <option value="">None</option>
            <option>X-SAMPA</option>
            <option>English</option>
        </select>
    </label>
    {#if driverForm.pType}
        <label>
            Phonetic Name
            <span on:click={() => (showPhoneticInfo = true)}>
                <Icon icon={faQuestionCircle} />
            </span>
            :
            <input
                type="text"
                bind:value={driverForm.pName}
                placeholder={`Phonetic name (${driverForm.pType})`}
            />
        </label>
    {/if}
    {#if showPhoneticInfo && driverForm.pType == "X-SAMPA"}
        <p>
            The phonetic name field uses a plain-text version of the IPA
            (International Phonetic Alphabet) called X-SAMPA. For an english to
            X-SAMPA chart click
            <a
                target="_blank"
                href="https://docs.aws.amazon.com/polly/latest/dg/ph-table-english-uk.html"
            >
                here
            </a>
            .
        </p>
    {/if}
    <WalkupLinkEditor
        bind:saveValue={driverForm.walkupLink}
        onValidityChange={(detail) => (walkupLinkValid = detail.valid)}
    />
    <div class="form-actions">
        <SpinnerButton onClick={requestSpeech} spinning={speakSpinning}>
            Speak
        </SpinnerButton>
        <SpinnerButton
            disabled={submitDisabled || !walkupLinkValid}
            onClick={handleSubmit}
            spinning={submitSpinning}
        >
            {mode}
        </SpinnerButton>
        {#if mode === "Update"}
            <SpinnerButton
                btnClass="btn-danger"
                onClick={deleteParticipant}
                spinning={deleteSpinning}
            >
                Delete
            </SpinnerButton>
        {/if}
    </div>
    {#if mode === "Update"}
        <br />
        <br />
        <h4>Delegate Walkup Maintenance</h4>
        <SpinnerButton onClick={delegateWalkup} spinning={delegateSpinning}>
            Generate QR Code
        </SpinnerButton>
        {#if delegateLink}
            <p>
                Valid until {new Date(delegateExpiresAt).toLocaleTimeString()}.
                <br />
                <a href={delegateLink}>{delegateLink}</a>
            </p>
            <div class="delegateQr">
                {@html delegateQrSvg}
            </div>
        {/if}
        <p>{maintainerHashes.length} active maintainer(s)</p>
        {#each maintainerHashes as hash}
            <div>
                {hash}
                <SpinnerButton
                    spinning={revokeSpinningHash === hash}
                    onClick={() => revokeMaintainer(hash)}
                >
                    Revoke
                </SpinnerButton>
            </div>
        {/each}
    {/if}
</form>

<style>
    .form-actions {
        display: block;
        margin-top: 0.5rem;
    }
    .delegateQr {
        width: 200px;
        max-width: 100%;
    }
    .delegateQr :global(svg) {
        display: block;
        width: 100%;
        height: auto;
    }
</style>

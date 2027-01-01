<script>
    import log from "loglevel";

    import {
        Button,
        Modal,
        ModalBody,
        ModalFooter,
        ModalHeader,
    } from "#src/ui/index.js";

    import { theme, driverMap } from "#src/stores.js";
    import {
        axios,
        raceConfig,
        pushMessage,
        nextOnBlockKey,
    } from "#src/stores.js";

    import { onMount } from "svelte";
    import { push, replace } from "svelte-spa-router";
    import { location } from "#src/routes/routerStores.js";
    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";
    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

    import { db } from "#src/eventDb.js";

    export let dbName;
    export let dbKey;
    let modalDeleteTgtName = "none";
    let modalType = "deleteConfirmation";
    export let timerLink;
    export let bracketLink;
    export let cn;
    let deleteReason = "";
    let noteReason = true;
    $: isResultDelete = ["A-Phase", "B-Phase"].includes(modalDeleteTgtName);
    $: allowsDeleteReason = isResultDelete || modalDeleteTgtName === "Pending";

    const canUseManualTimer = createPermissionStore(
        RoutePermission.MANUAL_FINISH_TIME
    );
    const canAnnounce = createPermissionStore(
        RoutePermission.CAN_INITIATE_ANNOUNCEMENT
    );
    const canDeleteBlocks = createPermissionStore(
        RoutePermission.CAN_DELETE_BLOCKS
    );
    const canDeleteStanding = createPermissionStore(
        RoutePermission.CAN_DELETE_STANDING
    );

    const canAddNote = createPermissionStore(RoutePermission.CAN_ADD_NOTE);

    const mediaLink = `/spMediaList/${dbName}/${dbKey}`;
    const elapsedLink = `/RpElapsed/${dbKey}`;
    let modalOpen = false;
    const modalToggle = () => (modalOpen = !modalOpen);
    function deleteConfimed() {
        modalToggle();
        doDelete(dbName, dbKey, modalDeleteTgtName, {
            reason: deleteReason.trim(),
            noteReason: isResultDelete && noteReason,
        });
    }
    onMount(async () => {
        log.debug("timerLink: ", timerLink);
        log.debug("bracketLink: ", bracketLink);
    });
    /* Toggle between adding and removing the "responsive" class to the navbar when the user clicks on the icon */
    const myFunction = () => {
        log.debug("myFunction");
    };

    async function maybeDelete() {
        log.debug("toolbar maybeDelete key", dbName, dbKey);
        const tgt = await db[dbName].get(dbKey);
        log.debug("toolbar maybeDelete tgt", tgt);
        modalType = "deleteConfirmation";
        deleteReason = "";
        noteReason = true;
        if (dbName === "RacePhase") {
            modalDeleteTgtName = "Blocks";

            if ($nextOnBlockKey !== dbKey) {
                modalType = "cannotDeletePhase";
            }
        } else if (dbName === "RaceStanding" && tgt.ph2) {
            modalDeleteTgtName = "B-Phase";
        } else if (dbName === "RaceStanding" && tgt.ph1) {
            modalDeleteTgtName = "A-Phase";
        } else if (dbName === "RaceStanding") {
            modalDeleteTgtName = "Pending";
        }
        //tgtName = `${tgtName}X`
        if (modalDeleteTgtName) {
            modalOpen = true;
        }
    }

    async function doDelete(dbName, dbKey, tgtName, { reason, noteReason }) {
        log.debug(`doDelete: ${dbName} ${dbKey}`);

        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            SK: dbKey,
            tgtName: tgtName,
            reason: reason,
            noteReason: noteReason,
        };

        const endpoint =
            dbName === "RacePhase" ? "/deleteRacePhase" : "/deleteRaceStanding";

        try {
            const response = await $axios.post(
                $raceConfig.baseUrl + endpoint,
                req
            );
            if (response.data.status === "error") {
                pushMessage({
                    text: response.data.error,
                    type: response.data.status,
                });
            } else {
                pushMessage({
                    text: `[${dbName}] Deleted.`,
                    type: "success",
                });
            }
        } catch (e) {
            log.debug("caught err:", e);
            /*
            our axios looks to be doing this...
            pushMessage( {
                text: e,
                type: "error",
            });
            */
        }
    }

    async function callCars() {
        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            cn: cn,
            SK: dbKey,
            tags: [{ called: true }, { called: true }],
        };

        const endpoint = "/RaceStanding/addTag";

        try {
            const response = await $axios.post(
                $raceConfig.baseUrl + endpoint,
                req
            );
            if (response.data.status === "error") {
                pushMessage({
                    text: response.data.error,
                    type: response.data.status,
                });
            } else {
                pushMessage({
                    text: `Cars called.`,
                    type: "success",
                });
            }
        } catch (e) {
            pushMessage({
                text: e,
                type: "error",
            });
        }
    }

    async function gotoListMedia() {
        push(mediaLink);
    }
    async function gotoElapsed() {
        push(elapsedLink);
    }
    const gotoTimer = () => {
        log.debug("routing to:", timerLink);
        push(timerLink);
    };
    const gotoBracket = () => {
        log.debug("routing to bracket:", bracketLink);
        push(bracketLink);
    };
    function gotoHistory() {
        log.debug("routing to history:");
        var pkSuffix = "";
        if (dbName === "RacePhase") {
            pkSuffix = "RP";
        }
        if (dbName === "RaceStanding") {
            pkSuffix = "RS";
        }
        const PK = `${$raceConfig.orgId}:${pkSuffix}`;
        push(`/historyList/${PK}/${dbKey}`);
    }
    function gotoNotes() {
        const targetType = dbName === "RacePhase" ? "RP" : "RS";
        push(`/raceNotes/${targetType}/${dbKey}`);
    }
    function isDeleteAllowed() {
        if (dbName === "RacePhase") {
            return $canDeleteBlocks;
        }
        if (dbName === "RaceStanding") {
            return $canDeleteStanding;
        }
        return false;
    }
</script>

<style>
    /* Place the navbar at the bottom of the page, and make it stick */

    .navbar {
        background-color: #333;
        overflow: hidden;
        width: 100%;
        justify-content: space-evenly;
        padding: 1px;
    }

    /* Style the links inside the navigation bar */
    .navbarItem {
        float: left;
        display: block;
        color: #f2f2f2;
        text-align: center;
        padding: 3.5px 4px;
        text-decoration: none;
        font-size: 20px;
        font-weight: bold;
        flex: 1;
        border: 3px solid black;
    }
</style>

<div style="color:black">
    <Modal isOpen={modalOpen} toggle={modalToggle}>
        {#if modalType === "deleteConfirmation"}
            <ModalHeader toggle={modalToggle}>Confirm delete?</ModalHeader>
            <ModalBody>
                Proceed with [{modalDeleteTgtName}] delete?
                {#if allowsDeleteReason}
                    <br />
                    <label for="deleteReason">Reason for delete</label>
                    <input
                        id="deleteReason"
                        class="form-control"
                        type="text"
                        bind:value={deleteReason}
                        placeholder="Reason for delete"
                    />
                {/if}
                {#if isResultDelete}
                    <label>
                        <input type="checkbox" bind:checked={noteReason} />
                        Save this reason as a public note
                    </label>
                {/if}
            </ModalBody>
            <ModalFooter>
                <Button color="primary" on:click={deleteConfimed}>
                    Delete
                </Button>
                <Button color="secondary" on:click={modalToggle}>Cancel</Button>
            </ModalFooter>
        {:else if modalType === "cannotDeletePhase"}
            <ModalHeader toggle={modalToggle}>Cannot Delete</ModalHeader>
            <ModalBody>
                You cannot delete from the Phases screen. To unlink this phase
                from its associated heat, press delete from the corresponding
                item on the Races screen.
            </ModalBody>
            <ModalFooter>
                <Button color="secondary" on:click={modalToggle}>Close</Button>
            </ModalFooter>
        {/if}
    </Modal>
</div>
<div class="navbar" id="myNavbar">
    {#if timerLink && $canUseManualTimer}
        <span
            class="navbarItem"
            style="background-color: {$theme}"
            on:click={() => gotoTimer()}
        >
            Timer
        </span>
    {/if}
    <span
        class="navbarItem"
        style="background-color: {$theme}"
        on:click={gotoHistory}
    >
        History
    </span>

    {#if $canAddNote}
        <span
            class="navbarItem"
            style="background-color: {$theme}"
            on:click={gotoNotes}
        >
            Notes
        </span>
    {/if}

    {#if bracketLink}
        <span
            class="navbarItem"
            style="background-color: {$theme}"
            on:click={() => gotoBracket()}
        >
            Bracket
        </span>
    {/if}

    {#if isDeleteAllowed()}
        <span
            class="navbarItem"
            style="background-color: {dbName === 'RacePhase' &&
            $nextOnBlockKey !== dbKey
                ? '#6c757d'
                : $theme}"
            on:click|preventDefault={maybeDelete}
        >
            Delete
        </span>
    {/if}
    {#if dbName === "RacePhase"}
        <span
            class="navbarItem"
            style="background-color: {$theme}"
            on:click|preventDefault={gotoListMedia}
        >
            Video
        </span>
    {/if}
    {#if dbName === "RacePhase"}
        <span
            class="navbarItem"
            style="background-color: {$theme}"
            on:click|preventDefault={gotoElapsed}
        >
            Elapsed
        </span>
    {/if}
    {#if $location.includes("RsList/Pending") && $canAnnounce}
        <span
            class="navbarItem"
            style="background-color: {$theme}"
            on:click|preventDefault={callCars}
        >
            Call To Race
        </span>
    {/if}
</div>

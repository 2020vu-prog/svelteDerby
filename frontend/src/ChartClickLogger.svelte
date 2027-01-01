<script>
    import log from "loglevel";

    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";

    import { CHART_INFO_FIELDS } from "#src/chart/chartInfo.js";
    import {
        chartClickLoggerId,
        chartClickLoggerShow,
        theme,
    } from "#src/stores.js";
    const canConfigureTimer = createPermissionStore(
        RoutePermission.CAN_TIMER_CONFIG
    );
    export let onCopyJson = () => {};
    const toggleEdit = async () => {
        log.debug("toggle:", editMode);
    };
    function toggleShow() {
        $chartClickLoggerShow = !$chartClickLoggerShow;
        if (!$chartClickLoggerShow) {
            $chartClickLoggerId = "";
        }
    }
    function copyJson() {
        onCopyJson();
    }
</script>

<style>
    .fab {
        width: 1.5em;
        height: 1.5em;
        border-radius: 50%;
        box-shadow: 0 6px 10px 0 #666;
        transition: all 0.1s ease-in-out;

        font-size: 6vh;
        color: white;
        text-align: center;
        line-height: 1.5em;

        position: fixed;
        right: 25px;
        bottom: 80px;

        z-index: 99;
    }

    .fab:hover {
        box-shadow: 0 6px 14px 0 #666;
        transform: scale(1.05);
    }
</style>

<!-- @format -->
{#if $chartClickLoggerShow}
    <span style="position: absolute; z-index: 9; top:100px;left:0px;">
        <input
            id="cclInput"
            type="string"
            maxLength="9"
            size="9"
            list="cclInfoFields"
            bind:value={$chartClickLoggerId}
        />
        <datalist id="cclInfoFields">
            {#each CHART_INFO_FIELDS as field}
                <option value={field}></option>
            {/each}
        </datalist>
        <p></p>
        <button on:click={copyJson}>Copy Json</button>
    </span>
{/if}
{#if $canConfigureTimer}
    <div class="fab" style="background-color: {$theme};" on:click={toggleShow}>
        {#if $chartClickLoggerShow}X{:else}E{/if}
    </div>
{/if}

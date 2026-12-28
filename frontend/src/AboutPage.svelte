<script>
    import log from "loglevel";

    import {
        theme,
        showBottomNav,
        developerMode,
        developerLogging,
        enableFractionalMs,
        pushMessage,
    } from "#src/stores.js";
    $: {
        document.documentElement.style.setProperty(
            `--themeFromJS`,
            `${$theme}`
        );
    }

    import {
        buildVersion,
        buildDate,
        buildGitBranch,
        buildGitHash,
        buildGitDirty,
        formatBuildEpoch,
    } from "#src/utils.js";

    import { onMount } from "svelte";
    import {
        getCacheKey,
        setCacheKey,
        axios,
        raceConfig,
    } from "#src/stores.js";
    import BottomNav from "#src/BottomNav.svelte";

    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";

    let mounted = false;
    const canUseManualTimer = createPermissionStore(
        RoutePermission.MANUAL_FINISH_TIME
    );

    var derbyMainVersionInfo = {};
    const formatGitInfo = (branch, hash, dirty) =>
        [branch, hash, dirty === "dirty" ? dirty : ""]
            .filter((part) => part)
            .join(" / ");
    const gitDirty = buildGitDirty();
    const gitInfo = formatGitInfo(buildGitBranch(), buildGitHash(), gitDirty);
    const getGitBreadcrumb = (breadcrumb) => {
        if (!breadcrumb) {
            return {};
        }
        try {
            return JSON.parse(breadcrumb);
        } catch (err) {
            return {};
        }
    };
    $: backendGitBreadcrumb = getGitBreadcrumb(
        derbyMainVersionInfo.gitBreadcrumb
    );

    const refreshDerbyMainVersionInfo = async () => {
        try {
            const cacheKey = getCacheKey();
            const response = await $axios.get(
                `${$raceConfig.baseUrl}/getDerbyMainVersion`,
                { params: { cache: cacheKey } }
            );
            derbyMainVersionInfo = response.data || {};
        } catch (err) {
            log.warn("refreshDerbyMainVersionInfo failed:", err);
            derbyMainVersionInfo = {};
        }
    };

    onMount(async () => {
        log.warn("mounting");

        mounted = true;
        refreshDerbyMainVersionInfo();
    });

    var devClickCount = 0;
    function devClick() {
        if ($developerMode && devClickCount < 8) {
            pushMessage({
                text: `You are already a developer.`,
                type: "success",
            });
            return;
        }
        if (devClickCount++ > 8) {
            log.warn("devmodeA");
            $developerMode = true;
            pushMessage({
                text: `Developer Mode Enabled.`,
                type: "success",
            });
        }
    }
</script>

<style>
    :root {
        --themeFromJS: "black";
    }

    /* https://stackoverflow.com/questions/3779534/how-do-i-disable-text-selection-with-css-or-javascript */
    .noselect {
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        -khtml-user-select: none;
        -moz-user-select: none;
        -ms-user-select: none;
        user-select: none;
    }

    div.singularSettingDiv {
        display: inline;
    }

    h4 {
        display: inline;
    }

    hr {
        border: 1px solid var(--themeFromJS);
    }

    input[type="checkbox"] {
        transform: scale(2);
        float: right;
        margin-right: 10px;
    }
</style>

<div class="settings">
    <h1>About</h1>
    <hr />

    <br />
    <h2>Version Info</h2>
    <hr />

    <div class="singularSettingDiv">
        <h4>Frontend</h4>
        <h6>
            <span class="noselect" on:click={devClick}>
                Build Version: {buildVersion()}<br />
                Build Date: {buildDate()}<br />
                Git: {gitInfo}
            </span>
        </h6>
    </div>
    <hr />

    <div class="singularSettingDiv">
        <h4>Backend DerbyMain</h4>
        <h6>
            Version: {derbyMainVersionInfo.version || "unknown"}<br />
            Build Date: {formatBuildEpoch(
                backendGitBreadcrumb.buildTime,
                "unknown"
            )}<br />
            Git: {formatGitInfo(
                backendGitBreadcrumb.branch,
                backendGitBreadcrumb.hash,
                backendGitBreadcrumb.dirty
            ) || "unknown"}
        </h6>
    </div>
    <hr />

    <br />
    {#if $developerMode}
        <h2>Developer Info</h2>
        <hr />
        <div class="singularSettingDiv">
            <h4>Developer Mode</h4>
            <input
                type="checkbox"
                checked={$developerMode}
                on:change={(e) => {
                    $developerMode = e.target.checked;
                    if (!$developerMode) devClickCount = 0;
                }}
            />
            <h6>
                Turn off developer mode. Re-enable by tapping the Version Info
                build details above several times.
            </h6>
        </div>
        <hr />
        <div class="singularSettingDiv">
            <h4>Developer Logs</h4>
            <input type="checkbox" bind:checked={$developerLogging} />
            <h6>
                This toggles whether the developer logs are emitted on
                <strong>all screens</strong>.
            </h6>
        </div>
        {#if $canUseManualTimer}
            <hr />
            <div class="singularSettingDiv">
                <h4>Allow Fractional MS timing</h4>
                <input type="checkbox" bind:checked={$enableFractionalMs} />
                <h6>
                    This enables partial MS entry on manual timer. <strong
                        >NOT recommended</strong
                    >.
                </h6>
            </div>
        {/if}
    {/if}

    <BottomNav />
</div>

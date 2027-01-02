<script>
    import log from "loglevel";

    import { push } from "svelte-spa-router";
    import { faVideo } from "@fortawesome/free-solid-svg-icons/faVideo";
    import { faVolumeUp } from "@fortawesome/free-solid-svg-icons/faVolumeUp";
    import Icon from "fa-svelte";

    import { Card } from "#src/ui/index.js";
    import {
        dateChangeLabel,
        hhmmssFmt,
        extractS3VideoMeta,
    } from "#src/utils.js";
    import { onMount } from "svelte";
    import {
        axios,
        raceConfig,
        mediaFileType,
        mediaFilter,
        videoHref,
    } from "#src/stores.js";
    import { db } from "#src/eventDb.js";
    import Annotate from "#src/Annotate.svelte";
    import CarFilter from "#src/CarFilter.svelte";

    export let params = {};
    var loadingMedia = true;
    var rpFromDexie;
    var mediaList = [];
    var selectedAudio;
    var linkFrom = "";
    const SKIP_PREFIX = "_SKIP_";
    const ALL_PREFIX = "_ALL_";

    onMount(async () => {
        // neuter chrome long press default
        window.oncontextmenu = function () {
            return false;
        };

        if (params.dbName === "RacePhase") {
            rpFromDexie = await db.RacePhase.get(params.dbKey);
            log.debug("rpFromDexie:", rpFromDexie);

            mediaList = await listAndSortMedia(getMediaPrefix(rpFromDexie));
        } else if (params.dbName === "*") {
            linkFrom = ALL_PREFIX;
            mediaList = await listAndSortMedia([ALL_PREFIX]); // get all!
        }
        loadingMedia = false;
    });
    function getMediaPrefix(racePhase) {
        const rc = [];
        if (racePhase && racePhase.phr && racePhase.phr.length) {
            rc.push(`${$raceConfig.orgId}/RP-${racePhase.SK.toString()}`);
            //const prefixSeed = Math.min(...racePhase.phr);
            const psList = [...racePhase.phr];
            psList.sort(function (a, b) {
                return a - b;
            });
            psList
                .filter((ps) => ps > 0)
                .filter((ps) => ps > 10000000)
                .forEach((prefixSeed) => {
                    rc.push(
                        `${$raceConfig.orgId}/MQTT-${prefixSeed.toString()}`
                    );
                });
        }
        if (rc.length == 0) {
            rc.push(SKIP_PREFIX);
        }
        return rc;
    }
    async function listAndSortMedia(prefixSeedList) {
        const listM = [];
        for (var i = 0; i < prefixSeedList.length; i++) {
            listM.push(...(await listMedia(prefixSeedList[i], i)));
        }

        // Sort on the same effective time the list displays
        // (a video's embedded tgtTimeMs when present, else LastModified)
        // -- sorting on LastModified alone put videos out of order
        // relative to what their own displayed timestamp shows, since a
        // video's tgtTimeMs (actual finish time) and its LastModified
        // (whenever the file finished uploading/encoding) can drift
        // apart by an uneven amount per clip.
        listM.sort(function (a, b) {
            return getEffectiveTimeMs(b) - getEffectiveTimeMs(a);
        });
        return listM;
    }
    function getEffectiveTimeMs(mediaItem) {
        const meta = extractS3VideoMeta(mediaItem.Key);
        if (meta && meta.tgtTimeMs) {
            return meta.tgtTimeMs;
        }
        return Date.parse(mediaItem.LastModified);
    }
    async function listMedia(prefixSeed, i) {
        if (!prefixSeed) {
            return [];
        }
        if (prefixSeed === SKIP_PREFIX) {
            return [];
        }
        if (prefixSeed === ALL_PREFIX) {
            prefixSeed = $raceConfig.orgId;
        }
        //log.debug(`listMedia: ${dbName} ${dbKey}`);
        log.debug(`listMedia: `);

        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            prefix: prefixSeed,
            iSrc: i,
        };

        try {
            log.debug("listmedia about to", req);
            const endpoint = "/listMediaPrefix";
            const response = await $axios.get($raceConfig.baseUrl + endpoint, {
                params: req,
            });
            log.debug("media:", response);
            log.debug("media:", response.data.length);
            return response.data;
        } catch (err) {
            log.debug("listmedia failed", err);
        }
        return [];
    }
    function showMedia(key) {
        if (isAudio(key)) {
            selectedAudio = selectedAudio === key ? null : key;
            return;
        }
        $videoHref = getMediaHref(key);
        push("/mediaDemo");
    }
    function isAudio(key) {
        return key.endsWith(".mp3");
    }
    function getMediaHref(key) {
        return `/${key}`;
    }
    function getDisplayName(key) {
        const meta = extractS3VideoMeta(key);
        if (meta && (meta.perspective || meta.timerName)) {
            return `${meta.timerName} ${meta.perspective}`.trim();
        }
        if (/\/msg\/\d+\.mp3$/.test(key)) {
            return "Announcement"; // saved as msg/<time>.mp3
        }

        if (linkFrom == ALL_PREFIX) {
            //This is the list all media screen. Show a slightly more detailed path.
            return key.replace("media/" + $raceConfig.orgId + "/", "");
        } else {
            return key.replace(/.*-/, "");
        }
    }
    function getMediaItems(mediaList, mediaFileType, mediaFilter) {
        return mediaList.filter((item) =>
            shouldDisplayMediaItem(item, mediaFileType, mediaFilter)
        );
    }
    function shouldDisplayMediaItem(item, mediaFileType, mediaFilter) {
        const lcKey = item.Key.toLowerCase();
        if (mediaFileType) {
            const lcType = mediaFileType.toString().toLowerCase();
            if (!lcKey.endsWith(lcType) && !lcKey.endsWith("mp3")) {
                return false;
            }
        }
        const filter = mediaFilter.trim().toLowerCase();
        return (
            !filter ||
            lcKey.includes(filter) ||
            getDisplayName(item.Key).toLowerCase().includes(filter)
        );
    }
    $: shownMedia = getMediaItems(mediaList, $mediaFileType, $mediaFilter).map(
        (item) => ({
            key: item.Key,
            at: getEffectiveTimeMs(item),
            name: getDisplayName(item.Key),
        })
    );
</script>

<style>
    .filter-black {
        filter: saturate(100%) brightness(0%);
    }
    .media-row {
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
    .media-row:focus-visible {
        outline: 2px solid var(--bs-info);
    }
    .media-icon {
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
    .media-name {
        flex: 1;
        min-width: 0;
        overflow-wrap: anywhere;
    }
    audio {
        display: block;
        padding: 0 0.75rem 0.75rem;
        width: 100%;
    }
</style>

<h4>
    Media List
    <CarFilter filterStore={mediaFilter} defaultAlphanumeric />
</h4>
{#if loadingMedia}
    <div class="text-center mt-5" role="status">
        <img
            width="85"
            height="85"
            src="data/circles.svg"
            alt=""
            class="filter-black"
        />
        <h5 class="mt-3">Loading Media</h5>
    </div>
{:else if mediaList.length === 0}
    <p>No media found.</p>
{:else if shownMedia.length === 0}
    <p>
        No media matches the filter{$mediaFileType
            ? ` or your preferred file format (${$mediaFileType})`
            : ""}.
    </p>
{:else}
    {#each shownMedia as { key, at, name }, i (key)}
        <Annotate
            text={dateChangeLabel(at, shownMedia[i - 1]?.at)}
            style="margin-top: 1rem"
        />
        <Card class="mt-2 border border-info">
            <button
                type="button"
                class="media-row"
                aria-expanded={isAudio(key) ? selectedAudio === key : undefined}
                on:click={() => showMedia(key)}
            >
                <span class="media-icon">
                    <Icon icon={isAudio(key) ? faVolumeUp : faVideo} />
                </span>
                <span class="media-name">{name}</span>
                <span class="text-muted">{hhmmssFmt(at)}</span>
            </button>
            {#if selectedAudio === key}
                <audio controls src={getMediaHref(key)}>
                    Your browser does not support the audio element.
                </audio>
            {/if}
        </Card>
    {/each}
{/if}

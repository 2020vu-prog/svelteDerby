<script>
    import log from "loglevel";

    import ChartHotSpot from "#src/ChartHotSpot.svelte";
    import ChartHeaderViewToggle from "#src/chart/ChartHeaderViewToggle.svelte";
    import { onMount } from "svelte";
    import { db } from "#src/eventDb.js";
    import axios from "axios";
    import ChartClickLogger from "#src/ChartClickLogger.svelte";
    import {
        chartClickLoggerId,
        chartClickLoggerShow,
        getChartCacheKey,
        spinnerPanelBusy,
    } from "#src/stores.js";
    import { parseHeatPos, sleep, getChartJson } from "#src/utils.js";

    export let params = {};
    const loggedImgPositions = {};
    var showChartClickLogger = false;
    var bmdFromDexie = {};
    var bracketImgSrc = "";
    onMount(async () => {
        $spinnerPanelBusy = true;
        await refreshDataFromDb();
        $spinnerPanelBusy = false;
    });
    const refreshDataFromDb = async (trigger) => {
        log.debug("refreshDataFromDb data:", trigger);

        bmdFromDexie = await db.BracketMetaData.get(params.chartId);
        log.debug("refreshDataFromDb gave:", bmdFromDexie);
        setWidthOverride(bmdFromDexie.imgPath);

        const chartCacheKey = getChartCacheKey();
        bracketImgSrc = `/data/brackets/${bmdFromDexie.imgPath}?cacheKey=${chartCacheKey}`;
        //await getChartImage(bmdFromDexie.imgPath);
        const chartjson = await getChartJson(bmdFromDexie);
        log.debug("refreshDataFromDb chartjson:", chartjson);
        if (chartjson) {
            brackets2 = chartjson;
            positionsReady = true;
            jumpWhenReady();
        } else {
            if (!$chartClickLoggerId) {
                //don't do anything when empty... enables panMove
                return;
            }
        }
    };
    var widthOverride = "";
    var imgStyle = "";
    const imgStyleBase = "position: relative; z-index: 1;";

    function setWidthOverride(imgPath) {
        log.debug("setWidthOverride :", imgPath);
        if (imgPath === "AASBD/Single/06single.png") {
        }
        if (imgPath === "AASBD/Single/32single.png") {
            widthOverride = "width: 3000px;";
        }
        //AASBD/Double/24double.png?cacheKey=1654559811FromDevEnvsh

        if (imgPath === "AASBD/Double/24double.png") {
            widthOverride = "width: 3000px;";
        }
        imgStyle = imgStyleBase + widthOverride;
    }

    log.debug("chartDetail params:", params);

    // placeholder.   brackets json is downloaded that will match chart image
    var brackets2 = {
        imgSize: { height: 1700, width: 2200 },
        imgPositions: {},
        seeds: [],
        progress: {},
    };

    let scale = 1;
    function logClickXY(x, y) {
        if (!$chartClickLoggerId) {
            //don't do anything when empty... enables panMove
            return;
        }
        // todo: this SUCKS... hardcoded header size?
        y = y - 130;
        const m = {
            //left: event.clientX,
            //top: event.clientY,
            left: x,
            top: y,
        };
        loggedImgPositions[$chartClickLoggerId] = m;
        brackets2.imgPositions[$chartClickLoggerId] = m;
        brackets2.imgPositions = brackets2.imgPositions; // force re-render?

        log.debug(
            `loggedImagePos: ${$chartClickLoggerId}: `,
            JSON.stringify(loggedImgPositions)
        );
        bumpPos();
    }
    // Clicking the chart image while editing records the position of the
    // selected heat slot. Does nothing unless the click logger is showing.
    function logClickPosition(event) {
        if (!$chartClickLoggerShow || !$chartClickLoggerId) {
            //don't do anything when empty... enables panMove
            return;
        }
        const [px, py] = iim(event);

        const x = event.pageX - thisChartImage.offsetLeft;
        const y = event.pageY - thisChartImage.offsetTop;
        log.debug("X Coordinate: " + x + " Y Coordinate: " + y);
        logClickXY(x, y);
        // imgSize();
    }
    var thisChartImage;
    function iim(e) {
        log.debug(
            `thisChartImage: pagex: ${event.pageX} pageY: ${event.pageY}`
        );
        log.debug("thisChartImage:", thisChartImage);

        const bounds = thisChartImage.getBoundingClientRect();
        var left = bounds.left;
        var top = bounds.top;
        var x = event.pageX - left;
        var y = event.pageY - top;
        var cw = thisChartImage.clientWidth;
        var ch = thisChartImage.clientHeight;
        var iw = thisChartImage.naturalWidth;
        var ih = thisChartImage.naturalHeight;
        var px = (x / cw) * iw;
        var py = (y / ch) * ih;
        log.debug(
            "click on " +
                thisChartImage.tagName +
                " at pixel (" +
                px +
                "," +
                py +
                ") mouse pos (" +
                x +
                "," +
                y +
                ") relative to boundingClientRect at (" +
                left +
                "," +
                top +
                ") client image size: " +
                cw +
                " x " +
                ch +
                " natural image size: " +
                iw +
                " x " +
                ih
        );

        return [px, py];
    }

    function bumpPlace() {
        var placeNumber = $chartClickLoggerId.replace(/^[a-zA-Z]*/, "");
        placeNumber = parseInt(placeNumber, 10);
        placeNumber++;

        $chartClickLoggerId = `Place${placeNumber}`;
    }
    const bumpPos = () => {
        if ($chartClickLoggerId.startsWith("Place")) {
            bumpPlace();
            return;
        }
        var [pos, letter] = parseHeatPos($chartClickLoggerId);
        pos = parseInt(pos, 10);
        if (letter === "A") {
            letter = "B";
        } else {
            letter = "A";
            pos++;
        }
        pos = pos.toString();
        if (pos.length == 1) {
            pos = `0${pos}`;
        }
        $chartClickLoggerId = `${pos}${letter}`;
    };
    function imgSize() {
        var myImg = document.querySelector("#bracketImage");
        var currWidth = myImg.clientWidth;
        var currHeight = myImg.clientHeight;
        log.debug(
            "Current width=" +
                currWidth +
                ", " +
                "Original height=" +
                currHeight
        );
        scale = 0.9 * scale;
        brackets2.imgPositions = brackets2.imgPositions; // force re-render?

        myImg.style.width = brackets2.imgSize.width * scale + "px";
        myImg.style.height = brackets2.imgSize.height * scale + "px";
    }
    const imgLoadComplete = () => {
        log.debug(`imgLoadComplete: `);
        imageSettled = true;
        jumpWhenReady();
    };

    const getUrlVars = () => {
        var vars = {};
        var parts = window.location.href.replace(
            /[?&]+([^=&]+)=([^&]*)/gi,
            function (m, key, value) {
                vars[key] = value;
            }
        );
        return vars;
    };

    function hotMoved(moved, posKey) {
        log.debug("hotMoved:" + moved + " posKey:" + posKey);
        log.debug("hotMoved top:" + moved.top);
        log.debug("hotMoved left:" + moved.left);
        brackets2.imgPositions[posKey].top = moved.top;
        brackets2.imgPositions[posKey].left = moved.left;
    }
    let positionsReady = false;
    let imageSettled = false;
    let jumped = false;
    let highlightedSpots = [];
    // The page is only tall and wide enough to center on a heat once the chart
    // image is in, so wait for both. Jump once: a second jump would undo any
    // scrolling the user has done since.
    async function jumpWhenReady() {
        if (jumped || !positionsReady || !imageSettled) return;
        jumped = true;
        const target = getUrlVars()["scrollTo"];
        if (!target) return;
        await sleep(500); // shouldn't need this, but, sigh.
        jumpToSpot(target);
    }
    // target is a heat ("01"), which covers its A and B spots, or the exact id
    // of one spot ("01A").
    function jumpToSpot(target) {
        const ids = document.getElementById(target)
            ? [target]
            : [`${target}A`, `${target}B`];
        const spots = ids
            .map((id) => document.getElementById(id))
            .filter(Boolean);
        if (!spots.length) return;

        const [first, second] = spots;
        if (second) {
            const gap =
                second.getBoundingClientRect().bottom -
                first.getBoundingClientRect().bottom;
            // Center on the pair, or on the first when both cannot fit.
            first.style.scrollMarginBottom =
                gap > 0 && gap < window.innerHeight * 0.7 ? `${gap}px` : "";
        }
        first.scrollIntoView({ block: "center", inline: "center" });
        highlightedSpots = ids;
    }
    function copyJson() {
        log.debug("CD: copyJson");
        const jsonClone = JSON.stringify(brackets2);
        const bracketClone = JSON.parse(jsonClone);
        delete bracketClone.imgPositions.seedx;
        delete bracketClone.seeds;
        delete bracketClone.progress;
        log.debug("CD: copyJson: ", JSON.stringify(bracketClone));
        navigator.clipboard.writeText(JSON.stringify(bracketClone));
    }
    var key;
    var keyCode;
    var np = 0;
    function showSpot(id) {
        log.debug(`showSpot: ${id}`);
        var element = document.getElementById(id);
        if (element) {
            element.scrollIntoView();
            return true;
        }
        return false;
    }
    function handleKeydown(event) {
        key = event.key;
        keyCode = event.keyCode;
        console.log(`key: ${key} keyCode: ${keyCode}`);
        if (key === "j") {
            np++;
        }
        if (key === "k") {
            np--;
            //showSpot("14A")
        }
        if (np < 1) np = 1;
        if (np > 20) np = 20;

        showSpot(zeroFill(np, 2) + "A");
    }
    function zeroFill(number, width) {
        width -= number.toString().length;
        if (width > 0) {
            return (
                new Array(width + (/\./.test(number) ? 2 : 1)).join("0") +
                number
            );
        }
        return number + ""; // always return a string
    }
</script>

<style>
    div.container {
        width: 100%;
        max-width: 100vw;
        height: auto;
        overflow-x: auto;
    }
</style>

<svelte:window on:keydown={handleKeydown} />

<ChartHeaderViewToggle
    chartId={params.chartId}
    title={`Chart Name: ${bmdFromDexie.bracketName}`}
/>
<div id="top" class="container" style="position: absolute; z-index: 8;">
    {#each Object.values(brackets2.imgPositions) as bracket, pos}
        <ChartHotSpot
            chartJson={brackets2}
            id={pos}
            pos={Object.keys(brackets2.imgPositions)[pos]}
            scale={scale}
            left={bracket.left}
            top={bracket.top}
            chartId={params.chartId}
            onHotMove={(detail) =>
                hotMoved(detail, Object.keys(brackets2.imgPositions)[pos])}
            isPannable={$chartClickLoggerShow}
            highlighted={highlightedSpots.includes(
                Object.keys(brackets2.imgPositions)[pos]
            )}
        />
    {/each}
    {#if bracketImgSrc}
        <img
            on:load={imgLoadComplete}
            on:error={imgLoadComplete}
            style={imgStyle}
            id="bracketImage"
            src={bracketImgSrc}
            alt="bracketImage"
            bind:this={thisChartImage}
            on:click={logClickPosition}
        />
    {/if}

    <ChartClickLogger onCopyJson={copyJson} />
</div>

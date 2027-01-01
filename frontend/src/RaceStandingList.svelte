<script>
    import log from "loglevel";

    import {
        nextOnBlockKey,
        standingsMap,
        racePhaseMap,
        driverMap,
        carFilter,
        doRefreshBlocks,
        pendingSortAlgorithm,
        uiPageSize,
    } from "#src/stores.js";
    import VirtualList from "@sveltejs/svelte-virtual-list";

    import RaceStanding from "#src/RaceStanding.svelte";
    import RacePhase from "#src/RacePhase.svelte";
    import Annotate from "#src/Annotate.svelte";
    import CarFilter from "#src/CarFilter.svelte";
    import { onMount } from "svelte";
    export let params = {};
    import { replace, push } from "svelte-spa-router";
    import { location } from "#src/routes/routerStores.js";
    import { dateChangeLabel, getMainFull, escapeRegExp } from "#src/utils.js";
    var mainFullPx = 300;

    var mounted = false;
    let start;
    let end;
    const nob0 = { type: "NOB", at: 1 };
    onMount(async () => {
        mounted = true;
        log.debug("RaceStanding list: ", location);
        mainFullPx = getMainFull();
    });

    //workaround for svelte optimization on page reload
    $: {
        potentialReload($doRefreshBlocks);
    }
    var standingList = [nob0];
    $: type = params.type;
    $: {
        standingList = [nob0].concat(
            getStandings($location, $carFilter, $doRefreshBlocks, type)
        );
        log.debug(`refreshed standingList: ${standingList.length}`);
    }
    $: {
        log.debug(`RaceStandingList vlist start: ${start} end: ${end}`);
    }
    function potentialReload(unusedButImportant) {
        if (mounted) {
            log.debug("routing to force reload b/c ", $doRefreshBlocks);

            push(`/forceReloadPage`);
        }
    }

    function getTitle(type) {
        log.debug("mounted type:", type);
        return type === "Pending" ? "Pending Races" : "Race History";
    }
    const typeFilter = (standing, type) => {
        log.debug(" type filter:", type);

        if (type === "Pending") {
            return standing.isPending();
        } else {
            // History
            return standing.hasResults();
        }
    };
    const filterMatches = (standing, lclFilter) => {
        log.debug("filterMatches", standing);

        if (!lclFilter) return true;
        let re = new RegExp("^" + escapeRegExp(lclFilter));

        return standing.carNumbers.filter((cn) => cn.match(re)).length > 0;
    };
    // loc & drb are unused here -- they're only passed through so this
    // call, referenced directly in the reactive block above, re-runs
    // whenever $location/$doRefreshBlocks change (svelte's dependency
    // tracking). carFilter and type are real values used below.
    function getStandings(loc, carFilter, drb, type) {
        const rc = Object.values($standingsMap);
        const sortBy = getSortAlgorithm(type);
        rc.sort(sortBy);
        return rc
            .filter((rs) => filterMatches(rs, carFilter, drb))
            .filter((rs) => typeFilter(rs, type))
            .slice(0, $uiPageSize);
    }
    function getSortAlgorithm(type) {
        if (type === "Pending") {
            return $pendingSortAlgorithm === "Heat" ? sortByHeat : sortByAt;
        } else {
            return sortByAt; // history is always sorted by age.
        }
    }

    function sortByAt(a, b) {
        return b.raceAt - a.raceAt;
    }
    function sortByHeat(a, b) {
        const aKey = getHeatSortKey(a);
        const bKey = getHeatSortKey(b);
        return aKey - bKey;
    }
    function getHeatSortKey(rs) {
        if (rs.bracketPos && rs.bracketPos.includes(":")) {
            const [bmdKey, heat] = rs.bracketPos.split(":");
            return parseInt(heat, 10);
        } else {
            return rs.raceAt;
        }
    }
    function getPriorStanding(index) {
        return standingList
            .slice(0, index)
            .filter((standing) => standing.type !== "NOB")
            .pop();
    }
</script>

<style>
</style>

{#each standingList as item, i (`${item.SK}:${item.at}`)}
    {#if item.type === "NOB"}
        <h4>Next On Blocks</h4>

        {#if $nextOnBlockKey.length > 0}
            <RacePhase
                refreshTime={$doRefreshBlocks}
                phaseKey={$nextOnBlockKey}
                at={$racePhaseMap[$nextOnBlockKey].at}
                compressedLayout={true}
            />
        {:else}Starting Blocks are empty{/if}

        <hr />

        <h4>
            {getTitle(type)}
            <CarFilter />
        </h4>
    {:else}
        <!-- this will be rendered for each currently visible item -->
        <Annotate
            text={dateChangeLabel(item.raceAt, getPriorStanding(i)?.raceAt)}
            style="margin-top: 1rem"
        />
        <RaceStanding standing={item} refresh={doRefreshBlocks} />
    {/if}
{/each}

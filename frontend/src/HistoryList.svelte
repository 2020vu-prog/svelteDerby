<script>
    import log from "loglevel";

    import Dexie from "dexie";
    import { onMount } from "svelte";
    import { db } from "#src/eventDb.js";
    import Annotate from "#src/Annotate.svelte";
    import ByLine from "#src/ByLine.svelte";
    import RacePhase from "#src/RacePhase.svelte";
    import RaceNotes from "#src/RaceNotes.svelte";
    import RaceStanding from "#src/RaceStanding.svelte";
    import HistoryBracketPos from "#src/HistoryBracketPos.svelte";
    import { dateChangeLabel, hhmmssFmt } from "#src/utils.js";
    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

    export let params = {};
    let history = [];
    let historyLoaded = false;
    onMount(async () => {
        const historyFromDb = await db.EventHistory.where("[PK+SK+at]")
            .between(
                [params.PK, params.SK, Dexie.minKey],
                [params.PK, params.SK, Dexie.maxKey]
            )
            .toArray();
        const entityFactory = new EntityFactory({});
        historyFromDb.forEach((element) => {
            history.push(entityFactory.build(element));
        });
        history.sort(sortByAt);
        history = history;
        log.debug("history:", history);

        const where = { PK: params.PK, SK: params.SK };
        log.debug("where:", where);
        const got = db.EventHistory.where(where);
        log.debug("got:", got);
        historyLoaded = true;
    });
    function sortByAt(a, b) {
        return b.at - a.at;
    }
</script>

<div>
    <h4>History</h4>
    {#if historyLoaded && history.length === 0}
        <p>No history items found.</p>
    {/if}
    {#each history as entity, i (entity.at)}
        <Annotate
            text={dateChangeLabel(entity.at, history[i - 1]?.at)}
            style="margin-top: 1rem"
        />
        {#if entity.del && /:R[PS]$/.test(entity.PK)}
            <p class="mb-0">Deleted at {hhmmssFmt(entity.at)}</p>
            <ByLine entity={entity} />
            <RaceNotes race={entity} showAuthors />
        {/if}
        {#if entity.PK.endsWith(":RP")}
            <RacePhase
                source="EventHistory"
                historyPK={params.PK}
                refreshTime="1"
                phaseKey={entity.classKey}
                at={entity.at}
            />
        {/if}
        {#if entity.PK.endsWith(":RS")}
            <RaceStanding standing={entity} source="EventHistory" />
        {/if}
        {#if entity.PK.endsWith(":Bp")}
            <HistoryBracketPos index={i} bp={entity} />
        {/if}
    {/each}
</div>

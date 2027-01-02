<script>
    import { push } from "svelte-spa-router";
    import { db } from "#src/eventDb.js";
    import { doRefreshBlocks, raceConfig, tvSettings } from "#src/stores.js";
    import { enterFullscreen, isIpadBrowser } from "#src/tv/tvScreen.js";
    import {
        bracketNames,
        defaultTvTitle,
        normalizeTvSettings,
        TV_BRACKET_TIMES,
        TV_PANELS,
        TV_TOUR_DELAYS,
        TV_TOUR_PAUSES,
        tvChartIds,
        tvTitle,
    } from "#src/tv/tvSettings.js";

    let brackets;

    $: settings = normalizeTvSettings($tvSettings);
    $: chartIds = tvChartIds(settings, $raceConfig.orgId);
    $: loadBrackets($doRefreshBlocks);
    $: nothingShown = !Object.values(settings.panels).some(Boolean);
    // Leaves out any that have since been hidden.
    $: chosen = brackets?.length
        ? chartIds.filter((id) => brackets.some(({ SK }) => SK === id))
        : chartIds;
    $: title = tvTitle(settings, $raceConfig.orgId);
    $: names = bracketNames(brackets || [], chosen);
    $: defaultTitle = defaultTvTitle(names);
    $: if (chosen.length < chartIds.length) follow(chosen);

    function follow(ids) {
        saveForEvent({ chartIds: ids });
    }

    // Replaces anything saved for another event.
    function saveForEvent(changes) {
        save({
            chartIds: chosen,
            title,
            orgId: $raceConfig.orgId,
            ...changes,
        });
    }

    function changeTitle(event) {
        const typed = event.currentTarget.value.trim();
        saveForEvent({ title: typed === defaultTitle ? "" : typed });
        event.currentTarget.value = typed || defaultTitle;
    }

    function toggleBracket(id, isChosen) {
        follow(
            isChosen ? [...chosen, id] : chosen.filter((other) => other !== id)
        );
    }

    async function loadBrackets() {
        brackets = (await db.BracketMetaData.toArray())
            .filter((bracket) => !bracket.del)
            .sort((a, b) => a.bracketName.localeCompare(b.bracketName));
    }

    function save(changes) {
        $tvSettings = { ...settings, ...changes };
    }

    async function start() {
        // Has to be asked for during the click, before changing screens.
        await enterFullscreen();
        push("/tv");
    }
</script>

<div class="tv-setup">
    <h4>TV View</h4>
    <p>
        Shows the race in large print for a TV. Mirror this device to the TV,
        then press Start.
    </p>

    <fieldset>
        <legend>Follow</legend>
        <label class="check">
            <input
                type="checkbox"
                checked={!chosen.length}
                disabled={!chosen.length}
                on:change={() => follow([])}
            />
            The whole race
        </label>
        {#each brackets || [] as { SK, bracketName } (SK)}
            <label class="check">
                <input
                    type="checkbox"
                    checked={chosen.includes(SK)}
                    on:change={(event) =>
                        toggleBracket(SK, event.currentTarget.checked)}
                />
                {bracketName}
            </label>
        {/each}
    </fieldset>

    <label>
        Title at the top
        <input
            type="text"
            value={title || defaultTitle}
            on:change={changeTitle}
        />
    </label>
    {#if title && names}
        <p>The names of the chosen brackets are shown below your title.</p>
    {/if}

    <fieldset>
        <legend>Show</legend>
        {#each TV_PANELS as { id, label } (id)}
            <label class="check">
                <input
                    type="checkbox"
                    checked={settings.panels[id]}
                    on:change={(event) =>
                        save({
                            panels: {
                                ...settings.panels,
                                [id]: event.currentTarget.checked,
                            },
                        })}
                />
                {label}
            </label>
        {/each}
        <label class="check">
            <input
                type="checkbox"
                checked={settings.qrCode}
                on:change={(event) =>
                    save({ qrCode: event.currentTarget.checked })}
            />
            QR code to view the event on a phone
        </label>
    </fieldset>

    {#if settings.panels.bracket}
        <label class="check">
            <input
                type="checkbox"
                checked={settings.bracketStats}
                on:change={(event) =>
                    save({ bracketStats: event.currentTarget.checked })}
            />
            Show who is still racing, below the bracket
        </label>
        <p>
            While nothing is on the blocks, the TV moves around each bracket in
            turn.
        </p>
        <label>
            Start moving after
            <select
                value={settings.tourDelay}
                on:change={(event) =>
                    save({ tourDelay: Number(event.currentTarget.value) })}
            >
                {#each TV_TOUR_DELAYS as seconds (seconds)}
                    <option value={seconds}>{seconds} seconds</option>
                {/each}
            </select>
        </label>
        <label>
            Stop at each part for
            <select
                value={settings.tourPause}
                on:change={(event) =>
                    save({ tourPause: Number(event.currentTarget.value) })}
            >
                {#each TV_TOUR_PAUSES as seconds (seconds)}
                    <option value={seconds}>{seconds} seconds</option>
                {/each}
            </select>
        </label>
        <label>
            Stay on each bracket for
            <select
                value={settings.bracketTime}
                on:change={(event) =>
                    save({ bracketTime: Number(event.currentTarget.value) })}
            >
                {#each TV_BRACKET_TIMES as seconds (seconds)}
                    <option value={seconds}>
                        {#if !seconds}
                            As long as it takes to show it all once
                        {:else if seconds < 60}
                            {seconds} seconds
                        {:else}
                            {seconds / 60}
                            {seconds === 60 ? "minute" : "minutes"}
                        {/if}
                    </option>
                {/each}
            </select>
        </label>
        <label>
            Bracket side
            <select
                value={settings.bracketSide}
                on:change={(event) =>
                    save({ bracketSide: event.currentTarget.value })}
            >
                <option value="left">Left</option>
                <option value="right">Right</option>
            </select>
        </label>
    {/if}

    <button
        type="button"
        class="start"
        disabled={nothingShown}
        on:click={start}
    >
        Start
    </button>
    {#if isIpadBrowser()}
        <p>
            Safari on an iPad keeps an X in the corner in full screen. To avoid
            it, tap Share, then Add to Home Screen, and open the TV view from
            there.
        </p>
    {/if}
    {#if nothingShown}<p>Choose at least one thing to show.</p>{/if}
</div>

<style>
    .tv-setup {
        margin: 0 auto;
        max-width: 32rem;
        padding: 1rem;
        text-align: left;
    }

    label,
    fieldset {
        display: block;
        margin-bottom: 1rem;
    }

    legend {
        float: none;
        font-size: inherit;
        margin: 0;
    }

    select,
    input[type="text"] {
        display: block;
        margin: 0.25rem 0 0;
        padding: 0.5rem;
        width: 100%;
    }

    .check {
        margin: 0;
        padding: 0.4rem 0;
    }

    .check input {
        height: 1.25rem;
        margin: 0 0.5rem 0 0;
        vertical-align: middle;
        width: 1.25rem;
    }

    .start {
        font-size: 1.25rem;
        padding: 0.6rem 1rem;
        width: 100%;
    }
</style>

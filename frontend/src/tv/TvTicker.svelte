<script>
    import { afterUpdate } from "svelte";
    import { driverMap } from "#src/stores.js";
    import { countLines } from "#src/tv/tvLines.js";

    // How long a car takes to cross the whole screen's width.
    const SECONDS_PER_SCREEN = 40;

    /** @type {{carNumber: string, prefix?: string}[]} */
    export let cars;
    /** Each car's status, which is also its color. */
    export let statuses;
    export let named = false;
    /** Lines there is room for. */
    export let lines = 1;
    /** Told the lines needed to show every car at once, with and without names. */
    export let onMeasure = () => {};

    let width = 0;
    let trackWidth = 0;
    let list;
    let needed = { numbers: 1, names: 1 };

    $: moving = needed.numbers > lines;
    $: seconds = (trackWidth / window.innerWidth) * SECONDS_PER_SCREEN;

    afterUpdate(() => {
        if (!width || !list) return;
        // A name that is not shown is out of the layout, but still has a width.
        const widths = [...list.children].map((item) => {
            const name = item.querySelector(".name").offsetWidth;
            const shown = item.offsetWidth;
            return named
                ? { numbers: shown - name, names: shown }
                : { numbers: shown, names: shown + name };
        });
        const count = (kind) =>
            countLines(
                widths.map((item) => item[kind]),
                width
            );
        // Names are for the whole group or for none of it.
        const allHaveNames = cars.every(
            ({ carNumber }) => $driverMap[carNumber]?.name
        );
        const now = {
            numbers: count("numbers"),
            names: allHaveNames ? count("names") : Infinity,
        };
        // Setting it, even to the same, causes another update.
        if (now.numbers === needed.numbers && now.names === needed.names)
            return;
        needed = now;
        onMeasure(now);
    });
</script>

<!-- When the cars do not fit, they scroll past, with a second copy following
     so that there is no gap. -->
<div class="ticker" bind:clientWidth={width}>
    <div
        class="track"
        class:moving={moving}
        bind:offsetWidth={trackWidth}
        style:animation-duration={`${seconds}s`}
        style:--lines={lines}
    >
        <ul bind:this={list}>
            {#each cars as { prefix, carNumber } (carNumber)}
                <li>
                    <span class={`chip ${statuses[carNumber]}`}>
                        {prefix || ""}<b>{carNumber}</b><span
                            class="name"
                            class:hidden-name={!named}
                            >{$driverMap[carNumber]?.name || ""}</span
                        >
                    </span>
                </li>
            {/each}
        </ul>
        {#if moving}
            <ul class="copy" aria-hidden="true">
                {#each cars as { prefix, carNumber } (carNumber)}
                    <li>
                        <span class={`chip ${statuses[carNumber]}`}>
                            {prefix || ""}<b>{carNumber}</b><span
                                class="name"
                                class:hidden-name={!named}
                                >{$driverMap[carNumber]?.name || ""}</span
                            >
                        </span>
                    </li>
                {/each}
            </ul>
        {/if}
    </div>
</div>

<style>
    .ticker {
        min-width: 0;
        overflow: hidden;
    }

    .track {
        position: relative;
    }

    ul {
        display: flex;
        flex-wrap: wrap;
        list-style: none;
        margin: 0;
        padding: 0;
        row-gap: 0.2em;
    }

    /* The gap is part of the item, so that measured widths include it. */
    li {
        flex-shrink: 0;
        padding-right: 0.25em;
    }

    /* The colors the chart gives each car's heat. */
    .chip {
        background: white;
        border: 1px solid black;
        border-radius: 0.3em;
        color: black;
        display: block;
        font-size: 0.8em;
        line-height: 1.4;
        padding: 0.1em 0.45em;
        white-space: nowrap;
    }

    .name:not(:empty) {
        padding-left: 0.3em;
    }

    .hidden-name {
        position: absolute;
        visibility: hidden;
    }

    .ready {
        background: green;
        color: white;
    }

    .phaseOneComplete {
        background: yellow;
    }

    .complete {
        background: gray;
        color: white;
    }

    .copy {
        display: none;
    }

    @media (prefers-reduced-motion: no-preference) {
        .moving {
            animation: scroll linear infinite;
            width: max-content;
        }

        .moving ul {
            display: grid;
            grid-auto-flow: column;
            grid-template-rows: repeat(var(--lines), auto);
            width: max-content;
        }

        .moving .copy {
            left: 100%;
            position: absolute;
            top: 0;
        }
    }

    @keyframes scroll {
        to {
            transform: translateX(-100%);
        }
    }
</style>

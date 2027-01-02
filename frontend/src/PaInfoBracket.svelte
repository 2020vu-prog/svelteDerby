<script>
    import { driverMap } from "#src/stores.js";
    import { ordinal } from "#src/timerColumns.js";

    export let bracket; // a BracketSummary from paInfoBrackets.js
    export let open = false;

    $: remaining = bracket.contenders.length + bracket.others.length;
    $: groups = [
        { title: "Can still win", cars: bracket.contenders },
        { title: "Racing for other places", cars: bracket.others },
    ].filter(({ cars }) => cars.length);
</script>

<details class="bracket" open={open}>
    <summary>
        <span class="bracket-name">{bracket.name}</span>
        <span class="bracket-count">
            {#if remaining}
                {remaining} of {bracket.total} still racing
            {:else}
                {bracket.total} cars, none left to race
            {/if}
        </span>
    </summary>
    <div class="bracket-body">
        {#each groups as { title, cars } (title)}
            <h3>{title} ({cars.length})</h3>
            <ul aria-label={title}>
                {#each cars as car (car)}
                    <li><b>{car}</b> {$driverMap[car]?.name || ""}</li>
                {/each}
            </ul>
        {/each}
        {#if bracket.places.length}
            <h3>Places decided</h3>
            <ul aria-label="Places decided">
                {#each bracket.places as { place, carNumber } (place)}
                    <li class="placed">
                        {ordinal(place)}: <b>{carNumber}</b>
                        {$driverMap[carNumber]?.name || ""}
                    </li>
                {/each}
            </ul>
        {/if}
    </div>
</details>

<style>
    .bracket {
        background: white;
        border: 1px solid #ced4da;
        border-radius: 0.4rem;
        color: #212529;
    }

    .bracket + :global(.bracket) {
        margin-top: 0.5rem;
    }

    summary {
        cursor: pointer;
        font-size: 1.1rem;
        padding: 0.75rem 1rem;
    }

    .bracket-name {
        font-weight: 700;
        margin-right: 0.75rem;
    }

    .bracket-body {
        padding: 0 1rem 1rem;
    }

    h3 {
        color: #555;
        font-size: 1rem;
        font-weight: 700;
        margin: 0.25rem 0 0.5rem;
    }

    ul {
        display: flex;
        flex-wrap: wrap;
        gap: 0.4rem;
        list-style: none;
        margin: 0 0 0.75rem;
        padding: 0;
    }

    li {
        background: #e9ecef;
        border-radius: 0.4rem;
        font-size: 1.1rem;
        overflow-wrap: anywhere;
        padding: 0.25rem 0.6rem;
    }

    li.placed {
        background: #fff3cd;
    }
</style>

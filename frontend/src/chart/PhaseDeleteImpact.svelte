<script>
    import { canCleanUp } from "#src/chart/phaseDeleteImpact.js";

    // From findAdvancedHeats, or null when the chart could not be checked.
    export let heats;
    export let cleanUp = true;

    // Found last heat first; people read charts the other way.
    $: inOrder = [...(heats || [])].reverse();
    $: removable = inOrder.filter(canCleanUp);
    $: blocked = inOrder.filter((heat) => !canCleanUp(heat));

    const heatName = (heat) =>
        heat.startsWith("Place")
            ? heat.replace("Place", "Place ")
            : `heat ${heat}`;
    const carNames = (cars) =>
        cars.length ? `car ${cars.join(" and car ")}` : "the bye";
    const capitalize = (text) => text[0].toUpperCase() + text.slice(1);
</script>

{#if heats === null}
    <p class="text-danger">
        This heat's chart could not be loaded. Check by hand whether its cars
        already advanced to other heats.
    </p>
{/if}
{#if blocked.length}
    <div class="alert alert-danger" role="alert">
        <strong>Deleting this is a bad idea.</strong>
        <ul>
            {#each blocked as { heat, cars, state }}
                <li>
                    {#if state === "results"}
                        {capitalize(carNames(cars))} already raced in {heatName(
                            heat
                        )}.
                    {:else}
                        {capitalize(carNames(cars))} is on the blocks for {heatName(
                            heat
                        )}.
                    {/if}
                </li>
            {/each}
        </ul>
        Nothing is changed there. If you continue, you need to fix each of those heats,
        and any heats after them, by hand.
    </div>
{/if}
{#if removable.length}
    <label>
        <input type="checkbox" bind:checked={cleanUp} />
        Also make these changes to the chart:
    </label>
    <ul>
        {#each removable as { heat, cars, state }}
            <li>
                Remove {carNames(cars)} from {heatName(heat)}{state ===
                "pending"
                    ? " and delete its pending race"
                    : ""}
            </li>
        {/each}
    </ul>
{/if}

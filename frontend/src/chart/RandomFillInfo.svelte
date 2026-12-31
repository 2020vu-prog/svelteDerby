<script>
    import { faDice } from "@fortawesome/free-solid-svg-icons/faDice";
    import Icon from "fa-svelte";
    import { db } from "#src/eventDb.js";
    import { Modal, ModalBody, ModalHeader } from "#src/ui/index.js";
    import { getChangedSlots, getDrawnSlots } from "#src/chart/randomFill.js";

    export let chartId;
    export let fill;
    export let seedSlots = [];

    let isOpen = false;
    let changedSlots = [];

    $: drawnSlots = getDrawnSlots(fill, seedSlots);

    async function open() {
        const positions = await db.BracketPos.where(":id")
            .startsWith(`${chartId}:`)
            .toArray();
        changedSlots = getChangedSlots(drawnSlots, positions);
        isOpen = true;
    }
    function close() {
        isOpen = false;
    }
</script>

<button
    type="button"
    class="random-fill"
    title="Randomly filled"
    aria-label="Randomly filled: show how"
    on:click={open}
>
    <Icon icon={faDice} />
</button>

<Modal isOpen={isOpen} toggle={close}>
    <ModalHeader toggle={close}>Randomly filled</ModalHeader>
    <ModalBody>
        <p>
            Starting positions were drawn at random on
            {new Date(fill.at).toLocaleString()}.
        </p>
        {#if changedSlots.length}
            <p class="changed">
                These positions no longer match the draw:
                {changedSlots.join(", ")}.
            </p>
        {/if}

        <table class="table table-sm">
            <thead>
                <tr><th>Position</th><th>Drawn</th></tr>
            </thead>
            <tbody>
                {#each drawnSlots as { slot, car } (slot)}
                    <tr><td>{slot}</td><td>{car ?? "Bye"}</td></tr>
                {/each}
            </tbody>
        </table>

        <h6>How the draw works</h6>
        <p>
            The selected cars were listed by number, then shuffled three times.
            The shuffled cars were placed in the starting positions in the order
            shown above. Any positions left over became byes.
        </p>
        <p>
            Each shuffle starts from a number: a fixed one, the time the chart
            was last saved, and the time of the draw. The same cars and numbers
            always give the same order.
        </p>
        <p class="numbers">
            Cars: {fill.drivers.join(", ")}<br />
            Numbers: {fill.seeds.join(", ")}
        </p>
    </ModalBody>
</Modal>

<style>
    .random-fill {
        padding: 0 0.5rem;
        border: 0;
        background: none;
        color: inherit;
        font-size: 1.5rem;
        line-height: 1;
    }
    .changed {
        font-weight: bold;
    }
    .numbers {
        overflow-wrap: anywhere;
    }
</style>

<script>
    import { faDice } from "@fortawesome/free-solid-svg-icons/faDice";
    import { faSearch } from "@fortawesome/free-solid-svg-icons/faSearch";
    import Icon from "fa-svelte";
    import { db } from "#src/eventDb.js";
    import { Modal, ModalBody, ModalHeader } from "#src/ui/index.js";
    import {
        getChangedSlots,
        getDrawnSlots,
        replayShuffles,
    } from "#src/chart/randomFill.js";

    export let chartId;
    export let fill;
    export let seedSlots = [];

    let isOpen = false;
    let changedSlots = [];

    const formatTime = (ms) => new Date(ms).toLocaleString();

    $: [, chartAt, drawnAt] = fill.seeds;
    $: seedSources = [
        "a fixed constant",
        `the chart was last saved ${formatTime(chartAt)}`,
        `the draw was made ${formatTime(drawnAt)}`,
    ];

    $: drawnSlots = getDrawnSlots(fill, seedSlots);
    $: byeSlots = drawnSlots.filter(({ car }) => !car).map(({ slot }) => slot);
    $: shuffles = replayShuffles(fill);
    $: replayMatches = shuffles.at(-1)?.join() === fill.order.join();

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
    <span class="magnifier"><Icon icon={faSearch} /></span>
</button>

<Modal isOpen={isOpen} toggle={close}>
    <ModalHeader toggle={close}>Randomly filled</ModalHeader>
    <ModalBody>
        <p>
            Starting positions were drawn at random on
            {formatTime(fill.at)}.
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
            The draw is deterministic: for the same cars, the order depends only
            on two times, when the chart was last saved before the draw (<strong
                >{formatTime(chartAt)}</strong
            >) and when the draw was made (<strong>{formatTime(drawnAt)}</strong
            >). The same cars and times always give the same order.
        </p>
        <ol class="steps">
            <li>
                The selected car numbers are sorted as text, so the order they
                were selected in has no effect:
                <code>{fill.drivers.join(", ")}</code>
            </li>
            <li>
                The draw is a composition of {fill.seeds.length} shuffles, each applied
                to the result of the one before. Each has its own seed, and changing
                any seed can change the final order. The times are used as milliseconds
                since 1970:
                <ul>
                    {#each fill.seeds as seed, i}
                        <li>
                            Seed <code>{seed}</code>
                            ({seedSources[i]}) gives
                            <code>{shuffles[i].join(", ")}</code>
                        </li>
                    {/each}
                </ul>
            </li>
            <li>
                The chart defines the order its starting positions are filled
                in, which is the order listed above. The shuffled cars go in
                from the top, and any positions left over are byes.
                {#if byeSlots.length}
                    With {fill.order.length}
                    {fill.order.length === 1 ? "car" : "cars"} in {drawnSlots.length}
                    positions, the byes have to be
                    <code>{byeSlots.join(", ")}</code>. That is set by the
                    chart, not by the draw.
                {/if}
            </li>
        </ol>
        <p>
            {#if replayMatches}
                This page just re-ran the shuffles from the saved cars and
                seeds, and got the same order as the saved draw.
            {:else}
                <strong>
                    Re-running the shuffles from the saved cars and seeds gives
                    a different order from the saved draw.
                </strong>
            {/if}
        </p>

        <h6>Algorithm</h6>
        <p>
            For a given number of cars, a seed fixes one permutation (one way of
            rearranging the list). With P<sub>1</sub>, P<sub>2</sub> and P<sub
                >3</sub
            >
            as the permutations from the three seeds, the draw is
            <code>P₃(P₂(P₁(sorted cars)))</code>. P<sub>1</sub> is the same for
            every draw with this many cars, P<sub>2</sub> depends on the chart,
            and P<sub>3</sub> depends on the moment of the draw.
        </p>
        <p>
            Each shuffle is a Fisher–Yates shuffle: for <code>i</code> from the
            last car down to the second, pick a random <code>j</code> with
            <code>0 ≤ j ≤ i</code> and swap cars <code>i</code> and
            <code>j</code>, counting from 0.
        </p>
        <p>
            The random numbers come from xoroshiro128+ (the pure-rand library),
            a pseudorandom generator. Its two 64-bit state words start as
            <code>[-1, ~seed]</code> and <code>[seed, 0]</code>, each written as
            two 32-bit halves, high half first, using the low 32 bits of the
            seed. The low 32 bits of each output, read as a signed number plus 2<sup
                >31</sup
            >, are divided by <code>i + 1</code>, and the remainder is
            <code>j</code>. Outputs that would favor some values are discarded
            and drawn again.
        </p>
        <p>
            No hash is used. Anyone with the car numbers and seeds can repeat
            the draw and get the same order.
        </p>
    </ModalBody>
</Modal>

<style>
    .random-fill {
        position: relative;
        padding: 0 0.5rem;
        border: 0;
        background: none;
        color: inherit;
        font-size: 1.5rem;
        line-height: 1;
    }
    /* Over the dice's corner, to tell it from the dice that fills a chart. */
    .magnifier {
        position: absolute;
        right: 0;
        bottom: -0.3rem;
        padding: 0.1rem;
        border-radius: 50%;
        background: white;
        font-size: 0.9rem;
        line-height: 1;
    }
    .changed {
        font-weight: bold;
    }
    .steps {
        padding-left: 1.25rem;
    }
    .steps ul {
        padding-left: 1rem;
    }
    code {
        color: inherit;
        overflow-wrap: anywhere;
    }
</style>

<script>
    import { Badge } from "#src/ui/index.js";

    // "W7/L8" for what a race decides, or "7th" for a car that has placed.
    export let label = "";
    // Gray, for a race that ran without deciding its places.
    export let muted = false;
    let className = "";
    export { className as class };
</script>

{#if label}
    <Badge pill class="placeBadge {muted ? 'muted' : ''} {className}"
        >🏆 {label}</Badge
    >
{/if}

<style>
    :global(.badge.placeBadge) {
        color: #212529;
        background-color: gold;
    }
    /* A filter, so the trophy emoji turns gray too. */
    :global(.badge.placeBadge.muted) {
        filter: grayscale(1);
    }
</style>

<script>
    // One Add Blocks check per line.
    export let text = "";
    export let disabled = false;
</script>

<label>
    Required checks before adding to blocks (one per line):
    <textarea
        rows="4"
        bind:value={text}
        disabled={disabled}
        placeholder={"Wheel pins checked\nHelmets on"}></textarea>
</label>

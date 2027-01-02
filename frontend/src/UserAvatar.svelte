<script>
    import { theme } from "#src/stores.js";

    // The name or email whose first letter is shown.
    export let name = "";
    export let size = 40;
</script>

<div
    class="avatar"
    style="background-color: {$theme}; font-size: {size *
        0.44}px; height: {size}px; width: {size}px"
    aria-hidden="true"
>
    {name.charAt(0).toUpperCase()}
</div>

<style>
    .avatar {
        align-items: center;
        border-radius: 50%;
        color: white;
        display: flex;
        flex: none;
        justify-content: center;
    }
</style>

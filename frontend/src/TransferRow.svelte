<script>
    /** One import or export: a title and description beside its buttons. */
    export let title;
    export let description;
</script>

<div class="transfer">
    <div>
        <h4>{title}</h4>
        <h6>{description}</h6>
    </div>
    <div class="actions">
        <slot />
    </div>
</div>
<hr />

<style>
    .transfer {
        align-items: center;
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem 1rem;
        justify-content: space-between;
    }

    .actions {
        display: flex;
        gap: 0.5rem;
    }
</style>

<script>
    import { Badge } from "#src/ui/index.js";
    import { roleLabel } from "#src/utils.js";
    import RoleTree from "#src/RoleTree.svelte";

    // Nodes from buildRoleTree().
    export let nodes;
</script>

<ul>
    {#each nodes as { role, adds, includes } (role)}
        <li>
            <Badge>{roleLabel(role)}</Badge>
            {#if adds.length}
                <span class="small">{adds.map(roleLabel).join(", ")}</span>
            {/if}
            {#if includes.length}
                <div class="text-muted small">and everything in:</div>
                <RoleTree nodes={includes} />
            {/if}
        </li>
    {/each}
</ul>

<style>
    ul {
        list-style: none;
        margin: 0;
        padding: 0;
    }
    li {
        margin-top: 0.5rem;
    }
    li > :global(ul) {
        border-left: 2px solid #dee2e6;
        margin-left: 0.5rem;
        padding-left: 0.75rem;
    }
</style>

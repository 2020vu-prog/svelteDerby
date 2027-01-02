<script>
    import RoleTree from "#src/RoleTree.svelte";
    import { buildRoleTree } from "#src/roleHierarchy.js";

    const tree = buildRoleTree();
</script>

<details>
    <summary>What does each role include?</summary>
    <RoleTree nodes={tree} />
    <p class="text-muted small mt-3 mb-0">
        Roles set here apply to this organization. Global roles are set
        separately and apply to every organization.
    </p>
</details>

<style>
    details {
        border: 1px solid #dee2e6;
        border-radius: 4px;
        padding: 0.5rem 0.75rem;
    }
    summary {
        cursor: pointer;
    }
</style>

<script>
    import log from "loglevel";
    import { Badge, Card } from "#src/ui/index.js";
    import RoleGuide from "#src/RoleGuide.svelte";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import UserAvatar from "#src/UserAvatar.svelte";
    import { axios, raceConfig } from "#src/stores.js";
    import { roleLabel } from "#src/utils.js";
    import { onMount } from "svelte";
    import { push } from "svelte-spa-router";
    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

    const entityFactory = new EntityFactory({});
    let orgUserList = [];
    let loading = true;
    let failed = false;

    onMount(async () => {
        try {
            const users = await getOrgUsers();
            orgUserList = users.sort((a, b) =>
                getName(a).localeCompare(getName(b))
            );
        } catch (e) {
            log.debug("getOrgUsers failed:", e);
            failed = true;
        }
        loading = false;
    });
    async function getOrgUsers() {
        const response = await $axios.get(
            $raceConfig.baseUrl + "/listOrgUser",
            { params: { orgIz: $raceConfig.orgIz } }
        );
        log.debug("getOrgUsers:", response.data);
        return response.data;
    }
    function getDisplayName(user) {
        return user.dn || user.displayName || "";
    }
    function getName(user) {
        return getDisplayName(user) || user.SK;
    }
    function editOrgUser(item) {
        const b64 = btoa(JSON.stringify(item));
        push(`/orgUserAdd/${b64}`);
    }
</script>

<h4>Org Users</h4>
<RoleGuide />

{#if loading}
    <SpinnerButton disabled={true} spinning={true}>Loading Users</SpinnerButton>
{:else if failed}
    <p>Unable to load the users.</p>
{:else if orgUserList.length === 0}
    <p>No users yet.</p>
{:else}
    {#each orgUserList as user (user.SK)}
        <Card class="mt-2 border border-info">
            <button
                type="button"
                class="user-row"
                on:click={() => editOrgUser(user)}
            >
                <UserAvatar name={getName(user)} />
                <span class="user-details">
                    <b>{getName(user)}</b>
                    {#if getDisplayName(user)}
                        <span class="text-muted">{user.SK}</span>
                    {/if}
                    <span class="user-roles">
                        {#each user.roleList || [] as role (role)}
                            <Badge>{roleLabel(role)}</Badge>
                        {:else}
                            <span class="text-muted small">No roles</span>
                        {/each}
                    </span>
                    <span class="text-muted small">
                        Email hash: {entityFactory.getHashFromEmail(user.SK)}
                    </span>
                </span>
            </button>
        </Card>
    {/each}
{/if}

<style>
    .user-row {
        align-items: center;
        background: transparent;
        border: 0;
        color: inherit;
        display: flex;
        gap: 0.75rem;
        margin: 0;
        padding: 0.5rem 0.75rem;
        text-align: left;
        width: 100%;
    }
    .user-row:focus-visible {
        outline: 2px solid var(--bs-info);
    }
    .user-details {
        display: flex;
        flex: 1;
        flex-direction: column;
        min-width: 0;
        overflow-wrap: anywhere;
    }
    .user-roles {
        display: flex;
        flex-wrap: wrap;
        gap: 0.25rem;
        margin-top: 0.25rem;
    }
</style>

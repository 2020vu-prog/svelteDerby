<script>
    import log from "loglevel";
    import { onMount } from "svelte";
    import RoleGuide from "#src/RoleGuide.svelte";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import { axios, raceConfig, pushMessage, userEmail } from "#src/stores.js";
    import FormCard from "#src/FormCard.svelte";
    import { Badge } from "#src/ui/index.js";
    import { refreshOrgRoles, roleLabel } from "#src/utils.js";
    import { pop } from "svelte-spa-router";

    const {
        getNamedRoles,
        getRolePermissions,
    } = require("../../backend/modules/lambdaDerby/src/shared/PermissionLookup.js");
    const EntityFactory = require("../../backend/modules/lambdaDerby/src/shared/EntityFactory.js");

    export let params = {};
    const entityFactory = new EntityFactory({});
    var b64User = "";
    var mode = "Add";
    var selectedRoles = [];
    var menu = getNamedRoles();
    var submitDisabled = false;
    var submitSpinning = false;

    const userForm = {
        email: "",
        displayName: "",
        deleteFlag: false,
    };
    $: resolvedPermissions = getRolePermissions(selectedRoles).sort();
    $: emailHash = entityFactory.getHashFromEmail(userForm.email);
    onMount(async () => {
        b64User = params.b64User;
        log.debug(`OrgUserAdd tgtEmail: ${b64User}`);
        if (b64User) {
            const jsonUser = JSON.parse(atob(b64User));

            log.debug(`OrgUserAdd tgtObject: ${jsonUser}`);
            mode = "Update";
            userForm.email = jsonUser.SK;
            userForm.displayName = jsonUser.dn || "";
            selectedRoles = jsonUser.roleList || [];
        }
    });
    async function handleSubmit() {
        log.debug(`handleSubmit: ${mode}` + JSON.stringify(userForm));
        if (!userForm.displayName.trim()) {
            pushMessage({
                text: "Display Name is required.",
                type: "error",
            });
            return;
        }

        const req = {
            orgIz: $raceConfig.orgIz,
            orgId: $raceConfig.orgId,
            email: userForm.email,
            displayName: userForm.displayName.trim(),
            roleList: selectedRoles,
        };
        if (userForm.deleteFlag) {
            req.TTL = 999; // low epoch will delete.
        }

        const url = $raceConfig.baseUrl + "/addOrgUser";
        submitSpinning = true;
        try {
            const response = await $axios.post(url, req);
            // If the current user edited their own roles, refresh the local
            // role map so permission-gated UI updates without a page reload.
            if (
                $userEmail &&
                userForm.email &&
                $userEmail.toLowerCase() === userForm.email.toLowerCase()
            ) {
                await refreshOrgRoles($raceConfig.orgIz);
            }
            pushMessage({
                text: `User [${userForm.email}] processed.`,
                type: "success",
            });
            pop();
        } catch (error) {
            log.debug("axios err:", error);
            submitSpinning = false; // allow another try
        }
    }
</script>

<FormCard title="{mode} Org User">
    <form on:submit|preventDefault={handleSubmit}>
        <label class="mb-3">
            Email
            <input
                type="text"
                inputmode="email"
                autocapitalize="none"
                disabled={mode === "Update"}
                class="form-control"
                bind:value={userForm.email}
                placeholder="user@example.com"
            />
        </label>
        <label class="mb-3">
            Display Name
            <input
                type="text"
                class="form-control"
                bind:value={userForm.displayName}
                placeholder="Display Name"
            />
        </label>
        <fieldset class="mb-3">
            <legend>Roles</legend>
            <div class="roles">
                {#each menu as role}
                    <label class="form-option">
                        <input
                            type="checkbox"
                            value={role}
                            bind:group={selectedRoles}
                        />
                        {roleLabel(role)}
                    </label>
                {/each}
            </div>
            <div class="mt-2"><RoleGuide /></div>
        </fieldset>

        <h6>Permissions from these roles ({resolvedPermissions.length})</h6>
        <div class="permissions mb-3">
            {#each resolvedPermissions as permission (permission)}
                <Badge color="light" class="border">
                    {roleLabel(permission)}
                </Badge>
            {/each}
        </div>

        {#if mode == "Update"}
            <label class="form-option delete mb-3">
                <input type="checkbox" bind:checked={userForm.deleteFlag} />
                Delete this user
            </label>
        {/if}
        <div class="form-submit">
            <SpinnerButton
                btnClass={userForm.deleteFlag ? "btn-danger" : ""}
                disabled={submitDisabled}
                onClick={handleSubmit}
                spinning={submitSpinning}
            >
                {userForm.deleteFlag ? "Delete" : mode}
            </SpinnerButton>
        </div>
    </form>
    {#if emailHash}
        <p class="text-muted small mt-3 mb-0">Email hash: {emailHash}</p>
    {/if}
</FormCard>

<style>
    legend {
        font-size: 1rem;
        margin-bottom: 0.25rem;
    }
    .roles {
        display: grid;
        gap: 0.5rem;
        grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    }
    .delete {
        border-color: var(--bs-danger) !important;
        color: var(--bs-danger);
    }
    .permissions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.25rem;
    }
</style>

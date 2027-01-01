<script>
    import { onMount } from "svelte";
    import { pop } from "svelte-spa-router";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import {
        axios,
        orgMap,
        pushMessage,
        raceConfig,
        refreshOrgMap,
        setCacheKey,
    } from "#src/stores.js";
    import BlockChecksInput from "#src/BlockChecksInput.svelte";
    import { getOrgOptions } from "#src/orgOptions.js";
    import { normalizeBlockChecks } from "../../backend/modules/lambdaDerby/src/shared/blockChecks.js";

    /** `orgIz` is set when updating an existing organization. */
    export let params = {};

    const NEW_ORG_EVENT_DAYS = 14;
    const updateOrgIz = params?.orgIz;
    const mode = updateOrgIz ? "Update" : "Add";

    let loading = Boolean(updateOrgIz);
    let loadFailed = false;
    let submitting = false;
    let form = {
        orgIz: updateOrgIz || "",
        orgName: "",
        powerUserEmail: "",
        powerUserDisplayName: "",
        ...getOrgOptions(),
        eventDays: NEW_ORG_EVENT_DAYS,
    };

    $: complete =
        form.orgName.trim() &&
        form.eventDays > 0 &&
        (updateOrgIz ||
            (form.orgIz.trim() &&
                form.powerUserEmail.trim() &&
                form.powerUserDisplayName.trim()));

    onMount(async () => {
        if (!updateOrgIz) return;
        // Skip the cached list: saving old options would undo newer changes.
        const orgs = await refreshOrgMap(String(Date.now()));
        const orgConfig = orgs?.[updateOrgIz];
        if (orgConfig) {
            form = {
                ...form,
                ...getOrgOptions(orgConfig),
                orgName: orgConfig.orgName || updateOrgIz,
            };
        } else {
            loadFailed = true;
        }
        loading = false;
    });

    async function handleSubmit() {
        if (!complete || submitting) return;
        const req = {
            orgIz: updateOrgIz || form.orgIz.trim(),
            orgName: form.orgName.trim(),
            paUri: form.paUri.trim(),
            lcl1: String(form.lcl1),
            pendingRule: form.pending1Race ? "1Race" : "1Pair",
            defaultTTL: Math.round(form.eventDays * 86400),
            blockChecks: normalizeBlockChecks(form.blockChecksText.split("\n")),
        };
        if (!updateOrgIz) {
            req.powerUserEmail = form.powerUserEmail.trim();
            req.powerUserDisplayName = form.powerUserDisplayName.trim();
        }

        submitting = true;
        try {
            const path = updateOrgIz ? "/updateOrg" : "/addOrg";
            const { data } = await $axios.post($raceConfig.baseUrl + path, req);
            if (data?.status !== "ok") {
                throw new Error(data?.error || "Unexpected response");
            }
        } catch (err) {
            pushMessage({
                text: `Organization [${mode}] failed: ${
                    err.response?.data?.error || err.message
                }`,
                type: "error",
            });
            submitting = false;
            return;
        }
        pushMessage({
            text: `Organization [${mode}] Complete.`,
            type: "success",
        });
        setCacheKey(new Date().getTime()); // show the change in this browser
        await refreshOrgMap();
        pop();
    }
</script>

<h3>{mode} Organization</h3>

{#if loading}
    <SpinnerButton disabled={true} spinning={true}>
        Loading Organization
    </SpinnerButton>
{:else if loadFailed}
    <p>Unable to load organization [{updateOrgIz}].</p>
{:else}
    <form on:submit|preventDefault={handleSubmit}>
        <label>
            Organization ID (cannot be changed later):
            <input
                type="text"
                bind:value={form.orgIz}
                disabled={Boolean(updateOrgIz)}
                placeholder="IL:CHI2"
            />
        </label>
        <label>
            Name:
            <input
                type="text"
                bind:value={form.orgName}
                placeholder="Organization Name"
            />
        </label>

        {#if !updateOrgIz}
            <h5>Power User</h5>
            <label>
                Email:
                <input
                    type="text"
                    bind:value={form.powerUserEmail}
                    placeholder="user@example.com"
                />
            </label>
            <label>
                Display Name:
                <input
                    type="text"
                    bind:value={form.powerUserDisplayName}
                    placeholder="Display Name"
                />
            </label>
        {/if}

        <h5>Defaults for New Events</h5>
        <label>
            PA Channel:
            <input
                type="text"
                bind:value={form.paUri}
                placeholder="Zello Channel"
            />
        </label>
        <label>
            LowCarLane1:
            <input type="checkbox" class="big" bind:checked={form.lcl1} />
        </label>
        <label>
            Limit Pending 1 Race At a Time:
            <input
                type="checkbox"
                class="big"
                bind:checked={form.pending1Race}
            />
        </label>
        <BlockChecksInput bind:text={form.blockChecksText} />
        <label>
            Days Until Archived:
            <input
                type="number"
                min="1"
                step="any"
                bind:value={form.eventDays}
            />
        </label>
        <SpinnerButton
            disabled={!complete}
            onClick={handleSubmit}
            spinning={submitting}
        >
            {mode}
        </SpinnerButton>
    </form>
{/if}

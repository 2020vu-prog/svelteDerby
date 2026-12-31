<script>
    import log from "loglevel";
    import {
        Card,
        CardBody,
        CardHeader,
        CardTitle,
        Badge,
    } from "#src/ui/index.js";
    import OrgName from "#src/OrgName.svelte";
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import { raceConfig } from "#src/stores.js";
    import { push, pop, replace } from "svelte-spa-router";
    import {
        getCacheKey,
        developerMode,
        userEmail,
        getOrgName,
        orgMap,
        refreshOrgMap,
    } from "#src/stores.js";

    import { refreshOrgRoles } from "#src/utils.js";
    const { GLOBAL_ORG_IZ } = require("#src/routes/routeDefinitions.js");

    let loadingOrgs = true;
    let orgLoadRequest = 0;
    let loadedForEmail;

    // Populate org list if user is logged in automatically as anonymous.
    $: if ($userEmail !== loadedForEmail) {
        loadedForEmail = $userEmail;
        loadOrgMap();
        // Decides whether the add button is shown.
        if ($userEmail) refreshOrgRoles(GLOBAL_ORG_IZ);
    }

    $: {
        log.debug("bound orgMap: ", orgMap);
    }

    // Drop events that have frozen: the response is cached, and expired
    // entries can be deleted late.
    function getOpenEvents(org) {
        const nowSeconds = Date.now() / 1000;
        return (org?.openEvents || []).filter(
            ({ freezesAt }) => freezesAt >= nowSeconds
        );
    }

    function getSections(orgList) {
        const open = [];
        const others = [];
        for (const orgIz of getOrgsAsList(orgList)) {
            const events = getOpenEvents(orgList[orgIz]);
            (events.length ? open : others).push({ orgIz, events });
        }
        if (!open.length) return [{ orgs: others }];
        return [
            { title: "Open now", orgs: open },
            { title: "All other organizations", orgs: others },
        ].filter((section) => section.orgs.length);
    }

    const getOrgsAsList = (orgList) => {
        if ($developerMode) {
            return Object.keys(orgList).sort(sortByOrgName);
        } else {
            return Object.keys(orgList)
                .filter((orgName) => !orgName.startsWith("Test"))
                .sort(sortByOrgName);
        }
    };

    async function loadOrgMap() {
        const requestId = ++orgLoadRequest;
        loadingOrgs = true;
        try {
            await refreshOrgMap();
        } finally {
            if (requestId === orgLoadRequest) {
                loadingOrgs = false;
            }
        }
    }

    function sortByOrgName(a, b) {
        const nameA = getOrgName(a).toUpperCase(); // ignore upper and lowercase
        const nameB = getOrgName(b).toUpperCase(); // ignore upper and lowercase
        if (nameA < nameB) {
            return -1;
        }
        if (nameA > nameB) {
            return 1;
        }

        // names must be equal
        return 0;
    }
</script>

<div>
    <h4>Organization List</h4>
    <p></p>

    {#if loadingOrgs}
        <SpinnerButton disabled={true} spinning={true}>
            Loading Organizations
        </SpinnerButton>
    {/if}

    {#if !loadingOrgs}
        {#each getSections($orgMap) as section}
            {#if section.title}
                <h5 class="mt-4">{section.title}</h5>
            {/if}
            {#each section.orgs as { orgIz, events } (orgIz)}
                <Card
                    class="mt-3 border border-info {events.length
                        ? 'org-open'
                        : ''}"
                >
                    <CardBody>
                        <div on:click={() => push("/eventSelection/" + orgIz)}>
                            <a href="javascript:void(0);">
                                <OrgName orgIz={orgIz} />
                            </a>
                            {#if events.length}
                                <Badge color="success" class="float-end">
                                    {events.length} open {events.length === 1
                                        ? "event"
                                        : "events"}
                                </Badge>
                            {/if}
                            {#if events.length === 1 && events[0].name}
                                <div class="text-muted">{events[0].name}</div>
                            {/if}
                        </div>
                    </CardBody>
                </Card>
            {/each}
        {/each}
    {/if}
</div>

<style>
    :global(.org-open) {
        border-left: 0.4rem solid var(--bs-success) !important;
    }
</style>

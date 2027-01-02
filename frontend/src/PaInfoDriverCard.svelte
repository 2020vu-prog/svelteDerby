<script>
    import PlacementBadge from "#src/PlacementBadge.svelte";
    import { formatRecord } from "#src/paInfo.js";
    import { formatWinTime } from "#src/utils.js";

    export let lane;
    export let carNumber;
    export let participant;
    export let statuses = [];
    export let isWinner = false;
    export let place = "";
    export let stats = undefined; // from getDriverStats
    export let outcomes = []; // from getRaceOutcomes

    $: displayNumber = carNumber ?? "";
    $: displayName = participant?.name || "";
    $: displayPhoneticName =
        participant?.phoneticName || participant?.pName || "";
    $: displaySponsor = participant?.spon || "";
    $: displayNotes = participant?.notes || "";
    $: averageWinTime = stats?.heats.averageWinTime;
    $: records = displayNumber
        ? [
              {
                  label: "Heats",
                  text: formatRecord(stats?.heats || {}) || "None finished yet",
              },
              { label: "Phases", text: formatRecord(stats?.phases || {}) },
              {
                  label: "Average heat win",
                  text: averageWinTime ? formatWinTime(averageWinTime) : "",
              },
          ].filter(({ text }) => text)
        : [];
    $: ariaLabel = displayNumber
        ? `Lane ${lane}: car ${displayNumber}`
        : `Lane ${lane}`;
</script>

<article class="driver-card" aria-label={ariaLabel}>
    <div class="lane-label">Lane {lane}</div>
    <div class="driver-heading">
        {#if isWinner}
            <img
                class="winner-flag"
                alt="Winner"
                src="data/checkered-flag-svgrepo-com.svg"
            />
        {/if}
        {#if displayNumber}
            <span class="car-number">{displayNumber}</span>
        {/if}
        {#if displayName}
            <span class="driver-name">{displayName}</span>
        {/if}
    </div>
    {#if displayPhoneticName}
        <div class="phonetic-name">
            <span class="field-label">Say:</span>
            {displayPhoneticName}
        </div>
    {/if}
    {#if displaySponsor}
        <div class="sponsor">{displaySponsor}</div>
    {/if}
    {#if displayNotes}
        <div class="notes">{displayNotes}</div>
    {/if}
    {#if statuses.length || place}
        <div class="statuses" aria-label="Race status">
            <PlacementBadge class="pa-place" label={place} />
            {#each statuses as status}
                <span
                    class:winner={status.winner}
                    class:latest={status.latest}
                    class="status-badge"
                >
                    {status.label}
                </span>
            {/each}
        </div>
    {/if}
    {#if outcomes.length}
        <dl class="facts outcomes" aria-label="What happens next">
            {#each outcomes as { label, text } (label)}
                <dt>{label}</dt>
                <dd>{text}</dd>
            {/each}
        </dl>
    {/if}
    {#if records.length}
        <dl class="facts" aria-label="Results at this event">
            {#each records as { label, text } (label)}
                <dt>{label}</dt>
                <dd>{text}</dd>
            {/each}
        </dl>
    {/if}
</article>

<style>
    .driver-card {
        background: white;
        border: 2px solid #17a2b8;
        border-radius: 0.4rem;
        display: flex;
        flex-direction: column;
        color: #212529;
        padding: 0.75rem 1rem;
    }

    .lane-label {
        color: #555;
        font-size: 0.9rem;
        font-weight: 700;
        text-transform: uppercase;
    }

    .driver-heading {
        align-items: baseline;
        display: flex;
        gap: 0.75rem;
        margin-top: 0.35rem;
    }

    .car-number {
        font-size: clamp(2rem, 5vw, 3.5rem);
        font-weight: 800;
        line-height: 1;
    }

    .winner-flag {
        height: 2rem;
        width: 2rem;
    }

    .driver-name {
        font-size: clamp(1.25rem, 3vw, 2rem);
        font-weight: 700;
        line-height: 1.15;
        overflow-wrap: anywhere;
    }

    .sponsor {
        font-size: 1.25rem;
        font-weight: 700;
        margin-top: 0.5rem;
    }

    .phonetic-name {
        font-size: 1.35rem;
        font-style: italic;
        margin-top: 0.25rem;
        overflow-wrap: anywhere;
    }

    .field-label {
        font-style: normal;
        font-weight: 700;
        margin-right: 0.35rem;
    }

    .notes {
        font-size: 1.15rem;
        margin-top: 0.5rem;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
    }

    .facts {
        border-top: 1px solid #dee2e6;
        display: grid;
        font-size: 1.1rem;
        gap: 0.15rem 0.75rem;
        grid-template-columns: max-content minmax(0, 1fr);
        margin: 0.75rem 0 0;
        padding-top: 0.5rem;
    }

    .facts dt {
        color: #555;
        font-weight: 700;
    }

    .facts dd {
        margin: 0;
        overflow-wrap: anywhere;
    }

    .outcomes dd {
        font-weight: 700;
    }

    .statuses {
        display: flex;
        flex-wrap: wrap;
        gap: 0.4rem;
        margin-top: 0.75rem;
    }

    .status-badge {
        background: #6c757d;
        border-radius: 999px;
        color: white;
        font-size: 1rem;
        font-weight: 700;
        padding: 0.25rem 0.65rem;
    }

    .statuses :global(.pa-place) {
        font-size: 1rem;
        line-height: 1.5;
        padding: 0.25rem 0.65rem;
    }

    .status-badge.winner {
        background: #28a745;
    }

    /* Matches PlacementBadge. */
    .status-badge.latest {
        background: gold;
        color: #212529;
    }
</style>

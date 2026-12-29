<script>
    /**
     * The event name in the header, with a red badge counting unread notices,
     * or a black arrow when there are only read ones.
     * Selecting it shows the full name, which the header may cut off, and the
     * event's notices. Also pops up fresh notices as they arrive.
     */
    import Icon from "fa-svelte";
    import { faChevronDown } from "@fortawesome/free-solid-svg-icons/faChevronDown";
    import { pushMessage } from "#src/stores.js";
    import {
        activeNotices,
        recallIds,
        rememberIds,
        selectPopups,
    } from "#src/eventNotices.js";

    const READ_KEY = "notices:read";
    const SHOWN_KEY = "notices:shown";

    export let title = "";
    export let open = false;
    /** Called to open or close; the header decides what else closes. */
    export let onToggle = () => {};

    let readIds = recallIds(READ_KEY);
    // Kept here too, so a popup does not repeat when storage is unavailable.
    let shownIds = [];

    $: popUpNew($activeNotices);
    $: if (open) {
        readIds = rememberIds(
            READ_KEY,
            $activeNotices.map((n) => n.SK)
        );
    }
    $: unread = $activeNotices.filter((n) => !readIds.includes(n.SK)).length;

    function popUpNew(notices) {
        const popups = selectPopups(notices, {
            shown: [...shownIds, ...recallIds(SHOWN_KEY)],
            now: Date.now(),
        });
        if (popups.length === 0) return;
        const ids = popups.map((n) => n.SK);
        shownIds = [...shownIds, ...ids];
        rememberIds(SHOWN_KEY, ids);
        for (const notice of popups.reverse()) {
            pushMessage({
                key: notice.SK,
                text: `Notice: ${notice.text}`,
                type: "notice",
            });
        }
    }

    const formatTime = (epochMs) =>
        new Date(epochMs).toLocaleString([], {
            dateStyle: "medium",
            timeStyle: "short",
        });
</script>

<button
    type="button"
    class="title"
    aria-expanded={open}
    aria-controls="event-title-details"
    on:click={onToggle}
>
    <span class="name">{title}</span>
    {#if unread}
        <span class="badge-pill unread"
            >{unread}<span class="visually-hidden">&nbsp;unread notices</span
            ></span
        >
    {:else if $activeNotices.length > 0}
        <span class="badge-pill" class:flipped={open}
            ><Icon icon={faChevronDown} /><span class="visually-hidden"
                >&nbsp;notices</span
            ></span
        >
    {/if}
</button>
{#if open && $activeNotices.length > 0}
    <section id="event-title-details" class="drawer" aria-label="Event notices">
        <h2>{title}</h2>
        {#each $activeNotices as notice (notice.SK)}
            <article>
                <p>{notice.text}</p>
                <small>{formatTime(notice.at)}</small>
            </article>
        {/each}
    </section>
{:else if open}
    <button
        id="event-title-details"
        class="popover-name"
        type="button"
        aria-label="Close full event name"
        on:click={onToggle}
    >
        {title}
    </button>
{/if}

<style>
    .title {
        align-items: center;
        align-self: stretch;
        background: transparent;
        border: 0;
        color: inherit;
        cursor: pointer;
        display: flex;
        font: inherit;
        gap: 0.5rem;
        margin: 0;
        min-width: 0;
        padding: 0 0.5rem 0 0;
        text-align: left;
    }

    .title:focus-visible {
        outline: 2px solid white;
        outline-offset: 2px;
    }

    .name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .badge-pill {
        background: black;
        border-radius: 10px;
        color: white;
        flex: none;
        font-size: 13px;
        font-weight: bold;
        line-height: 20px;
        min-width: 20px;
        padding: 0 6px;
        text-align: center;
    }

    .badge-pill.unread {
        background: #c62828;
    }

    .badge-pill.flipped {
        transform: rotate(180deg);
    }

    .popover-name {
        background-color: #333;
        border: 0;
        border-radius: 4px;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
        color: white;
        cursor: pointer;
        font: inherit;
        left: 16px;
        max-width: calc(100vw - 32px);
        overflow-wrap: anywhere;
        padding: 0.5rem 0.75rem;
        position: absolute;
        text-align: left;
        top: calc(100% + 4px);
        z-index: 30;
    }

    /* Positioned against the header bar, which it hangs below. */
    .drawer {
        background: white;
        box-shadow: 0 4px 8px rgba(0, 0, 0, 0.35);
        color: black;
        left: 0;
        max-height: 60vh;
        overflow-y: auto;
        position: absolute;
        right: 0;
        top: 100%;
        z-index: 30;
    }

    h2 {
        background: #333;
        color: white;
        font-size: 1rem;
        margin: 0;
        overflow-wrap: anywhere;
        padding: 0.5rem 1rem;
    }

    article {
        border-bottom: 1px solid #ccc;
        padding: 0.75rem 1rem;
    }

    p {
        margin: 0;
        overflow-wrap: anywhere;
        white-space: pre-line;
    }

    small {
        color: #555;
    }
</style>

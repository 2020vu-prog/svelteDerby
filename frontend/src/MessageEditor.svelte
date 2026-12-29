<script>
    /**
     * Send a message as a written notice, over the PA, or both, and delete
     * posted notices. The endpoints and the page that hosts this require
     * RoutePermission.CAN_INITIATE_ANNOUNCEMENT.
     */
    import SpinnerButton from "#src/SpinnerButton.svelte";
    import { axios, pushMessage, raceConfig, userEmail } from "#src/stores.js";
    import { activeNotices, durationEnd, now } from "#src/eventNotices.js";
    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";
    import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";

    const canDeleteAny = createPermissionStore(RoutePermission.POWER);
    const MAX_NOTICE_LENGTH = 500;
    const HOUR_MS = 3600 * 1000;
    const endOfToday = () => new Date().setHours(23, 59, 59, 999);
    const EXPIRIES = [
        { label: "Until the event is archived", at: () => undefined },
        { label: "1 hour", at: () => Date.now() + HOUR_MS },
        { label: "2 hours", at: () => Date.now() + 2 * HOUR_MS },
        { label: "4 hours", at: () => Date.now() + 4 * HOUR_MS },
        { label: "End of today", at: endOfToday },
    ];
    // Entered as an ISO 8601 duration, like the timer pages' history ages.
    const CUSTOM = {
        label: "Custom",
        at: () => durationEnd(customDuration, Date.now()),
    };
    EXPIRIES.push(CUSTOM);

    let text = "";
    let expiry = EXPIRIES[0];
    let customDuration = "PT30M";
    // Neither is preselected, so nothing is published or spoken by accident.
    let asNotice = false;
    let overPa = false;
    let sending = false;
    let deletingId = "";

    $: userHash = $userEmail
        ? new EntityFactory({}).getHashFromEmail($userEmail)
        : "";

    $: tooLong = asNotice && text.trim().length > MAX_NOTICE_LENGTH;
    $: expiryInvalid =
        asNotice &&
        expiry === CUSTOM &&
        durationEnd(customDuration, $now) === null;
    // No notice outlasts the event, whose TTL is when it is archived.
    $: archiveAt = $raceConfig.TTL ? $raceConfig.TTL * 1000 : Infinity;
    $: expiresAbout = previewEnd(expiry, customDuration, archiveAt, $now);

    /** When the notice would disappear if posted now; the arguments are what
     * the answer depends on. */
    function previewEnd(option, _customDuration, latest, _now) {
        return Math.min(option.at() ?? Infinity, latest);
    }

    /** Calls the API. Reports a failure, and returns the result or null. */
    async function call(path, body) {
        try {
            const { data } = await $axios.post($raceConfig.baseUrl + path, {
                orgId: $raceConfig.orgId,
                orgIz: $raceConfig.orgIz,
                ...body,
            });
            return data;
        } catch (err) {
            // The axios interceptor rejects with a string that it has
            // already shown.
            if (typeof err !== "string") {
                pushMessage({
                    text: `Request failed: ${err.response?.data?.error || err.message}`,
                    type: "error",
                });
            }
            return null;
        }
    }

    async function send() {
        sending = true;
        const result = asNotice
            ? await call("/addEventNotice", {
                  text,
                  expiresAt: expiry.at(),
                  announce: overPa,
              })
            : await call("/initiateAnnouncement", {
                  paMessage: `<speak>${EntityFactory.escapeXml(text)}</speak>`,
              });
        if (result) report(Boolean(result.announced));
        sending = false;
    }

    /** Tells what was sent, and clears the form unless nothing was. */
    function report(announced) {
        const paFailed = overPa && !announced;
        let message = overPa ? "Sent to the PA." : "Notice posted.";
        if (asNotice && overPa) message = "Notice posted and sent to the PA.";
        if (paFailed) {
            message = asNotice
                ? "Notice posted, but it could not be announced over the PA."
                : "It could not be announced over the PA.";
        }
        pushMessage({ text: message, type: paFailed ? "error" : "success" });
        if (paFailed && !asNotice) return;
        text = "";
        asNotice = false;
        overPa = false;
    }

    async function remove(notice) {
        if (!window.confirm("Delete this notice?")) return;
        deletingId = notice.SK;
        if (await call("/deleteEventNotice", { id: notice.SK })) {
            pushMessage({ text: "Notice deleted.", type: "success" });
        }
        deletingId = "";
    }

    const formatTime = (epochMs) =>
        new Date(epochMs).toLocaleString([], {
            dateStyle: "medium",
            timeStyle: "short",
        });
</script>

<label for="announcement">Message</label>
<textarea
    id="announcement"
    class="form-control"
    rows="4"
    disabled={sending}
    bind:value={text}></textarea>
<div class="choices">
    <label>
        <input type="checkbox" disabled={sending} bind:checked={asNotice} />
        Show as a notice
    </label>
    <label>
        <input type="checkbox" disabled={sending} bind:checked={overPa} />
        Announce over the PA
    </label>
</div>
{#if asNotice}
    <div class="expiry">
        <label for="noticeExpiry">Show for</label>
        <select
            id="noticeExpiry"
            aria-describedby="noticeExpiryHint"
            disabled={sending}
            bind:value={expiry}
        >
            {#each EXPIRIES as option}
                <option value={option}>{option.label}</option>
            {/each}
        </select>
        {#if expiry === CUSTOM}
            <input
                type="text"
                class="duration"
                aria-label="Custom duration"
                aria-describedby="noticeExpiryHint"
                aria-invalid={expiryInvalid}
                disabled={sending}
                bind:value={customDuration}
            />
        {/if}
        <small id="noticeExpiryHint" class="hint">
            {#if expiryInvalid}
                Enter a duration such as PT90M (90 minutes), PT3H (3 hours) or
                P1DT12H (1 day, 12 hours).
            {:else if expiresAbout !== Infinity}
                Expires about {formatTime(expiresAbout)}
            {/if}
        </small>
        {#if tooLong}
            <small class="hint" role="alert">
                Notices are limited to {MAX_NOTICE_LENGTH} characters. This has
                {text.trim().length}.
            </small>
        {/if}
    </div>
{/if}
<SpinnerButton
    disabled={!text.trim() || !(asNotice || overPa) || tooLong || expiryInvalid}
    spinning={sending}
    onClick={send}
>
    Send
</SpinnerButton>

{#if $activeNotices.length > 0}
    <h4 class="current">Current Notices</h4>
{/if}
{#each $activeNotices as notice (notice.SK)}
    <div class="notice">
        <div>
            <p>{notice.text}</p>
            <small>
                Posted {formatTime(notice.at)}{#if notice.expiresAt}, expires {formatTime(
                        notice.expiresAt
                    )}{/if}
            </small>
        </div>
        {#if $canDeleteAny || (userHash && notice.byH === userHash)}
            <SpinnerButton
                btnClass="btn-danger"
                spinning={deletingId === notice.SK}
                onClick={() => remove(notice)}
            >
                Delete
            </SpinnerButton>
        {/if}
    </div>
{/each}

<style>
    .choices,
    .expiry {
        align-items: center;
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem 1.5rem;
        margin: 0.5rem 0;
    }

    .expiry {
        column-gap: 0.5rem;
    }

    .current {
        margin-top: 1.5rem;
    }

    .duration {
        margin: 0;
        width: 8rem;
    }

    .hint {
        flex-basis: 100%;
    }

    .notice {
        align-items: center;
        border-top: 1px solid #ccc;
        display: flex;
        gap: 0.5rem;
        justify-content: space-between;
        padding: 0.5rem 0;
    }

    p {
        margin: 0;
        overflow-wrap: anywhere;
        white-space: pre-line;
    }
</style>

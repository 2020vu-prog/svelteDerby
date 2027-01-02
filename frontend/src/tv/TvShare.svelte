<script>
    import log from "loglevel";
    import QRCode from "qrcode";
    import { raceConfig } from "#src/stores.js";

    let svg = "";

    // Opens the app with this event selected, as the Preferences QR code does.
    $: url = $raceConfig.orgId
        ? `${window.location.origin}/#/as/${$raceConfig.orgIz}/${$raceConfig.orgId}`
        : "";
    $: draw(url);

    async function draw(target) {
        svg = "";
        if (!target) return;
        try {
            const drawn = await QRCode.toString(target, {
                type: "svg",
                margin: 1,
            });
            if (target === url) svg = drawn;
        } catch (err) {
            log.error("TV view: could not make the QR code", err);
        }
    }
</script>

{#if svg}
    <div class="share">
        <p>Scan to view live results on your phone</p>
        <div class="code" role="img" aria-label="QR code for this event">
            {@html svg}
        </div>
    </div>
{/if}

<style>
    .share {
        align-items: center;
        align-self: flex-end;
        border: 0.1em solid #212529;
        border-radius: 0.4em;
        display: flex;
        flex-shrink: 0;
        gap: 0.5em;
        padding: 0.3em 0.3em 0.3em 0.7em;
    }

    p {
        font-size: 0.9em;
        font-weight: 700;
        line-height: 1.25;
        margin: 0;
        max-width: 7.5em;
    }

    /* As large as the chart can spare: it is scanned from across a room. */
    .code {
        height: 6.5em;
        width: 6.5em;
    }

    .code :global(svg) {
        display: block;
        height: 100%;
        width: 100%;
    }
</style>

<script>
    /** QR code and share button linking others to the selected event. */
    import log from "loglevel";
    import QRCode from "qrcode";
    import { developerMode, raceConfig } from "#src/stores.js";

    const { origin, hostname } = window.location;
    let qrSvg = "";

    $: url = `${origin}/#/as/${$raceConfig.orgIz}/${$raceConfig.orgId}`;
    $: renderQr(url);

    async function renderQr(target) {
        try {
            const svg = await QRCode.toString(target, { type: "svg" });
            if (target === url) qrSvg = svg; // not outdated by another event
        } catch (err) {
            log.error("Unable to create the sharing QR code:", err);
        }
    }

    async function nativeShare() {
        try {
            await navigator.share({
                text: "Soap Box Derby race results! Click the link to watch live.",
                url,
            });
        } catch (err) {
            log.debug("sharing err/abort:", err);
        }
    }
</script>

<div class="sharing">
    <div class="qr">
        {@html qrSvg}
    </div>
    <h3>{hostname}</h3>
    {#if $developerMode}
        <h6>{url}</h6>
    {/if}
    <button on:click={nativeShare}
        >Share <img style="width: 20px" src="share-solid.svg" alt="" /></button
    >
</div>
<hr />

<style>
    .sharing {
        text-align: center;
    }

    .qr {
        margin: 0 auto;
        max-width: 400px;
    }
</style>

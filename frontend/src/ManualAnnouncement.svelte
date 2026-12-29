<script>
    import log from "loglevel";

    import MessageEditor from "#src/MessageEditor.svelte";
    import Walkup from "#src/Walkup.svelte";
    import { raceConfig, pushMessage, axios } from "#src/stores.js";

    const RESET_POLLY = "ResetPollyAA466430-D313-488D-A485-22CC00FE84B0";

    async function announce(text) {
        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            paMessage: `<speak>${text}</speak>`,
        };
        try {
            await $axios.post(
                $raceConfig.baseUrl + "/initiateAnnouncement",
                req
            );
            pushMessage({
                text: `Announcement Requested.`,
                type: "success",
            });
        } catch (e) {
            //interceptor handles messaging
            log.debug("axios err:", e);
        }
    }

    const nowHHMMSS = () => new Date().toTimeString().slice(0, 8);
</script>

<div style="width: 100%; text-align: center;">
    <h3>Announcements &amp; Notices</h3>
</div>
<MessageEditor />

<hr />

<h4>PA Tools</h4>
<br />
<button on:click={() => announce(`Test Announcement at ${nowHHMMSS()}`)}
    >Test Announcement</button
>
<button on:click={() => announce(RESET_POLLY)}>Reset Polly Bot</button>

<Walkup />

<!-- Lets the end of the page scroll clear of the floating help button. -->
<div style="height: 130px;"></div>

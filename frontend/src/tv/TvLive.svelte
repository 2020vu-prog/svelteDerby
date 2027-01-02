<script>
    import { mqttHeardAt, mqttState, nowDate } from "#src/stores.js";

    // The connection is checked every 60 seconds when nothing else is sent, and
    // the reply can take until the next check. Silence beyond that is a fault,
    // even if the connection has not been reported as closed.
    const SILENCE_MS = 130000;

    let online = navigator.onLine;

    $: heard = $nowDate.getTime() - $mqttHeardAt < SILENCE_MS;
    $: status =
        $mqttState === "off"
            ? { name: "off", label: "Live updates off" }
            : $mqttState === "live" && heard && online
              ? { name: "live", label: "Live" }
              : { name: "down", label: "Reconnecting" };
</script>

<svelte:window
    on:online={() => (online = true)}
    on:offline={() => (online = false)}
/>

<div class={`status ${status.name}`} role="status">
    <span class="dot"></span>{status.label}
</div>

<style>
    .status {
        align-items: center;
        background: white;
        display: flex;
        font-size: 0.8em;
        font-weight: 700;
        gap: 0.4em;
        line-height: 1.5;
        position: absolute;
        right: 0.7em;
        top: 0.7em;
    }

    .dot {
        background: #6c757d;
        border-radius: 50%;
        height: 0.8em;
        width: 0.8em;
    }

    .live .dot {
        animation: pulse 1.5s ease-in-out infinite;
        background: #1e9e3e;
    }

    .down {
        color: #b02a37;
    }

    .down .dot {
        background: #b02a37;
    }

    @keyframes pulse {
        50% {
            opacity: 0.15;
        }
    }
</style>

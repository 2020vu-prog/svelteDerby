import { cleanup, render } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, expect, it } from "vitest";
import { mqttHeardAt, mqttState } from "#src/stores.js";
import TvLive from "#src/tv/TvLive.svelte";

afterEach(() => {
    cleanup();
    mqttState.set("down");
    mqttHeardAt.set(0);
});

async function show(state, heardAt) {
    mqttState.set(state);
    mqttHeardAt.set(heardAt);
    const { container } = render(TvLive);
    await tick();
    return container.querySelector('[role="status"]');
}

it("is live while the server is being heard from", async () => {
    const status = await show("live", Date.now());
    expect(status.textContent).toContain("Live");
    expect(status.classList.contains("live")).toBe(true);
});

it("is not live once a connection that looks open goes silent", async () => {
    const status = await show("live", Date.now() - 10 * 60 * 1000);
    expect(status.textContent).toContain("Reconnecting");
});

it("says when the connection is down or turned off", async () => {
    expect((await show("down", Date.now())).textContent).toContain(
        "Reconnecting"
    );
    cleanup();
    expect((await show("off", 0)).textContent).toContain("Live updates off");
});

import { render, fireEvent, waitFor, cleanup } from "@testing-library/svelte";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { writable } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    developerMode: writable(true), // shows the link as text
    raceConfig: writable({}),
}));

import EventSharing from "#src/EventSharing.svelte";
import { raceConfig } from "#src/stores.js";

beforeEach(() => raceConfig.set({ orgIz: "IL:CHI", orgId: "IL:CHI.1" }));
afterEach(cleanup);

describe("event sharing", () => {
    it("shares a link that selects the event", async () => {
        navigator.share = vi.fn();
        const view = render(EventSharing);
        const url = `${window.location.origin}/#/as/IL:CHI/IL:CHI.1`;
        expect(view.getByText(url)).toBeTruthy();
        await fireEvent.click(view.getByRole("button", { name: "Share" }));
        expect(navigator.share).toHaveBeenCalledWith(
            expect.objectContaining({ url })
        );
        delete navigator.share;
    });

    it("draws a new QR code when the event changes", async () => {
        const view = render(EventSharing);
        const qr = () => view.container.querySelector(".qr").innerHTML;
        await waitFor(() => expect(qr()).toContain("<svg"));
        const first = qr();
        raceConfig.set({ orgIz: "IL:CHI", orgId: "IL:CHI.2" });
        await waitFor(() => expect(qr()).not.toBe(first));
    });
});

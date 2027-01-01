import { render, fireEvent, waitFor, cleanup } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

const { get, pushMessage } = vi.hoisted(() => ({
    get: vi.fn(),
    pushMessage: vi.fn(),
}));
vi.mock("#src/stores.js", async () => {
    const { readable } = await import("svelte/store");
    return {
        axios: readable({ get }),
        raceConfig: readable({ baseUrl: "/api", orgId: "org", orgIz: "iz" }),
        theme: readable("blue"),
        pushMessage,
    };
});

import TimerSelection from "#src/TimerSelection.svelte";

const timer = (id, minutesAgo) => ({
    PK: "TimerList:",
    SK: id,
    clientId: id,
    connectAt: new Date(Date.now() - minutesAgo * 60 * 1000).toISOString(),
});

async function renderLoaded(props = {}) {
    const view = render(TimerSelection, {
        isProtobuf: "true",
        activeTimerKey: "",
        ...props,
    });
    const button = await view.findByRole("button", { name: /Refresh Timers/ });
    return { view, button };
}

beforeEach(() => {
    vi.resetAllMocks();
});
afterEach(cleanup);

describe("TimerSelection refresh", () => {
    it("shows timers that connected after the first load", async () => {
        get.mockResolvedValueOnce({ data: [timer("alpha", 10)] });
        const { view, button } = await renderLoaded();
        expect(view.getAllByRole("radio")).toHaveLength(1);

        get.mockResolvedValueOnce({
            data: [timer("alpha", 10), timer("bravo", 1)],
        });
        await fireEvent.click(button);

        await view.findByLabelText(/bravo/);
        expect(get).toHaveBeenCalledTimes(2);
        expect(get).toHaveBeenLastCalledWith(
            "/api/getActivePbTimers?orgIz=iz&orgId=org"
        );
    });

    it("keeps the chosen timer checked when a refresh reorders the list", async () => {
        get.mockResolvedValueOnce({ data: [timer("alpha", 10)] });
        const onTimerSelected = vi.fn();
        const { view, button } = await renderLoaded({ onTimerSelected });
        await fireEvent.click(view.getByLabelText(/alpha/));
        expect(onTimerSelected).toHaveBeenCalledTimes(1);
        await view.rerender({ activeTimerKey: "alpha" });

        // bravo is newer, so it takes alpha's place at the top
        get.mockResolvedValueOnce({
            data: [timer("alpha", 10), timer("bravo", 1)],
        });
        await fireEvent.click(button);

        const bravo = await view.findByLabelText(/bravo/);
        expect(view.getAllByRole("radio")[0]).toBe(bravo);
        expect(bravo).not.toBeChecked();
        expect(view.getByLabelText(/alpha/)).toBeChecked();
    });

    // TimerConfig does not pass an unsaved choice back as activeTimerKey.
    it("keeps an unsaved choice on its timer when the parent does not echo it", async () => {
        const legacy = (id) => ({
            SK: id,
            sha: `sha-${id}`,
            hostname: id,
            connectAt: new Date().toISOString(),
        });
        get.mockResolvedValueOnce({ data: [legacy("bravo")] });
        const { view, button } = await renderLoaded({ isProtobuf: "" });
        await fireEvent.click(view.getByLabelText(/bravo/));

        get.mockResolvedValueOnce({ data: [legacy("alpha"), legacy("bravo")] });
        await fireEvent.click(button);

        expect(await view.findByLabelText(/alpha/)).not.toBeChecked();
        expect(view.getByLabelText(/bravo/)).toBeChecked();
    });

    it("keeps the list and allows another try when a refresh fails", async () => {
        get.mockResolvedValueOnce({ data: [timer("alpha", 10)] });
        const { view, button } = await renderLoaded();

        get.mockRejectedValueOnce(new Error("offline"));
        await fireEvent.click(button);

        await waitFor(() =>
            expect(pushMessage).toHaveBeenCalledWith(
                expect.objectContaining({ type: "error" })
            )
        );
        await waitFor(() => expect(button).toBeEnabled());
        expect(view.getByLabelText(/alpha/)).toBeInTheDocument();
    });

    it("offers a refresh when the first load fails", async () => {
        get.mockRejectedValueOnce(new Error("offline"));
        const { view, button } = await renderLoaded();
        expect(view.getByText(/could not be loaded/)).toBeInTheDocument();

        get.mockResolvedValueOnce({ data: [timer("alpha", 10)] });
        await fireEvent.click(button);

        await view.findByLabelText(/alpha/);
        expect(view.queryByText(/could not be loaded/)).toBeNull();
    });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tutorial as Timer } from "@rr1.us/timer_protobuf";
import { Base64 } from "js-base64";
import { push } from "svelte-spa-router";
import { get } from "svelte/store";
import { db } from "#src/eventDb.js";
import { querystring } from "#src/routes/routerStores.js";
import { axios, raceConfig } from "#src/stores.js";
import TimerConfigElapsed from "#src/TimerConfigElapsed.svelte";
import TimerConfigList from "#src/TimerConfigList.svelte";

vi.mock("#src/TimerPbHealth.svelte", () => ({ default: () => {} }));
vi.mock("#src/routes/routerStores.js", async () => {
    const { writable } = await import("svelte/store");
    return { location: writable("/"), querystring: writable("") };
});
vi.mock("svelte-spa-router", async (original) => ({
    ...(await original()),
    pop: vi.fn(),
    push: vi.fn(),
}));

const { LanePhotoEyes, RampPhotoEyes } = Timer.SensorLogic;
const record = (config) => ({
    SK: config.timerName,
    at: 5,
    timerName: config.timerName,
    pb: Base64.fromUint8Array(
        Timer.TimerConfig.encode(Timer.TimerConfig.create(config)).finish()
    ),
});
const finish = record({
    timerName: "Finish",
    seq: 900,
    timerMqttClientId: "pi-1",
    sensorLogic: LanePhotoEyes,
    useGpsTime: true,
    maxTrackSeconds: 90,
    timerConfigLanePhotoEye: {
        clearMS: 6000,
        minCarLenMS: 9,
        maxCarLenMS: 700,
        maxPerfCount: 3,
    },
});
const ramp = record({
    timerName: "Ramp",
    seq: 100,
    timerMqttClientId: "pi-2",
    sensorLogic: RampPhotoEyes,
    deleted: true,
});
const connected = {
    clientId: "pi-1",
    ipAddress: "10.0.0.5",
    connectAt: new Date(Date.now() - 60000).toISOString(),
};
let post;

beforeEach(async () => {
    vi.restoreAllMocks();
    push.mockClear();
    querystring.set("");
    raceConfig.set({ orgIz: "Org", orgId: "Org.event", baseUrl: "/app" });
    await db.TimerPbConfig.clear();
    vi.spyOn(get(axios), "get").mockImplementation(async () => ({
        data: [{ ...connected }],
    }));
    post = vi.spyOn(get(axios), "post").mockResolvedValue({});
});
const saved = () =>
    Timer.TimerConfig.decode(Base64.toUint8Array(post.mock.calls[0][1].pb));

describe("TimerConfigList", () => {
    it("lists timers from the ramp to the finish and opens one", async () => {
        await db.TimerPbConfig.bulkPut([finish, ramp]);
        const { container } = render(TimerConfigList);
        await screen.findByText("Finish");

        const names = [...container.querySelectorAll("b")];
        expect(names.map((name) => name.textContent)).toEqual([
            "Ramp",
            "Finish",
        ]);
        expect(screen.getAllByText("Inactive")).toHaveLength(1);
        expect(screen.getByText(/Sequence 900 · PhotoEye/)).toBeTruthy();

        await fireEvent.click(screen.getByText("Finish"));
        expect(push).toHaveBeenCalledWith(
            "/timerConfigElapsed?timerName=Finish&timerId=pi-1"
        );
    });

    it("says when there are no timers", async () => {
        render(TimerConfigList);
        expect(await screen.findByText("No timers yet.")).toBeTruthy();
    });
});

describe("TimerConfigElapsed", () => {
    it("adds the chosen timer as the finish line timer", async () => {
        render(TimerConfigElapsed);
        expect(screen.getByText("Add Timer")).toBeTruthy();
        await screen.findByDisplayValue("Finish"); // defaults are loaded
        await fireEvent.click(await screen.findByLabelText(/pi-1/));
        await fireEvent.click(screen.getByRole("button", { name: "Add" }));

        await waitFor(() => expect(post).toHaveBeenCalledOnce());
        expect(saved()).toMatchObject({
            timerName: "Finish",
            seq: 900,
            timerMqttClientId: "pi-1",
            useGpsTime: true,
            maxTrackSeconds: 120,
            timerConfigLanePhotoEye: { clearMS: 7000, maxPerfCount: 2 },
        });
    });

    it("loads every setting and saves the edited ones", async () => {
        await db.TimerPbConfig.bulkPut([finish]);
        querystring.set("timerName=Finish&timerId=pi-1");
        render(TimerConfigElapsed);

        const clear = await screen.findByLabelText(/Clear Time/);
        await waitFor(() => expect(clear.value).toBe("6000"));
        expect(screen.getByLabelText(/Shortest Car/).value).toBe("9");
        expect(screen.getByLabelText(/Longest Car/).value).toBe("700");
        expect(screen.getByLabelText(/Max Perfs/).value).toBe("3");
        expect(screen.getByLabelText(/Slowest Run/).value).toBe("90");
        expect(screen.getByLabelText(/Timer Name/).disabled).toBe(true);

        await fireEvent.input(clear, { target: { value: "5000" } });
        await fireEvent.click(screen.getByLabelText(/Use GPS time/));
        await fireEvent.click(screen.getByLabelText(/Inactive/));
        await fireEvent.click(screen.getByRole("button", { name: "Update" }));

        await waitFor(() => expect(post).toHaveBeenCalledOnce());
        expect(post.mock.calls[0][1].at).toBe(5);
        expect(saved()).toMatchObject({
            useGpsTime: false,
            deleted: true,
            maxTrackSeconds: 90,
            timerConfigLanePhotoEye: {
                clearMS: 5000,
                minCarLenMS: 9,
                maxCarLenMS: 700,
                maxPerfCount: 3,
            },
        });
    });

    it("keeps lane 2 opposite to lane 1 on an opposed starter", async () => {
        render(TimerConfigElapsed);
        await screen.findByDisplayValue("Finish"); // defaults are loaded
        await fireEvent.change(screen.getByLabelText(/Timer Type/), {
            target: { selectedIndex: 2 },
        });
        const lane1 = await screen.findByLabelText(/Lane 1 With Paddles Up/);
        const lane2 = screen.getByLabelText(/Lane 2 With Paddles Up/);
        const shown = (select) => select.selectedOptions[0].textContent;
        await waitFor(() => expect(shown(lane2)).toBe("Clear"));
        await fireEvent.change(lane1, { target: { selectedIndex: 1 } });
        await waitFor(() => expect(shown(lane2)).toBe("Blocked"));
    });
});

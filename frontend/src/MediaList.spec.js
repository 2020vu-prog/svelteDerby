import { fireEvent, render, screen } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { push } from "svelte-spa-router";
import { get } from "svelte/store";
import MediaList from "#src/MediaList.svelte";
import {
    axios,
    mediaFileType,
    mediaFilter,
    raceConfig,
    videoHref,
} from "#src/stores.js";

vi.mock("svelte-spa-router", async (original) => ({
    ...(await original()),
    push: vi.fn(),
}));

const meta = (value) =>
    `__${encodeURIComponent(JSON.stringify(value)).replaceAll("%", "_")}__`;
const noon = new Date(2026, 4, 2, 12).getTime();
const clip = `media/Org.event/MQTT-1_${meta({ p: "Left", ss: noon, toMs: 5000, n: "Finish" })}.webm`;
const announcement = `media/Org.event/msg/${noon}.mp3`;
const older = "media/Org.event/RP-22-crash.webm";
const item = (Key, at) => ({ Key, LastModified: new Date(at).toISOString() });

function show(items) {
    vi.spyOn(get(axios), "get").mockResolvedValue({ data: items });
    return render(MediaList, { params: { dbName: "*", dbKey: "*" } });
}

describe("MediaList", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        push.mockClear();
        raceConfig.set({ orgIz: "Org", orgId: "Org.event", baseUrl: "/app" });
        mediaFileType.set("Webm");
        mediaFilter.set("");
    });

    it("names the items and groups them by day, newest first", async () => {
        const { container } = show([
            item(older, noon - 86400000),
            item(announcement, noon),
            item(clip, noon + 60000),
        ]);
        await screen.findByText("Finish Left");

        const names = [...container.querySelectorAll(".media-name")];
        expect(names.map((name) => name.textContent)).toEqual([
            "Finish Left",
            "Announcement",
            "RP-22-crash.webm",
        ]);
        expect(screen.getByText("12:00:05")).toBeTruthy();
        expect(container.querySelectorAll(".annotation")).toHaveLength(2);
    });

    it("plays announcements in the list and opens videos in the viewer", async () => {
        const { container } = show([
            item(announcement, noon),
            item(clip, noon),
        ]);

        await fireEvent.click(await screen.findByText("Announcement"));
        expect(container.querySelector("audio").getAttribute("src")).toBe(
            `/${announcement}`
        );
        expect(push).not.toHaveBeenCalled();
        await fireEvent.click(screen.getByText("Announcement"));
        expect(container.querySelector("audio")).toBeNull();

        await fireEvent.click(screen.getByText("Finish Left"));
        expect(get(videoHref)).toBe(`/${clip}`);
        expect(push).toHaveBeenCalledWith("/mediaDemo");
    });

    it("filters by the shown name and says when nothing matches", async () => {
        show([item(announcement, noon), item(clip, noon)]);
        await screen.findByText("Finish Left");

        mediaFilter.set("announce");
        expect(await screen.findByText("Announcement")).toBeTruthy();
        expect(screen.queryByText("Finish Left")).toBeNull();

        mediaFilter.set("zzz");
        expect(await screen.findByText(/No media matches/)).toBeTruthy();
    });

    it("says when there is no media", async () => {
        show([]);
        expect(await screen.findByText("No media found.")).toBeTruthy();
    });
});

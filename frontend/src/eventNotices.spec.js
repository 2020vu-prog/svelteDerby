import { render, cleanup, fireEvent } from "@testing-library/svelte";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { get, writable } from "svelte/store";

vi.mock("#src/stores.js", () => ({
    axios: writable({ post: vi.fn() }),
    doRefreshBlocks: writable(0),
    pushMessage: vi.fn(),
    raceConfig: writable({}),
    roleMap: writable({}),
    theme: writable("blue"),
    userEmail: writable(""),
}));

import MessageEditor from "#src/MessageEditor.svelte";
import EventTitle from "#src/EventTitle.svelte";
import { db } from "#src/eventDb.js";
import { durationEnd, FRESH_MS, selectActive } from "#src/eventNotices.js";
import {
    axios,
    doRefreshBlocks,
    pushMessage,
    raceConfig,
    roleMap,
    userEmail,
} from "#src/stores.js";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";
import RoleName from "../../backend/modules/lambdaDerby/src/shared/RoleName.js";

const ME = "me@example.com";
// A new event per test: the stores outlive a test, and filter by event.
let orgId = "event0";
let eventCount = 0;
const hash = (email) => new EntityFactory({}).getHashFromEmail(email);
const notice = (SK, extra = {}) => ({
    SK,
    orgId,
    text: `Text ${SK}`,
    at: Date.now(),
    byH: hash("other@example.com"),
    ...extra,
});
const refresh = () => doRefreshBlocks.update((n) => n + 1);
const settle = () => new Promise((resolve) => setTimeout(resolve, 600));

beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await db.EventNotice.clear();
    orgId = `event${++eventCount}`;
    raceConfig.set({ orgId, orgIz: "TestOrg", baseUrl: "/app" });
    userEmail.set("");
    roleMap.set({});
});
afterEach(cleanup);

it("selects this event's live notices, newest first", () => {
    const notices = [
        notice("old", { at: 1 }),
        notice("new", { at: 2, expiresAt: 101 }),
        notice("expired", { expiresAt: 100 }),
        notice("deleted", { del: true }),
        notice("elsewhere", { orgId: "other" }),
    ];
    expect(selectActive(notices, orgId, 100).map((n) => n.SK)).toEqual([
        "new",
        "old",
    ]);
});

it.each([
    ["PT90M", 5400000],
    [" p1dt2h ", 93600000],
    ["PT0S", null],
    ["90", null],
    ["", null],
    ["PT9999999999999H", null],
])("reads the duration %j", (duration, ms) => {
    const now = Date.UTC(2027, 0, 1);
    expect(durationEnd(duration, now)).toBe(ms && now + ms);
});

describe("event title", () => {
    const show = (props) => render(EventTitle, { title: "My Derby", ...props });
    const badge = /My Derby.*unread notices/;
    const arrow = /^My Derby\s+notices$/;

    it("shows only the full name when there are no notices", async () => {
        const view = show({ open: true });
        await settle();
        expect(view.getByRole("button", { name: "My Derby" })).toBeTruthy();
        expect(
            view.getByRole("button", { name: "Close full event name" })
        ).toBeTruthy();
        expect(view.queryByRole("region")).toBeNull();
    });

    it("toggles when the name is selected", async () => {
        const onToggle = vi.fn();
        const view = show({ onToggle });
        await fireEvent.click(view.getByText("My Derby"));
        expect(onToggle).toHaveBeenCalledTimes(1);
    });

    it("counts unread notices until opened, across reloads", async () => {
        await db.EventNotice.bulkPut([notice("a"), notice("b")]);
        const view = show();
        const button = await view.findByRole("button", { name: badge });
        expect(button).toHaveTextContent("2");
        await view.rerender({ open: true });
        expect(view.getByText("Text a")).toBeTruthy();
        expect(view.queryByRole("button", { name: badge })).toBeNull();
        expect(view.getByRole("button", { name: arrow })).toBeTruthy();
        cleanup();

        const reloaded = show();
        expect(
            await reloaded.findByRole("button", { name: arrow })
        ).toBeTruthy();
        expect(reloaded.queryByRole("button", { name: badge })).toBeNull();
    });

    it("pops up a fresh notice once, even after a reload", async () => {
        const view = show();
        await db.EventNotice.put(notice("a"));
        refresh();
        await view.findByRole("button", { name: badge });
        expect(pushMessage).toHaveBeenCalledTimes(1);
        expect(pushMessage.mock.calls[0][0]).toMatchObject({
            text: "Notice: Text a",
            type: "notice",
        });
        refresh();
        await settle();
        cleanup();
        await show().findByRole("button", { name: badge });
        expect(pushMessage).toHaveBeenCalledTimes(1);
    });

    it("does not pop up old notices", async () => {
        await db.EventNotice.put(
            notice("old", { at: Date.now() - FRESH_MS - 1 })
        );
        await show().findByRole("button", { name: badge });
        expect(pushMessage).not.toHaveBeenCalled();
    });

    it("hides every notice once the event is archived", async () => {
        await db.EventNotice.put(notice("a"));
        const view = show({ open: true });
        await view.findByText("Text a");
        raceConfig.update((config) => ({ ...config, archived: "true" }));
        await vi.waitFor(() => expect(view.queryByText("Text a")).toBeNull());
    });

    it("pops up the poster's own notice too", async () => {
        userEmail.set(ME);
        await db.EventNotice.put(notice("mine", { byH: hash(ME) }));
        await show().findByRole("button", { name: badge });
        expect(pushMessage).toHaveBeenCalledTimes(1);
    });

    it("does not show a notice deleted later in the same load", async () => {
        const view = show();
        await db.EventNotice.put(notice("a"));
        refresh();
        await db.EventNotice.put(notice("a", { del: true }));
        refresh();
        await settle();
        expect(pushMessage).not.toHaveBeenCalled();
        expect(view.queryByRole("button", { name: badge })).toBeNull();
    });
});

describe("editor", () => {
    const check = (view, label) => fireEvent.click(view.getByLabelText(label));
    const NOTICE = "Show as a notice";
    const PA = "Announce over the PA";
    const setRole = (role) => {
        userEmail.set(ME);
        roleMap.set({ [ME]: { TestOrg: [role] } });
    };

    it("posts text with the chosen expiry", async () => {
        setRole(RoleName.REGISTRATION);
        const { post } = get(axios);
        post.mockResolvedValue({ data: { status: "ok" } });
        const view = render(MessageEditor);
        const button = view.getByRole("button", { name: "Send" });
        expect(button).toBeDisabled();
        const box = view.getByLabelText("Message");
        await fireEvent.input(box, { target: { value: "Rain delay" } });
        expect(button).toBeDisabled(); // nowhere to send it yet
        expect(view.queryByLabelText("Show for")).toBeNull();
        await check(view, NOTICE);
        const select = view.getByLabelText("Show for");
        select.selectedIndex = 1;
        await fireEvent.change(select);
        const before = Date.now();
        await fireEvent.click(button);

        const [url, body] = post.mock.calls[0];
        expect(url).toBe("/app/addEventNotice");
        expect(body).toMatchObject({
            orgId,
            text: "Rain delay",
            announce: false,
        });
        expect(body.expiresAt).toBeGreaterThanOrEqual(before + 3600000);
        await vi.waitFor(() => expect(box.value).toBe(""));
        // Not left on for the next message.
        expect(view.getByLabelText(NOTICE)).not.toBeChecked();
    });

    it("previews the expiry of every option, up to the archive time", async () => {
        const at = (ms) =>
            `Expires about ${new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
        const archiveAt = Date.now() + 90 * 60 * 1000;
        raceConfig.update((c) => ({ ...c, TTL: archiveAt / 1000 }));
        const view = render(MessageEditor);
        await check(view, NOTICE);
        const select = view.getByLabelText("Show for");
        const hint = async (index) => {
            select.selectedIndex = index;
            await fireEvent.change(select);
            return view.getByText(/Expires about/).textContent.trim();
        };
        expect(await hint(0)).toBe(at(archiveAt));
        expect([at(Date.now() + 3600000), at(Date.now() + 3590000)]).toContain(
            await hint(1)
        );
        // 2 hours would outlast the event.
        expect(await hint(2)).toBe(at(archiveAt));
    });

    it("accepts a custom duration, and blocks an invalid one", async () => {
        setRole(RoleName.REGISTRATION);
        const { post } = get(axios);
        post.mockResolvedValue({ data: { status: "ok" } });
        const view = render(MessageEditor);
        await fireEvent.input(view.getByLabelText("Message"), {
            target: { value: "Rain delay" },
        });
        await check(view, NOTICE);
        const select = view.getByLabelText("Show for");
        select.selectedIndex = select.options.length - 1;
        await fireEvent.change(select);
        const custom = view.getByLabelText("Custom duration");
        const button = view.getByRole("button", { name: "Send" });

        await fireEvent.input(custom, { target: { value: "90 minutes" } });
        expect(button).toBeDisabled();
        expect(view.getByText(/Enter a duration such as/)).toBeTruthy();

        await fireEvent.input(custom, { target: { value: "pt90m" } });
        expect(view.getByText(/Expires about/)).toBeTruthy();
        const before = Date.now();
        await fireEvent.click(button);
        const { expiresAt } = post.mock.calls[0][1];
        expect(expiresAt).toBeGreaterThanOrEqual(before + 5400000);
        expect(expiresAt).toBeLessThan(before + 5460000);
    });

    it.each([
        [true, "a.mp3", "Notice posted and sent to the PA.", "success"],
        [
            true,
            false,
            "Notice posted, but it could not be announced over the PA.",
            "error",
        ],
        [false, "a.mp3", "Sent to the PA.", "success"],
        [false, undefined, "It could not be announced over the PA.", "error"],
    ])(
        "announces (as a notice too: %s) with outcome %s",
        async (asNotice, announced, text, type) => {
            setRole(RoleName.ANNOUNCER);
            const { post } = get(axios);
            post.mockResolvedValue({ data: { announced } });
            const view = render(MessageEditor);
            const box = view.getByLabelText("Message");
            await fireEvent.input(box, { target: { value: "Hot dogs & pop" } });
            if (asNotice) await check(view, NOTICE);
            await check(view, PA);
            await fireEvent.click(view.getByRole("button", { name: "Send" }));
            await vi.waitFor(() =>
                expect(pushMessage).toHaveBeenCalledWith({ text, type })
            );

            expect(post).toHaveBeenCalledTimes(1);
            const [url, body] = post.mock.calls[0];
            if (asNotice) {
                expect(url).toBe("/app/addEventNotice");
                expect(body.announce).toBe(true);
            } else {
                expect(url).toBe("/app/initiateAnnouncement");
                expect(body.paMessage).toBe(
                    "<speak>Hot dogs &amp; pop</speak>"
                );
            }
            // Kept for another try only if nothing at all was sent.
            const sent = asNotice || Boolean(announced);
            expect(box.value).toBe(sent ? "" : "Hot dogs & pop");
        }
    );

    it("limits the length of notices only", async () => {
        const view = render(MessageEditor);
        await fireEvent.input(view.getByLabelText("Message"), {
            target: { value: "x".repeat(501) },
        });
        const button = view.getByRole("button", { name: "Send" });
        await check(view, PA);
        expect(button).toBeEnabled();
        await check(view, NOTICE);
        expect(button).toBeDisabled();
        expect(view.getByRole("alert")).toHaveTextContent("This has 501");
    });

    it.each([
        // The axios interceptor has already shown an error it rejects with.
        ["Frozen", []],
        [
            { response: { data: { error: "Not yours" } } },
            [{ text: "Request failed: Not yours", type: "error" }],
        ],
        [
            new Error("Network Error"),
            [{ text: "Request failed: Network Error", type: "error" }],
        ],
    ])("keeps the text when refused with %j", async (rejection, messages) => {
        get(axios).post.mockRejectedValue(rejection);
        const view = render(MessageEditor);
        const box = view.getByLabelText("Message");
        await fireEvent.input(box, { target: { value: "Rain delay" } });
        await check(view, NOTICE);
        const button = view.getByRole("button", { name: "Send" });
        await fireEvent.click(button);
        await vi.waitFor(() => expect(button).toBeEnabled());
        expect(pushMessage.mock.calls.map(([m]) => m)).toEqual(messages);
        expect(box.value).toBe("Rain delay");
    });

    it.each([
        [RoleName.ANNOUNCER, 1],
        [RoleName.REGISTRATION, 1],
        [RoleName.POWER, 2],
    ])("offers %s %i of 2 deletes", async (role, count) => {
        setRole(role);
        await db.EventNotice.bulkPut([
            notice("mine", { byH: hash(ME) }),
            notice("theirs"),
        ]);
        const view = render(MessageEditor);
        await view.findByText("Text theirs");
        expect(view.getAllByRole("button", { name: "Delete" })).toHaveLength(
            count
        );
    });
});

import { beforeEach, expect, test, vi } from "vitest";
import { get, writable } from "svelte/store";
import EntityFactory from "../../backend/modules/lambdaDerby/src/shared/EntityFactory.js";

vi.mock("#src/stores.js", () => ({
    driverMap: writable({}),
    userEmail: writable(""),
}));

import { driverMap, userEmail } from "#src/stores.js";
import { myDrivers } from "#src/myDrivers.js";

const hash = (email) => new EntityFactory({}).getHashFromEmail(email);
const mine = { number: "1", maintainerHashes: [hash("me@example.com")] };
const theirs = { number: "2", maintainerHashes: [hash("other@example.com")] };
const unassigned = { number: "3" };

beforeEach(() => {
    driverMap.set({ 1: mine, 2: theirs, 3: unassigned });
    userEmail.set("me@example.com");
});

test("only includes drivers delegated to the logged-in user", () => {
    expect(get(myDrivers)).toEqual([mine]);
});

test("is empty when logged out", () => {
    userEmail.set("");
    expect(get(myDrivers)).toEqual([]);
});

test("updates when a driver is delegated or removed", () => {
    const counts = [];
    const unsubscribe = myDrivers.subscribe((list) => counts.push(list.length));
    driverMap.set({ 2: theirs });
    driverMap.set({ 1: mine, 2: theirs });
    unsubscribe();
    expect(counts).toEqual([1, 0, 1]);
});

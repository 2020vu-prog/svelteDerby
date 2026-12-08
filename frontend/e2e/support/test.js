const base = require("@playwright/test");
const {
    READ_ONLY_ROUTES,
    apiRouteName,
    readSharedEvent,
} = require("./sharedEvent");

const API_REQUEST = /\/app\/[A-Za-z]+(\?|$)/;

// The app's API GETs carry a `cache` query parameter that is empty unless the
// operator has asked for fresh data, so a just-created event or chart can be
// served stale from the CDN for a while. The flows create their own data
// moments before looking for it, so every API GET gets a unique `cache` value,
// which is what the app itself does when its cache is disabled.
const test = base.test.extend({
    page: async ({ page }, use) => {
        await page.route(API_REQUEST, (route) => {
            const request = route.request();
            // fallback, not continue, so the sharedEvent guard on the
            // context still sees the request
            if (request.method() !== "GET") return route.fallback();
            const url = new URL(request.url());
            if (url.searchParams.has("cache")) {
                url.searchParams.set("cache", `e2e${Date.now()}`);
                return route.fallback({ url: url.toString() });
            }
            return route.fallback();
        });
        await use(page);
    },

    // The run's shared event (see support/sharedEvent.js). Requests from this
    // test's pages to routes that may change it are blocked, and the test then
    // fails, naming them.
    sharedEvent: async ({ context }, use, testInfo) => {
        const shared = readSharedEvent();
        const blocked = [];
        await context.route(API_REQUEST, (route) => {
            const request = route.request();
            const name = apiRouteName(request.url());
            if (READ_ONLY_ROUTES.has(name)) return route.fallback();
            blocked.push(`${request.method()} /${name}`);
            return route.abort("blockedbyclient");
        });
        await use(shared);
        if (blocked.length) {
            throw new Error(
                `"${testInfo.title}" uses the shared e2e event, which must not change, ` +
                    `but sent ${[...new Set(blocked)].join(", ")}. ` +
                    "Give the test its own event with createEventFixture, " +
                    "or add the route to READ_ONLY_ROUTES if it really changes nothing."
            );
        }
    },
});

module.exports = { test, expect: base.expect };

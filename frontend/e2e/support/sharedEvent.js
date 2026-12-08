const fs = require("fs");
const path = require("path");

// One event per run, made in global setup with drivers 100, 109 and 333 and a
// chart whose heat 01 is pending, for the tests that only read their event.
// Those tests must not change it, or they would break each other in ways that
// are hard to trace. So the `sharedEvent` fixture (support/test.js) blocks
// every API request whose route is not listed here, and fails the test that
// sent it, naming the route. A test that has to write gets its own event from
// createEventFixture.
const sharedEventFile = path.resolve(__dirname, "../.auth/shared-event.json");

// Routes that do not change event data. A route missing from this list is
// treated as a write, so a new route is blocked until it is added here.
const READ_ONLY_ROUTES = new Set([
    "getAwsConfig",
    "getDist",
    "getOrgRoles",
    "listOrgConfig",
    "listOrgEvents",
    "downloadCsv",
    "getDerbyMainVersion",
    // a lookup of a delegation token, before the claim
    "getDriverDelegationToken",
    "getActiveTimers",
    "getActivePbTimers",
    "listOrgUser",
    "getPhaseElapsed",
    "ddbQuery",
    "getNextOnBlocks",
    "getRaceHistory",
    "getTimerHistory",
    "getTimerPbHistory",
    "listMediaPrefix",
    "listChartTypes",
    "requestMqttSubPermission",
    "requestVideoUpload",
    "requestServerEpochMS",
    // speech and the PA broadcast; nothing is stored on the event
    "initiateAnnouncement",
    "requestTts",
]);

function readSharedEvent() {
    if (!fs.existsSync(sharedEventFile)) {
        throw new Error(
            `No shared event at ${sharedEventFile}; global setup creates it when test credentials are available`
        );
    }
    return JSON.parse(fs.readFileSync(sharedEventFile, "utf8"));
}

/** The API route a request URL calls, e.g. "addBlocks" for .../app/addBlocks?x. */
function apiRouteName(url) {
    return new URL(url).pathname.split("/").pop();
}

module.exports = {
    READ_ONLY_ROUTES,
    apiRouteName,
    readSharedEvent,
    sharedEventFile,
};

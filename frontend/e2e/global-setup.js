const fs = require("fs");
const path = require("path");
const { chromium } = require("@playwright/test");
const { loadCredentials } = require("./support/credentials");
const { signIn } = require("./support/login");
const { createEventFixture } = require("./support/fixture");
const { sharedEventFile } = require("./support/sharedEvent");

const stateFile = path.resolve(__dirname, ".auth/state.json");

// Signs in once, through the real hosted login page, and saves the browser
// state so every logged-in spec starts already authenticated. Without test
// credentials it saves an empty state and those specs skip themselves.
// It also creates the run's one shared event, used by the tests that only
// read their event (see support/sharedEvent.js).
module.exports = async (config) => {
    fs.rmSync(stateFile, { force: true });
    fs.rmSync(sharedEventFile, { force: true });
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const credentials = loadCredentials();
    if (!credentials) {
        // An empty signed-out state, so the configured path always exists.
        fs.writeFileSync(
            stateFile,
            JSON.stringify({ cookies: [], origins: [] })
        );
        return;
    }

    const baseURL = config.projects[0].use.baseURL;
    const browser = await chromium.launch();
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    await signIn(page, credentials);
    await context.storageState({ path: stateFile });

    const shared = await createEventFixture(page, context.request, {
        label: "shared",
        chart: true,
    });
    fs.writeFileSync(
        sharedEventFile,
        JSON.stringify({
            orgIz: shared.orgIz,
            orgId: shared.orgId,
            eventName: shared.eventName,
            drivers: shared.drivers,
            chartId: shared.chartId,
            chartName: shared.chartName,
        })
    );
    await browser.close();
};
module.exports.stateFile = stateFile;

const { test, expect } = require("./support/test");
const { loadCredentials } = require("./support/credentials");
const { createEventFixture } = require("./support/fixture");
const { selectEvent } = require("./support/ui");

// First-load gap (docs/TODO/DynamoMainBatchedDistributionProposal.md): a
// client that opens an event right after a record was written must show that
// record within a bounded time after the pipeline distributes it, with no
// manual refresh, whether the envelope was published before or after the
// client subscribed. The fixture here does not wait for distribution.
test.skip(
    !loadCredentials(),
    "needs test credentials (see e2e/support/credentials.js)"
);

test("a record written just before the event is opened appears without a refresh", async ({
    page,
    request,
}) => {
    await page.goto("/");
    const fixture = await createEventFixture(page, request, {
        label: "first-load gap",
        waitForDistribution: false,
    });

    await selectEvent(page, fixture.eventName);
    await page.goto("/#/raceStandingAdd/RacePhase");

    // The Add Blocks form looks a car up only when a key is pressed, so it
    // does not redraw when a record arrives later. Enter the car again on
    // each attempt: the check is whether the app has the record, within 10
    // seconds of the write, with no refresh of the event.
    await expect(async () => {
        await page.locator("#cn1").fill("");
        await page.locator("#cn1").pressSequentially("100");
        await expect(page.getByText(fixture.drivers[100])).toBeVisible({
            timeout: 500,
        });
    }).toPass({ timeout: 10000, intervals: [250] });
});

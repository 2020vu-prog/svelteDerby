<script>
    /**
     * Downloads of the selected event's data. Race phases are available
     * to everyone who can view the event; the other exports need POWER.
     */
    import log from "loglevel";
    import { stringify as csvStringify } from "csv-stringify/sync";

    import SpinnerButton from "#src/SpinnerButton.svelte";
    import TransferRow from "#src/TransferRow.svelte";
    import {
        driverMap,
        pushMessage,
        raceConfig,
        racePhaseMap,
    } from "#src/stores.js";
    import { downloadFile } from "#src/utils.js";
    import { driverCsvRows } from "#src/driverCsv.js";
    import {
        elapsedCsvRows,
        phaseCsvRows,
        timedPhases,
    } from "#src/raceExports.js";
    import {
        createPermissionStore,
        RoutePermission,
    } from "#src/routes/frontendPermissions.js";

    const canExportDrivers = createPermissionStore(RoutePermission.POWER);
    const canExportElapsed = createPermissionStore(RoutePermission.POWER);
    let finishBlocksInput;

    const downloadCsv = (filename, rows) =>
        downloadFile(filename, csvStringify(rows, { quoted: true }));

    function downloadDriverCsv() {
        downloadCsv(
            `drivers-${$raceConfig.name}.csv`,
            driverCsvRows(Object.values($driverMap))
        );
    }
    function downloadDriverJson() {
        downloadFile(
            `drivers-${$raceConfig.name}.json`,
            JSON.stringify($driverMap)
        );
    }
    function downloadPhases() {
        downloadCsv(
            `RR1-Phases-${$raceConfig.orgId}.csv`,
            phaseCsvRows(timedPhases($racePhaseMap))
        );
    }
    // Timer data is not part of the event's synced data, so it comes from a
    // finish blocks file: a JSON list of { SK, fbList } records, where SK is
    // the race phase's key.
    async function downloadElapsed(event) {
        const [file] = event.target.files;
        event.target.value = ""; // so the same file can be chosen again
        if (!file) return;
        try {
            const records = JSON.parse(await file.text());
            const fbListByPhase = new Map(
                records.map(({ SK, fbList }) => [SK, fbList])
            );
            const entries = timedPhases($racePhaseMap)
                .filter((phase) => fbListByPhase.get(phase.SK))
                .map((phase) => ({
                    phase,
                    finishBlocks: JSON.parse(fbListByPhase.get(phase.SK)),
                }));
            if (entries.length === 0) {
                throw new Error("the file has no times for this event");
            }
            downloadCsv(
                `RR1-Elapsed-${$raceConfig.orgId}.csv`,
                elapsedCsvRows(entries)
            );
        } catch (err) {
            log.error("Elapsed times export failed:", err);
            pushMessage({
                text: `Elapsed times download failed: ${err.message || err}`,
                type: "error",
            });
        }
    }
</script>

{#if $canExportDrivers}
    <TransferRow
        title="Drivers"
        description="CSV for editing in a spreadsheet, or JSON for copying full records to another event."
    >
        <SpinnerButton onClick={downloadDriverCsv}>CSV</SpinnerButton>
        <SpinnerButton onClick={downloadDriverJson}>JSON</SpinnerButton>
    </TransferRow>
{/if}
<TransferRow
    title="Race Phases"
    description="Cars, winning lane, and time difference for every timed phase."
>
    <SpinnerButton onClick={downloadPhases}>CSV</SpinnerButton>
</TransferRow>
{#if $canExportElapsed}
    <TransferRow
        title="Elapsed Times"
        description="Split and elapsed times for each lane. Choose the event's finish blocks JSON file to convert it."
    >
        <SpinnerButton onClick={() => finishBlocksInput.click()}
            >CSV</SpinnerButton
        >
    </TransferRow>
    <input
        bind:this={finishBlocksInput}
        aria-label="Finish blocks file"
        accept="application/json,.json"
        type="file"
        hidden
        on:change={downloadElapsed}
    />
{/if}

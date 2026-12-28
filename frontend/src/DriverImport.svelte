<script>
    /**
     * Bulk driver import (CSV and JSON) into the selected event. The host
     * decides who sees it; its endpoint, /addBulk, requires
     * RoutePermission.POWER.
     */
    import log from "loglevel";
    import { tick } from "svelte";
    import { parse as csvParse } from "csv-parse/sync";

    import SpinnerButton from "#src/SpinnerButton.svelte";
    import { axios, raceConfig, pushMessage } from "#src/stores.js";
    import TransferRow from "#src/TransferRow.svelte";
    import {
        DRIVER_CSV_FIELDS,
        DRIVER_CSV_HEADERS,
        MAINTAINER_HASHES_FIELD,
    } from "#src/driverCsv.js";

    const onFileSelected = (e) => {
        let selectedFile = e.target.files[0];
        // Reset so re-selecting the exact same file (e.g. after fixing and
        // re-saving it) still fires this handler -- the browser doesn't
        // emit `change` again otherwise, since the input's value is
        // unchanged from its perspective.
        e.target.value = "";
        if (!selectedFile) return;

        const isCsv = InputFileContentType === "csv";
        const importType = isCsv ? "CSV" : "JSON";
        let reader = new FileReader();
        reader.onerror = () => {
            log.error(`Driver ${importType} file read failed:`, reader.error);
            pushMessage({
                text: `Driver ${importType} upload failed: could not read the file.`,
                type: "error",
            });
        };
        reader.onload = async (e) => {
            log.debug("OFS:", e.target.result);
            if (isCsv) csvUploadSpinning = true;
            else jsonUploadSpinning = true;
            try {
                await fmtAndPostDrivers(e.target.result);
            } catch (err) {
                log.error(`Driver ${importType} upload failed:`, err);
                pushMessage({
                    text: `Driver ${importType} upload failed: ${err.message || err}`,
                    type: "error",
                });
            } finally {
                if (isCsv) csvUploadSpinning = false;
                else jsonUploadSpinning = false;
            }
        };
        // readAsText (not readAsBinaryString, which maps raw bytes 1:1 to
        // char codes instead of decoding text): a CSV/JSON file exported
        // from Excel/Sheets is commonly UTF-8 with a BOM, and can contain
        // multi-byte characters in names -- readAsBinaryString mangles both.
        reader.readAsText(selectedFile);
    };
    async function fmtAndPostDrivers(rawData) {
        log.debug("OFS fmtAndPostDrivers:", rawData);
        if (InputFileContentType == "json") {
            await fmtAndPostJson(rawData);
        }
        if (InputFileContentType == "csv") {
            await fmtAndPostCsv(rawData);
        }
    }
    async function fmtAndPostCsv(rawData) {
        log.debug("fmtAndPostCsv:", rawData);
        // Strip a leading UTF-8 BOM -- common in CSVs exported from
        // Excel/Sheets. Left in place, it prepends to the first header
        // cell (e.g. "\uFEFFCarNumber"), which then silently fails the
        // exact-match lookup below and drops that column for every row.
        const cleanedData = rawData.replace(/^\uFEFF/, "");
        const records = csvParse(cleanedData, {
            columns: true,
            skip_empty_lines: true,
            trim: true,
        });
        const jrecList = [];

        log.debug("fmtAndPostCsv p:", JSON.stringify(records));
        records.forEach((crec) => {
            const drvr = {
                // placeholders: backend will overwrite
                orgId: "Test.4b117",
                orgIz: "Test",
                PK: "Test.4b117:PTCP",
            };
            for (const [fldName, fldValue] of Object.entries(crec)) {
                const targetField = Object.hasOwn(DRIVER_CSV_FIELDS, fldName)
                    ? DRIVER_CSV_FIELDS[fldName]
                    : undefined;
                if (!targetField) continue; // unrecognized column header
                if (targetField === MAINTAINER_HASHES_FIELD) {
                    drvr[targetField] = fldValue
                        ? fldValue.split(";").filter(Boolean)
                        : [];
                } else {
                    drvr[targetField] = fldValue;
                }
            }
            if (drvr.name && drvr.number) {
                jrecList.push(drvr);
            }
        });
        log.debug("fmtAndPostCsv j:", JSON.stringify(jrecList));

        if (jrecList.length === 0) {
            pushMessage({
                text: `No valid driver rows found in the CSV. Check that the header row matches: ${DRIVER_CSV_HEADERS.join(", ")}.`,
                type: "error",
            });
            return;
        }

        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            bulk: jrecList,
        };

        await postDrivers(req, {
            importType: "CSV",
            intendedCount: jrecList.length,
        });
    }
    async function fmtAndPostJson(rawData) {
        const bulkObject = JSON.parse(rawData);
        const bulk = Object.values(bulkObject);

        if (bulk.length === 0) {
            pushMessage({
                text: "No driver records found in the JSON file.",
                type: "error",
            });
            return;
        }

        const req = {
            orgId: $raceConfig.orgId,
            orgIz: $raceConfig.orgIz,
            bulk,
        };

        await postDrivers(req, {
            importType: "JSON",
            intendedCount: bulk.length,
        });
    }
    async function postDrivers(
        data,
        { importType = "Driver", intendedCount } = {}
    ) {
        log.debug("OFS postDrivers:", data);
        log.debug("addBulk begin: ", data);
        try {
            const response = await $axios.post(
                $raceConfig.baseUrl + "/addBulk",
                data,
                {
                    headers: {
                        // Overwrite Axios's automatically set Content-Type
                        "Content-Type": "application/json",
                    },
                }
            );
            // The backend silently drops individually-invalid rows rather
            // than erroring, so a successful HTTP response doesn't mean
            // every row was actually added -- surface the real count
            // instead of unconditionally reporting success.
            const addedCount =
                response.data && typeof response.data.count === "number"
                    ? response.data.count
                    : intendedCount;
            if (intendedCount !== undefined && addedCount < intendedCount) {
                pushMessage({
                    text:
                        addedCount === 0
                            ? `${importType} upload failed: none of the ${intendedCount} row(s) were valid.`
                            : `${importType} upload: only ${addedCount} of ${intendedCount} row(s) were added; the rest were invalid and skipped.`,
                    type: "error",
                });
                return;
            }
            pushMessage({
                text: `${importType} upload: ${addedCount} driver(s) added.`,
                type: "success",
            });
        } catch (err) {
            log.debug(`${importType} addBulk failed: ` + err);
            pushMessage({
                text: `${importType} upload failed: ${err.message || err}`,
                type: "error",
            });
        }
    }
    let InputFileContentType = ""; // "csv" | "json"
    let csvUploadSpinning = false;
    let jsonUploadSpinning = false;
    // "application/csv" isn't a registered MIME type (the real one is
    // "text/csv") and browsers inconsistently honor it when filtering the
    // file picker -- pair it with the extension so both a MIME-aware and an
    // extension-only picker filter correctly.
    $: fileInputAccept =
        InputFileContentType === "csv"
            ? "text/csv,.csv"
            : InputFileContentType === "json"
              ? "application/json,.json"
              : "";
    async function uploadDriverJson() {
        InputFileContentType = "json";
        await tick();
        document.getElementById("driverJsonFileTag").click();
    }
    async function uploadDriverCsv() {
        InputFileContentType = "csv";
        await tick();
        document.getElementById("driverJsonFileTag").click();
    }
</script>

<TransferRow
    title="Drivers"
    description="Adds drivers and updates existing car numbers. Save spreadsheets as CSV UTF-8."
>
    <SpinnerButton onClick={uploadDriverCsv} spinning={csvUploadSpinning}>
        CSV
    </SpinnerButton>
    <SpinnerButton onClick={uploadDriverJson} spinning={jsonUploadSpinning}>
        JSON
    </SpinnerButton>
</TransferRow>

<!-- this is unstyled file input tag, so hide it!-->
<div style="height: 0px;width:0px; overflow:hidden;">
    <input
        id="driverJsonFileTag"
        name="driverJsonFileTag"
        accept={fileInputAccept}
        type="file"
        on:change={(e) => onFileSelected(e)}
    />
</div>

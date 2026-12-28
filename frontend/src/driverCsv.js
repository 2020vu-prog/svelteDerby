/** Driver CSV layout: column headers and the Participant fields they map to. */
export const DRIVER_CSV_FIELDS = {
    CarNumber: "number",
    ShortName: "name",
    Sponsor: "spon",
    Notes: "notes",
    PhoneticType: "pType",
    PhoneticName: "pName",
    WalkupLink: "wLink",
    MaintainerHashes: "maintainerHashes",
};
export const DRIVER_CSV_HEADERS = Object.keys(DRIVER_CSV_FIELDS);

// The only non-scalar field: a semicolon-joined cell instead of a plain
// column value.
export const MAINTAINER_HASHES_FIELD = "maintainerHashes";

/** Header row plus one row per driver. */
export function driverCsvRows(drivers) {
    return [
        DRIVER_CSV_HEADERS,
        ...drivers.map((driver) =>
            Object.values(DRIVER_CSV_FIELDS).map((field) =>
                field === MAINTAINER_HASHES_FIELD
                    ? Array.from(driver[field] || []).join(";")
                    : driver[field]
            )
        ),
    ];
}

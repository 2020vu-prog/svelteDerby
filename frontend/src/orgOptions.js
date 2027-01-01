import { normalizeBlockChecks } from "../../backend/modules/lambdaDerby/src/shared/blockChecks.js";

const DEFAULT_EVENT_SECONDS = 24 * 3600; // what the server uses when an org has no defaultTTL

/**
 * Converts an organization's stored options to form values, filling in the
 * defaults for organizations that never set them.
 *
 * @param {Object} [orgConfig] One organization from `/listOrgConfig`.
 */
export function getOrgOptions(orgConfig = {}) {
    return {
        lcl1: String(orgConfig.lcl1 ?? true).toLowerCase() === "true",
        pending1Race: orgConfig.pendingRule !== "1Pair",
        paUri: orgConfig.paUri || "",
        blockChecksText: normalizeBlockChecks(orgConfig.blockChecks).join("\n"),
        eventDays: (orgConfig.defaultTTL || DEFAULT_EVENT_SECONDS) / 86400,
    };
}

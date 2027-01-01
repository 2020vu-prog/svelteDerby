"use strict";

/**
 * Cleans a list of Add Blocks checks (the labels staff must tick before a race
 * can be added to the blocks): trims each one and drops blanks and repeats.
 *
 * @param {*} checks
 * @returns {string[]} Empty when `checks` is not a list.
 */
function normalizeBlockChecks(checks) {
    if (!Array.isArray(checks)) return [];
    const labels = checks.map((check) => String(check ?? "").trim());
    return [...new Set(labels.filter(Boolean))];
}

module.exports = { normalizeBlockChecks };

"use strict";
/**
 * sqsCcaMain: writes an event's final archive (CCF) when requested on the
 * cache-alignment queue. Routine consolidation (CCA) no longer exists.
 */
const log = require("loglevel");
const { createDefaultDeps, writeFinalArchive } = require("./finalArchive.js");

log.setLevel(process.env.LogLevel || log.levels.INFO);

const deps = createDefaultDeps();

exports.handler = async (event) => {
    for (const { body } of event.Records ?? []) {
        let request;
        try {
            request = JSON.parse(body);
        } catch (err) {
            // Redelivery cannot fix it.
            log.error("Unreadable request:", body, err);
            continue;
        }
        if (request?.ccType !== "CCF") {
            log.info("Ignoring request:", request?.ccType, request?.orgId);
            continue;
        }
        // Not caught: a failed final archive must be redelivered by SQS.
        await writeFinalArchive(request, deps);
    }
    return {};
};

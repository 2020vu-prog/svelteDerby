"use strict";

const crypto = require("crypto");
const log = require("loglevel");
const { escapeXml } = require("./shared/EntityFactory.js");
const RoutePermission = require("./shared/RoutePermission.js");
const { hasPermission } = require("./shared/PermissionLookup.js");

const MAX_NOTICE_LENGTH = 500;

/**
 * Written notices shown to everyone viewing an event, optionally also spoken
 * over the PA when posted.
 */
class EventNoticeService {
    constructor(ddbUtils, newAnnounceResults) {
        this.ddbUtils = ddbUtils;
        this.newAnnounceResults = newAnnounceResults;
    }

    registerRoutes(router, { buildResponse }) {
        router.register("/addEventNotice", {
            permission: RoutePermission.CAN_INITIATE_ANNOUNCEMENT,
            handler: async (event, context) =>
                buildResponse(
                    await this.add(JSON.parse(event.body || "{}"), context)
                ),
        });
        router.register("/deleteEventNotice", {
            permission: RoutePermission.CAN_INITIATE_ANNOUNCEMENT,
            handler: async (event, context) =>
                buildResponse(
                    await this.logicalDelete(
                        JSON.parse(event.body || "{}"),
                        context
                    )
                ),
        });
        return router;
    }

    async add(json, context) {
        const text = typeof json.text === "string" ? json.text.trim() : "";
        if (!text) {
            return { status: "error", error: "Missing notice text." };
        }
        if (text.length > MAX_NOTICE_LENGTH) {
            return {
                status: "error",
                error: `Notices are limited to ${MAX_NOTICE_LENGTH} characters.`,
            };
        }
        const notice = {
            PK: `${context.orgId}:Notice`,
            SK: `${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
            text,
        };
        if (json.expiresAt != null) {
            if (
                !Number.isSafeInteger(json.expiresAt) ||
                json.expiresAt <= Date.now()
            ) {
                return {
                    status: "error",
                    error: "The expiry must be in the future.",
                };
            }
            notice.expiresAt = json.expiresAt;
        }
        const result = await this.write(notice);
        if (result.status === "ok" && json.announce === true) {
            result.announced = await this.announce(text, context.orgId);
        }
        return result;
    }

    /** Speaks the text over the PA. The notice is already saved, so a failure
     * is returned as false instead of failing the request. */
    async announce(text, orgId) {
        try {
            const announceResults = this.newAnnounceResults();
            const mp3Path = await announceResults.submitToPolly(
                `<speak>${escapeXml(text)}</speak>`,
                orgId
            );
            if (!mp3Path) return false;
            await announceResults.propagateIotGeneric(orgId, mp3Path);
            return true;
        } catch (err) {
            log.error("Notice PA announcement failed:", orgId, err);
            return false;
        }
    }

    /** Posters may delete their own notices; power users may delete any. */
    async logicalDelete(json, context) {
        const id = typeof json.id === "string" ? json.id : "";
        if (!id) {
            return { status: "error", error: "Missing notice id." };
        }
        const notice = await this.ddbUtils.ddbQueryPkSk(
            `${context.orgId}:Notice`,
            id
        );
        if (!notice) {
            return { status: "error", error: "Notice not found." };
        }
        const isOwn =
            Boolean(notice.byH) &&
            notice.byH ===
                this.ddbUtils
                    .getEntityFactory()
                    .getHashFromEmail(context.email);
        if (
            !isOwn &&
            !hasPermission(context.roleList, RoutePermission.POWER.toString())
        ) {
            return {
                statusCode: 403,
                status: "error",
                error: "You can only delete your own notices.",
            };
        }
        if (notice.del) {
            return { status: "ok", id };
        }
        // A tombstone, so the deletion reaches viewers like any other update.
        notice.del = true;
        return this.write(notice);
    }

    /** Uses addBulk because its count reveals a failed write; addSingle's
     * result does not. */
    async write(notice) {
        const { count } = await this.ddbUtils.addBulk({ bulk: [notice] });
        return count === 1
            ? { status: "ok", id: notice.SK }
            : { status: "error", error: "The notice was not saved." };
    }
}

module.exports = EventNoticeService;

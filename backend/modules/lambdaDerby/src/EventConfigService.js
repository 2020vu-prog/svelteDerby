"use strict";
const log = require("loglevel");
const { PublishCommand: SnsPublishCommand } = require("@aws-sdk/client-sns");
const { getSourceName } = require("./utils");
const RoleName = require("./shared/RoleName.js");
const { normalizeBlockChecks } = require("./shared/blockChecks.js");

const ORG_CONFIG_PK = "OrgConfig";
// Event ids are `${orgIz}.${suffix}`, so an orgIz can't contain a dot.
const ORG_IZ_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_-]*$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;
// Events freeze an hour before their TTL.
const MIN_EVENT_TTL_SECONDS = 2 * 3600;
const NEW_ORG_EVENT_TTL_SECONDS = 14 * 24 * 3600;

const badRequest = (error) => ({ statusCode: 400, error });

/** Validates and picks the organization options present in a request. */
function parseOrgOptions(json) {
    const options = {};
    if (json.orgName !== undefined) {
        options.orgName = String(json.orgName).trim();
    }
    if (json.paUri !== undefined) options.paUri = String(json.paUri).trim();
    if (json.lcl1 !== undefined) {
        options.lcl1 = String(json.lcl1);
        if (!["true", "false"].includes(options.lcl1)) {
            return { error: "Invalid lcl1" };
        }
    }
    if (json.pendingRule !== undefined) {
        options.pendingRule = json.pendingRule;
        if (!["1Race", "1Pair"].includes(options.pendingRule)) {
            return { error: "Invalid pendingRule" };
        }
    }
    if (json.defaultTTL !== undefined) {
        options.defaultTTL = json.defaultTTL;
        if (
            !Number.isInteger(options.defaultTTL) ||
            options.defaultTTL < MIN_EVENT_TTL_SECONDS
        ) {
            return { error: "Invalid defaultTTL" };
        }
    }
    if (json.blockChecks !== undefined) {
        options.blockChecks = normalizeBlockChecks(json.blockChecks);
    }
    return { options };
}

class EventConfigService {
    constructor({
        ddbUtils,
        snsClient,
        logUtils,
        requestContext,
        timerConfigService,
        newAnnounceResults,
        orgUserService,
    }) {
        this.ddbUtils = ddbUtils;
        this.snsClient = snsClient;
        this.logUtils = logUtils;
        this.requestContext = requestContext;
        this.timerConfigService = timerConfigService;
        this.newAnnounceResults = newAnnounceResults;
        this.orgUserService = orgUserService;
    }

    /**
     * Creates an organization together with its first power user. The route's
     * permission check runs against the new, still unused orgIz, so only users
     * with a global power role get here.
     */
    async addOrg(json) {
        const orgIz = String(json.orgIz || "");
        const email = String(json.powerUserEmail || "").trim();
        const displayName = String(json.powerUserDisplayName || "").trim();

        if (!ORG_IZ_PATTERN.test(orgIz)) {
            return badRequest(
                "Organization ID may only contain letters, numbers, colons, dashes and underscores"
            );
        }
        if (!EMAIL_PATTERN.test(email) || !displayName) {
            return badRequest(
                "A power user email and display name are required"
            );
        }
        const { error, options } = parseOrgOptions(json);
        if (error) return badRequest(error);
        if (!options.orgName) {
            return badRequest("Organization name is required");
        }
        if (await this.ddbUtils.ddbQueryPkSk(ORG_CONFIG_PK, orgIz)) {
            return { statusCode: 409, error: "Organization already exists" };
        }

        return await this.saveOrgRecords(orgIz, [
            {
                PK: `${orgIz}:OrgPerm`,
                SK: email,
                displayName,
                roleList: [RoleName.POWER],
            },
            {
                defaultTTL: NEW_ORG_EVENT_TTL_SECONDS,
                ...options,
                PK: ORG_CONFIG_PK,
                SK: orgIz,
            },
        ]);
    }

    /** Updates the supplied options of an existing organization. */
    async updateOrg(json) {
        const { error, options } = parseOrgOptions(json);
        if (error) return badRequest(error);
        if (options.orgName === "") {
            return badRequest("Organization name is required");
        }
        const orgConfig = await this.ddbUtils.ddbQueryPkSk(
            ORG_CONFIG_PK,
            json.orgIz
        );
        if (!orgConfig) {
            return { statusCode: 404, error: "Organization not found" };
        }
        return await this.saveOrgRecords(json.orgIz, [
            { ...orgConfig, ...options, PK: ORG_CONFIG_PK, SK: json.orgIz },
        ]);
    }

    // Organization records must not inherit the request's event: its TTL would
    // expire them, and its orgId would send them to that event's clients.
    async saveOrgRecords(orgIz, records) {
        const entityFactory = this.requestContext.getEntityFactory().copyWith({
            orgIz,
            orgId: undefined,
            TTL: undefined,
        });
        // addBulk, unlike addSingle, reports a failed write through its count.
        const { count } = await this.requestContext.withEntityFactory(
            entityFactory,
            () => this.ddbUtils.addBulk({ bulk: records })
        );
        if (count !== records.length) {
            return { statusCode: 500, error: "Unable to save organization" };
        }
        return { status: "ok", orgIz };
    }
    async addNewEventPushSns(orgId, json) {
        const AddEventSnsArn = process.env.AddEventSnsArn;
        const environ = process.env.DeployEnvironment;
        var params = {
            Message: `new event for org: ${json.orgIz}\nName: ${json.name}`,
            TopicArn: AddEventSnsArn,
            Subject: `RR1 [${environ}] new event`,

            MessageAttributes: {
                orgId: {
                    DataType: "String",
                    StringValue: orgId,
                },
            },
        };

        try {
            console.log("SNS json    AddEventSnsArn:", json);
            console.log("SNS sending AddEventSnsArn:", params);
            //console.log("SNS module1 AddEventSnsArn:", snsModule);
            const sent = await this.snsClient.send(
                new SnsPublishCommand(params)
            );
            console.log("AddEventSnsArn send Success", sent);
        } catch (err) {
            console.log("AddEventSnsArn send Error", err);
        }
    }

    async updateEventConfig(json) {
        log.debug("updateEventConfig: stub: " + JSON.stringify(json));
        json.PK = "EventConfig"; // force EventConfig
        const eventConfig = await this.ddbUtils.getEventConfigByIds({
            orgIz: json.orgIz,
            orgId: json.orgId,
        });
        if (!eventConfig) {
            return { statusCode: 404, error: "Event config not found" };
        }
        eventConfig.paUri = json.paUri;
        eventConfig.pendingRule = json.pendingRule;
        eventConfig.lcl1 = json.lcl1;
        eventConfig.name = json.name;
        // Absent from clients loaded before this setting existed.
        if (json.blockChecks !== undefined) {
            eventConfig.blockChecks = normalizeBlockChecks(json.blockChecks);
        }

        this.ddbUtils.flushEventCache(); //TODO: flush event cache in other instances of lambda...
        const eventConfigResult = await this.ddbUtils.addSingle(eventConfig);
        // Carries a new name to the open-event entry.
        if (eventConfig.archived !== "true") {
            await this.ddbUtils.putOpenEvent({
                orgIz: json.orgIz,
                orgId: json.orgId,
                name: eventConfig.name,
                TTL: eventConfig.TTL,
            });
        }
        const userDisplayNameResult =
            await this.orgUserService.refreshUserDisplayNamesFromOrgPerm({
                orgIz: eventConfig.orgIz || json.orgIz,
                orgId: eventConfig.orgId || json.orgId,
            });
        eventConfigResult.userDisplayNameResult = userDisplayNameResult;
        return eventConfigResult;
    }
    async addEventConfig(event) {
        const json = JSON.parse(event.body);

        log.debug("addEventConfig: " + JSON.stringify(json));

        const orgConfig = await this.ddbUtils.ddbQueryPkSk(
            `OrgConfig`,
            json.orgIz
        );

        json.PK = "EventConfig"; // force
        json.SK = json.orgIz + ":" + json.orgId; // force

        // Options the request leaves out come from the organization. An empty
        // paUri is a choice (no PA channel), not an omission.
        if (json.paUri === undefined) json.paUri = orgConfig.paUri;
        if (json.lcl1 === undefined && orgConfig.lcl1 !== undefined) {
            json.lcl1 = String(orgConfig.lcl1);
        }
        if (json.pendingRule === undefined && orgConfig.pendingRule) {
            json.pendingRule = orgConfig.pendingRule;
        }
        json.blockChecks = normalizeBlockChecks(
            json.blockChecks ?? orgConfig.blockChecks
        );

        log.debug(
            "addEventConfig: paUri: " +
                JSON.stringify(json) +
                ` orgConfig: ${JSON.stringify(orgConfig)} `
        );
        // use prior ttl if found (API cannot change ttl of in progress event!)
        if (!orgConfig.defaultTTL) {
            orgConfig.defaultTTL = 3600 * 24 * 1;
        }

        const nowEpochSeconds = Math.round(new Date().getTime() / 1000);
        const newTtl = nowEpochSeconds + orgConfig.defaultTTL;

        json.TTL = newTtl;

        const eventConfigEntityFactory = this.requestContext
            .getEntityFactory()
            .copyWith({
                orgId: json.orgId,
                TTL: json.TTL,
            });
        this.requestContext.setEntityFactory(eventConfigEntityFactory);
        const eventRC = await this.ddbUtils.addSingle(json);
        await this.ddbUtils.putOpenEvent(json);
        await this.logUtils.persistLogMessage({
            orgId: json.orgId,
            message: `Added event: ${json.name || json.orgId}`,
            level: "debug",
            source: getSourceName(),
            detail: {
                orgIz: json.orgIz,
                orgId: json.orgId,
                name: json.name,
            },
        });
        const userDisplayNameResult =
            await this.orgUserService.refreshUserDisplayNamesFromOrgPerm({
                orgIz: json.orgIz,
                orgId: json.orgId,
            });
        eventRC.userDisplayNameResult = userDisplayNameResult;

        await this.addNewEventPushSns(json.orgId, json);
        await this.timerConfigService.addTimerConfig(json, true); // TODO: revisit default TimerConfig?
        return eventRC;
    }

    async addParticipant2(json) {
        log.debug("addParticipant2: " + JSON.stringify(json));
        json.PK = ":PTCP"; // force Participant
        if (json.maintainerHashes === undefined && json.number != null) {
            // addSingle is a full-record PutItem -- there's no partial-attribute
            // update for entity records, so any field missing from `json` is
            // permanently erased from what's stored. Ordinary staff edits (the
            // single-driver Update form) never carry maintainerHashes in their
            // payload, so without this, saving a routine name/sponsor/notes
            // change would silently wipe out every QR-code delegation grant on
            // that driver. Preserve the existing value whenever the caller
            // doesn't explicitly supply one, same read-modify-write convention
            // DriverDelegationService uses for this same field.
            const existing = await this.ddbUtils.ddbQueryPkSk(
                `${json.orgId}:PTCP`,
                String(json.number)
            );
            if (existing && existing.maintainerHashes) {
                json.maintainerHashes = existing.maintainerHashes;
            }
        }
        return await this.ddbUtils.addSingle(json);
    }
}

module.exports = EventConfigService;

const crypto = require("crypto");
const log = require("loglevel");
const entityFactories = {};

// Participant names are typed by users; unescaped &, < or " make the SSML
// invalid and Polly rejects the whole announcement.
function escapeXml(text) {
    return String(text ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
const OrgPermEid = ":OrgPerm";
const UserDisplayNameEid = ":UserDisplayName";
const RacePhaseEid = ":RP";
const RaceStandingEid = ":RS";
const ParticipantEid = ":PTCP";
const BracketMetaDataEid = ":Bmd";
const BracketPosEid = ":Bp";
const TimerConfigEid = ":TimerConfig";
const TimerPbConfigEid = ":TimerPbConfig";
const LogMessageEid = ":LogMessage";
const cHelper = (pthis, props, optionalMembers) => {
    //console.log (pthis.constructor.members) ;

    const members = optionalMembers
        ? optionalMembers
        : pthis.constructor.members;
    for (let [key, value] of Object.entries(props)) {
        //log.debug("Chelper checking:"+key);

        if (members.includes(key)) {
            //log.debug("Chelper applying:"+key);
            pthis[key] = value;
        }
    }
};

const ByEmailHashProp = "_byEmailHash";

/**
 * Base record fields shared by DynamoDB entities built by EntityFactory.
 *
 * @typedef {Object} EntityProps
 * @property {string} [PK]
 * @property {string} [SK]
 * @property {number} [at]
 * @property {string} [by]
 * @property {string} [byH]
 * @property {string} [orgId]
 * @property {number} [TTL]
 * @property {*} [del]
 */

class EntityBase {
    static EntityBaseMembers = [
        "PK",
        "SK",
        "at",
        "by",
        "byH",
        "orgId",
        "TTL",
        "del",
    ];

    constructor(props) {
        cHelper(this, props, this.constructor.EntityBaseMembers);
    }

    preWrite() {
        this.at = new Date().getTime();
        // Rewrites may start from a prior DDB record, so clear the stale audit field.
        if (this[ByEmailHashProp]) {
            this.byH = this[ByEmailHashProp];
            delete this.by;
        } else if (this.by) {
            delete this.byH;
        }
    }

    get partitionKey() {
        return this.PK;
    }
    get sortKey() {
        return this.SK;
    }
    get lastUpdate() {
        return this.at;
    }
    get isDeleted() {
        return this.del;
    }
    set isDeleted(del) {
        this.del = del;
    }
}

/**
 * What race standings (RS) and race phases (RP) share: their notes.
 *
 * Every save moves `at`, because clients and the history tell versions of a
 * record apart by it. Saving a note must not change when the race was run, so
 * it keeps the previous `at` in `rAt` (see DdbUtils.saveRaceNotes), and any
 * other save clears that again. Use `raceAt` for the time of the race.
 *
 * @typedef {Object} RaceNote
 * @property {string} id
 * @property {string} text
 * @property {"user"|"deadHeat"|"delete"} kind who or what wrote it
 * @property {number} createdAt
 * @property {number} [editedAt]
 * @property {string} [createdBy] author's email hash, for kind "user"
 */
class NotedRaceEntity extends EntityBase {
    static notedMembers = ["notes", "rAt"];

    constructor(props) {
        super(props);
        cHelper(this, props, NotedRaceEntity.notedMembers);
    }
    preWrite() {
        super.preWrite();
        delete this.rAt;
    }
    get raceAt() {
        return this.rAt ?? this.at;
    }
    /** @param {RaceNote} note */
    addNote(note) {
        this.notes = [...(this.notes || []), note];
    }
}
const EventConfigLit = "EventConfig";
entityFactories[EventConfigLit] = class EventConfig extends EntityBase {
    static members = [
        "lcl1", // lowCarlane1
        "pendingRule", // "1Race", "1Pair"
        "orgIz", // Org Id (pending refactor)
        "name",
        "paUri", // e.g. zello:channelName
        "archived",
    ];
    static canBuild(json) {
        return json.PK && json.PK === EventConfigLit;
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = EventConfigLit;

        this.SK = this.orgIz + ":" + this.orgId;
        if (false) {
        } else if (this.pendingRule === "1Race") {
        } else if (this.pendingRule === "1Pair") {
        } else this.pendingRule = "1Race"; // default is 1Race
    }
    get classType() {
        return EventConfigLit;
    }
    get classKey() {
        return this.orgId;
    }
    checkIfFrozenOrArchived() {
        var rc = { status: "" };
        rc.freezeWarningSeconds = 3600;
        rc.secondsUntilArchive =
            this.TTL - Math.floor(new Date().getTime() / 1000);
        log.debug("Seconds until archive: ", rc.secondsUntilArchive);
        if (rc.secondsUntilArchive < 0 || this.archived === "true") {
            rc.status = "archived";
        }
        if (rc.secondsUntilArchive < rc.freezeWarningSeconds) {
            rc.status = "frozen";
        }

        return rc;
    }
};

const OrgPermLit = "OrgPerm";
/**
 * Organization permission record. SK is the user's email address and `dn` is
 * exposed through `displayName` for friendlier UI handling.
 */
entityFactories[OrgPermLit] = class OrgPerm extends EntityBase {
    static members = [
        "roleList", // e.g. zello:channelName
        "dn",
        "displayName",
    ];
    static canBuild(json) {
        return json.PK && json.PK.endsWith(OrgPermEid) && json.SK;
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        //this.PK = this.orgIz + OrgPermEid;

        // email used as SK directly
        //this.SK = this.email;
    }
    get email() {
        return this.SK;
    }
    get displayName() {
        return this.dn;
    }
    set displayName(displayName) {
        this.dn = displayName;
    }
    get classType() {
        return OrgPermLit;
    }
    get classKey() {
        return this.SK;
    }
};

const OrgConfigLit = "OrgConfig";
entityFactories[OrgConfigLit] = class OrgConfig extends EntityBase {
    static members = [
        "orgIz",
        "lcl1", // lowCarlane1
        "pendingRule", // "1Race", "1Pair"
        "defaultTTL",
        "paUri", // e.g. zello:channelName
    ];
    static canBuild(json) {
        return json.PK && json.PK === OrgConfigLit;
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = OrgConfigLit;

        this.SK = this.orgIz;
    }
    get classType() {
        return OrgConfigLit;
    }
    get classKey() {
        return this.orgIz;
    }
};

const UserDisplayNameLit = "UserDisplayName";
/**
 * Event-scoped lookup from hashed by-email value to a display name.
 *
 * @typedef {EntityProps} UserDisplayNameProps
 * @property {string} orgId event scope for the lookup record
 * @property {string} byEmailHash short hash derived from the user's email
 * @property {string} displayName user-facing display name
 *
 * PK is rewritten to `${orgId}:UserDisplayName`; SK stores byEmailHash.
 */
entityFactories[UserDisplayNameLit] = class UserDisplayName extends EntityBase {
    static members = ["byEmailHash", "displayName"];
    static canBuild(json) {
        return (
            json.PK &&
            (json.PK === UserDisplayNameLit ||
                json.PK.endsWith(UserDisplayNameEid)) &&
            (json.SK || json.byEmailHash)
        );
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + UserDisplayNameEid;
    }
    get byEmailHash() {
        return this.SK;
    }
    set byEmailHash(byEmailHash) {
        this.SK = byEmailHash;
    }
    get classType() {
        return UserDisplayNameLit;
    }
    get classKey() {
        return this.SK;
    }
};

const BracketMetaDataLit = "BracketMetaData";
entityFactories[BracketMetaDataLit] = class BracketMetaData extends EntityBase {
    static members = ["bracketName", "imgPath", "jsonPath"];
    static canBuild(json) {
        // client should populate SK for bracketMetaData!
        return json.PK && json.PK.endsWith(BracketMetaDataEid) && json.SK;
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + BracketMetaDataEid;
    }
    get classType() {
        return BracketMetaDataLit;
    }
    get classKey() {
        return this.SK;
    }
};

/*
heatStatus[hs]? seedNeeded, pendingAddPending, waiting on (A), waiting on (B), done
heatNumber[hn]: "01"

pos: [
    {

    
    id: "A"
    status: "bye/forfeit/ptcp/empty" (optional)
    ptcp: "101"
    ptcp: ":bye:"
    ptcp: "forfeit:222"
    ptcp: "100"
}
*/
const BrackePosLit = "BracketPos";
entityFactories[BrackePosLit] = class BracketPos extends EntityBase {
    static members = ["hn", "pos", "hs"];
    static canBuild(json) {
        // client should populate SK for bracketMetaData!
        return json.PK && json.PK.endsWith(BracketPosEid) && json.SK;
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + BracketPosEid;
    }
    get classType() {
        return BrackePosLit;
    }
    get classKey() {
        return this.SK;
    }
    set heatNumber(hn) {
        this.hn = hn;
    }
    get heatNumber() {
        return this.hn;
    }
    set heatStatus(hs) {
        this.hs = hs;
    }
    get heatStatus() {
        return this.hs;
    }
    set heatPositionMap(pos) {
        this.pos = pos;
    }
    get heatPositionMap() {
        return this.pos;
    }

    get isReadyToCedeUncontested() {
        const preDeterminedLoserPo = {};
        const winPo = {};
        ["A", "B"].forEach((ab) => {
            if (this.isPtcpKnown(ab)) {
                winPo[ab] = this.getPtcpObject(ab);
            }
            if (this.isPtcpUncontested(ab)) {
                preDeterminedLoserPo[ab] = this.getPtcpObject(ab);
                delete winPo[ab];
            }
        });

        // 2losers?   someone has to win...
        if (Object.keys(preDeterminedLoserPo).length === 2) {
            winPo.A = preDeterminedLoserPo.A; // arbitrary choice: TODO prioritize?
            delete preDeterminedLoserPo.A;
        }

        if (
            Object.keys(winPo).length === 1 &&
            Object.keys(preDeterminedLoserPo).length === 1
        ) {
            return {
                loser: Object.values(preDeterminedLoserPo)[0],
                winner: Object.values(winPo)[0],
            };
        } else return null;
    }
    get isReadyToAddPending() {
        return this.isPtcpValid("A") && this.isPtcpValid("B");
    }
    isPtcpValid(ab) {
        const po = this.getPtcpObject(ab);
        // ptcp objects aren't valid without a carnumber (po.ptcp)
        // use case:   undo a :Bp that had advanced, and revert it back to waiting.
        return this.isPtcpDispMatch(po, "ptcp") && po.ptcp;
    }
    isPtcpDispMatch(ptcpObject, tgtDisp) {
        const po = ptcpObject;
        return po && (po.disp === tgtDisp || po.status === tgtDisp);
    }
    isPtcpUncontested(ab) {
        const po = this.getPtcpObject(ab);
        // TODO: status is deprecated... get rid of it!
        return (
            this.isPtcpDispMatch(po, "bye") ||
            this.isPtcpDispMatch(po, "forfeit")
        );
    }
    isPtcpKnown(ab) {
        const po = this.getPtcpObject(ab);
        // TODO: status is deprecated... get rid of it!

        // TODO: should  not have disp==="ptcp" w/o a participant... but that is sneaking in.
        return (
            (this.isPtcpDispMatch(po, "ptcp") && po.ptcp) ||
            this.isPtcpDispMatch(po, "bye") ||
            this.isPtcpDispMatch(po, "forfeit")
        );
    }
    getPtcpObject(ab) {
        if (this.pos) {
            const ptcpObject = this.pos[ab];
            if (ptcpObject) {
                ptcpObject.heatLetter = ab; // not intended to be stored on DB, but used for conditional advance.
            }
            return ptcpObject;
        } else {
            return {};
        }
    }

    //safeToString
    sts(o) {
        return o ? o.toString() : null;
    }

    getPtcpObjectByPtcp(ptcp) {
        var rc = {};
        ["A", "B"].forEach((ab) => {
            if (this.sts(this.getPtcpNumber(ab)) === this.sts(ptcp)) {
                rc = this.getPtcpObject(ab);
            }
        });
        return rc;
    }
    getPtcpNumber(ab) {
        const ptcpObject = this.getPtcpObject(ab);
        return ptcpObject ? ptcpObject.ptcp : null;
    }

    //TODO: status->disp
    getPtcpStatus(ab) {
        const ptcpObject = this.getPtcpObject(ab);
        return ptcpObject ? ptcpObject.status : null;
    }
    formatSK(chartId, heatNumber) {
        SK = `${chartId}:${heatNumber}`;
    }
    //TODO chartId setter (populate this.SK chartId?)
    get chartId() {
        // expecting SK to be chartId:heatNumber
        return this.SK.replace(/:.*/, "");
    }
};

entityFactories["RacePhase"] = class RacePhase extends NotedRaceEntity {
    static members = ["cn", "phr", "rs", "pl", "Bp", "pt"];
    static canBuild(json) {
        return json.PK && json.PK.endsWith(RacePhaseEid);
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + RacePhaseEid;

        if (!this.SK) {
            this.SK = new Date().getTime() + "";
        }
    }
    get bracketPos() {
        return this.Bp;
    }
    set bracketPos(Bp) {
        return (this.Bp = Bp);
    }
    set phaseResults(results) {
        this.phr = results;
    }
    get phaseResults() {
        return this.phr;
    }
    // legacy emulation
    getPhaseDeltaMS() {
        if (!this.phr) return undefined;
        const deltaMicros = this.phr[1] - this.phr[0];
        log.debug(`getPhaseDeltaMicros ${deltaMicros}`);
        return Math.round(deltaMicros / 1000);
    }
    get carNumbers() {
        return this.cn;
    }
    set carNumbers(cn) {
        return (this.cn = cn);
    }
    get phaseLiteral() {
        return this.pl;
    }
    set phaseLiteral(pl) {
        return (this.pl = pl);
    }
    get phaseType() {
        return this.pt;
    }
    set phaseType(pt) {
        return (this.pt = pt);
    }
    get pendingNeeded() {
        if (this.pt && this.pt.startsWith("H")) {
            //hot run
            return false;
        }
        if (this.pt && this.pt.startsWith("T")) {
            //trial run
            return false;
        }
        if (this.pt && this.pt.startsWith("F")) {
            //fun run
            return false;
        }
        if (this.pt && this.pt.startsWith("Y")) {
            //bye run
            return false;
        }
        return true;
    }
    isWinner(lane, shouldWinOnTie) {
        if (!this.phr) {
            return undefined;
        }
        if (!this.pendingNeeded) {
            return undefined;
        }
        var phaseWinTime = this.getPhaseDeltaMS();

        if (phaseWinTime == 0) {
            return shouldWinOnTie;
        }

        if (lane === 1) {
            return phaseWinTime > 0;
        } else {
            return phaseWinTime < 0;
        }
    }
    get classType() {
        return "RacePhase";
    }
    get classKey() {
        return this.SK;
    }
};
entityFactories["RaceStanding"] = class RaceStanding extends NotedRaceEntity {
    static members = ["cn", "ph1", "ph2", "Bp", "tg"];
    static eid = ":RS";
    static canBuild(json) {
        return json.PK && json.PK.endsWith(RaceStandingEid);
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + RaceStandingEid;
        if (!this.SK) this.SK = new Date().getTime() + "";
    }
    nextRace() {
        if (!this.phase1Results) {
            return [...this.carNumbers];
        }
        if (!this.phase2Results) {
            return [...this.carNumbers].reverse();
        }
        return null;
    }
    // "A" or "B" phase?  (given carNumber list)
    getPhaseLiteral(phaseCarNumbers) {
        if (this.carNumbers.toString() == phaseCarNumbers.toString()) {
            return "A";
        } else {
            return "B";
        }
    }
    set phase1Results(ph1) {
        return (this.ph1 = ph1);
    }
    set phase2Results(ph2) {
        return (this.ph2 = ph2);
    }
    get phase1Results() {
        return this.ph1;
    }
    get phase2Results() {
        return this.ph2;
    }
    get carNumbers() {
        return this.cn;
    }
    set carNumbers(cn) {
        return (this.cn = cn);
    }
    get tags() {
        if (this.tg) {
            return this.tg;
        } else {
            return [{}, {}];
        }
    }
    set tags(tg) {
        return (this.tg = tg);
    }

    isOverallTie() {
        const overall = this.phase1DeltaMS + this.phase2DeltaMS;
        return overall == 0;
    }
    hasResults() {
        return this.carNumbers && this.phase1Results;
    }
    isComplete() {
        return this.carNumbers && this.phase1Results && this.phase2Results;
    }
    isPending() {
        return !this.isComplete();
    }
    // legacy emulation
    getPhaseXDeltaMS(x) {
        if (!x) return undefined;
        const deltaMicros = x[1] - x[0];

        log.debug(`phaseXDeltaMicros ${deltaMicros}`);
        return Math.round(deltaMicros / 1000);
    }
    get bracketPos() {
        return this.Bp;
    }
    set bracketPos(Bp) {
        return (this.Bp = Bp);
    }
    get phase1DeltaMS() {
        return this.getPhaseXDeltaMS(this.phase1Results);
    }
    get phase2DeltaMS() {
        if (!this.phase2Results) {
            return undefined;
        }

        // phase 2 runs with RacePhase car numbers in opposite lanes as RaceStanding.
        // this reverse hook is intended to provide consistent timer
        //   calculations b/t RP and RS, accomodating that flip.
        // the only affected value is when there is a time with .500 ms,
        // and we need to round up/down consistently.
        const p2Copy = [...this.phase2Results];
        p2Copy.reverse();
        return this.getPhaseXDeltaMS(p2Copy) * -1;
    }

    isWinner(lane, phase) {
        var phaseWinTime = this.getPhaseWinTime(phase);
        if (phaseWinTime == 0) {
            return true;
        }

        if (lane === 1) {
            return phaseWinTime > 0;
        } else {
            return phaseWinTime < 0;
        }
    }
    getPhaseWinTime(phase) {
        if (phase === 1) {
            return this.phase1DeltaMS;
        }
        if (phase === 2) {
            return this.phase2DeltaMS;
        }
        if (phase === 0) {
            return this.phase1DeltaMS + this.phase2DeltaMS;
        }
        return undefined;
    }
    getWinTime(lane, phase) {
        var phaseWinTime = this.getPhaseWinTime(phase);
        if (lane === 2) {
            phaseWinTime = phaseWinTime * -1;
        }
        if (phaseWinTime == 0) {
            return "Tied";
        }
        return phaseWinTime;
    }
    get classType() {
        return "RaceStanding";
    }
    get classKey() {
        return this.SK;
    }
};
entityFactories["Participant"] = class Participant extends EntityBase {
    static members = [
        "name",
        "number",
        "pName",
        "pType",
        "spon",
        "notes",
        "wLink",
        "maintainerHashes",
    ];
    static eid = ":PTCP";
    static canBuild(json) {
        return json.PK && json.PK.endsWith(ParticipantEid);
    }
    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + ParticipantEid;
        this.SK = this.number + "";
        // Plain string list, not a DynamoDB Set: simpler to read/write/
        // reason about (a List marshals from and to an ordinary JS array,
        // no Set-specific serialization pitfalls) at the cost of losing
        // the atomic ADD/DELETE update the Set type allowed -- claim/revoke
        // do a read-modify-write instead, same as every other field on this
        // record. Deduped so a maintainer can't accumulate the same hash
        // twice across retries.
        if (this.maintainerHashes !== undefined) {
            this.maintainerHashes = [
                ...new Set([...(this.maintainerHashes || [])].filter(Boolean)),
            ];
        }
    }
    get classType() {
        return "Participant";
    }
    get classKey() {
        return this.SK;
    }
    set walkupLink(wLink) {
        return (this.wLink = wLink);
    }
    get walkupLink() {
        return this.wLink;
    }
    set phoneticName(pName) {
        return (this.pName = pName);
    }
    get phoneticName() {
        return this.pName;
    }
    set phoneticType(pType) {
        return (this.pType = pType);
    }
    get phoneticType() {
        return this.pType;
    }
    set carSponsor(spon) {
        return (this.spon = spon);
    }
    get carSponsor() {
        return this.spon;
    }
    set carNotes(notes) {
        return (this.notes = notes);
    }
    get carNotes() {
        return this.notes;
    }
    get ssmlName() {
        if (this.pType === "X-SAMPA") {
            return `<phoneme alphabet="x-sampa" ph="${escapeXml(this.pName)}">${escapeXml(this.name)}</phoneme>`;
        } else if (this.pType === "English") {
            return escapeXml(this.pName);
        } else {
            return escapeXml(this.name);
        }
    }
};
/*
params :{
    clearMS:3000,
    maxCarLenMS: 600,
    minCarLenMS: 300,
    maxPerfCount: 1,
    lanes: ["lane1","lane2"]
}
*/
entityFactories["TimerConfig"] = class TimerConfig extends EntityBase {
    static members = [
        "clearMS",
        "maxCarLenMS",
        "minCarLenMS",
        "maxPerfCount",
        "activeUuid",
        "lanes",
        "sha",
    ];
    static eid = TimerConfigEid;
    static canBuild(json) {
        return json.PK && json.PK.endsWith(TimerConfigEid);
    }

    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + TimerConfigEid;
        this.SK = "TimerConfig";
    }
    get classType() {
        return "TimerConfig";
    }
    get classKey() {
        return this.SK;
    }
};
entityFactories["TimerPbConfig"] = class TimerPbConfig extends EntityBase {
    static members = [
        "timerName", //TODO: extract from pb??
        "pb", //TODO: base64 <->
    ];
    static eid = TimerPbConfigEid;
    static canBuild(json) {
        return json.PK && json.PK.endsWith(TimerPbConfigEid);
    }

    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + TimerPbConfigEid;
        this.SK = this.timerName;
    }
    get classType() {
        return "TimerPbConfig";
    }
    get classKey() {
        return this.SK;
    }
};
/**
 * Event-scoped application log record. SK defaults to an undecorated ISO8601
 * timestamp so log records sort chronologically within the event partition.
 */
entityFactories["LogMessage"] = class LogMessage extends EntityBase {
    static members = ["message", "level", "source", "detail"];
    static eid = LogMessageEid;
    static canBuild(json) {
        return json.PK && json.PK.endsWith(LogMessageEid);
    }

    constructor(props) {
        super(props);
        cHelper(this, props);
    }
    preWrite() {
        super.preWrite();
        this.PK = this.orgId + LogMessageEid;
        if (!this.SK) {
            this.SK = new Date().toISOString();
        }
    }
    get classType() {
        return "LogMessage";
    }
    get classKey() {
        return this.SK;
    }
};
class EntityFactory {
    propOverrides = {};
    /**
     * @param {EntityProps & {byEmail?: string}} propOverrides properties applied to each built entity
     */
    constructor(propOverrides) {
        this.propOverrides = propOverrides;
    }
    /**
     * Create a factory with merged property overrides.
     * Passing an override value of `undefined` removes that key from the copy.
     *
     * @param {EntityProps & {byEmail?: string}} [propOverrides]
     * @returns {EntityFactory}
     */
    copyWith(propOverrides = {}) {
        const copyOverrides = {
            ...this.propOverrides,
        };
        for (const [overrideKey, value] of Object.entries(propOverrides)) {
            if (value === undefined) {
                delete copyOverrides[overrideKey];
            } else {
                copyOverrides[overrideKey] = value;
            }
        }
        return new EntityFactory(copyOverrides);
    }
    /**
     * Apply this factory's request context and build the matching entity type.
     * `byEmail` is converted to a non-enumerable hash source so preWrite can
     * replace stale `by` values with `byH` instead of allowing both audit
     * fields to coexist after DynamoDB merge-style updates.
     *
     * @param {Object} json DynamoDB-shaped entity payload.
     * @returns {EntityBase|null}
     */
    build(json) {
        for (const [overrideKey, value] of Object.entries(this.propOverrides)) {
            if (overrideKey === "byEmail") {
                continue;
            }
            json[overrideKey] = value;
        }
        const candidates = Object.values(entityFactories)
            .filter(function (factory) {
                return factory.canBuild(json);
            })
            .map(function (factory) {
                return new factory(json);
            });

        const entity = candidates.length > 0 ? candidates[0] : null;
        if (
            entity &&
            this.propOverrides.byEmail &&
            this.propOverrides.byEmail.toLowerCase() !== "anonymous"
        ) {
            Object.defineProperty(entity, ByEmailHashProp, {
                value: this.getHashFromEmail(this.propOverrides.byEmail),
                enumerable: false,
            });
        }
        return entity;
    }
    get entityTypes() {
        return Object.keys(entityFactories);
    }
    /**
     * Produce the short audit hash used for by-email attribution.
     *
     * @param {*} email
     * @returns {string}
     */
    getHashFromEmail(email) {
        if (typeof email !== "string") {
            return "";
        }
        const normalizedEmail = email.trim().toLowerCase();
        if (!normalizedEmail) {
            return "";
        }
        return crypto
            .createHash("sha512")
            .update(normalizedEmail)
            .digest("base64")
            .substring(0, 8);
    }
}

// Shared with AnnounceResults, which also builds SSML.
EntityFactory.escapeXml = escapeXml;

module.exports = EntityFactory;

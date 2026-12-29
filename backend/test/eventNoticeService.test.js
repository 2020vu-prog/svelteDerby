const EntityFactory = require("../modules/lambdaDerby/src/shared/EntityFactory.js");
const EventNoticeService = require("../modules/lambdaDerby/src/EventNoticeService.js");
const RoleName = require("../modules/lambdaDerby/src/shared/RoleName.js");
const RoutePermission = require("../modules/lambdaDerby/src/shared/RoutePermission.js");

const factory = new EntityFactory({});
const POSTER = "poster@example.com";
const context = (email, ...roleList) => ({ orgId: "event1", email, roleList });
const poster = context(POSTER, RoleName.REGISTRATION);

function buildService({ found = null, count = 1, mp3 = "a.mp3" } = {}) {
    const ddbUtils = {
        getEntityFactory: () => factory,
        ddbQueryPkSk: jest.fn(async () => found),
        addBulk: jest.fn(async () => ({ status: "ok", count })),
    };
    const pa = {
        submitToPolly: jest.fn(async () => mp3),
        propagateIotGeneric: jest.fn(async () => {}),
    };
    return {
        ddbUtils,
        pa,
        service: new EventNoticeService(ddbUtils, () => pa),
    };
}
const storedNotice = (extra = {}) => ({
    PK: "event1:Notice",
    SK: "n1",
    text: "Rain delay",
    byH: factory.getHashFromEmail(POSTER),
    ...extra,
});

test("posts trimmed text to the request's event", async () => {
    const { ddbUtils, service } = buildService();
    const expiresAt = Date.now() + 60000;

    const result = await service.add(
        { orgId: "untrusted", text: "  Rain delay \n", expiresAt },
        poster
    );

    const [notice] = ddbUtils.addBulk.mock.calls[0][0].bulk;
    expect(notice).toEqual({
        PK: "event1:Notice",
        SK: result.id,
        text: "Rain delay",
        expiresAt,
    });
    expect(result.status).toBe("ok");
});

test.each([
    [{}, /Missing/],
    [{ text: "   " }, /Missing/],
    [{ text: { a: 1 } }, /Missing/],
    [{ text: "x".repeat(501) }, /500/],
    [{ text: "ok", expiresAt: 1 }, /future/],
    [{ text: "ok", expiresAt: "tomorrow" }, /future/],
])("rejects an invalid notice %#", async (json, error) => {
    const { ddbUtils, service } = buildService();
    const result = await service.add(json, poster);
    expect(result.status).toBe("error");
    expect(result.error).toMatch(error);
    expect(ddbUtils.addBulk).not.toHaveBeenCalled();
});

test("reports a failed write", async () => {
    const { service } = buildService({ count: 0 });
    expect((await service.add({ text: "Hi" }, poster)).status).toBe("error");
});

test("speaks a notice over the PA only when asked", async () => {
    const { pa, service } = buildService();
    const quiet = await service.add({ text: "Hi" }, poster);
    expect(quiet).not.toHaveProperty("announced");
    expect(pa.submitToPolly).not.toHaveBeenCalled();

    const spoken = await service.add(
        { text: "Hot dogs & <drinks>", announce: true },
        poster
    );
    expect(spoken.announced).toBe(true);
    expect(pa.submitToPolly).toHaveBeenCalledWith(
        "<speak>Hot dogs &amp; &lt;drinks&gt;</speak>",
        "event1"
    );
    expect(pa.propagateIotGeneric).toHaveBeenCalledWith("event1", "a.mp3");
});

test("a PA failure still posts the notice, and says so", async () => {
    const silent = buildService({ mp3: null });
    expect(
        await silent.service.add({ text: "Hi", announce: true }, poster)
    ).toMatchObject({ status: "ok", announced: false });
    expect(silent.pa.propagateIotGeneric).not.toHaveBeenCalled();

    const broken = buildService();
    broken.pa.propagateIotGeneric.mockRejectedValue(new Error("IoT down"));
    expect(
        await broken.service.add({ text: "Hi", announce: true }, poster)
    ).toMatchObject({ status: "ok", announced: false });
});

test("does not speak a notice that was not saved", async () => {
    const { pa, service } = buildService({ count: 0 });
    await service.add({ text: "Hi", announce: true }, poster);
    expect(pa.submitToPolly).not.toHaveBeenCalled();
});

test("a poster can delete their own notice", async () => {
    const { ddbUtils, service } = buildService({ found: storedNotice() });
    const result = await service.logicalDelete({ id: "n1" }, poster);
    expect(ddbUtils.ddbQueryPkSk).toHaveBeenCalledWith("event1:Notice", "n1");
    expect(ddbUtils.addBulk).toHaveBeenCalledWith({
        bulk: [storedNotice({ del: true })],
    });
    expect(result).toEqual({ status: "ok", id: "n1" });
});

test("only power can delete someone else's notice", async () => {
    const { ddbUtils, service } = buildService({ found: storedNotice() });
    const other = "other@example.com";

    const refused = await service.logicalDelete(
        { id: "n1" },
        context(other, RoleName.REGISTRATION)
    );
    expect(refused.statusCode).toBe(403);
    expect(ddbUtils.addBulk).not.toHaveBeenCalled();

    const allowed = await service.logicalDelete(
        { id: "n1" },
        context(other, RoleName.POWER)
    );
    expect(allowed.status).toBe("ok");
});

test("a notice without an author is not everyone's own", async () => {
    const { service } = buildService({ found: storedNotice({ byH: "" }) });
    const result = await service.logicalDelete(
        { id: "n1" },
        context("", RoleName.REGISTRATION)
    );
    expect(result.statusCode).toBe(403);
});

test("delete rejects a missing or unknown id, and is idempotent", async () => {
    const missing = buildService();
    expect((await missing.service.logicalDelete({}, poster)).error).toMatch(
        /Missing/
    );
    expect(
        (await missing.service.logicalDelete({ id: "x" }, poster)).error
    ).toMatch(/not found/);

    const deleted = buildService({ found: storedNotice({ del: true }) });
    expect(
        (await deleted.service.logicalDelete({ id: "n1" }, poster)).status
    ).toBe("ok");
    expect(deleted.ddbUtils.addBulk).not.toHaveBeenCalled();
});

test("the stored entity keeps the notice fields and its author", () => {
    const entity = new EntityFactory({
        orgId: "event1",
        byEmail: POSTER,
        TTL: 123,
    }).build({ PK: ":Notice", SK: "n1", text: "Hi", expiresAt: 9, junk: 1 });
    entity.preWrite();
    expect({ ...entity, at: 0 }).toEqual({
        PK: "event1:Notice",
        SK: "n1",
        orgId: "event1",
        TTL: 123,
        at: 0,
        byH: factory.getHashFromEmail(POSTER),
        text: "Hi",
        expiresAt: 9,
    });
    expect(entity.classType).toBe("EventNotice");
});

test("both routes require the announcement permission", () => {
    const { service } = buildService();
    const router = { register: jest.fn() };
    service.registerRoutes(router, { buildResponse: (r) => r });
    expect(
        router.register.mock.calls.map(([path, def]) => [path, def.permission])
    ).toEqual([
        ["/addEventNotice", RoutePermission.CAN_INITIATE_ANNOUNCEMENT],
        ["/deleteEventNotice", RoutePermission.CAN_INITIATE_ANNOUNCEMENT],
    ]);
});

const path = require.resolve("../modules/lambdaDerby/src/tokenFailure.js");
// The lambda's own copies, not this package's.
const fromLambda = (name) => require(require.resolve(name, { paths: [path] }));
const log = fromLambda("loglevel");
const { FetchError, JwtExpiredError, JwtInvalidSignatureError, JwtParseError } =
    fromLambda("aws-jwt-verify/error");
const { logTokenFailure } = require(path);

afterEach(() => jest.restoreAllMocks());

test.each([
    new JwtParseError("Empty JWT"),
    new JwtExpiredError("Token expired at 2026-12-14T03:16:20.000Z"),
    new JwtInvalidSignatureError("Invalid signature"),
])("a caller's bad token (%s) is not logged", (err) => {
    const spies = ["trace", "debug", "info", "warn", "error"].map((level) =>
        jest.spyOn(log, level).mockImplementation(() => {})
    );

    logTokenFailure(err);

    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
});

test("failing to fetch the signing keys is logged as an error", () => {
    const error = jest.spyOn(log, "error").mockImplementation(() => {});
    const err = new FetchError("https://example.test/jwks.json", "timeout");

    logTokenFailure(err);

    expect(error).toHaveBeenCalledWith(
        "Token check failed; continuing as Anonymous",
        err
    );
});

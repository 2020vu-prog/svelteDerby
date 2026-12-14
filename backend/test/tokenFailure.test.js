const { execFileSync } = require("child_process");
const nodePath = require("path");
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
])("a caller's bad token is not logged (case %#)", (err) => {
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

// Runs the real verifier, which jest cannot load, in a plain node process:
// two tokens with an unknown key id, with the key fetch succeeding.
const UNKNOWN_KID_TWICE = `
const log = require("loglevel");
const { CognitoJwtVerifier } = require("aws-jwt-verify");
const { SimpleJwksCache } = require("aws-jwt-verify/jwk");
const { logTokenFailure } = require("./tokenFailure");
let errorsLogged = 0;
log.error = () => errorsLogged++;
const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = [
    part({ alg: "RS256", kid: "unknown" }),
    part({ iss: "https://cognito-idp.us-east-2.amazonaws.com/us-east-2_example" }),
    "c2ln",
].join(".");
const verifier = CognitoJwtVerifier.create(
    { userPoolId: "us-east-2_example", tokenUse: "id", clientId: "example" },
    { jwksCache: new SimpleJwksCache({ fetcher: { fetch: async () => ({ keys: [] }) } }) }
);
(async () => {
    const names = [];
    for (let i = 0; i < 2; i++) {
        const err = await verifier.verify(token).catch((e) => e);
        names.push(err.constructor.name);
        logTokenFailure(err);
    }
    process.stdout.write(JSON.stringify({ names, errorsLogged }));
})();
`;

test("repeated unknown key ids are not logged as errors", () => {
    const out = execFileSync(process.execPath, ["-e", UNKNOWN_KID_TWICE], {
        cwd: nodePath.dirname(path),
        env: { PATH: process.env.PATH },
    });

    expect(JSON.parse(out)).toEqual({
        names: ["KidNotFoundInJwksError", "WaitPeriodNotYetEndedJwkError"],
        errorsLogged: 0,
    });
});

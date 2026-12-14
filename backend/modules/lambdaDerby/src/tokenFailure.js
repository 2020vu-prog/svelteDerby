const log = require("loglevel");
const {
    FailedAssertionError,
    JwtParseError,
    JwtInvalidSignatureError,
    JwtWithoutValidKidError,
    KidNotFoundInJwksError,
} = require("aws-jwt-verify/error");

// Failures caused by what the caller sent: no token, or one that is
// malformed, expired, badly signed or meant for something else.
const CALLER_ERRORS = [
    FailedAssertionError,
    JwtParseError,
    JwtInvalidSignatureError,
    JwtWithoutValidKidError,
    KidNotFoundInJwksError,
];

/**
 * Called when a token was not accepted and the caller is treated as anonymous.
 * A caller's bad token is normal (not signed in, session ran out) or attack
 * noise, so it is not logged. Anything else, such as failing to fetch the
 * signing keys, is a fault of ours that would turn every user anonymous, so
 * it is logged as an error and trips the logged-errors alarm.
 */
function logTokenFailure(err) {
    if (CALLER_ERRORS.some((type) => err instanceof type)) return;
    log.error("Token check failed; continuing as Anonymous", err);
}

module.exports = { logTokenFailure };

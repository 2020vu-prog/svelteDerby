import log from "loglevel";

export const isFullscreen = () =>
    Boolean(document.fullscreenElement || document.webkitFullscreenElement);

/**
 * Whether the app was opened from an iPad or iPhone Home Screen, where it fills
 * the screen already. Only those devices have `navigator.standalone`.
 */
export const isHomeScreenApp = () => navigator.standalone === true;

/**
 * Whether this is Safari on an iPad, which keeps an X in the top left corner of
 * a full screen page. A page cannot remove it.
 */
export const isIpadBrowser = () =>
    navigator.standalone === false &&
    navigator.maxTouchPoints > 1 &&
    !/iPhone|iPod/.test(navigator.userAgent);

/**
 * Fills the screen. Browsers allow this only in response to a click or key
 * press, and iPhones not at all.
 *
 * @returns {Promise<boolean>} Whether the screen is now filled.
 */
export async function enterFullscreen() {
    // It would only add the X.
    if (isHomeScreenApp()) return false;
    const page = document.documentElement;
    const request = page.requestFullscreen || page.webkitRequestFullscreen;
    if (!request) return false;
    try {
        await request.call(page);
        return true;
    } catch (error) {
        log.warn("TV view: full screen refused", error);
        return false;
    }
}

export async function exitFullscreen() {
    if (!isFullscreen()) return;
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    try {
        await exit.call(document);
    } catch (error) {
        log.warn("TV view: could not leave full screen", error);
    }
}

/**
 * Keeps the display from sleeping, where the browser supports it.
 *
 * @returns {function(): void} Lets the display sleep again.
 */
export function keepScreenAwake() {
    let lock;
    let stopped = false;

    // The browser drops the lock whenever the page is hidden.
    async function acquire() {
        if (stopped || document.visibilityState !== "visible") return;
        try {
            const acquired = await navigator.wakeLock?.request("screen");
            if (stopped) acquired?.release();
            else lock = acquired;
        } catch (error) {
            log.warn("TV view: the screen may go to sleep", error);
        }
    }

    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
        stopped = true;
        document.removeEventListener("visibilitychange", acquire);
        lock?.release();
    };
}

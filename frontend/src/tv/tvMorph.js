const TIMING = { duration: 700, easing: "cubic-bezier(0.3, 0, 0.2, 1)" };

const resultRects = (side) =>
    new Map(
        [...side.querySelectorAll("[data-race]")].map((result) => [
            result.dataset.race,
            result.getBoundingClientRect(),
        ])
    );

/**
 * Remembers where the cards are, for playMorph to start from.
 *
 * @param {HTMLElement|undefined} side Holds the blocks and the results.
 * @param {string} [leavingRace] The race whose blocks card is about to go.
 */
export function takeSnapshot(side, leavingRace) {
    if (
        !side?.animate ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
        return undefined;
    const card = leavingRace && side.querySelector(".blocks .card");
    return {
        results: resultRects(side),
        hadBlocks: Boolean(side.querySelector(".blocks")),
        leaving: card && {
            race: leavingRace,
            rect: card.getBoundingClientRect(),
            width: card.offsetWidth,
            height: card.offsetHeight,
            copy: card.cloneNode(true),
        },
    };
}

/**
 * Moves the cards from where they were to where they are now. The blocks card
 * of a race that just finished turns into the card of its result.
 */
export function playMorph(side, before) {
    if (!side || !before) return;
    const hasBlocks = Boolean(side.querySelector(".blocks"));
    // The blocks opening already moves the results down.
    if (hasBlocks && !before.hadBlocks) return;

    if (before.hadBlocks && !hasBlocks) {
        side.querySelector("h2")?.animate([{ opacity: 0 }, {}], TIMING);
    }
    const { leaving } = before;
    for (const result of side.querySelectorAll("[data-race]")) {
        const { race } = result.dataset;
        const to = result.getBoundingClientRect();
        const morphs = leaving?.race === race;
        const from = morphs ? leaving.rect : before.results.get(race);
        if (!from || !to.width || !to.height) continue;

        if (morphs) moveCopy(side, leaving, to);
        const moved =
            Math.abs(from.left - to.left) + Math.abs(from.top - to.top) > 1;
        if (!morphs && !moved) continue;
        // Lengths inside the enlarged results are in unenlarged pixels.
        const scale = to.width / result.offsetWidth;
        const start =
            `translate(${(from.left - to.left) / scale}px, ` +
            `${(from.top - to.top) / scale}px)` +
            (morphs
                ? ` scale(${from.width / to.width}, ${from.height / to.height})`
                : "");
        result.animate(
            [
                { transform: start, transformOrigin: "0 0" },
                { transform: "none", transformOrigin: "0 0" },
            ],
            TIMING
        );
    }
}

/** Lays the old card over the new one as it moves, and fades it out. */
function moveCopy(side, { rect, width, height, copy }, to) {
    const ghost = document.createElement("div");
    ghost.setAttribute("aria-hidden", "true");
    ghost.inert = true;
    Object.assign(ghost.style, {
        fontSize: "1rem",
        height: `${height}px`,
        left: "0",
        pointerEvents: "none",
        position: "fixed",
        top: "0",
        transformOrigin: "0 0",
        width: `${width}px`,
        zIndex: "1",
    });
    copy.style.setProperty("margin", "0", "important");
    copy.style.height = "100%";
    ghost.append(copy);
    side.append(ghost);

    const at = (box) =>
        `translate(${box.left}px, ${box.top}px) ` +
        `scale(${box.width / width}, ${box.height / height})`;
    ghost.animate([{ transform: at(rect) }, { transform: at(to) }], {
        ...TIMING,
        fill: "forwards",
    });
    const fade = ghost.animate(
        [{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }],
        { duration: TIMING.duration, fill: "forwards" }
    );
    const remove = () => ghost.remove();
    fade.finished.then(remove, remove);
}

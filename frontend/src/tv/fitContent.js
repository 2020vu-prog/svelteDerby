// About a phone's width, which the cards are designed for.
const CARD_WIDTH = 420;
const MIN_SCALE = 0.3;
const STEPS = 10;

/**
 * Svelte action: enlarges an element's only child as far as it can go while
 * all of it still fits inside the element.
 */
export function fitContent(box) {
    const content = box.firstElementChild;

    function apply(scale) {
        content.style.width = `${box.clientWidth / scale}px`;
        content.style.transform = `scale(${scale})`;
        return content.offsetHeight * scale <= box.clientHeight;
    }

    function fit() {
        if (!box.clientWidth || !box.clientHeight) return;
        let fits = MIN_SCALE;
        let tooBig = Math.max(MIN_SCALE, box.clientWidth / CARD_WIDTH);
        if (apply(tooBig)) return;
        // Text wraps differently at each size, so search for the best one.
        for (let step = 0; step < STEPS; step++) {
            const scale = (fits + tooBig) / 2;
            if (apply(scale)) fits = scale;
            else tooBig = scale;
        }
        apply(fits);
    }

    content.style.transformOrigin = "0 0";
    // Keeps the margins of what is inside within the measured height.
    content.style.display = "flow-root";
    // Resizing inside the observer's own callback is reported as an error.
    let frame;
    const observer = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(fit);
    });
    observer.observe(box);
    observer.observe(content);
    return {
        destroy() {
            cancelAnimationFrame(frame);
            observer.disconnect();
        },
    };
}

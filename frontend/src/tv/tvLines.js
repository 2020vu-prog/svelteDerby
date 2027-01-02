/** How many lines items of these widths take up when wrapped. */
export function countLines(itemWidths, lineWidth) {
    let lines = 1;
    let used = 0;
    for (const width of itemWidths) {
        if (used && used + width > lineWidth) {
            lines += 1;
            used = 0;
        }
        used += width;
    }
    return lines;
}

/**
 * Shares out the lines there is room for. Every group gets one. Spare lines go
 * first to showing every car, then to names, each time starting with the groups
 * that need the fewest more.
 *
 * @param {{numbers: number, names: number}[]} needs Lines each group needs to
 *     show all its cars by number only, and with names.
 * @param {number} total
 * @returns {{lines: number, named: boolean}[]}
 */
export function shareLines(needs, total) {
    const shares = needs.map(() => ({ lines: 1, named: false }));
    let spare = Math.max(0, total - needs.length);
    const fewestFirst = (kind) =>
        needs
            .map((need, index) => ({ need: need[kind], share: shares[index] }))
            .sort((a, b) => a.need - b.need);

    for (const { need, share } of fewestFirst("numbers")) {
        const extra = Math.max(0, Math.min(need - 1, spare));
        share.lines += extra;
        spare -= extra;
    }
    for (const { need, share } of fewestFirst("names")) {
        const extra = Math.max(0, need - share.lines);
        if (extra > spare) continue;
        share.named = true;
        share.lines += extra;
        spare -= extra;
    }
    return shares;
}

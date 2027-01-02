// Charts whose slot positions were recorded on an image stretched to this width.
const IMAGE_WIDTHS = {
    "AASBD/Single/32single.png": 3000,
    "AASBD/Double/24double.png": 3000,
};

/** CSS for the width a chart's image must have to match its slot positions. */
export function chartImageWidthStyle(imgPath) {
    const width = IMAGE_WIDTHS[imgPath];
    return width ? `width: ${width}px;` : "";
}

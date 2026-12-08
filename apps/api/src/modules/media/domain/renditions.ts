// The delivery sizes of an image (MED-002): a `srcset` of widths at the image's own aspect ratio,
// never wider than the original (enlarging adds bytes, not detail), and a square thumbnail cropped
// around the focal point. A vector image scales without loss, up to the largest common width.

const RENDITION_WIDTHS = Object.freeze([320, 640, 960, 1280, 1920, 2560] as const);

/** The widest rendition of a vector image. */
const VECTOR_MAX_WIDTH = 1280;

export const THUMBNAIL_SIZE = 320;

/** The widths to offer: the standard ones the original covers, or its own width when it is smaller. */
export function renditionWidths(width: number, vector: boolean): readonly number[] {
  const limit = vector ? VECTOR_MAX_WIDTH : width;
  const widths = RENDITION_WIDTHS.filter((candidate) => candidate <= limit);
  return widths.length > 0 ? widths : [width];
}

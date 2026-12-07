// Which part of the picture of a map holds the map, where the picture is
// transparent around it.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The natural size of a picture and the area of it to show. */
export interface MapShape {
  width: number;
  height: number;
  box: Box;
}

/** Why a picture is shown whole. */
export type Whole = 'it cannot be read' | 'it has no transparent margins' | 'it is empty';

/** The longer side of what is read of a picture, at most. */
const READ_MAX = 1024;
/** The margin left around the map, of the larger side of its area. */
const MARGIN = 0.02;

/** The smallest box around every pixel that is not fully transparent. */
export function opaqueBox(rgba: Uint8ClampedArray, width: number, height: number): Box | null {
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] > 0) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
      }
    }
  }
  return right === 0 ? null : { x: left, y: top, width: right - left, height: bottom - top };
}

/** The pixels of a loaded picture drawn at this size, or null if refused. */
function read(image: HTMLImageElement, width: number, height: number): Uint8ClampedArray | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    return null;
  }
  try {
    context.drawImage(image, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  } catch {
    // Not logged here: the caller says that the picture cannot be read.
    return null;
  }
}

/** The area of a loaded picture to show: the map with a small margin around it. */
export function mapShape(image: HTMLImageElement): { shape: MapShape; whole?: Whole } {
  const { naturalWidth: width, naturalHeight: height } = image;
  const all = { width, height, box: { x: 0, y: 0, width, height } };
  const scale = Math.min(1, READ_MAX / Math.max(width, height));
  const readWidth = Math.max(1, Math.round(width * scale));
  const readHeight = Math.max(1, Math.round(height * scale));
  const pixels = read(image, readWidth, readHeight);
  if (!pixels) {
    return { shape: all, whole: 'it cannot be read' };
  }
  const found = opaqueBox(pixels, readWidth, readHeight);
  if (!found) {
    return { shape: all, whole: 'it is empty' };
  }
  if (found.width === readWidth && found.height === readHeight) {
    return { shape: all, whole: 'it has no transparent margins' };
  }
  // Back to the pixels of the picture, outwards.
  const left = Math.floor((found.x * width) / readWidth);
  const top = Math.floor((found.y * height) / readHeight);
  const right = Math.ceil(((found.x + found.width) * width) / readWidth);
  const bottom = Math.ceil(((found.y + found.height) * height) / readHeight);
  const margin = Math.round(MARGIN * Math.max(right - left, bottom - top));
  const x = Math.max(0, left - margin);
  const y = Math.max(0, top - margin);
  return {
    shape: {
      width,
      height,
      box: {
        x,
        y,
        width: Math.min(width, right + margin) - x,
        height: Math.min(height, bottom + margin) - y,
      },
    },
  };
}

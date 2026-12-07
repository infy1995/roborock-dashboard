import { mapShape, opaqueBox, type Box } from './map-shape';

/** A transparent picture with one opaque rectangle. */
const pixels = (w: number, h: number, box?: Box) => {
  const data = new Uint8ClampedArray(w * h * 4);
  if (box)
    for (let y = box.y; y < box.y + box.height; y++)
      for (let x = box.x; x < box.x + box.width; x++) data[(y * w + x) * 4 + 3] = 1;
  return data;
};

/** A picture that loaded with this size. */
function picture(width: number, height: number): HTMLImageElement {
  const image = new Image();
  Object.defineProperty(image, 'naturalWidth', { value: width });
  Object.defineProperty(image, 'naturalHeight', { value: height });
  return image;
}

/** A canvas whose reading finds `box`, in the pixels of the canvas, opaque. */
function canvas(box?: Box) {
  const drawImage = vi.fn();
  const getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => ({
    data: pixels(w, h, box),
  }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    getImageData,
  } as unknown as CanvasRenderingContext2D);
  return { drawImage, getImageData };
}

const all = (width: number, height: number) => ({
  width,
  height,
  box: { x: 0, y: 0, width, height },
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('opaque area', () => {
  it('finds the opaque area', () =>
    expect(opaqueBox(pixels(10, 8, { x: 2, y: 1, width: 5, height: 4 }), 10, 8)).toEqual({
      x: 2,
      y: 1,
      width: 5,
      height: 4,
    }));

  it('finds nothing in an empty picture', () => expect(opaqueBox(pixels(4, 4), 4, 4)).toBeNull());

  it('spans opaque pixels that are apart', () => {
    const data = pixels(10, 8);
    data[(6 * 10 + 1) * 4 + 3] = 255;
    data[(2 * 10 + 8) * 4 + 3] = 255;
    expect(opaqueBox(data, 10, 8)).toEqual({ x: 1, y: 2, width: 8, height: 5 });
  });

  it('does not count colour without alpha', () => {
    const data = pixels(4, 4);
    data.set([255, 255, 255, 0], 0);
    expect(opaqueBox(data, 4, 4)).toBeNull();
  });
});

describe('shape of the map', () => {
  it('shows the opaque area with a margin of 2% of its larger side', () => {
    canvas({ x: 64, y: 40, width: 392, height: 400 });
    expect(mapShape(picture(520, 480))).toStrictEqual({
      shape: { width: 520, height: 480, box: { x: 56, y: 32, width: 408, height: 416 } },
    });
  });

  it('clips the margin at the edges of the picture', () => {
    canvas({ x: 0, y: 10, width: 50, height: 50 });
    expect(mapShape(picture(100, 100)).shape.box).toEqual({ x: 0, y: 9, width: 51, height: 52 });
    canvas({ x: 49, y: 49, width: 51, height: 51 });
    expect(mapShape(picture(100, 100)).shape.box).toEqual({ x: 48, y: 48, width: 52, height: 52 });
  });

  it('shows the whole picture if it cannot be read: no 2d context', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    expect(mapShape(picture(520, 480))).toEqual({
      shape: all(520, 480),
      whole: 'it cannot be read',
    });
  });

  it('shows the whole picture if it cannot be read: the pixels are refused', () => {
    canvas().getImageData.mockImplementation(() => {
      throw new DOMException('tainted', 'SecurityError');
    });
    expect(mapShape(picture(520, 480))).toEqual({
      shape: all(520, 480),
      whole: 'it cannot be read',
    });
  });

  it('shows a picture without transparent margins whole', () => {
    canvas({ x: 0, y: 0, width: 520, height: 480 });
    expect(mapShape(picture(520, 480))).toEqual({
      shape: all(520, 480),
      whole: 'it has no transparent margins',
    });
  });

  it('judges the margins before it adds one of its own', () => {
    // One transparent column: the margin of 2% would cover the whole picture.
    canvas({ x: 1, y: 0, width: 99, height: 100 });
    expect(mapShape(picture(100, 100))).toStrictEqual({ shape: all(100, 100) });
  });

  it('shows an empty picture whole', () => {
    canvas();
    expect(mapShape(picture(520, 480))).toEqual({ shape: all(520, 480), whole: 'it is empty' });
  });

  it('reads a wide picture at 1024 px and scales the area back', () => {
    const { drawImage, getImageData } = canvas({ x: 100, y: 50, width: 200, height: 100 });
    const image = picture(2048, 1000);
    expect(mapShape(image).shape).toEqual({
      width: 2048,
      height: 1000,
      box: { x: 192, y: 92, width: 416, height: 216 },
    });
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 1024, 500);
    expect(getImageData).toHaveBeenCalledWith(0, 0, 1024, 500);
  });

  it('reads a tall picture at 1024 px and rounds the area outwards', () => {
    const { drawImage } = canvas({ x: 101, y: 51, width: 50, height: 50 });
    const image = picture(1500, 3000);
    // 2.9296875 pixels of the picture for each one read: 295 to 443 and 149 to 296,
    // then a margin of 3.
    expect(mapShape(image).shape.box).toEqual({ x: 292, y: 146, width: 154, height: 153 });
    expect(drawImage).toHaveBeenCalledWith(image, 0, 0, 512, 1024);
  });
});

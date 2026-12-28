import type { Archive } from "../archives/archive.disk";
import { view } from "../archives/archive";

export type Texture = {
  id: string;
  pack: string;
  index: number;
  descriptorOffset: number;
  width: number;
  height: number;
  mode: number;
  start: number;
  end: number;
  mipCount: number;
  tileMode: number;
  surface?: { format: number; dimension: number; depth: number; mipLevels: number };
};
export type Mip = { side: number; stream: number; offset: number; data: Uint8Array };
export type Image = { width: number; height: number; rgba: Uint8ClampedArray<ArrayBuffer> };
export type Pack = {
  source: Archive;
  descriptors: Texture[];
  offsets: number[];
  addresses: number[];
  eofAddress: number;
  codecs: Uint8Array;
  padding: Uint16Array;
};

export function textureChunkSize(pack: Pack, row: number) {
  return (pack.addresses[row + 1] ?? pack.eofAddress) - pack.addresses[row];
}

export function mipRecords(pack: Pack, texture: Texture) {
  const rows: Omit<Mip, "data">[] = [];
  for (let stream = texture.start; stream < texture.end; stream++) {
    const offset = pack.offsets[stream];
    const delta = textureChunkSize(pack, stream);
    const length = pack.offsets[stream + 1] - offset - pack.padding[stream];
    // Raw rows must supply the entire mip without borrowing alignment bytes.
    if (length <= 0 || (pack.codecs[stream] === 0 && length !== delta)) continue;
    for (const side of [128, 256, 512, 1024]) {
      const expected = (side * side) / 2;
      if (expected === delta && length <= expected + 1024) rows.push({ side, stream, offset });
    }
  }
  return rows;
}

export function blockOffset(
  x: number,
  y: number,
  columns: number,
  elementSize: 1 | 2 | 4 | 8 | 16,
) {
  const tileWidth = elementSize <= 2 ? 64 : elementSize === 16 ? 16 : 32;
  const tileHeight = elementSize === 1 ? 64 : elementSize <= 4 ? 32 : 16;
  const order =
    elementSize === 1
      ? a8Order
      : elementSize === 2
        ? r16Order
        : elementSize === 4
          ? rgbaOrder
          : elementSize === 8
            ? bc1Order
            : bc6Order;
  const pitch = Math.ceil(columns / tileWidth);
  return (
    (Math.floor(y / tileHeight) * pitch + Math.floor(x / tileWidth)) * 4096 +
    order[(y % tileHeight) * tileWidth + (x % tileWidth)] * elementSize
  );
}

const wideBitOrder = [0, 7, 1, 2, 8, 9, 3, 10, 4, 11, 5, 12, 6];
export function wideBc1Order(block: number) {
  return wideBitOrder.reduce((offset, bit, i) => offset | (((block >> bit) & 1) << i), 0);
}

export function linearBc16(bytes: Uint8Array, width: number, height: number) {
  const columns = width / 4,
    rows = height / 4,
    linear = new Uint8Array(columns * rows * 16);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const source = blockOffset(x, y, columns, 16);
      linear.set(bytes.subarray(source, source + 16), (y * columns + x) * 16);
    }
  return linear;
}

function bitOrder(width: number, height: number, pattern: string) {
  const positions = pattern
    .split(" ")
    .map((term) => [term.startsWith("x"), Number(term[1])] as const);
  return Uint16Array.from({ length: width * height }, (_, i) =>
    positions.reduce(
      (out, [x, shift], bit) =>
        out | ((((x ? i % width : Math.floor(i / width)) >> shift) & 1) << bit),
      0,
    ),
  );
}
const a8Order = bitOrder(64, 64, "x0 x1 x2 x3 y0 y1 y2 y3 y4 x4 y5 x5");
const r16Order = bitOrder(64, 32, "x0 x1 x2 y0 y1 y2 x3 y3 x4 y4 x5");
const rgbaOrder = bitOrder(32, 32, "x0 x1 y0 y1 y2 x2 y3 x3 y4 x4");
const bc1Order = bitOrder(32, 16, "x0 y0 y1 x1 x2 y2 x3 y3 x4");
const bc6Order = bitOrder(16, 16, "y0 y1 x0 x1 y2 x2 y3 x3");

function unpack565(n: number, palette: Uint8Array, i: number) {
  const r = (n >> 11) & 31,
    g = (n >> 5) & 63,
    b = n & 31;
  palette[i] = (r << 3) | (r >> 2);
  palette[i + 1] = (g << 2) | (g >> 4);
  palette[i + 2] = (b << 3) | (b >> 2);
}

export function bc1(
  tiled: Uint8Array,
  width: number,
  height: number,
  keepAlpha = false,
  originX = 0,
  originY = 0,
): Image {
  const input = view(tiled);
  const rgba = new Uint8ClampedArray(width * height * 4);
  const columns = Math.ceil(width / 4),
    rows = Math.ceil(height / 4);
  // Read and write through the same native byte order. Each lookup
  // copies RGBA together without assumptions about host endianness.
  const pixels = new Uint32Array(rgba.buffer);
  const palette = new Uint8Array(16);
  const colors = new Uint32Array(palette.buffer);
  palette[3] = palette[7] = palette[11] = 255;
  for (let by = 0; by < rows; by++)
    for (let bx = 0; bx < columns; bx++) {
      const at = blockOffset(bx + originX, by + originY, columns, 8);
      const c0 = input.getUint16(at, true),
        c1 = input.getUint16(at + 2, true),
        mask = input.getUint32(at + 4, true);
      unpack565(c0, palette, 0);
      unpack565(c1, palette, 4);
      for (let c = 0; c < 3; c++) {
        const a = palette[c],
          b = palette[c + 4];
        palette[c + 8] = c0 > c1 ? (2 * a + b) / 3 : (a + b) / 2;
        palette[c + 12] = c0 > c1 ? (a + 2 * b) / 3 : 0;
      }
      palette[15] = keepAlpha && c0 <= c1 ? 0 : 255;
      const endY = Math.min(4, height - by * 4);
      const endX = Math.min(4, width - bx * 4);
      for (let y = 0; y < endY; y++) {
        const offset = (by * 4 + y) * width + bx * 4;
        const row = mask >>> (y * 8);
        pixels[offset] = colors[row & 3];
        if (endX > 1) pixels[offset + 1] = colors[(row >>> 2) & 3];
        if (endX > 2) pixels[offset + 2] = colors[(row >>> 4) & 3];
        if (endX > 3) pixels[offset + 3] = colors[(row >>> 6) & 3];
      }
    }
  return { width, height, rgba };
}

export function sample(image: Image, x: number, y: number, size: number) {
  const sx = Math.floor((x * image.width) / size),
    ex = Math.max(sx + 1, Math.floor(((x + 1) * image.width) / size));
  const sy = Math.floor((y * image.height) / size),
    ey = Math.max(sy + 1, Math.floor(((y + 1) * image.height) / size));
  let r = 0,
    g = 0,
    b = 0;
  for (let j = sy; j < ey; j++)
    for (let i = sx; i < ex; i++) {
      const at = (j * image.width + i) * 4;
      r += image.rgba[at];
      g += image.rgba[at + 1];
      b += image.rgba[at + 2];
    }
  const div = (ey - sy) * (ex - sx);
  return [r / div, g / div, b / div];
}

export async function bitmap(image: Image, maxSide = image.width) {
  const pixels = new ImageData(image.rgba, image.width, image.height);
  if (image.width <= maxSide) return createImageBitmap(pixels);
  return createImageBitmap(pixels, {
    resizeWidth: maxSide,
    resizeHeight: Math.round((image.height * maxSide) / image.width),
    resizeQuality: "high",
  });
}

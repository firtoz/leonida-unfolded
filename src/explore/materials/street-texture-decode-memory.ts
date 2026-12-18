import { getColorDecoder } from "./street-color-decoder.disk";
import {
  streetWorkerActivityTrace,
  type StreetPipelineTrace,
} from "../inspection/street-pipeline-trace";
import { uniformMaskSlice } from "./street-material-mask";
import { streetTextureAlphaCutout, streetTerrainBlocks } from "./street-material-constants";
import {
  bc7Order,
  bc7LinearOrder,
  bc7Tile64KOffsets,
  streetColorBlockLayouts,
} from "./street-color-block-layout";
import { view } from "../../archives/archive";
import type { StreetBlockTexture } from "../terrain/street-terrain-material";
import { bc1, blockOffset, type Image, type Pack, type Texture } from "../../textures/texture";
import { type readPoolBc16, wideBc1Offset } from "../../textures/texture-pool-blocks";

function materialTilesMapped(
  linear: boolean,
  width: number,
  height: number,
  mode: number,
  byteLength: number,
) {
  return (
    !linear &&
    ((width === height && [64, 128, 256, 512].includes(width)) ||
      (mode === 0x273 && height === 2 * width && [64, 128, 256].includes(width)) ||
      (mode === 0x31b && width === 512 && height === 128 && byteLength === 131072))
  );
}

export function hasCutoutAlpha({ rgba }: Image) {
  let clear = false;
  let visible = false;
  for (let at = 3; at < rgba.length; at += 4) {
    clear ||= rgba[at] < streetTextureAlphaCutout.clearBelow;
    visible ||= rgba[at] > streetTextureAlphaCutout.visibleAbove;
    if (clear && visible) return true;
  }
  return false;
}

export async function readWitnessedBc7(
  tiled: Uint8Array,
  width: number,
  height: number,
  mode: number,
  linear: boolean,
  paged = false,
): Promise<StreetBlockTexture | null> {
  const tileLayout = paged
    ? "bc7Page"
    : linear
      ? "bc7LinearTile"
      : materialTilesMapped(false, width, height, mode, tiled.byteLength)
        ? "bc7MappedTile"
        : "bc7Tile";
  const { width: tileWidth, height: tileHeight, blockBytes } = streetColorBlockLayouts[tileLayout];
  const mapped = tileLayout === "bc7MappedTile";
  const blockSide = streetTextureAlphaCutout.bcBlockSide;
  const columns = width / blockSide,
    rows = height / blockSide;
  const pitch = Math.ceil(columns / tileWidth),
    order = linear ? bc7LinearOrder : bc7Order;
  const wasm = await getColorDecoder();
  const memory = new Uint8Array(wasm.memory.buffer),
    input = wasm.input(),
    output = wasm.output();
  let clear = false,
    visible = false;
  for (const side of streetTextureAlphaCutout.sampleGridSides) {
    for (let row = 0; row < side; row++)
      for (let column = 0; column < side; column++) {
        const x = Math.floor(((column + 0.5) * columns) / side),
          y = Math.floor(((row + 0.5) * rows) / side);
        const tx = Math.floor(x / tileWidth),
          ty = Math.floor(y / tileHeight);
        const tile = mapped
          ? (ty & 1) |
            ((tx & 1) << 1) |
            ((ty & 2) << 1) |
            ((tx & 2) << 2) |
            ((tx & 4) << 2) |
            ((ty & 4) << 3)
          : ty * pitch + tx;
        const local = (y % tileHeight) * tileWidth + (x % tileWidth);
        const address =
          tile * tileWidth * tileHeight * blockBytes +
          (paged ? bc7Tile64KOffsets[local] : order[local] * blockBytes);
        if (address + blockBytes > tiled.byteLength) continue;
        memory.set(tiled.subarray(address, address + blockBytes), input);
        wasm.decode_bc7(blockSide, blockSide);
        for (let pixel = 3; pixel < blockSide * blockSide * 4; pixel += 4) {
          const alpha = memory[output + pixel];
          clear ||= alpha < streetTextureAlphaCutout.clearBelow;
          visible ||= alpha > streetTextureAlphaCutout.visibleAbove;
        }
        if (clear && visible)
          return {
            format: "bc7",
            tileLayout,
            levels: [{ width, height, blocks: new Uint8Array(tiled) }],
            alphaCutout: true,
            expandRgbaMips: true,
          };
      }
  }
  return null;
}

export type QualifyMaterialBc7 = (
  tiled: Uint8Array,
  width: number,
  height: number,
  mode: number,
  linear: boolean,
  paged?: boolean,
) => Promise<StreetBlockTexture | null>;
export async function decodeMaterialBlocks(
  tiled: Uint8Array,
  width: number,
  height: number,
  mode: number,
  linear = mode === 0x319 || mode === 0x318,
): Promise<Image> {
  const wasm = await getColorDecoder();
  const memory = new Uint8Array(wasm.memory.buffer),
    offset = wasm.input();
  const columns = width / 4,
    rows = height / 4,
    tilePitch = Math.ceil(columns / 16);
  const order = linear ? bc7LinearOrder : bc7Order;
  const mappedTiles = materialTilesMapped(linear, width, height, mode, tiled.byteLength);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const tileX = x >> 4,
        tileY = y >> 4;
      const tile =
        (mappedTiles
          ? (tileY & 1) |
            ((tileX & 1) << 1) |
            ((tileY & 2) << 1) |
            ((tileX & 2) << 2) |
            ((tileX & 4) << 2) |
            ((tileY & 4) << 3)
          : tileY * tilePitch + tileX) * 4096;
      const source = tile + 16 * order[(y % 16) * 16 + (x % 16)];
      memory.set(tiled.subarray(source, source + 16), offset + (y * columns + x) * 16);
    }
  if (mode === 0x273) wasm.decode_bc3(width, height);
  else wasm.decode_bc7(width, height);
  return {
    width,
    height,
    rgba: new Uint8ClampedArray(
      memory.slice(wasm.output(), wasm.output() + width * height * 4).buffer,
    ),
  };
}

export function supportedColor(mode: number) {
  return [0x23b, 0x240, 0x241, 0x243, 0x273, 0x318, 0x319, 0x31b].includes(mode);
}

export function halfStreetColor({ width, height, rgba }: Image): Image {
  const w = Math.max(1, width >> 1),
    h = Math.max(1, height >> 1),
    out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const src = (2 * y * width + 2 * x) * 4,
        dst = (y * w + x) * 4;
      const right = width > 1 ? 4 : 0,
        down = height > 1 ? width * 4 : 0;
      for (let c = 0; c < 4; c++)
        out[dst + c] =
          (rgba[src + c] +
            rgba[src + right + c] +
            rgba[src + down + c] +
            rgba[src + down + right + c]) /
          4;
    }
  return { width: w, height: h, rgba: out };
}

let textureDecodeTrace: StreetPipelineTrace | undefined;

export function setStreetTextureDecodeTrace(trace: StreetPipelineTrace | undefined) {
  textureDecodeTrace = trace;
}

export async function decodePoolColor(
  { width, height, blocks }: NonNullable<Awaited<ReturnType<typeof readPoolBc16>>>,
  format: 3 | 7,
): Promise<Image> {
  const wasm = await getColorDecoder();
  const trace = textureDecodeTrace ?? streetWorkerActivityTrace;
  const endDecode = trace?.enabled
    ? trace("Decode BC pixels", `BC${format} · ${width}×${height}`)
    : undefined;
  try {
    const paddedWidth = Math.ceil(width / 4) * 4,
      paddedHeight = Math.ceil(height / 4) * 4;
    const memory = new Uint8Array(wasm.memory.buffer);
    memory.set(blocks, wasm.input());
    if (format === 3) wasm.decode_bc3(paddedWidth, paddedHeight);
    else wasm.decode_bc7(paddedWidth, paddedHeight);
    const rgba = new Uint8ClampedArray(width * height * 4),
      start = wasm.output();
    for (let y = 0; y < height; y++)
      rgba.set(
        memory.subarray(start + y * paddedWidth * 4, start + (y * paddedWidth + width) * 4),
        y * width * 4,
      );
    return { width, height, rgba };
  } finally {
    endDecode?.();
  }
}

// Every green value has to fall in the same bin, regardless of position.
// Reshape complete BC7 blocks into batches that fit the decoder and
// scan its scratch pixels before the next decode can overwrite them.
export async function bc7MaskSlice(
  level: StreetBlockTexture["levels"][number],
  expected?: number,
): Promise<number | null> {
  const { width, height, blocks } = level;
  const { side, blockBytes, decoderSide } = streetTerrainBlocks;
  // A malformed level cannot prove a mixed mask. Reject it so the
  // caller can retry the ordinary image path without caching a result.
  if (
    level.tileLayout !== undefined ||
    !Number.isSafeInteger(width) ||
    width <= 0 ||
    !Number.isSafeInteger(height) ||
    height <= 0 ||
    !(blocks instanceof Uint8Array) ||
    blocks.length !== Math.ceil(width / side) * Math.ceil(height / side) * blockBytes.bc7
  )
    throw new RangeError("Expected complete linear BC7 mask blocks");
  if (width % side || height % side)
    return uniformMaskSlice((await decodeBc7Level(level)).rgba, expected);
  const wasm = await getColorDecoder();
  const trace = textureDecodeTrace ?? streetWorkerActivityTrace;
  const endDecode = trace?.enabled
    ? trace("Decode BC pixels", `BC7 mask · ${width}×${height}`)
    : undefined;
  try {
    const maxBlocks = decoderSide / side;
    const input = new Uint8Array(
      wasm.memory.buffer,
      wasm.input(),
      maxBlocks * maxBlocks * blockBytes.bc7,
    );
    const output = new Uint8ClampedArray(
      wasm.memory.buffer,
      wasm.output(),
      decoderSide * decoderSide * 4,
    );
    let slice = expected;
    for (let offset = 0; offset < blocks.length;) {
      const remaining = (blocks.length - offset) / blockBytes.bc7;
      const columns = Math.min(remaining, maxBlocks);
      const rows = Math.min(maxBlocks, Math.floor(remaining / columns));
      const size = rows * columns * blockBytes.bc7;
      input.set(blocks.subarray(offset, offset + size));
      wasm.decode_bc7(columns * side, rows * side);
      const next = uniformMaskSlice(output.subarray(0, columns * rows * side * side * 4), slice);
      if (next === null) return null;
      slice = next;
      offset += size;
    }
    return slice ?? null;
  } finally {
    endDecode?.();
  }
}

export async function decodeBc7Level(
  level: NonNullable<Awaited<ReturnType<typeof readPoolBc16>>>,
): Promise<Image> {
  const { decoderSide: side, side: block, blockBytes } = streetTerrainBlocks;
  const { width, height, blocks } = level;
  if (width <= side && height <= side) return decodePoolColor(level, 7);
  const wasm = await getColorDecoder();
  const trace = textureDecodeTrace ?? streetWorkerActivityTrace;
  const endDecode = trace?.enabled
    ? trace("Decode BC pixels", `BC7 · ${width}×${height}`)
    : undefined;
  try {
    // Fill the decoder's input directly. Copy each decoded row into the
    // final image before another tile can overwrite the shared scratch.
    const memory = new Uint8Array(wasm.memory.buffer);
    const input = wasm.input(),
      output = wasm.output();
    const rgba = new Uint8ClampedArray(width * height * 4);
    const pitch = Math.ceil(width / block) * blockBytes.bc7;
    for (let y = 0; y < height; y += side)
      for (let x = 0; x < width; x += side) {
        const w = Math.min(side, width - x),
          h = Math.min(side, height - y);
        const columns = Math.ceil(w / block),
          rows = Math.ceil(h / block);
        const stride = columns * blockBytes.bc7;
        const first = (y / block) * pitch + (x / block) * blockBytes.bc7;
        // A short source previously left zeroes in the temporary tile.
        if (first + (rows - 1) * pitch + stride > blocks.length)
          memory.fill(0, input, input + stride * rows);
        for (let row = 0; row < rows; row++) {
          const offset = first + row * pitch;
          memory.set(blocks.subarray(offset, offset + stride), input + row * stride);
        }
        const paddedWidth = columns * block;
        wasm.decode_bc7(paddedWidth, rows * block);
        for (let row = 0; row < h; row++) {
          const offset = output + row * paddedWidth * 4;
          rgba.set(memory.subarray(offset, offset + w * 4), ((y + row) * width + x) * 4);
        }
      }
    return { width, height, rgba };
  } finally {
    endDecode?.();
  }
}

export function decodePoolBc5({
  width,
  height,
  blocks,
}: NonNullable<Awaited<ReturnType<typeof readPoolBc16>>>): Image {
  return decodePoolBcChannels({ width, height, blocks }, 2);
}

export function decodePoolBcChannels(
  { width, height, blocks }: { width: number; height: number; blocks: Uint8Array },
  channels: 1 | 2,
): Image {
  const rgba = new Uint8ClampedArray(width * height * 4),
    across = Math.ceil(width / 4),
    data = view(blocks);
  const palette = new Uint8Array(8);
  for (let by = 0; by < Math.ceil(height / 4); by++)
    for (let bx = 0; bx < across; bx++)
      for (let channel = 0; channel < channels; channel++) {
        const at = ((by * across + bx) * channels + channel) * 8,
          high = blocks[at],
          low = blocks[at + 1],
          steps = high > low ? 7 : 5;
        palette[0] = high;
        palette[1] = low;
        for (let step = 1; step < steps; step++) {
          const value = ((steps - step) * high + step * low) / steps;
          palette[step + 1] = channels === 1 ? Math.round(value) : value;
        }
        if (steps === 5) {
          palette[6] = 0;
          palette[7] = 255;
        }
        for (let half = 0; half < 2; half++) {
          const offset = at + 2 + half * 3,
            indices = data.getUint16(offset, true) | (blocks[offset + 2] << 16);
          for (let i = 0; i < 8; i++) {
            const x = bx * 4 + (i & 3),
              y = by * 4 + 2 * half + (i >> 2);
            if (x >= width || y >= height) continue;
            const pixel = (y * width + x) * 4;
            rgba[pixel + channel] = palette[(indices >> (3 * i)) & 7];
            rgba[pixel + 3] = 255;
          }
        }
      }
  return { width, height, rgba };
}

export function packedBc1Layout(pack: Pack, texture: Texture) {
  if (![1, 2, 3].includes(texture.tileMode) || texture.mipCount < 2) return;
  const levels = [];
  for (let i = 0; i < texture.mipCount; i++) {
    const width = Math.max(1, texture.width >> i),
      height = Math.max(1, texture.height >> i);
    const columns = Math.ceil(width / 4),
      rows = Math.ceil(height / 4);
    const compact = columns <= 16 && rows <= 16 && texture.mipCount - i <= 8;
    levels.push({ width, height, columns, rows, compact });
  }
  const firstCompact = levels.findIndex((level) => level.compact);
  if (firstCompact < 0) return;
  const layout = levels.map((level, i) => ({
    ...level,
    size: level.compact ? 4096 : Math.ceil(level.columns / 32) * Math.ceil(level.rows / 16) * 4096,
    address: 0,
    index: i,
  }));
  let address = 4096;
  for (let i = firstCompact - 1; i >= 0; i--) {
    layout[i].address = address;
    address += layout[i].size;
  }
  const start = pack.addresses[texture.start];
  const end = pack.addresses[texture.end] ?? pack.eofAddress;
  if (start + address !== end) return;
  return layout.map(({ compact, index, ...level }) => {
    const n = 7 - (index - firstCompact),
      offset = n === 7 ? 2048 : n * 256;
    return {
      ...level,
      compact,
      address: start + level.address,
      x: compact ? 8 * (((offset >> 9) & 1) | ((offset >> 10) & 2)) : 0,
      y: compact ? 4 * (((offset >> 8) & 1) | ((offset >> 9) & 2)) : 0,
    };
  });
}

export function bc1Tiles64K(
  raw: Uint8Array,
  width: number,
  height: number,
  keepAlpha = false,
  blockX = 0,
) {
  // A 64 KiB BC1 tile contains 128 by 64 blocks.
  const columns = width / 4,
    rows = height / 4,
    pitch = Math.ceil(columns / 128);
  const tiled4k = new Uint8Array(Math.ceil(columns / 32) * Math.ceil(rows / 16) * 4096);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const source = wideBc1Offset(x + blockX, y, pitch);
      tiled4k.set(raw.subarray(source, source + 8), blockOffset(x, y, columns, 8));
    }
  return bc1(tiled4k, width, height, keepAlpha);
}

export function packedWideWeights({
  width,
  height,
  mode,
  tileMode,
  start,
  end,
  mipCount,
}: Texture) {
  const square = width === height && (width === 1024 || width === 2048);
  const rectangular = height === 2048 && (width === 512 || width === 1024) && mipCount === 1;
  return mode === 0x239 && tileMode === 0 && end === start + 1 && (square || rectangular);
}

export async function decodeBc7Tiles64K(
  tiled: Uint8Array,
  width: number,
  height: number,
  blockX = 0,
): Promise<Image> {
  const side = 256,
    tileSize = 65536;
  const wasm = await getColorDecoder();
  const trace = textureDecodeTrace ?? streetWorkerActivityTrace;
  const endDecode = trace?.enabled
    ? trace("Decode BC pixels", `Tiled BC7 · ${width}×${height}`)
    : undefined;
  try {
    const memory = new Uint8Array(wasm.memory.buffer),
      input = wasm.input(),
      output = wasm.output();
    const rgba = new Uint8ClampedArray(width * height * 4);
    // Decode one tile or the compact mip inside it to fit the WASM scratch buffers.
    for (let y = 0; y < height; y += side)
      for (let x = 0; x < width; x += side) {
        const tile = (y / side) * (width / side) + x / side;
        const w = Math.min(side, width - x),
          h = Math.min(side, height - y),
          columns = w / 4;
        for (let by = 0; by < h / 4; by++)
          for (let bx = 0; bx < columns; bx++) {
            const address = tile * tileSize + bc7Tile64KOffsets[by * 64 + bx + blockX];
            memory.set(tiled.subarray(address, address + 16), input + (by * columns + bx) * 16);
          }
        wasm.decode_bc7(w, h);
        for (let line = 0; line < h; line++) {
          const start = output + 4 * w * line;
          rgba.set(memory.subarray(start, start + 4 * w), 4 * ((y + line) * width + x));
        }
      }
    return { width, height, rgba };
  } finally {
    endDecode?.();
  }
}

export function glyphCoverage(distance: number) {
  const edge = Math.max(0, Math.min(1, (distance - 120) / 16));
  return 255 * edge * edge * (3 - 2 * edge);
}

export function findTexture({ descriptors }: Pack, id: string) {
  let start = 0,
    end = descriptors.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (descriptors[middle].id < id) start = middle + 1;
    else end = middle;
  }
  const texture = descriptors[start];
  return texture?.id === id ? texture : undefined;
}

export function closeColorFormat(texture: Texture) {
  const { mode, width, height, tileMode, mipCount, start, end } = texture;
  if (
    Math.max(width, height) !== 1024 ||
    Math.min(width, height) < 128 ||
    mipCount < 2 ||
    end <= start + 1
  )
    return;
  if (
    mode === 0x31b &&
    width === 1024 &&
    ((tileMode === 0 && height === 1024) || (tileMode === 2 && height === 512))
  )
    return "bc7";
  if (
    (mode === 0x243 || mode === 0x23b) &&
    (tileMode === 2 || tileMode === 3) &&
    width % 128 === 0 &&
    height % 64 === 0
  )
    return "bc1";
}

export function bc1AlphaCutout(blocks: Uint8Array) {
  const data = view(blocks);
  let clear = false,
    visible = false;
  for (let at = 0; at < blocks.length; at += 8) {
    if (data.getUint16(at, true) <= data.getUint16(at + 2, true)) {
      const indices = data.getUint32(at + 4, true);
      const transparency = indices & (indices >>> 1) & 0x55555555;
      clear ||= transparency !== 0;
      visible ||= transparency !== 0x55555555;
    } else visible = true;
    if (clear && visible) return true;
  }
  return false;
}

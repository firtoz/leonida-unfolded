import {
  squareSignGlyphAtlasAddressBits,
  terrainRgbaLayout as rgbaPage,
  rectangularAlphaMaskLayout,
} from "./street-material-constants";
import {
  isBc7PagePair,
  bc7LinearOrder,
  bc7Tile64KOffsets,
  streetColorBlockLayouts,
} from "./street-color-block-layout";
import { decodeBcpackBc1 } from "../../textures/bcpack";
import { retroDecalControls } from "./street-road-material";
import type { StreetBlockTexture, StreetTextureImage } from "../terrain/street-terrain-material";
import { compressedMaterialFormats, streetBudgets } from "../streaming/street-capacity";
import {
  bc1,
  blockOffset,
  textureChunkSize,
  type Image,
  type Pack,
  type Texture,
} from "../../textures/texture";
import { readMip, readTextureChunk } from "../../textures/texture-pack.disk";
import {
  imposterAtlasPackPath,
  poolBlockFormat,
  readPoolBc1,
  readPoolBc1Chain,
  readPoolBc4Top,
  readPoolBc16,
  readPoolBc7Chain,
  wideBc1Offset,
} from "../../textures/texture-pool-blocks";
import {
  type QualifyMaterialBc7,
  decodePoolColor,
  decodeBc7Level,
  supportedColor,
  bc1Tiles64K,
  decodeMaterialBlocks,
  halfStreetColor,
  packedBc1Layout,
  packedWideWeights,
  decodeBc7Tiles64K,
  decodePoolBcChannels,
  glyphCoverage,
  decodePoolBc5,
  closeColorFormat,
  bc1AlphaCutout,
} from "./street-texture-decode-memory";

const rgbaTile64KOffsets = Uint16Array.from({ length: rgbaPage.tileSide ** 2 }, (_, texel) => {
  const order = rgbaPage.addressBits;
  let address = 0;
  for (let i = 0; i < order.length; i++) address |= ((texel >> order[i]) & 1) << i;
  return address * 4;
});

export function readColor(pack: Pack, texture: Texture, surface?: boolean): Promise<Image | null>;
export function readColor(
  pack: Pack,
  texture: Texture,
  surface: boolean,
  qualify: QualifyMaterialBc7,
): Promise<Image | StreetBlockTexture | null>;
export async function readColor(
  pack: Pack,
  texture: Texture,
  surface = false,
  qualify?: QualifyMaterialBc7,
): Promise<Image | StreetBlockTexture | null> {
  const target = surface ? 512 : streetBudgets.materialSide;
  const format = poolBlockFormat(texture);
  if (format === 1 && texture.pack === imposterAtlasPackPath)
    return readPoolBc1(pack, texture, target, true);
  if (format === 3 || format === 7) {
    const source = await readPoolBc16(pack, texture, target, format);
    if (source) return decodePoolColor(source, format);
  }
  const known = await readKnownColor(pack, texture, surface, qualify);
  if (known) return known;
  if (texture.surface?.format === 98 || texture.surface?.format === 99) {
    const level = await readPoolBc16(pack, texture, target, 7);
    if (level) return decodeBc7Level(level);
  }
  return readPoolBc1(pack, texture, target, true);
}

function readKnownColor(pack: Pack, texture: Texture, surface?: boolean): Promise<Image | null>;
function readKnownColor(
  pack: Pack,
  texture: Texture,
  surface: boolean,
  qualify: QualifyMaterialBc7 | undefined,
): Promise<Image | StreetBlockTexture | null>;
async function readKnownColor(
  pack: Pack,
  texture: Texture,
  surface = false,
  qualify?: QualifyMaterialBc7,
): Promise<Image | StreetBlockTexture | null> {
  const block16 = texture.mode === 0x31b || texture.mode === 0x319 || texture.mode === 0x273;
  if (!supportedColor(texture.mode)) return null;
  if (texture.mode === 0x240)
    return (
      (await readKnownGroundColor(pack, texture, true)) ??
      (texture.surface?.mipLevels === 1 ? null : readPackedBc1(pack, texture))
    );
  if (
    texture.mode === 0x241 &&
    texture.tileMode === 0 &&
    texture.mipCount === 1 &&
    texture.width === 512 &&
    texture.height === 512 &&
    texture.end === texture.start + 1
  ) {
    const size = (512 * 512) / 2;
    if (textureChunkSize(pack, texture.start) !== size) return null;
    const raw = await readTextureChunk(pack, texture.start, size);
    return raw ? bc1Tiles64K(raw, 512, 512, true) : null;
  }
  if (
    texture.mode === 0x243 &&
    texture.tileMode === 0 &&
    texture.width === 1024 &&
    texture.height === 2048
  ) {
    const { start, end } = texture,
      row = end - 3;
    // The 256×512 mip uses two pages with half of each page padded.
    if (
      end === start + 4 &&
      textureChunkSize(pack, row) === 131072 &&
      textureChunkSize(pack, row + 1) === 262144 &&
      textureChunkSize(pack, row + 2) === 1048576
    ) {
      const raw = await readTextureChunk(pack, row, 131072).catch(() => null);
      if (raw) return bc1Tiles64K(raw, 256, 512, true);
    }
  }
  if (texture.mode === 0x318) {
    const { width, height, start, end } = texture;
    if (end !== start + 1) return null;
    const standard = height === 64 && (width === 64 || width === 128);
    const bytes = standard ? width * height * 2 : textureChunkSize(pack, start);
    if (
      !standard &&
      (texture.tileMode !== 1 ||
        texture.surface?.format !== 99 ||
        texture.surface.dimension !== 1 ||
        texture.surface.depth !== 1 ||
        width < 4 ||
        height < 4 ||
        width > 64 ||
        height > 64 ||
        width % 4 ||
        height % 4 ||
        (bytes !== 4096 && bytes !== 8192))
    )
      return null;
    const raw = await readTextureChunk(pack, start, bytes);
    if (raw?.length !== bytes) return null;
    // Compact BC7 stores the top tile in the second half of the mip row.
    const top = raw.subarray(bytes / 2);
    if (!standard)
      for (let y = 0; y < height / 4; y++)
        for (let x = 0; x < width / 4; x++) {
          const block = 16 * bc7LinearOrder[y * 16 + x];
          if (block + 16 > top.length || !top[block]) return null;
        }
    return decodeMaterialBlocks(top, width, height, texture.mode);
  }
  const linearBc3 =
    texture.mode === 0x273 &&
    texture.width === 2 * texture.height &&
    texture.width <= 1024 &&
    (texture.tileMode === 2 || texture.tileMode === 3);
  if (
    texture.mode === 0x273 &&
    texture.width !== texture.height &&
    !(texture.width === 256 && texture.height === 512) &&
    !linearBc3
  )
    return null;
  if (texture.mode === 0x31b && texture.width === 2048 && texture.height === 512) {
    // The 512×128 level occupies 8×4 tiles, including two padded tile rows.
    const size = 131072;
    for (let row = texture.end - 1; row > texture.start; row--) {
      if (textureChunkSize(pack, row) !== size) continue;
      try {
        const raw = await readTextureChunk(pack, row, size);
        if (raw)
          return (
            (qualify && (await qualify(raw, 512, 128, texture.mode, false))) ??
            decodeMaterialBlocks(raw, 512, 128, texture.mode)
          );
      } catch {
        // Try the standard levels below if this packed mip is unreadable.
      }
    }
  }
  // Mode 0x243 can store complete 512×256 BC1 pages instead of a 4 KiB layout.
  const bc1Pages =
    texture.mode === 0x243 &&
    texture.tileMode === 0 &&
    texture.width >= 512 &&
    texture.height >= 256;
  const linearBc7 =
    texture.mode === 0x319 ||
    (texture.mode === 0x31b && (texture.tileMode === 2 || texture.tileMode === 3));
  const limit =
    surface || bc1Pages || texture.mode === 0x241 || linearBc7 ? 512 : streetBudgets.materialSide;
  // Use separate mip streams. A small-mip tail can have the same padded size
  // as a standalone level, so try later streams first for each size.
  const levels: { width: number; height: number }[] = [];
  let larger: { width: number; height: number } | undefined;
  for (
    let width = texture.width, height = texture.height;
    width >= 4 && height >= 4;
    width >>= 1, height >>= 1
  ) {
    if (width > 512 || height > 512 || width % 4 || height % 4) continue;
    if (width > limit || height > limit) {
      larger = { width, height };
      continue;
    }
    if (width < Math.min(texture.width, 64) && height < Math.min(texture.height, 64)) break;
    levels.push({ width, height });
  }
  if (larger) levels.push(larger);
  for (const level of levels) {
    const { width, height } = level;
    if (bc1Pages && (width % 512 || height % 256)) continue;
    const size = Math.ceil(width / (block16 ? 64 : 128)) * Math.ceil(height / 64) * 4096;
    for (let row = texture.end - 1; row > texture.start; row--) {
      if (textureChunkSize(pack, row) !== size) continue;
      try {
        const raw = await readTextureChunk(pack, row, size);
        if (raw) {
          const paged = isBc7PagePair(
            texture.mode,
            texture.tileMode,
            width,
            height,
            raw.byteLength,
          );
          if (qualify && block16 && texture.mode !== 0x273 && level !== larger) {
            const native = await qualify(raw, width, height, texture.mode, linearBc7, paged);
            if (native) return native;
          }
          const image = paged
            ? await decodeBc7Tiles64K(raw, width, height)
            : block16
              ? await decodeMaterialBlocks(raw, width, height, texture.mode, linearBc7 || linearBc3)
              : bc1Pages
                ? bc1Tiles64K(raw, width, height, true)
                : bc1(raw, width, height, true);
          return level === larger ? halfStreetColor(image) : image;
        }
      } catch {
        // A missing or unreadable texture falls back to the viewer material.
      }
    }
  }
  // A tiled road color can have BCPack intermediate levels and a readable
  // standalone top level. Decode the latter at a bounded resident size.
  if (surface && bc1Pages && texture.width === 2048 && texture.height === 2048) {
    const size = (2048 * 2048) / 2,
      row = texture.end - 1;
    if (textureChunkSize(pack, row) === size) {
      const raw = await readTextureChunk(pack, row, size);
      if (raw) return halfStreetColor(halfStreetColor(bc1Tiles64K(raw, 2048, 2048, true)));
    }
  }
  // Only use packed BC1 fallback as colour when the descriptor declares sRGB.
  // Linear tail controls include masks with independent colour channels.
  return texture.mode >> 3 === 72 ? readPackedBc1(pack, texture) : null;
}

export async function readPackedBc1(
  pack: Pack,
  texture: Texture,
  target = 512,
): Promise<Image | null> {
  const layout = packedBc1Layout(pack, texture);
  if (!layout) return null;
  for (const { width, height, columns, rows, address, size, x, y, compact } of layout) {
    if (width > target || height > target) continue;
    if (compact && (x + columns > 32 || y + rows > 16)) continue;
    const mipEnd = address + size;
    for (let row = texture.start; row < texture.end; row++) {
      const chunkStart = pack.addresses[row],
        chunkSize = textureChunkSize(pack, row);
      if (chunkStart > address || chunkStart + chunkSize < mipEnd) continue;
      try {
        const data = await readTextureChunk(pack, row, 512 * 1024);
        if (!data) break;
        const at = address - chunkStart;
        return bc1(data.subarray(at, at + size), width, height, true, x, y);
      } catch {
        break;
      }
    }
  }
  return null;
}

async function readWideWeightBlocks(pack: Pack, texture: Texture) {
  if (!packedWideWeights(texture)) return null;
  const { width, height, start } = texture;
  const size = (width * height) / 2;
  return textureChunkSize(pack, start) === size
    ? readTextureChunk(pack, start, size, decodeBcpackBc1)
    : null;
}

export async function readCompressedWideWeights(pack: Pack, texture: Texture) {
  const { width, height, surface } = texture;
  if (
    surface?.format !== 71 ||
    surface.dimension !== 1 ||
    surface.depth !== 1 ||
    surface.mipLevels !== 1
  )
    return null;
  const raw = await readWideWeightBlocks(pack, texture);
  if (!raw) return null;
  const columns = width / 4,
    rows = height / 4,
    pitch = Math.ceil(columns / 128);
  const blocks = new Uint8Array(raw.length);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < columns; x++) {
      const at = wideBc1Offset(x, y, pitch);
      blocks.set(raw.subarray(at, at + 8), (y * columns + x) * 8);
    }
  return { format: "bc1", levels: [{ width, height, blocks }] } satisfies StreetBlockTexture;
}

export async function readRoadMask(pack: Pack, texture: Texture): Promise<Image | null> {
  const { width, height, mode, start, end } = texture;
  const large = mode === 0x239 && (width === 512 || width === 1024) && height === 2048;
  if (!large && !(mode === 0x23b && width === 256 && height === 1024)) return null;
  const size = (width * height) / 2;
  for (let row = end - 1; row >= start; row--) {
    if (textureChunkSize(pack, row) !== size) continue;
    const raw = await readTextureChunk(pack, row, size);
    if (!raw || raw.length !== size) continue;
    return large ? bc1Tiles64K(raw, width, height) : bc1(raw, width, height);
  }
  return null;
}

async function readTiledBc7(
  pack: Pack,
  row: number,
  width: number,
  height: number,
  offset = 0,
): Promise<Image | null> {
  const side = 256;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 2048 ||
    height > 2048 ||
    width % side ||
    height % side
  )
    return null;
  const size = width * height;
  const chunkSize = size + offset;
  if (textureChunkSize(pack, row) !== chunkSize) return null;
  const chunk = await readTextureChunk(pack, row, chunkSize);
  if (!chunk || chunk.length !== chunkSize) return null;
  return decodeBc7Tiles64K(chunk.subarray(offset), width, height);
}

async function readRgbaTiles64K(pack: Pack, row: number, side: number): Promise<Image | null> {
  const size = side * side * 4;
  if (textureChunkSize(pack, row) !== size) return null;
  const raw = await readTextureChunk(pack, row, size);
  if (!raw) return null;
  return decodeRgbaTiles(raw, side);
}

function decodeRgbaTiles(raw: Uint8Array, side: number, left = 0, top = 0): Image {
  const rgba = new Uint8ClampedArray(side * side * 4);
  const tileSide = rgbaPage.tileSide;
  const mask = tileSide - 1;
  const pitch = Math.ceil(side / tileSide);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const tile = Math.floor(y / tileSide) * pitch + Math.floor(x / tileSide);
      const local = ((top + y) & mask) * tileSide + ((left + x) & mask);
      const source = tile * tileSide * tileSide * 4 + rgbaTile64KOffsets[local];
      const dest = (y * side + x) * 4;
      rgba[dest] = raw[source];
      rgba[dest + 1] = raw[source + 1];
      rgba[dest + 2] = raw[source + 2];
      rgba[dest + 3] = raw[source + 3];
    }
  return { width: side, height: side, rgba };
}

async function readRgbaHeightMips(
  pack: Pack,
  texture: Texture,
  baseOnly: boolean,
): Promise<StreetTextureImage | null> {
  const { width, surface, start, end } = texture;
  const layout = width === rgbaPage.small.side ? rgbaPage.small : rgbaPage.large;
  if (
    width !== layout.side ||
    surface?.format !== rgbaPage.format ||
    surface.dimension !== 1 ||
    surface.depth !== 1 ||
    surface.mipLevels !== layout.levels ||
    end - start !== layout.sizes.length ||
    !layout.sizes.every((size, i) => textureChunkSize(pack, start + i) === size)
  )
    return null;
  const base = await readRgbaTiles64K(pack, end - 1, width);
  if (!base || baseOnly) return base;
  const authoredMips: Image[] = [];
  // The compact page comes first. At 1024 the 128² level follows
  // it in the same chunk. At 512 it has a separate chunk.
  for (let row = end - 2, side = width / 2; row > start; row--, side /= 2) {
    const level = await readRgbaTiles64K(pack, row, side);
    if (!level) return null;
    authoredMips.push(level);
  }
  const compact = await readTextureChunk(pack, start, layout.sizes[0]);
  if (compact?.length !== layout.sizes[0]) return null;
  const tileBytes = rgbaPage.tileSide ** 2 * 4;
  if (compact.length > tileBytes)
    authoredMips.push(decodeRgbaTiles(compact.subarray(tileBytes), rgbaPage.tileSide));
  for (const [side, x, y] of rgbaPage.tail) authoredMips.push(decodeRgbaTiles(compact, side, x, y));
  return { ...base, authoredMips };
}

export async function readSignGlyph(
  pack: Pack,
  texture: Texture,
): Promise<StreetTextureImage | null> {
  const { width, height, mode, tileMode, start, end, surface } = texture;
  if (
    !surface ||
    surface.dimension !== 1 ||
    surface.depth !== 1 ||
    surface.mipLevels !== 1 ||
    end !== start + 1
  )
    return null;
  if (surface.format === 80) {
    const level = await readPoolBc4Top(pack, texture);
    if (!level) return null;
    const { rgba } = decodePoolBcChannels(level, 1);
    for (let at = 0; at < rgba.length; at += 4) {
      rgba[at + 3] = glyphCoverage(rgba[at]);
      rgba[at] = rgba[at + 1] = rgba[at + 2] = 255;
    }
    return { width, height, rgba, alphaCutout: true };
  }
  if (surface.format !== 28) return null;
  const layout =
    mode === 0xe0 && tileMode === 1
      ? width === 128 && height === 64
        ? [
            [0, 1, 5, 7, 9, 10, 11],
            [2, 3, 4, 6, 8, 12],
          ]
        : width === 64 && (height === 64 || height === 128)
          ? [
              [0, 1, 5, 7, 9, 10],
              [2, 3, 4, 6, 8, 11, ...(height === 128 ? [12] : [])],
            ]
          : undefined
      : mode === 0xe1 && tileMode === 0 && width === height && (width === 256 || width === 512)
        ? squareSignGlyphAtlasAddressBits[width]
        : undefined;
  if (!layout) return null;
  const size = width * height * 4;
  if (textureChunkSize(pack, start) !== size) return null;
  const raw = await readTextureChunk(pack, start, size);
  if (!raw) return null;
  const offsets = (length: number, bits: readonly number[]) =>
    Uint32Array.from({ length }, (_, coordinate) =>
      bits.reduce((offset, bit, index) => offset | (((coordinate >> index) & 1) << bit), 0),
    );
  const columns = offsets(width, layout[0]),
    rows = offsets(height, layout[1]);
  const rgba = new Uint8ClampedArray(size).fill(255);
  // The RGB channels carry the same signed distance. Convert it to coverage
  // before mip generation so small signs keep the average glyph opacity.
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const distance = raw[(rows[y] | columns[x]) * 4];
      rgba[(y * width + x) * 4 + 3] = glyphCoverage(distance);
    }
  return { width, height, rgba, alphaCutout: true };
}

export function isRectangularAlphaMask(texture: Texture) {
  const l = rectangularAlphaMaskLayout;
  return (
    texture.surface?.dimension === 1 &&
    texture.surface.depth === 1 &&
    texture.surface.format === l.format &&
    texture.mode === l.mode &&
    texture.tileMode === l.tileMode &&
    texture.width === l.width &&
    texture.height === l.height &&
    texture.end - texture.start === l.rowBytes.length &&
    texture.surface.mipLevels === l.rowBytes.length - 1 + l.tailOffsets.length
  );
}

export async function readRectangularAlphaMask(
  pack: Pack,
  texture: Texture,
): Promise<StreetTextureImage | null> {
  const { rowBytes, tailOffsets } = rectangularAlphaMaskLayout;
  if (
    !isRectangularAlphaMask(texture) ||
    rowBytes.some((n, i) => textureChunkSize(pack, texture.start + i) !== n)
  )
    return null;
  const levels: Image[] = [];
  for (let i = rowBytes.length - 1; i >= 0; i--) {
    const bytes = await readTextureChunk(pack, texture.start + i, rowBytes[i]);
    if (!bytes || bytes.length !== rowBytes[i]) return null;
    for (const offset of i === 0 ? tailOffsets : [0]) {
      const width = texture.width >> levels.length,
        height = texture.height >> levels.length;
      const rgba = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          rgba[(y * width + x) * 4 + 3] = bytes[offset + blockOffset(x, y, width, 1)];
      levels.push({ width, height, rgba });
    }
  }
  const [base, ...authoredMips] = levels;
  return { ...base, authoredMips };
}

export async function readTerrainLayerInput(
  pack: Pack,
  texture: Texture,
  role: "weights" | "height" | "normal" | "indices",
  baseOnly = false,
): Promise<StreetTextureImage | null> {
  const { mode, width, height, start, end, tileMode } = texture;
  if (
    role === "normal" &&
    texture.surface?.format === 71 &&
    texture.surface.dimension === 1 &&
    texture.surface.depth === 1
  ) {
    // Authored linear BC1 bump maps store tangent X and Y in red and green.
    return readColor(pack, texture);
  }
  if (role === "normal" && texture.surface?.format === 98) {
    const source = await readPoolBc16(pack, texture, Math.max(width, height), 7);
    return source ? decodeBc7Level(source) : null;
  }
  if (role === "normal" && poolBlockFormat(texture) === 5) {
    const source = await readPoolBc16(pack, texture, 512, 5);
    return source ? decodePoolBc5(source) : null;
  }
  if (
    role === "weights" &&
    width === 4 &&
    height === 4 &&
    tileMode === 1 &&
    texture.mipCount === 2 &&
    end === start + 1 &&
    (mode === 0x208 || mode === 0x240) &&
    textureChunkSize(pack, start) === 4096
  ) {
    const raw = await readTextureChunk(pack, start, 4096);
    if (!raw) return null;
    if (mode === 0x240) return bc1(raw, 4, 4, true);
    const rgba = new Uint8ClampedArray(4 * 4 * 4);
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++) {
        const to = (y * 4 + x) * 4;
        rgba[to] = raw[y * 16 + x];
        rgba[to + 3] = 255;
      }
    return { width, height, rgba };
  }
  if (role === "weights" && mode === 0x239 && tileMode === 0 && end === start + 1) {
    const raw = await readWideWeightBlocks(pack, texture);
    return raw ? bc1Tiles64K(raw, width, height) : null;
  }
  if (
    role === "height" &&
    mode === 0x313 &&
    tileMode === 0 &&
    width !== height &&
    width % 256 === 0 &&
    height % 256 === 0 &&
    textureChunkSize(pack, end - 1) === width * height
  ) {
    // Standalone rectangular BC7 mips follow the compact tail. Verify the
    // adjacent half-size page against both dimensions before choosing it.
    if (
      Math.max(width, height) > 1024 &&
      width % 512 === 0 &&
      height % 512 === 0 &&
      end - start > 1 &&
      textureChunkSize(pack, end - 2) === (width * height) / 4
    )
      return readTiledBc7(pack, end - 2, width / 2, height / 2);
    return readTiledBc7(pack, end - 1, width, height);
  }
  if (
    role === "height" &&
    width !== height &&
    mode === 0x23b &&
    tileMode === 3 &&
    texture.surface?.format === 71 &&
    texture.surface.dimension === 1 &&
    texture.surface.depth === 1
  )
    return readPoolBc1(pack, texture, Math.max(width, height), true);
  if (width !== height || (tileMode !== 0 && mode !== 0x23b)) return null;
  if (role === "indices")
    return mode === rgbaPage.indexMode && width === 1024 && end === start + 1
      ? readRgbaTiles64K(pack, start, width)
      : null;
  if (role === "weights")
    return mode === 0x311 && width === 2048 && end === start + 1
      ? readTiledBc7(pack, start, width, height)
      : null;
  if (
    role === "height" &&
    mode === rgbaPage.heightMode &&
    texture.surface?.format === rgbaPage.format
  )
    return readRgbaHeightMips(pack, texture, baseOnly);
  // Legacy descriptors without surface metadata only establish the 256² level.
  if (mode === rgbaPage.heightMode && width === 512 && end === start + 4) {
    const row = start + 2;
    if (pack.addresses[row] - pack.addresses[start] !== 131072) return null;
    return readRgbaTiles64K(pack, row, 256);
  }
  if (role === "height" && mode === rgbaPage.heightMode && width === 1024 && end === start + 4) {
    // The compact tail is followed by separate 256², 512² and 1024² RGBA levels.
    const row = start + 1;
    if (
      textureChunkSize(pack, start) !== 131072 ||
      textureChunkSize(pack, row + 1) !== 512 * 512 * 4 ||
      textureChunkSize(pack, row + 2) !== 1024 * 1024 * 4
    )
      return null;
    return readRgbaTiles64K(pack, row, 256);
  }
  if (mode === 0x313 && [1024, 2048].includes(width)) {
    // The 2048² layout can store the tail and 256² mip in one stream.
    if (width === 2048 && texture.mipCount === 8 && end === start + 4) {
      const image = await readTiledBc7(pack, start, 256, 256, 65536);
      if (image) return image;
    }
    // The top level and separate intermediate levels follow the compact tail.
    let offset = 65536;
    for (let side = 256; side <= Math.min(width, role === "normal" ? 512 : width); side *= 2) {
      const row = pack.addresses.indexOf(pack.addresses[start] + offset, start);
      if (row > start && row < end) {
        const image = await readTiledBc7(pack, row, side, side);
        if (image) return image;
      }
      offset += side * side;
    }
    // The terrain descriptor's legacy mipCount field is the packed count plus one.
    if (
      width === 1024 &&
      texture.mipCount === 7 &&
      end === start + 4 &&
      textureChunkSize(pack, start) === 65536
    ) {
      const tail = await readTextureChunk(pack, start, 65536);
      if (tail) return decodeBc7Tiles64K(tail, 128, 128, 32);
    }
  }
  if (
    mode === 0x23b &&
    tileMode === 0 &&
    width === 2048 &&
    texture.mipCount === 8 &&
    end === start + 4 &&
    textureChunkSize(pack, start) === 65536
  ) {
    const tail = await readTextureChunk(pack, start, 65536);
    if (tail) return bc1Tiles64K(tail, 256, 256, true, 64);
  }
  if (mode === 0x23b && tileMode === 2) {
    // Some layered height maps store every level in BCPack. Read the separate
    // 512² mip when its address follows the compact tail and 256² mip.
    const middle = start + 2,
      middleBytes = (512 * 512) / 2;
    if (
      width === 1024 &&
      texture.mipCount === 7 &&
      end === start + 4 &&
      pack.codecs[middle] === 4 &&
      pack.addresses[middle] - pack.addresses[start] === 12288 + 32768 &&
      textureChunkSize(pack, middle) === middleBytes
    ) {
      const data = await readTextureChunk(pack, middle, middleBytes, decodeBcpackBc1);
      if (data) return bc1(data, 512, 512, true);
    }
    const row = end - 1,
      size = (width * height) / 2;
    if ((width === 1024 || width === 2048) && textureChunkSize(pack, row) === size) {
      const raw = await readTextureChunk(pack, row, size);
      if (raw) {
        let image = bc1(raw, width, height, true);
        while (image.width > 512) image = halfStreetColor(image);
        return image;
      }
    }
    return readPackedBc1(pack, texture);
  }
  return null;
}

export async function readDecalControl(pack: Pack, texture: Texture): Promise<Image | null> {
  if (retroDecalControls.has(texture.id)) {
    // The 1024² linear BC1 top level is stored after the smaller mips in its own stream.
    const { mode, width, height, start, end } = texture;
    const row = end - 1,
      size = 524288;
    if (
      mode !== 0x23b ||
      width !== 1024 ||
      height !== 1024 ||
      row <= start ||
      pack.addresses[row] - pack.addresses[start] !== 176128 ||
      textureChunkSize(pack, row) !== size
    )
      return null;
    const raw = await readTextureChunk(pack, row, size);
    return raw?.length === size ? bc1(raw, width, height, true) : null;
  }
  const tileSize = 65536,
    side = 256;
  if (
    texture.mode !== 0x313 ||
    texture.width !== 1024 ||
    texture.height !== 1024 ||
    texture.end < texture.start + 2 ||
    pack.addresses[texture.start + 1] !== pack.addresses[texture.start] + tileSize
  )
    return null;
  // The separate 256×256 BC7 mip occupies one 64 KiB tile of 64×64 blocks.
  return readTiledBc7(pack, texture.start + 1, side, side);
}

// Consume two freshly decoded, privately owned mip chains. Repack the
// tint mask (A) and roughness (G) into RG. Keep the original blue
// channel for single-layer batches that also use signed height.
// Validate the whole chain before recycling the mask's storage.
export function combineBatchSurface(
  mask: StreetTextureImage,
  roughness: StreetTextureImage,
): StreetTextureImage | null {
  const to = [mask, ...(mask.authoredMips ?? [])],
    from = [roughness, ...(roughness.authoredMips ?? [])];
  if (to.length !== from.length || mask.baseLevelOnly !== roughness.baseLevelOnly) return null;
  for (let i = 0; i < to.length; i++) {
    const a = to[i],
      b = from[i];
    if (
      a.width <= 0 ||
      a.height <= 0 ||
      a.width !== b.width ||
      a.height !== b.height ||
      a.rgba.length !== a.width * a.height * 4 ||
      b.rgba.length !== a.rgba.length
    )
      return null;
  }
  for (let i = 0; i < to.length; i++) {
    const a = to[i].rgba,
      b = from[i].rgba;
    for (let j = 0; j < a.length; j += 4) {
      a[j] = a[j + 3];
      a[j + 1] = b[j + 1];
    }
  }
  return mask;
}

export async function authoredTerrainMips(
  pack: Pack,
  texture: Texture,
  baseOnly = false,
): Promise<StreetTextureImage | null> {
  if (texture.surface?.mipLevels === undefined) return null;
  if (baseOnly) {
    // The projected page paths without a sampling footprint use the base
    // texels only. Read those bytes using the same verified packed layout.
    const side = Math.max(texture.width, texture.height);
    const blocks =
      texture.surface.format === 98 ? await readPoolBc16(pack, texture, side, 7) : null;
    const base = blocks
      ? await decodeBc7Level(blocks)
      : await readPoolBc1(pack, texture, side, true);
    return base?.width === texture.width && base.height === texture.height ? base : null;
  }
  let levels: Image[] | null = null;
  if (poolBlockFormat(texture) === 1) levels = await readPoolBc1Chain(pack, texture);
  else if (texture.surface.format === 98) {
    const blocks = await readPoolBc7Chain(pack, texture, 98);
    if (blocks) {
      levels = [];
      for (const level of blocks) levels.push(await decodeBc7Level(level));
    }
  }
  if (!levels?.length) return null;
  const [base, ...authoredMips] = levels;
  return authoredMips.length ? { ...base, authoredMips } : { ...base, baseLevelOnly: true };
}

export async function groundColor(
  pack: Pack,
  texture: Texture,
  keepAlpha = false,
): Promise<Image | null> {
  return (
    (await readPoolBc1(pack, texture, keepAlpha ? 512 : 1024, keepAlpha)) ??
    readKnownGroundColor(pack, texture, keepAlpha)
  );
}

async function readKnownGroundColor(
  pack: Pack,
  texture: Texture,
  keepAlpha: boolean,
): Promise<Image | null> {
  if (texture.width !== texture.height) return null;
  if (texture.mode === 0x243) {
    const mip = await readMip(pack, texture, 1024);
    return mip ? bc1(mip.data, mip.side, mip.side) : null;
  }
  if (texture.mode !== 0x240 || texture.width !== 128 || texture.end !== texture.start + 1)
    return null;
  const row = texture.start;
  const size = 12288,
    bytes = await readTextureChunk(pack, row, size);
  // The first page packs the small mips. The last two pages contain the top level.
  return bytes?.length === size ? bc1(bytes.subarray(4096), 128, 128, keepAlpha) : null;
}

export async function readCloseColor(pack: Pack, texture: Texture): Promise<Image | null> {
  const { width, height, end } = texture,
    format = closeColorFormat(texture);
  if (!format) return null;
  const row = end - 1;
  if (format === "bc7") {
    if (texture.tileMode === 0) return readTiledBc7(pack, row, width, height);
    return readWideBc7(pack, texture);
  }
  const size = (width * height) / 2;
  if (textureChunkSize(pack, row) !== size) return null;
  const raw = await readTextureChunk(pack, row, size);
  return raw ? bc1(raw, width, height, true) : null;
}

async function readWideBc7(
  pack: Pack,
  { width, height, end, mode }: Texture,
): Promise<Image | null> {
  const size = width * height,
    row = end - 1;
  if (textureChunkSize(pack, row) !== size) return null;
  const tiled = await readTextureChunk(pack, row, size);
  if (!tiled) return null;
  const slice = 512,
    rgba = new Uint8ClampedArray(size * 4);
  // Decode two 512-pixel columns for the existing WASM scratch size.
  for (let left = 0; left < width; left += slice) {
    const tiles = new Uint8Array(slice * height),
      tileRowBytes = slice * 64;
    for (let y = 0; y < height / 64; y++) {
      const from = y * width * 64 + left * 64;
      tiles.set(tiled.subarray(from, from + tileRowBytes), y * tileRowBytes);
    }
    const column = await decodeMaterialBlocks(tiles, slice, height, mode, true);
    for (let y = 0; y < height; y++)
      rgba.set(column.rgba.subarray(y * slice * 4, (y + 1) * slice * 4), (y * width + left) * 4);
  }
  return { width, height, rgba };
}

export async function readCompressedCloseColor(
  pack: Pack,
  texture: Texture,
  supported: number,
): Promise<StreetBlockTexture | null> {
  const format = closeColorFormat(texture);
  if (!format || !(supported & compressedMaterialFormats[format])) return null;
  const levels: StreetBlockTexture["levels"] = [];
  const blockBytes = format === "bc1" ? 8 : 16;
  const linearBc7 = format === "bc7" && texture.tileMode === 2;
  const layout = format === "bc1" ? "bc1Tile" : linearBc7 ? "bc7LinearTile" : "bc7Page";
  const { width: tileWidth, height: tileHeight } = streetColorBlockLayouts[layout];
  const tileLayout = supported & compressedMaterialFormats.tiled ? layout : undefined;
  for (let level = 0; level < 3; level++) {
    const width = texture.width >> level,
      height = texture.height >> level,
      row = texture.end - level - 1;
    const columns = width / 4,
      rows = height / 4,
      size = columns * rows * blockBytes;
    const aligned = columns % tileWidth === 0 && rows % tileHeight === 0;
    if (row <= texture.start || !aligned || textureChunkSize(pack, row) !== size) break;
    const tiled = await readTextureChunk(pack, row, size);
    if (!tiled) break;
    if (tileLayout) {
      const blocks =
        tiled.buffer instanceof ArrayBuffer &&
        tiled.byteOffset === 0 &&
        tiled.byteLength === tiled.buffer.byteLength
          ? (tiled as Uint8Array<ArrayBuffer>)
          : new Uint8Array(tiled);
      levels.push({ width, height, blocks });
      continue;
    }
    // WebGL expects the original BC blocks in row order. Repack the Xbox tiles
    // without decoding to RGBA or replacing the authored mip levels.
    const blocks = new Uint8Array(size);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < columns; x++) {
        const at =
          format === "bc1"
            ? blockOffset(x, y, columns, 8)
            : linearBc7
              ? ((y >> 4) * (columns >> 4) + (x >> 4)) * 4096 +
                16 * bc7LinearOrder[(y & 15) * 16 + (x & 15)]
              : ((y >> 6) * (columns >> 6) + (x >> 6)) * 65536 +
                bc7Tile64KOffsets[(y & 63) * 64 + (x & 63)];
        blocks.set(tiled.subarray(at, at + blockBytes), (y * columns + x) * blockBytes);
      }
    levels.push({ width, height, blocks });
  }
  return levels.length >= 2 ? { format, levels, tileLayout } : null;
}

export async function readCompressedBaseColor(
  pack: Pack,
  texture: Texture,
): Promise<StreetBlockTexture | null> {
  const { width, height, mode, tileMode, start, end } = texture;
  if (
    mode !== 0x243 ||
    (tileMode !== 2 && tileMode !== 3) ||
    ![256, 512, 1024].includes(width) ||
    ![256, 512, 1024].includes(height)
  )
    return null;
  const preferred = Math.min(Math.max(width, height), streetBudgets.materialSide);
  const layout = packedBc1Layout(pack, texture)?.filter(
    (mip) => mip.width <= preferred && mip.height <= preferred,
  );
  if (
    !layout?.length ||
    Math.max(layout[0].width, layout[0].height) !== preferred ||
    Math.max(layout.at(-1)!.width, layout.at(-1)!.height) > 16
  )
    return null;
  const levels: StreetBlockTexture["levels"] = [];
  const data = new Map<number, Uint8Array>();
  for (const mip of layout) {
    const { width, height, columns, rows, address, size, x: originX, y: originY, compact } = mip;
    if (compact && (originX + columns > 32 || originY + rows > 16)) return null;
    let row = start;
    while (row < end && pack.addresses[row] + textureChunkSize(pack, row) < address + size) row++;
    if (
      row === end ||
      pack.addresses[row] > address ||
      (!levels.length && (row === start || textureChunkSize(pack, row) !== size))
    )
      return null;
    let bytes = data.get(row);
    if (!bytes) {
      const raw = await readTextureChunk(pack, row, 512 * 1024);
      if (!raw) return null;
      bytes = raw;
      data.set(row, bytes);
    }
    const startInPage = address - pack.addresses[row];
    const tiled = bytes.subarray(startInPage, startInPage + size),
      blocks = new Uint8Array(columns * rows * 8);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < columns; x++) {
        const at = blockOffset(x + originX, y + originY, columns, 8);
        blocks.set(tiled.subarray(at, at + 8), (y * columns + x) * 8);
      }
    levels.push({ width, height, blocks });
  }
  return { format: "bc1", levels, alphaCutout: bc1AlphaCutout(levels[0].blocks) };
}

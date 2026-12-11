import { joaat } from "../../map/places";
import { streetInlandWater, streetWaterHeightCoveragePrefix } from "./street-water-constants";
import { blockOffset, type Texture } from "../../textures/texture";

const materialFields = {
  flow: [joaat("useflowmap"), joaat("flowtexture")],
  height: [joaat("useheighttexture"), joaat("waterheighttexture")],
  surface: [joaat("usesurfacemap"), joaat("watersurfacemaptexture")],
} as const;
type MapBinding = { enabled: boolean; texture: string | null };
type InlandWaterMaps = {
  flow: MapBinding;
  height: MapBinding;
  surface: MapBinding;
  archiveMedium?: true;
};
export type StreetInlandWaterPart = {
  first: number;
  count: number;
  maps?: InlandWaterMaps;
  hasHeightUV?: true;
};
export type StreetInlandWaterTile = {
  parts: StreetInlandWaterPart[];
  uv?: Float32Array<ArrayBuffer>;
};
export type StreetWaterHeightCoverage = {
  width: number;
  height: number;
  bytes: Uint8Array<ArrayBuffer>;
};

export function readStreetInlandWaterMaps(
  data: DataView,
  binding: number,
  reference: (at: number, size: number) => number,
  textureKey: (slot: number) => string | null,
): InlandWaterMaps | undefined {
  const r = streetInlandWater.reflection;
  const table = reference(binding + r.tablePointer, r.headerBytes);
  if (table < 0) return;
  const textures = data.getUint8(table + r.textureCount),
    count = data.getUint8(table + r.entryCount);
  const entries = table + r.headerBytes;
  if (textures > count || entries + count * r.entryBytes > data.byteLength) return;
  const slots = new Map<number, number>(),
    constants = new Map<number, number>();
  const bufferIds = new Set<number>();
  for (let i = 0; i < count; i++) {
    const at = entries + i * r.entryBytes,
      hash = data.getUint32(at, true),
      descriptor = data.getUint32(at + 4, true);
    if (!hash) continue;
    if (i < textures) slots.set(hash, descriptor);
    else {
      constants.set(hash, descriptor);
      bufferIds.add(descriptor & r.bufferIndexMask);
    }
  }
  const buffers = [...bufferIds].sort((a, b) => a - b);
  const pointers = reference(binding + r.bufferPointer, buffers.length * 8);
  if (pointers < 0) return;
  function read([flag, map]: readonly [number, number]): MapBinding | undefined {
    const entry = constants.get(flag),
      sampler = slots.get(map);
    if (
      entry === undefined ||
      sampler === undefined ||
      entry >>> r.componentShift !== 1 ||
      sampler % r.textureIndexStride ||
      sampler / r.textureIndexStride >= r.maximumTextureSlots
    )
      return;
    const offset = (entry >>> r.offsetShift) & r.offsetMask;
    const base = reference(pointers + 8 * buffers.indexOf(entry & r.bufferIndexMask), offset + 4);
    if (base < 0) return;
    const use = data.getUint32(base + offset, true);
    if (use > 1) return;
    return { enabled: use === 1, texture: textureKey(sampler / r.textureIndexStride) };
  }
  const flow = read(materialFields.flow),
    height = read(materialFields.height),
    surface = read(materialFields.surface);
  if (!(flow && height && surface)) return;
  const gate = constants.get(streetInlandWater.materialMediumOverride);
  let archiveMedium: true | undefined;
  if (surface.enabled && gate !== undefined && gate >>> r.componentShift === 1) {
    const offset = (gate >>> r.offsetShift) & r.offsetMask;
    const base = reference(pointers + 8 * buffers.indexOf(gate & r.bufferIndexMask), offset + 4);
    if (base >= 0 && data.getUint32(base + offset, true) === 0) archiveMedium = true;
  }
  return { flow, height, surface, archiveMedium };
}

export function waterHeightCoverageKey(part: StreetInlandWaterPart) {
  const height = part.maps?.height;
  if (part.hasHeightUV && height?.enabled && height.texture)
    return streetWaterHeightCoveragePrefix + height.texture;
}

export function inlandWaterHeightBytes(texture: Texture) {
  const { height: h } = streetInlandWater,
    { surface, width, height } = texture;
  if (
    texture.mode !== h.mode ||
    texture.tileMode !== h.tileMode ||
    width !== h.side ||
    height !== h.side ||
    surface?.format !== h.format ||
    surface.dimension !== 1 ||
    surface.depth !== 1 ||
    surface.mipLevels !== 1 ||
    texture.end !== texture.start + 1
  )
    return;
  return Math.ceil(width / h.tileWidth) * Math.ceil(height / h.tileHeight) * h.tileBytes;
}

export function decodeInlandWaterHeightCoverage(
  texture: Texture,
  source: Uint8Array,
): StreetWaterHeightCoverage | undefined {
  const length = inlandWaterHeightBytes(texture);
  if (length === undefined || length !== source.byteLength) return;
  const { width, height } = texture,
    { halfMagnitudeMask, halfOne, coveredByte } = streetInlandWater.height;
  const data = new DataView(source.buffer, source.byteOffset, source.byteLength),
    bytes = new Uint8Array(width * height);
  // For the review pass, treat signed zero as absent and keep every positive height.
  // An unexpected sample leaves the drawable on its authored geometric coverage.
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const bits = data.getUint16(blockOffset(x, y, width, 2), true);
      if ((bits & halfMagnitudeMask) === 0) continue;
      if (bits > halfOne) return;
      bytes[y * width + x] = coveredByte;
    }
  return { width, height, bytes };
}

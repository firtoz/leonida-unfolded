import type { AcquireTerrainShade } from "./street-terrain-scheduler";
import type { StreetPipelineTrace } from "../inspection/street-pipeline-trace";
import { streetTextureCacheVersions } from "../assets/street-cache-versions";
import { view } from "../../archives/archive";
import {
  dynamicTerrainPrefix,
  streetSectorRelief,
  terrainTexturePrefix,
  type StreetSectorReliefImage,
  type StreetTextureImage,
  type StreetTerrainInput,
  type StreetTerrainSampleImage as Image,
} from "./street-terrain-material";
import { terrainSectorBounds, terrainSectorMeters } from "../world/street-grid";
import {
  dpmTerrainControls as dpm,
  terrainAuxiliaryBlend,
  terrainSectorWeightShape,
} from "../materials/street-material-constants";
import { streetBudgets } from "../streaming/street-capacity";
import {
  isolatedCenterTerrainPage,
  streetTexturePlanning,
  type CenterTerrainLookahead,
} from "../streaming/street-streaming-constants";

type ControlsVector = [number, number, number, number];

export function readDpmTerrainFields(values: (offset: number) => number[]) {
  const vector = (offset: number) => {
    const field = values(offset);
    if (field.length === 4 && field.every(Number.isFinite)) return field as ControlsVector;
  };
  const primary = vector(dpm.primaryTransform),
    secondary = vector(dpm.secondaryTransform),
    selectors = vector(dpm.layerUv),
    reroute = vector(dpm.sectorReroute),
    sampling = vector(dpm.maskAndTintSampling),
    tintMode = vector(dpm.tintMode);
  if (
    !primary ||
    !secondary ||
    !selectors ||
    !reroute ||
    !sampling ||
    !tintMode ||
    reroute.some((value) => value < 0 || value > 1)
  )
    return;
  const [maskUv, maskSampling, tintUv, tintSampling] = sampling;
  // Each layer selects transformed UV0 on equality with 1, otherwise UV1.
  const primaryMask = selectors.reduce(
    (mask, value, i) => (value === dpm.primaryUv ? mask | (1 << i) : mask),
    0,
  );
  return {
    primary,
    secondary,
    primaryMask,
    reroute,
    maskUv,
    maskSampling,
    tintUv,
    tintSampling,
    tintMode,
  };
}

export function packLocalDpmTriangles(
  indices: number[],
  first: number,
  baseVertex: number,
  local: Uint8Array,
) {
  let next = first;
  const fallback: number[] = [];
  for (let at = first; at < indices.length; at += 3) {
    const a = indices[at],
      b = indices[at + 1],
      c = indices[at + 2];
    if (local[a - baseVertex] && local[b - baseVertex] && local[c - baseVertex]) {
      indices[next++] = a;
      indices[next++] = b;
      indices[next++] = c;
    } else fallback.push(a, b, c);
  }
  for (const index of fallback) indices[next++] = index;
  return next - fallback.length - first;
}

type Control = {
  id: string;
  sector: { origin: readonly [number, number] };
  fields: NonNullable<ReturnType<typeof readDpmTerrainFields>>;
  authoredTint?: true;
  tintUsesThirdUv?: true;
  planar?: true;
};

export function dynamicTerrainControl(
  drawable: string,
  ordinal: number,
  part: number,
  values: (offset: number) => number[],
): Control | undefined {
  const match = /^([ns]\d{2})_([ew]\d{2})_\d{3}_hd$/.exec(drawable);
  const fields = readDpmTerrainFields(values);
  if (!match || !fields || fields.maskSampling !== 0) return;
  const { maskUv, tintUv, tintSampling, tintMode, primaryMask, reroute } = fields;
  const primaryMaskUv = maskUv === dpm.primaryUv;
  const tertiaryMaskUv = maskUv === dpm.tertiaryUv;
  const insetTint = tintUv === dpm.primaryUv && tintSampling === 2;
  const localTint =
    (primaryMaskUv || tertiaryMaskUv) && insetTint && tintMode.every((mode) => mode === 0);
  const tintUsesThirdUv =
    (primaryMaskUv || tertiaryMaskUv) &&
    tintUv === dpm.tertiaryUv &&
    (tintSampling === 0 || tintSampling === 1);
  const thirdLayer =
    tertiaryMaskUv &&
    tintUv === dpm.secondaryUv &&
    tintSampling === 0 &&
    reroute[2] === 1 &&
    reroute[0] === 0 &&
    reroute[1] === 0 &&
    reroute[3] === 0 &&
    (primaryMask === 15 || primaryMask === 4);
  const planar =
    primaryMaskUv &&
    insetTint &&
    primaryMask === 0 &&
    reroute[3] === 1 &&
    reroute.slice(0, 3).every((weight) => weight === 0) &&
    values(dpm.tintAmount).every((weight) => weight === 0);
  if (!localTint && !tintUsesThirdUv && !thirdLayer && !planar) return;
  const [x, y] = terrainSectorBounds(match[1], match[2]);
  return {
    id: `${dynamicTerrainPrefix}${drawable}:${ordinal}:${part.toString(16).padStart(6, "0")}:v${streetTextureCacheVersions.composedTerrainPage}`,
    sector: { origin: [x, y] },
    fields,
    authoredTint: (localTint && !planar) || tintUsesThirdUv ? true : undefined,
    tintUsesThirdUv: tintUsesThirdUv ? true : undefined,
    planar: planar ? true : undefined,
  };
}

const nativeTerrainPageSamplesPerMeter = 64;
const closeTerrainPageMaximumSide = 768;

type TerrainPageSource = {
  control: { id: string; sector: { origin: readonly [number, number] } };
  bounds: [number, number, number, number];
  sectorOnly: true;
  localDetail?: true;
  blend?: true;
};

export type ComposedTerrainSource = {
  control: Control;
  vertices: Float32Array;
  triangles: Uint32Array;
  bounds: [number, number, number, number];
  sectorOnly?: never;
  colors: string[];
  heights: string[];
  gain: number[];
  bias: number[];
  strength: number[];
  localMask?: { key: string; alpha: Uint8Array; uv?: Float32Array };
  auxiliary?: Uint8Array;
  requireSector?: true;
  localTint?: {
    rgb: Uint8Array;
    scale: number[];
    sector?: {
      key: string;
      scale: number[];
      amount: number[];
      vertexAmount: number[];
      uv?: Float32Array;
    };
  };
  localNormals?: {
    keys: (string | null)[];
    strength: number[];
    frames?: {
      normals: Int16Array;
      primary: Int16Array;
      secondary: Int16Array;
    };
  };
};
export function sectorTerrainPage(
  drawable: string,
  ordinal: number,
  part: number,
  bounds: TerrainPageSource["bounds"],
  mode?: "close" | "blend",
): TerrainPageSource | undefined {
  const match = /^([ns]\d{2})_([ew]\d{2})_\d{3}_hd$/.exec(drawable);
  if (!match) return;
  const [x, y, right, top] = terrainSectorBounds(match[1], match[2]);
  const [left, bottom, end, north] = bounds;
  if (
    !bounds.every(Number.isFinite) ||
    !(end > left && north > bottom) ||
    left < x - 0.0001 ||
    bottom < y - 0.0001 ||
    end > right + 0.0001 ||
    north > top + 0.0001
  )
    return;
  const pageKey =
    mode === "blend"
      ? `blend-v${streetTextureCacheVersions.sectorBlendPage}`
      : `page-v${streetTextureCacheVersions.dynamicTerrainPage}${mode === "close" ? "-close" : ""}`;
  return {
    sectorOnly: true,
    localDetail: mode === "close" ? true : undefined,
    blend: mode === "blend" ? true : undefined,
    bounds,
    control: {
      id: `${dynamicTerrainPrefix}${drawable}:${pageKey}:${ordinal}:${part.toString(16)}`,
      sector: { origin: [x, y] },
    },
  };
}

export type DynamicTerrainSource = ComposedTerrainSource | TerrainPageSource;
type Input = (id: string, baseOnly?: boolean) => Promise<StreetTerrainInput | null>;
export type TerrainSectorReader = (name: string) => Promise<Uint8Array | undefined>;
const side = 512;
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linear = Float32Array.from({ length: 256 }, (_, v) => toLinear(v / 255));
const unorm = Float32Array.from({ length: 256 }, (_, v) => v / 255);

function readSector(bytes: Uint8Array) {
  const data = view(bytes);
  if (
    data.byteLength < 0x50 ||
    data.getUint32(0, false) !== 0x5053494e ||
    data.getUint32(8, true) !== 0x318ebf00
  )
    return;
  const schema = data.getUint32(4, false),
    count = data.getUint32(12, true) / 8;
  if (
    !Number.isInteger(count) ||
    count <= 0 ||
    count > 65536 ||
    schema < 0x78 ||
    schema >= data.byteLength - 3 ||
    data.getUint32(schema, false) !== 0x4c534348
  )
    return;
  const coefficients = schema - 192 - 128 * count,
    coverageEnd = 0x50 + 8 * count;
  const padding = coefficients - coverageEnd - 40 * count;
  if (padding !== 0 && padding !== 16) return;
  const table = coverageEnd + padding / 2;
  const key = (offset: number) =>
    "0x" + data.getBigUint64(offset, true).toString(16).padStart(16, "0");
  const index = key(schema - 0x70),
    weights = key(schema - 0x78);
  const rows = Array.from({ length: count }, (_, i) => {
    const offset = coefficients + i * 128;
    const selector = data.getFloat32(offset + 16, true);
    // Both deferred samplers use the fixed planar transform for selector 2.
    const [sx, sy, ox, oy] =
      selector === 2 ? [64, 64, 0, 0] : [0, 4, 8, 12].map((x) => data.getFloat32(offset + x, true));
    const [gain, bias, strength] = [32, 36, 40].map((x) => data.getFloat32(offset + x, true));
    const [tintAmount, tintGain, correctionAmount, correctionGain] = [20, 24, 48, 52].map((x) =>
      data.getFloat32(offset + x, true),
    );
    const tint =
      Number.isFinite(tintAmount) &&
      Number.isFinite(tintGain) &&
      Number.isFinite(correctionAmount) &&
      Number.isFinite(correctionGain) &&
      (tintAmount !== 0 || correctionAmount !== 0)
        ? { tintAmount, tintGain, correctionAmount, correctionGain }
        : undefined;
    const normalGain = data.getFloat32(offset + 28, true),
      pageAlphaGain = data.getFloat32(offset + 44, true),
      surfaceGain = data.getFloat32(offset + 80, true);
    const { layout } = streetSectorRelief;
    const slice = Math.round(data.getFloat32(offset + layout.slice, true));
    const reliefStrength = data.getFloat32(offset + layout.strength, true);
    const reliefColorStrength = data.getFloat32(offset + layout.colorStrength, true);
    const reliefScaleX = data.getFloat32(offset + layout.scaleX, true);
    const reliefScaleY = data.getFloat32(offset + layout.scaleY, true);
    const relief =
      selector === streetSectorRelief.planarSelector &&
      slice >= 0 &&
      slice < streetSectorRelief.atlasSlices &&
      Number.isFinite(reliefStrength) &&
      Number.isFinite(reliefColorStrength) &&
      (reliefStrength > 0 || reliefColorStrength > 0) &&
      Number.isFinite(reliefScaleX) &&
      reliefScaleX > 0 &&
      Number.isFinite(reliefScaleY) &&
      reliefScaleY > 0
        ? {
            slice,
            strength: reliefStrength,
            colorStrength: reliefColorStrength,
            scaleX: reliefScaleX,
            scaleY: reliefScaleY,
          }
        : undefined;
    return {
      sx,
      sy,
      ox,
      oy,
      selector,
      gain,
      bias,
      strength,
      tint,
      normalGain,
      pageAlphaGain,
      surfaceGain,
      relief,
      color: key(table + i * 40 + 16),
      normal: key(table + i * 40 + 24),
      height: key(table + i * 40 + 32),
    };
  });
  return { index, weights, rows, tint: key(schema - 0x58), correction: key(schema - 0x60) };
}

async function loadSectorInputs(name: string, input: Input, read: TerrainSectorReader) {
  const bytes = await read(name);
  const sector = bytes && readSector(bytes);
  if (!sector) return null;
  const [indexRead, weightRead] = await Promise.allSettled([
    input(terrainTexturePrefix + "indices:" + sector.index),
    input(terrainTexturePrefix + "weights:" + sector.weights),
  ]);
  if (indexRead.status === "rejected") throw indexRead.reason;
  if (weightRead.status === "rejected") throw weightRead.reason;
  const index = indexRead.value;
  const weightMap = weightRead.value;
  if (
    index?.width !== 1024 ||
    index.height !== 1024 ||
    weightMap?.width !== 2048 ||
    weightMap.height !== 2048
  )
    return null;
  return { sector, index, weightMap, input };
}

function cacheTerrainMaterials(input: Input): Input {
  type Entry = { image: StreetTerrainInput | WeakRef<StreetTerrainInput> | null; bytes: number };
  const pending = new Map<string, ReturnType<Input>>();
  const ready = new Map<string, Entry>();
  const { terrainMaterialCacheBytes, terrainMaterialCacheEntries } = streetTexturePlanning;
  let retainedBytes = 0;
  const retain = (key: string, image: StreetTerrainInput | null, bytes: number) => {
    if (image && bytes > terrainMaterialCacheBytes) {
      ready.set(key, { image: new WeakRef(image), bytes });
    } else {
      ready.set(key, { image, bytes });
      retainedBytes += bytes;
      for (const entry of ready.values()) {
        if (retainedBytes <= terrainMaterialCacheBytes) break;
        if (!entry.image || entry.image instanceof WeakRef) continue;
        // An active bake can still share this image after it leaves the strong cache.
        entry.image = new WeakRef(entry.image);
        retainedBytes -= entry.bytes;
      }
    }
    while (ready.size > terrainMaterialCacheEntries) {
      const oldest = ready.keys().next().value!;
      const entry = ready.get(oldest)!;
      if (!(entry.image instanceof WeakRef)) retainedBytes -= entry.bytes;
      ready.delete(oldest);
    }
  };
  const lookup = (key: string) => {
    const loading = pending.get(key);
    if (loading) return loading;
    const entry = ready.get(key);
    if (!entry) return;
    ready.delete(key);
    if (!(entry.image instanceof WeakRef)) {
      ready.set(key, entry);
      return Promise.resolve(entry.image);
    }
    const image = entry.image.deref();
    if (image) {
      retain(key, image, entry.bytes);
      return Promise.resolve(image);
    }
  };
  return (id, baseOnly) => {
    const fullKey = "mips:" + id;
    const key = baseOnly ? "base:" + id : fullKey;
    // A decoded mip chain can also serve a base-level read.
    const existing = lookup(fullKey) ?? (baseOnly ? lookup(key) : undefined);
    if (existing) return existing;
    const loading = input(id, baseOnly)
      .then((image) => {
        const bytes = image
          ? image.rgba.byteLength +
            (image.authoredMips?.reduce((sum, mip) => sum + mip.rgba.byteLength, 0) ?? 0)
          : 0;
        retain(key, image, bytes);
        return image;
      })
      .finally(() => pending.delete(key));
    pending.set(key, loading);
    return loading;
  };
}

export class DynamicTerrainSectorCache {
  private readonly entries = new Map<string, ReturnType<typeof loadSectorInputs>>();
  private materials = new WeakMap<Input, Input>();

  materialInput(input: Input): Input {
    let cached = this.materials.get(input);
    if (!cached) {
      cached = cacheTerrainMaterials(input);
      this.materials.set(input, cached);
    }
    return cached;
  }

  read(name: string, input: Input, read: TerrainSectorReader) {
    const existing = this.entries.get(name);
    if (existing) {
      this.entries.delete(name);
      this.entries.set(name, existing);
      return existing;
    }
    const materialInput = this.materialInput(input);
    const inputs = loadSectorInputs(name, input, read).then(
      (data) => data && { ...data, input: materialInput },
    );
    this.entries.set(name, inputs);
    // Each cached sector holds 20 MiB of maps. Materials share a separate budget.
    if (this.entries.size > 2) this.entries.delete(this.entries.keys().next().value!);
    const discard = () => {
      if (this.entries.get(name) === inputs) this.entries.delete(name);
    };
    void inputs.then((data) => {
      if (!data) discard();
    }, discard);
    return inputs;
  }

  clear() {
    this.entries.clear();
    this.materials = new WeakMap();
  }
}

function raster(source: ComposedTerrainSource, keepFrames: boolean) {
  const { vertices, triangles, auxiliary, localTint, localMask } = source;
  const attributes = new Float32Array(side * side * 7),
    covered = new Uint8Array(side * side);
  const auxiliaryWeights = auxiliary ? new Float32Array(side * side) : undefined;
  const colorStride = localTint?.sector ? 4 : 3;
  const colors = localTint ? new Float32Array(side * side * colorStride) : undefined;
  const frameFaces = keepFrames ? new Uint32Array(side * side) : undefined;
  const frameBary = keepFrames ? new Float32Array(side * side * 2) : undefined;
  const maskAlpha = localMask ? new Float32Array(side * side) : undefined;
  const maskUV = localMask?.uv ? new Float32Array(side * side * 2) : undefined;
  const tintCoordinates = localTint?.sector?.uv;
  const tintUV = tintCoordinates ? new Float32Array(side * side * 2) : undefined;
  for (let at = 0; at < triangles.length; at += 3) {
    const ia = triangles[at],
      ib = triangles[at + 1],
      ic = triangles[at + 2];
    const a = ia * 9,
      b = ib * 9,
      c = ic * 9;
    const x = vertices[a] * side - 0.5,
      y = vertices[a + 1] * side - 0.5;
    const bx = vertices[b] * side - 0.5 - x,
      by = vertices[b + 1] * side - 0.5 - y;
    const cx = vertices[c] * side - 0.5 - x,
      cy = vertices[c + 1] * side - 0.5 - y;
    const det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-8) continue;
    const n0 = auxiliary?.[ia] ?? 0;
    const n1 = (auxiliary?.[ib] ?? 0) - n0,
      n2 = (auxiliary?.[ic] ?? 0) - n0;
    for (
      let py = Math.max(0, Math.ceil(Math.min(y, y + by, y + cy)));
      py <= Math.min(side - 1, Math.floor(Math.max(y, y + by, y + cy)));
      py++
    ) {
      for (
        let px = Math.max(0, Math.ceil(Math.min(x, x + bx, x + cx)));
        px <= Math.min(side - 1, Math.floor(Math.max(x, x + bx, x + cx)));
        px++
      ) {
        const u = ((px - x) * cy - (py - y) * cx) / det,
          v = (bx * (py - y) - by * (px - x)) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const i = py * side + px;
        covered[i] = 1;
        if (frameFaces && frameBary) {
          frameFaces[i] = at;
          frameBary[i * 2] = u;
          frameBary[i * 2 + 1] = v;
        }
        if (auxiliaryWeights) auxiliaryWeights[i] = (n0 + u * n1 + v * n2) / 15;
        if (localMask && maskAlpha) {
          const { alpha, uv } = localMask;
          maskAlpha[i] =
            (alpha[ia] + u * (alpha[ib] - alpha[ia]) + v * (alpha[ic] - alpha[ia])) / 255;
          if (uv && maskUV)
            for (let lane = 0; lane < 2; lane++) {
              const base = uv[ia * 2 + lane];
              maskUV[i * 2 + lane] =
                base + u * (uv[ib * 2 + lane] - base) + v * (uv[ic * 2 + lane] - base);
            }
        }
        if (colors && localTint)
          for (let lane = 0; lane < colorStride; lane++) {
            const base = localTint.rgb[ia * colorStride + lane];
            colors[i * colorStride + lane] =
              (base +
                u * (localTint.rgb[ib * colorStride + lane] - base) +
                v * (localTint.rgb[ic * colorStride + lane] - base)) /
              255;
          }
        if (tintCoordinates && tintUV)
          for (let lane = 0; lane < 2; lane++) {
            const base = tintCoordinates[ia * 2 + lane];
            tintUV[i * 2 + lane] =
              base +
              u * (tintCoordinates[ib * 2 + lane] - base) +
              v * (tintCoordinates[ic * 2 + lane] - base);
          }
        for (let lane = 0; lane < 7; lane++) {
          const base = vertices[a + 2 + lane];
          attributes[i * 7 + lane] =
            base + u * (vertices[b + 2 + lane] - base) + v * (vertices[c + 2 + lane] - base);
        }
      }
    }
  }
  return {
    attributes,
    covered,
    auxiliaryWeights,
    colors,
    colorStride,
    frameFaces,
    frameBary,
    maskAlpha,
    maskUV,
    tintUV,
  };
}

type MixedFrames = NonNullable<NonNullable<ComposedTerrainSource["localNormals"]>["frames"]>;
function directionAt(
  values: Int16Array,
  stride: number,
  a: number,
  b: number,
  c: number,
  u: number,
  v: number,
  out: number[],
) {
  for (let i = 0; i < stride; i++)
    out[i] =
      values[a + i] + u * (values[b + i] - values[a + i]) + v * (values[c + i] - values[a + i]);
}

function mixedFrameAt(
  frames: MixedFrames,
  triangles: Uint32Array,
  at: number,
  u: number,
  v: number,
  normal: number[],
  primary: number[],
  secondary: number[],
  rotation: number[],
) {
  const a = triangles[at],
    b = triangles[at + 1],
    c = triangles[at + 2];
  directionAt(frames.normals, 3, a * 3, b * 3, c * 3, u, v, normal);
  directionAt(frames.primary, 4, a * 4, b * 4, c * 4, u, v, primary);
  directionAt(frames.secondary, 4, a * 4, b * 4, c * 4, u, v, secondary);
  const nx = normal[0],
    ny = normal[1],
    nz = normal[2],
    length = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (length < 0.001 || !primary[3] || !secondary[3]) return false;
  const x = nx / length,
    y = ny / length,
    z = nz / length;
  const pd = primary[0] * x + primary[1] * y + primary[2] * z;
  const sd = secondary[0] * x + secondary[1] * y + secondary[2] * z;
  const p = primary[0] - pd * x,
    q = primary[1] - pd * y,
    r = primary[2] - pd * z;
  const s = secondary[0] - sd * x,
    t = secondary[1] - sd * y,
    w = secondary[2] - sd * z;
  const primarySq = p * p + q * q + r * r,
    secondarySq = s * s + t * t + w * w;
  if (primarySq < 0.000001 || secondarySq < 0.000001) return false;
  const scale = 1 / Math.sqrt(primarySq * secondarySq);
  rotation[0] = (p * s + q * t + r * w) * scale;
  rotation[1] =
    Math.sign(primary[3]) *
    ((q * z - r * y) * s + (r * x - p * z) * t + (p * y - q * x) * w) *
    scale;
  rotation[2] = Math.sign(primary[3]) * Math.sign(secondary[3]);
  return true;
}

const unit = (x: number) => Math.min(1, Math.max(0, x));
function point(image: Image, u: number, v: number) {
  const x = Math.min(image.width - 1, Math.max(0, Math.floor(u * image.width)));
  const y = Math.min(image.height - 1, Math.max(0, Math.floor(v * image.height)));
  return (y * image.width + x) * 4;
}
function corners(
  index: Image,
  weights: Image,
  u: number,
  v: number,
  ids: number[],
  result: number[],
) {
  const d = 1 / 4096;
  const ax = point(index, u - d, v - d),
    bx = point(index, u + d, v - d),
    cx = point(index, u - d, v + d),
    dx = point(index, u + d, v + d);
  const aw = point(weights, u - d, v - d),
    bw = point(weights, u + d, v - d),
    cw = point(weights, u - d, v + d),
    dw = point(weights, u + d, v + d);
  const x = u * 2048 - 0.5 - Math.floor(u * 2048 - 0.5),
    y = v * 2048 - 0.5 - Math.floor(v * 2048 - 0.5);
  const bytes = weights.rgba,
    keys = index.rgba;
  const weight = (at: number, i: number) =>
    i < 3 ? bytes[at + i] / 255 : unit(1 - (bytes[at] + bytes[at + 1] + bytes[at + 2]) / 255);
  for (let i = 0; i < 4; i++) {
    ids[i] = keys[ax + i];
    const a = weight(aw, i),
      c = weight(cw, i);
    const top = keys[ax + i] === keys[bx + i] ? a + x * (weight(bw, i) - a) : a;
    const bottom = keys[cx + i] === keys[dx + i] ? c + x * (weight(dw, i) - c) : c;
    result[i] = keys[ax + i] === keys[cx + i] ? top + y * (bottom - top) : top;
  }
}

function sectorMaterialFootprint(index: Image, u: number, v: number, coefficients: number[]) {
  const x = u * index.width - 0.5;
  const y = v * index.height - 0.5;
  const left = Math.floor(x);
  const top = Math.floor(y);
  const fx = x - left;
  const fy = y - top;
  coefficients[0] = (1 - fx) * (1 - fy);
  coefficients[1] = fx * (1 - fy);
  coefficients[2] = (1 - fx) * fy;
  coefficients[3] = fx * fy;
  const first = point(index, (left + 0.5) / index.width, (top + 0.5) / index.height);
  for (let tap = 1; tap < 4; tap++) {
    if (!coefficients[tap]) continue;
    const next = point(
      index,
      (left + (tap & 1) + 0.5) / index.width,
      (top + (tap >> 1) + 0.5) / index.height,
    );
    for (let slot = 0; slot < 4; slot++)
      if (index.rgba[first + slot] !== index.rgba[next + slot]) return true;
  }
  return false;
}

function sectorFootprintWeightUV(
  coordinate: number,
  indexSize: number,
  weightSize: number,
  side: number,
) {
  const cell = Math.min(
    indexSize - 1,
    Math.max(0, Math.floor(coordinate * indexSize - 0.5) + side),
  );
  // The weight taps must both belong to the selected material-index texel.
  // At its near/far edge, replicate its outer weight texel.
  const inset = 0.5 / weightSize;
  return Math.min((cell + 1) / indexSize - inset, Math.max(cell / indexSize + inset, coordinate));
}

// Input is the floored texel coordinate. For power-of-two sizes the
// low bits already describe the wrapped index, including negative UVs.
function terrainRepeatIndex(coordinate: number, size: number) {
  const last = size - 1;
  if (!(size & last)) return coordinate & last;
  const remainder = coordinate % size;
  return remainder < 0 ? remainder + size : remainder;
}

function samplePacked({ width, height, rgba }: Image, u: number, v: number, channel = 2) {
  const x = u * width - 0.5,
    y = v * height - 0.5,
    ix = Math.floor(x),
    iy = Math.floor(y);
  const x0 = terrainRepeatIndex(ix, width),
    y0 = terrainRepeatIndex(iy, height);
  const x1 = x0 + 1 === width ? 0 : x0 + 1,
    y1 = y0 + 1 === height ? 0 : y0 + 1;
  const a = rgba[(y0 * width + x0) * 4 + channel] / 255,
    b = rgba[(y1 * width + x0) * 4 + channel] / 255;
  const top = a + (rgba[(y0 * width + x1) * 4 + channel] / 255 - a) * (x - ix);
  const bottom = b + (rgba[(y1 * width + x1) * 4 + channel] / 255 - b) * (x - ix);
  return top + (bottom - top) * (y - iy);
}

// These scratch arrays keep their shape across all texels of a terrain page.
function clearTerrainSample(sample: number[]) {
  sample[0] = sample[1] = sample[2] = 0;
}

function addColor(
  { width, height, rgba }: Image,
  u: number,
  v: number,
  weight: number,
  result: number[],
  transfer = linear,
) {
  const x = u * width - 0.5,
    y = v * height - 0.5,
    ix = Math.floor(x),
    iy = Math.floor(y);
  const x0 = terrainRepeatIndex(ix, width),
    y0 = terrainRepeatIndex(iy, height);
  const x1 = x0 + 1 === width ? 0 : x0 + 1,
    y1 = y0 + 1 === height ? 0 : y0 + 1;
  const ax = (y0 * width + x0) * 4,
    bx = (y0 * width + x1) * 4,
    cx = (y1 * width + x0) * 4,
    dx = (y1 * width + x1) * 4;
  for (let c = 0; c < 3; c++) {
    const a = transfer[rgba[ax + c]],
      b = transfer[rgba[cx + c]];
    const top = a + (transfer[rgba[bx + c]] - a) * (x - ix),
      bottom = b + (transfer[rgba[dx + c]] - b) * (x - ix);
    result[c] += weight * (top + (bottom - top) * (y - iy));
  }
}

function mixLocalMask(
  image: Image,
  attributes: Float32Array,
  covered: Uint8Array,
  alpha: Float32Array,
  uv?: Float32Array,
) {
  const residual = new Float32Array(covered.length),
    sample = [0, 0, 0];
  for (let p = 0; p < covered.length; p++) {
    if (!covered[p]) continue;
    const at = p * 7,
      r = attributes[at + 4],
      g = attributes[at + 5],
      b = attributes[at + 6],
      a = alpha[p];
    const vertexResidual = unit(1 - r - g - b);
    if (a === 1) {
      residual[p] = vertexResidual;
      continue;
    }
    clearTerrainSample(sample);
    addColor(
      image,
      uv?.[p * 2] ?? attributes[at],
      uv?.[p * 2 + 1] ?? attributes[at + 1],
      1,
      sample,
      unorm,
    );
    const maskResidual = unit(1 - sample[0] - sample[1] - sample[2]);
    for (let i = 0; i < 3; i++)
      attributes[at + 4 + i] = sample[i] + a * (attributes[at + 4 + i] - sample[i]);
    // The shader clamps the two residuals independently before interpolation.
    residual[p] = maskResidual + a * (vertexResidual - maskResidual);
  }
  return residual;
}

const luminance = (rgb: number[]) => 0.2125 * rgb[0] + 0.7154 * rgb[1] + 0.0721 * rgb[2];
function mixTint(rgb: number[], tint: number[], gain: number, amount: number) {
  const light = luminance(rgb) * gain;
  for (let c = 0; c < 3; c++) rgb[c] += amount * (tint[c] * light - rgb[c]);
}
const { minimumPeak: minimumTerrainWeightPeak, minimumHeightScale: minimumSectorHeightWeight } =
  terrainSectorWeightShape;

function sharpen(values: number[], powers: number[], auxiliary?: number) {
  const peak = Math.max(
    values[0],
    values[1],
    values[2],
    values[3],
    auxiliary ?? 0,
    minimumTerrainWeightPeak,
  );
  // Local terrain has a fifth powered lane, even when its authored weight is zero.
  const powered =
    auxiliary === undefined ? 0 : (auxiliary / peak) ** terrainAuxiliaryBlend.power - 0.001;
  let total = powered;
  for (let i = 0; i < 4; i++) {
    const normalized = values[i] / peak;
    const power = powers[i];
    const shaped =
      power === 1 || ((normalized === 0 || normalized === 1) && Number.isFinite(power) && power > 0)
        ? normalized
        : normalized ** power;
    values[i] = shaped - 0.001;
    total += values[i];
  }
  total = Math.max(total, 0.00001);
  for (let i = 0; i < 4; i++) values[i] = unit(values[i] / total);
  return unit(powered / total);
}
function display(c: number) {
  return 255 * unit(c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
}
const exponent = (strength: number) => 20 - 19 * unit((strength - 0.2) * 1.754386);

function extendEdges(
  side: number,
  rgba: Uint8ClampedArray,
  covered: Uint8Array,
  detailNormal?: Uint8Array,
) {
  // Supply neighboring colors outside the triangles so mip filtering cannot sample black.
  const queue = new Uint32Array(covered.length);
  let tail = 0;
  for (let p = 0; p < covered.length; p++) if (covered[p]) queue[tail++] = p;
  if (tail === covered.length) return;
  const visit = (p: number, next: number) => {
    if (covered[next]) return;
    const from = p * 4,
      to = next * 4;
    rgba[to] = rgba[from];
    rgba[to + 1] = rgba[from + 1];
    rgba[to + 2] = rgba[from + 2];
    rgba[to + 3] = rgba[from + 3];
    if (detailNormal) {
      detailNormal[next * 2] = detailNormal[p * 2];
      detailNormal[next * 2 + 1] = detailNormal[p * 2 + 1];
    }
    covered[next] = 1;
    queue[tail++] = next;
  };
  for (let head = 0; head < tail; head++) {
    const p = queue[head],
      x = p % side;
    if (x > 0) visit(p, p - 1);
    if (x < side - 1) visit(p, p + 1);
    if (p >= side) visit(p, p - side);
    if (p + side < covered.length) visit(p, p + side);
  }
}

type SectorInputs = NonNullable<Awaited<ReturnType<typeof loadSectorInputs>>>;

type SectorSamplingInputs = Pick<SectorInputs, "sector" | "index" | "weightMap">;

type SectorMips = { base: Image; next?: Image; blend: number };

function sectorMips(image: StreetTerrainInput, du: number, dv: number): SectorMips {
  const mips = image.authoredMips;
  const base = { width: image.width, height: image.height, rgba: image.rgba };
  if (!mips?.length || (!du && !dv)) return { base, blend: 0 };
  const level = Math.min(
    mips.length,
    Math.max(0, Math.log2(Math.max(image.width * du, image.height * dv))),
  );
  const first = Math.floor(level);
  return { base: first ? mips[first - 1] : base, next: mips[first], blend: level - first };
}

function sampleSectorChannel(mips: SectorMips, u: number, v: number, channel: number) {
  const sample = samplePacked(mips.base, u, v, channel);
  return mips.next && mips.blend > 0
    ? sample + (samplePacked(mips.next, u, v, channel) - sample) * mips.blend
    : sample;
}

function addSectorColor(mips: SectorMips, u: number, v: number, weight: number, out: number[]) {
  addColor(mips.base, u, v, weight * (1 - mips.blend), out);
  if (mips.next && mips.blend > 0) addColor(mips.next, u, v, weight * mips.blend, out);
}

async function readSectorLayers(
  inputs: SectorInputs,
  needed: Set<number>,
  footprint?: readonly [number, number],
) {
  const { sector } = inputs;
  const read = (role: string, key: string) =>
    inputs.input(terrainTexturePrefix + role + ":" + key, !footprint);
  const material = new Map<
    number,
    { color: SectorMips; height: SectorMips; normal?: SectorMips }
  >();
  const ids = [...needed];
  let tintInputs: Promise<[StreetTerrainInput | null, StreetTerrainInput | null]> | undefined;
  const readLayer = async (id: number) => {
    const row = sector.rows[id];
    if (
      !row ||
      (row.selector !== 1 && row.selector !== 2) ||
      ![row.sx, row.sy, row.ox, row.oy, row.gain, row.bias, row.strength].every(Number.isFinite)
    )
      return;
    const pending = Promise.all([
      read("color", row.color),
      read("height", row.height),
      footprint && row.normalGain > 0 ? read("normal", row.normal) : null,
    ]);
    // Tint inputs are shared by the page and can load alongside the layer
    // images. Only successfully decoded layers determine whether they are used.
    if (row.tint && !tintInputs) {
      tintInputs = Promise.all([
        read("tint", sector.tint),
        read("tint-correction", sector.correction),
      ]);
      void tintInputs.catch(() => {});
    }
    const [color, height, normal] = await pending;
    if (!color || !height || (footprint && row.normalGain !== 0 && !normal)) return;
    const du = Math.abs(row.sx) * (footprint?.[0] ?? 0),
      dv = Math.abs(row.sy) * (footprint?.[1] ?? 0);
    return {
      color: sectorMips(color, du, dv),
      height: sectorMips(height, du, dv),
      normal: normal ? sectorMips(normal, du, dv) : undefined,
    };
  };
  const layers: Awaited<ReturnType<typeof readLayer>>[] = [];
  let nextLayer = 0;
  const readLayers = async () => {
    while (nextLayer < ids.length) {
      const index = nextLayer++;
      layers[index] = await readLayer(ids[index]);
    }
  };
  const readers = Math.min(ids.length, streetBudgets.terrainReads);
  await Promise.all(Array.from({ length: readers }, readLayers));
  for (const [index, layer] of layers.entries()) if (layer) material.set(ids[index], layer);
  const hasTint = [...material.keys()].some((id) => sector.rows[id].tint);
  const [tintMap, correctionMap] = hasTint ? ((await tintInputs) ?? []) : [];
  return { material, tintMap, correctionMap, hasTint, authoredPage: Boolean(footprint) };
}

function sectorPageScratch(ids = [0, 0, 0, 0], weights = [0, 0, 0, 0]) {
  return {
    ids,
    weights,
    powers: [0, 0, 0, 0],
    native: [0, 0, 0],
    tint: [0, 0, 0],
    correction: [0, 0, 0],
    rowColor: [0, 0, 0],
    normal: [0, 0],
  };
}

function shapeSectorWeights(
  sector: SectorInputs["sector"],
  layers: Awaited<ReturnType<typeof readSectorLayers>>,
  u: number,
  v: number,
  needsHeight: boolean,
  scratch: ReturnType<typeof sectorPageScratch>,
) {
  const { material } = layers;
  const { ids, weights, powers } = scratch;
  const [a, b, c, d] = weights;
  const active =
    a === 0 && b === 0 && c === 0
      ? 3
      : a === 0 && b === 0 && d === 0
        ? 2
        : a === 0 && c === 0 && d === 0
          ? 1
          : b === 0 && c === 0 && d === 0
            ? 0
            : -1;
  // Above the peak floor, a single lane always sharpens to exactly one.
  if (active >= 0 && weights[active] * minimumSectorHeightWeight >= minimumTerrainWeightPeak) {
    const row = sector.rows[ids[active]];
    if (!row || !material.has(ids[active])) return;
    let gain = 0;
    if (needsHeight) {
      if (!Number.isFinite(row.surfaceGain) || !Number.isFinite(row.pageAlphaGain)) return;
      gain = weights[active] * row.surfaceGain;
    }
    weights[active] = 1;
    return gain;
  }
  let surfaceGain = 0,
    auxiliaryInputs = true;
  for (let i = 0; i < 4; i++) {
    const row = sector.rows[ids[i]],
      item = material.get(ids[i]);
    powers[i] = row ? exponent(row.strength) : 1;
    if (!weights[i]) continue;
    if (needsHeight) {
      if (row && Number.isFinite(row.surfaceGain) && Number.isFinite(row.pageAlphaGain))
        surfaceGain += weights[i] * row.surfaceGain;
      else auxiliaryInputs = false;
    }
    if (!row || !item) continue;
    const h = sampleSectorChannel(item.height, u * row.sx + row.ox, v * row.sy + row.oy, 2);
    weights[i] = unit(weights[i] * Math.max(minimumSectorHeightWeight, (h - row.bias) * row.gain));
  }
  sharpen(weights, powers);
  if (
    (!needsHeight || auxiliaryInputs) &&
    ids.every((id, i) => weights[i] <= 0.001 || material.has(id))
  )
    return surfaceGain;
}

function resolveSectorMaterials(
  sector: SectorInputs["sector"],
  layers: Awaited<ReturnType<typeof readSectorLayers>>,
  u: number,
  v: number,
  needsHeight: boolean,
  scratch: ReturnType<typeof sectorPageScratch>,
  ids = scratch.ids,
  weights = scratch.weights,
) {
  const { material, tintMap, correctionMap } = layers;
  const { native, tint, correction, rowColor, normal } = scratch;
  clearTerrainSample(native);
  normal[0] = normal[1] = 0;
  let sampledTint = false,
    pageAlpha = 0;
  for (let i = 0; i < ids.length; i++) {
    const row = sector.rows[ids[i]],
      item = material.get(ids[i]);
    if (!item || weights[i] <= 0) continue;
    const rowU = u * row.sx + row.ox,
      rowV = v * row.sy + row.oy;
    const useTint = row.tint && tintMap && correctionMap;
    const alpha = needsHeight || useTint ? sampleSectorChannel(item.height, rowU, rowV, 3) : 0;
    if (needsHeight) pageAlpha += weights[i] * alpha * row.pageAlphaGain;
    if (layers.authoredPage)
      for (let c = 0; c < 2; c++) {
        const channel = item.normal ? sampleSectorChannel(item.normal, rowU, rowV, c) : 0.5;
        normal[c] += weights[i] * (0.5 + (channel - 0.5) * row.normalGain);
      }
    if (!row.tint || !tintMap || !correctionMap) {
      addSectorColor(item.color, rowU, rowV, weights[i], native);
      continue;
    }
    if (!sampledTint) {
      clearTerrainSample(tint);
      clearTerrainSample(correction);
      addColor(
        tintMap,
        u * (508 / 512) + 2 / 512,
        v * (508 / 512) + 2 / 512,
        1,
        tint,
        layers.authoredPage ? linear : unorm,
      );
      // Both page inputs have sRGB views. The writer also applies a
      // transfer to correction after the texture sample.
      addColor(
        correctionMap,
        u * (504 / 512) + 4 / 512,
        v * (504 / 512) + 4 / 512,
        1,
        correction,
        layers.authoredPage ? linear : unorm,
      );
      for (let c = 0; c < 3; c++) correction[c] = toLinear(correction[c]);
      sampledTint = true;
    }
    const { tintAmount, tintGain, correctionAmount, correctionGain } = row.tint;
    clearTerrainSample(rowColor);
    addSectorColor(item.color, rowU, rowV, 1, rowColor);
    mixTint(
      rowColor,
      correction,
      correctionGain,
      correctionAmount * (tintAmount > 0 ? 1 - alpha : alpha),
    );
    mixTint(rowColor, tint, tintGain, tintAmount * alpha);
    for (let c = 0; c < 3; c++) native[c] += weights[i] * rowColor[c];
  }
  return pageAlpha;
}

function sampleSectorPage(
  sector: SectorInputs["sector"],
  layers: Awaited<ReturnType<typeof readSectorLayers>>,
  u: number,
  v: number,
  needsHeight: boolean,
  scratch: ReturnType<typeof sectorPageScratch>,
) {
  const surfaceGain = shapeSectorWeights(sector, layers, u, v, needsHeight, scratch);
  if (surfaceGain === undefined) return;
  const pageAlpha = resolveSectorMaterials(sector, layers, u, v, needsHeight, scratch);
  return { pageAlpha, surfaceGain };
}

function sectorBlendHeight(pageAlpha: number, surfaceGain: number) {
  const { heightMidpoint } = terrainAuxiliaryBlend;
  return unit(heightMidpoint + (pageAlpha - heightMidpoint) * surfaceGain);
}

async function bakeSectorTerrainPage(
  source: TerrainPageSource,
  inputs: SectorInputs,
  trace?: StreetPipelineTrace,
  acquireShade?: AcquireTerrainShade,
): Promise<StreetTextureImage | null> {
  const { sector, index, weightMap } = inputs;
  const [left, bottom, right, top] = source.bounds;
  const [x, y] = source.control.sector.origin;
  const needed = new Set<number>(),
    scratch = sectorPageScratch();
  const adjacent = new Set<number>();
  const coefficients = [0, 0, 0, 0];
  const readFootprintTap = sectorFootprintTap(index, weightMap, scratch);
  const { ids, weights } = scratch;
  // Preserve close detail in the sector crop independently of its aspect ratio.
  const density =
    source.localDetail || source.blend
      ? Math.min(
          nativeTerrainPageSamplesPerMeter,
          closeTerrainPageMaximumSide / Math.max(right - left, top - bottom),
        )
      : nativeTerrainPageSamplesPerMeter;
  const width = Math.ceil((right - left) * density);
  const height = Math.ceil((top - bottom) * density);
  const u = Float64Array.from(
    { length: width },
    (_, column) => (left + ((column + 0.5) / width) * (right - left) - x) / 512,
  );
  const v = Float64Array.from(
    { length: height },
    (_, row) => 1 - (bottom + ((row + 0.5) / height) * (top - bottom) - y) / 512,
  );
  const endCoverage = trace?.("Scan sector layer coverage", source.control.id);
  for (const north of v)
    for (const east of u) {
      corners(index, weightMap, east, north, ids, weights);
      for (let i = 0; i < 4; i++) if (weights[i] > 0) needed.add(ids[i]);
      if (!source.localDetail || !sectorMaterialFootprint(index, east, north, coefficients))
        continue;
      for (let tap = 0; tap < 4; tap++) {
        if (!coefficients[tap]) continue;
        readFootprintTap(east, north, tap);
        for (let i = 0; i < 4; i++) if (weights[i] > 0) adjacent.add(ids[i]);
      }
    }
  endCoverage?.();
  const endLayerWait = trace?.("Wait for sector layers", source.control.id);
  const layers = await readSectorLayers(
    inputs,
    new Set([...needed, ...adjacent]),
    source.blend ? undefined : [(right - left) / (width * 512), (top - bottom) / (height * 512)],
  ).finally(endLayerWait);
  if (
    [...needed].some((id) => !layers.material.has(id)) ||
    (layers.hasTint && (!layers.tintMap || !layers.correctionMap))
  )
    return null;
  const page = { source, inputs: { sector, index, weightMap }, layers, needed, u, v };
  if (acquireShade?.sectorPage) return acquireShade.sectorPage(page);
  const releaseShade = acquireShade ? await acquireShade() : undefined;
  const endSectorShade = trace?.("Shade page pixels", source.control.id);
  try {
    return shadeSectorTerrainPage(page);
  } finally {
    endSectorShade?.();
    releaseShade?.();
  }
}

export type PreparedSectorPage = {
  source: TerrainPageSource;
  inputs: SectorSamplingInputs;
  layers: Awaited<ReturnType<typeof readSectorLayers>>;
  needed: Set<number>;
  u: Float64Array;
  v: Float64Array;
};

function sectorFootprintTap(
  index: SectorInputs["index"],
  weightMap: SectorInputs["weightMap"],
  scratch: ReturnType<typeof sectorPageScratch>,
) {
  return (east: number, north: number, tap: number) => {
    corners(
      index,
      weightMap,
      sectorFootprintWeightUV(east, index.width, weightMap.width, tap & 1),
      sectorFootprintWeightUV(north, index.height, weightMap.height, tap >> 1),
      scratch.ids,
      scratch.weights,
    );
  };
}

export function shadeSectorTerrainPage({
  source,
  inputs,
  layers,
  needed,
  u,
  v,
}: PreparedSectorPage): StreetTextureImage | null {
  const { sector, index, weightMap } = inputs;
  const width = u.length;
  const height = v.length;
  const scratch = sectorPageScratch();
  const coefficients = [0, 0, 0, 0];
  const blendedIds: number[] = [];
  const blendedWeights: number[] = [];
  const readFootprintTap = sectorFootprintTap(index, weightMap, scratch);
  const { ids, weights, native, normal } = scratch;
  const rgba = new Uint8ClampedArray(width * height * 4),
    detailNormal = source.blend ? undefined : new Uint8Array(width * height * 2);
  for (let row = 0, p = 0; row < height; row++)
    for (let col = 0; col < width; col++, p++) {
      const east = u[col];
      const north = v[row];
      let total = 0;
      let height = 1;
      if (source.localDetail && sectorMaterialFootprint(index, east, north, coefficients)) {
        blendedIds.length = 0;
        blendedWeights.length = 0;
        for (let tap = 0; tap < 4; tap++) {
          const coefficient = coefficients[tap];
          if (!coefficient) continue;
          readFootprintTap(east, north, tap);
          if (shapeSectorWeights(sector, layers, east, north, false, scratch) === undefined)
            continue;
          // Shape the layers within each discrete material set. Then combine
          // contributions by ID so each texture is sampled at the surface UV
          // only once for color and normals.
          for (let lane = 0; lane < 4; lane++) {
            if (weights[lane] <= 0) continue;
            const slot = blendedIds.indexOf(ids[lane]);
            const weight = coefficient * weights[lane];
            if (slot >= 0) blendedWeights[slot] += weight;
            else {
              blendedIds.push(ids[lane]);
              blendedWeights.push(weight);
            }
          }
          total += coefficient;
        }
      }
      if (total > 0) {
        for (let i = 0; i < blendedWeights.length; i++) blendedWeights[i] /= total;
        resolveSectorMaterials(
          sector,
          layers,
          east,
          north,
          false,
          scratch,
          blendedIds,
          blendedWeights,
        );
      } else {
        corners(index, weightMap, east, north, ids, weights);
        // Full auxiliary coverage gives the sector unit weight. Only RGB and
        // normal XY are consumed by this draw.
        const page = sampleSectorPage(sector, layers, east, north, Boolean(source.blend), scratch);
        if (!page) return null;
        if (source.blend) height = sectorBlendHeight(page.pageAlpha, page.surfaceGain);
      }
      for (let i = 0; i < 3; i++) rgba[p * 4 + i] = display(native[i]);
      rgba[p * 4 + 3] = Math.round(height * 255);
      if (detailNormal)
        for (let i = 0; i < 2; i++) detailNormal[p * 2 + i] = Math.round(unit(normal[i]) * 255);
    }
  const sectorRelief = source.blend ? undefined : bakeSectorRelief(source, inputs, layers, needed);
  return { width, height, rgba, detailNormal, sectorRelief };
}

function bakeSectorRelief(
  source: TerrainPageSource,
  { sector, index, weightMap }: SectorSamplingInputs,
  layers: Awaited<ReturnType<typeof readSectorLayers>>,
  needed: ReadonlySet<number>,
): StreetSectorReliefImage | undefined {
  const rows = [...needed].flatMap((id) => {
    const relief = sector.rows[id]?.relief;
    return relief ? [{ id, ...relief }] : [];
  });
  const { mapSide, tableRowTexels, maximumRows } = streetSectorRelief;
  if (!rows.length || rows.length > maximumRows) return;
  const slices = [...new Set(rows.map((row) => row.slice))].sort((a, b) => a - b);
  const rowSlots = new Map(rows.map(({ id }, i) => [id, i + 1]));
  const mapByteLength = mapSide * mapSide * 4;
  const tableStart = mapByteLength * 2;
  const height = 2 * mapSide + Math.ceil(((rows.length + 1) * tableRowTexels) / mapSide);
  const rgba = new Uint8ClampedArray(mapSide * height * 4);
  const table = new DataView(rgba.buffer, tableStart);
  for (const [i, row] of rows.entries()) {
    const offset = (i + 1) * tableRowTexels * 4;
    table.setFloat32(offset, row.scaleX, true);
    table.setFloat32(offset + 4, row.scaleY, true);
    table.setFloat32(offset + 8, row.strength, true);
    table.setFloat32(offset + 12, slices.indexOf(row.slice), true);
    table.setFloat32(offset + 16, row.colorStrength, true);
  }
  const [left, bottom, right, top] = source.bounds;
  const [x, y] = source.control.sector.origin;
  const scratch = sectorPageScratch();
  for (let row = 0; row < mapSide; row++) {
    const v = 1 - (bottom + ((row + 0.5) / mapSide) * (top - bottom) - y) / terrainSectorMeters;
    for (let col = 0; col < mapSide; col++) {
      const u = (left + ((col + 0.5) / mapSide) * (right - left) - x) / terrainSectorMeters;
      corners(index, weightMap, u, v, scratch.ids, scratch.weights);
      if (!sampleSectorPage(sector, layers, u, v, false, scratch)) continue;
      const offset = (row * mapSide + col) * 4;
      for (let lane = 0; lane < 4; lane++) {
        const slot = rowSlots.get(scratch.ids[lane]);
        if (!slot) continue;
        rgba[offset + lane] = slot;
        rgba[mapByteLength + offset + lane] = Math.round(unit(scratch.weights[lane]) * 255);
      }
    }
  }
  return { width: mapSide, height, rgba, origin: [x, y], slices };
}

export async function bakeDynamicTerrain(
  source: DynamicTerrainSource,
  input: Input,
  readSector: TerrainSectorReader,
  cache: DynamicTerrainSectorCache,
  centerTerrainLookahead?: CenterTerrainLookahead | false,
  trace?: StreetPipelineTrace,
  acquireShade?: AcquireTerrainShade,
): Promise<StreetTextureImage | null> {
  // Derive the sector from the material ID so cached meshes use the same lookup.
  const name = source.control.id.slice(
    dynamicTerrainPrefix.length,
    dynamicTerrainPrefix.length + 7,
  );
  const endIndexWait = trace?.("Wait for sector index", source.control.id);
  const sectorReady = cache.read(name, input, readSector).finally(endIndexWait);
  if (source.sectorOnly) {
    const inputs = await sectorReady;
    return inputs && bakeSectorTerrainPage(source, inputs, trace, acquireShade);
  }
  const overlapCenterInputs = centerTerrainLookahead === isolatedCenterTerrainPage;
  let inputs = overlapCenterInputs ? undefined : await sectorReady;
  if (!overlapCenterInputs && !inputs) return null;
  const { control } = source;
  const { reroute } = control.fields;
  const materialInput = inputs?.input ?? cache.materialInput(input);
  const read = (role: string, key: string) =>
    materialInput(terrainTexturePrefix + role + ":" + key, true);
  const localColors: (StreetTerrainInput | null)[] = [];
  const localHeights: (StreetTerrainInput | null)[] = [];
  const localSector = source.localTint?.sector;
  const localMask = source.localMask;
  let localTintImage: StreetTerrainInput | null | undefined;
  let localMaskImage: StreetTerrainInput | null | undefined;
  const normalStrength = source.localNormals?.strength;
  const normalKeys = source.localNormals?.keys ?? [];
  const normalMaps: (StreetTerrainInput | null)[] = [];
  const readLocalNormal = (i: number) => {
    const key = normalKeys[i];
    return key && normalStrength && normalStrength[i] > 0
      ? read("normal", key).catch(() => null)
      : null;
  };
  const readLocalMask = (sectorInputs: SectorInputs) =>
    localMask
      ? localMask.key === sectorInputs.sector.weights
        ? sectorInputs.weightMap
        : read("weights", localMask.key)
      : undefined;
  const endLocalWait = trace?.("Wait for local layers", source.control.id);
  const interleaveLocalReads =
    centerTerrainLookahead || normalKeys.some((key, i) => key && (normalStrength?.[i] ?? 0) > 0);
  try {
    if (interleaveLocalReads) {
      // Drain color, height and normal reads together so a slow lane does not
      // hold up the other inputs. Each job writes back to its authored lane.
      const jobs: (() => Promise<void>)[] = [];
      for (let i = 0; i < source.colors.length; i++) {
        jobs.push(
          async () => {
            localColors[i] = await read("color", source.colors[i]);
          },
          async () => {
            localHeights[i] = await read("height", source.heights[i]);
          },
        );
        if (normalKeys[i] && normalStrength && normalStrength[i] > 0)
          jobs.push(async () => {
            normalMaps[i] = await readLocalNormal(i);
          });
      }
      if (!centerTerrainLookahead)
        for (let i = source.colors.length; i < normalKeys.length; i++)
          if (normalKeys[i] && normalStrength && normalStrength[i] > 0)
            jobs.push(async () => {
              normalMaps[i] = await readLocalNormal(i);
            });
      if (localSector)
        jobs.push(async () => {
          localTintImage = await read("tint", localSector.key);
        });
      if (localMask)
        jobs.push(async () => {
          const sectorInputs = await sectorReady;
          if (sectorInputs) localMaskImage = await readLocalMask(sectorInputs);
        });
      let next = 0;
      let failed = false;
      const readJobs = async () => {
        try {
          while (!failed && next < jobs.length) {
            await jobs[next++]();
            if (
              !centerTerrainLookahead &&
              (localColors.includes(null) || localHeights.includes(null))
            )
              failed = true;
          }
        } catch (error) {
          failed = true;
          throw error;
        }
      };
      const { centerTerrainLocalReadsInFlight, centerTerrainSectorMapReads } =
        streetTexturePlanning;
      const startReaders = (count: number) =>
        Array.from({ length: Math.min(count, jobs.length - next) }, readJobs);
      // Leave room in the existing read budget for both sector maps while their
      // metadata resolves. Once the maps settle, let local reads use all slots.
      // Ordinary pages keep the concurrency of one color/height pair.
      const ordinaryLocalReaders = 2;
      const readers = overlapCenterInputs
        ? startReaders(centerTerrainLocalReadsInFlight - centerTerrainSectorMapReads)
        : startReaders(
            centerTerrainLookahead ? centerTerrainLocalReadsInFlight : ordinaryLocalReaders,
          );
      const remaining = overlapCenterInputs
        ? sectorReady.then(
            async (ready) => {
              if (!ready) {
                failed = true;
                return;
              }
              inputs = ready;
              const settled = await Promise.allSettled(startReaders(centerTerrainSectorMapReads));
              const failure = settled.find((reader) => reader.status === "rejected");
              if (failure) throw failure.reason;
            },
            (error) => {
              failed = true;
              throw error;
            },
          )
        : undefined;
      // The reserved page keeps its slot until work already started has drained.
      const results = await Promise.allSettled(remaining ? [...readers, remaining] : readers);
      const failure = results.find((reader) => reader.status === "rejected");
      if (failure) throw failure.reason;
      if (failed || !inputs) return null;
    } else {
      for (let i = 0; i < source.colors.length; i++) {
        const [color, height] = await Promise.all([
          read("color", source.colors[i]),
          read("height", source.heights[i]),
        ]);
        if (!color || !height) return null;
        localColors.push(color);
        localHeights.push(height);
      }
      localTintImage = localSector ? await read("tint", localSector.key) : undefined;
      if (localSector && !localTintImage) return null;
      localMaskImage = await readLocalMask(inputs!);
      if (localMask && !localMaskImage) return null;
      normalMaps.push(...(await Promise.all(normalKeys.map((_, i) => readLocalNormal(i)))));
    }
    if (
      !localColors.every((image) => image !== null) ||
      !localHeights.every((image) => image !== null)
    )
      return null;
    if ((localSector && !localTintImage) || (localMask && !localMaskImage)) return null;
  } finally {
    endLocalWait?.();
  }
  if (!inputs) return null;
  const { sector, index, weightMap } = inputs;
  const frames = source.localNormals?.frames;
  const {
    attributes,
    covered,
    auxiliaryWeights,
    colors,
    colorStride,
    frameFaces,
    frameBary,
    maskAlpha,
    maskUV,
    tintUV,
  } = raster(
    source,
    Boolean(
      frames && normalMaps.some((map, i) => map && (control.fields.primaryMask & (1 << i)) === 0),
    ),
  );
  if (!covered.some(Boolean)) return null;
  const maskResidual =
    localMaskImage && maskAlpha
      ? mixLocalMask(localMaskImage, attributes, covered, maskAlpha, maskUV)
      : undefined;
  const [left, bottom, right, top] = source.bounds;
  const [x, y] = control.sector.origin;
  const sectorU = Float64Array.from(
    { length: side },
    (_, column) => (left + ((column + 0.5) / side) * (right - left) - x) / 512,
  );
  const sectorV = Float64Array.from(
    { length: side },
    (_, row) => 1 - (bottom + ((row + 0.5) / side) * (top - bottom) - y) / 512,
  );
  const [red, green, blue, residual] = reroute;
  const authoredWeight = (at: number, p: number) => {
    const r = attributes[at + 4],
      g = attributes[at + 5],
      b = attributes[at + 6];
    return red * r + green * g + blue * b + residual * (maskResidual?.[p] ?? unit(1 - r - g - b));
  };
  const ids = [0, 0, 0, 0],
    weights = [0, 0, 0, 0],
    needed = new Set<number>();
  for (let p = 0; p < covered.length; p++) {
    if (!covered[p] || !(authoredWeight(p * 7, p) > 0.01 || (auxiliaryWeights?.[p] ?? 0) > 0))
      continue;
    corners(index, weightMap, sectorU[p % side], sectorV[Math.floor(p / side)], ids, weights);
    for (let i = 0; i < 4; i++) if (weights[i] > 0) needed.add(ids[i]);
  }
  const endSectorWait = trace?.("Wait for sector layers", source.control.id);
  const layers = await readSectorLayers(inputs, needed).finally(endSectorWait);
  if (source.requireSector && layers.hasTint && (!layers.tintMap || !layers.correctionMap))
    return null;
  const baseImage = ({ width, height, rgba }: Image): Image => ({ width, height, rgba });
  const page: PreparedComposedPage = {
    source: {
      control: source.control,
      triangles: source.triangles,
      bias: source.bias,
      gain: source.gain,
      strength: source.strength,
      localNormals: source.localNormals,
      localTint: source.localTint && {
        scale: source.localTint.scale,
        sector: source.localTint.sector && {
          scale: source.localTint.sector.scale,
          amount: source.localTint.sector.amount,
          vertexAmount: source.localTint.sector.vertexAmount,
        },
      },
      requireSector: source.requireSector,
    },
    inputs: { sector, index, weightMap },
    layers,
    side,
    attributes,
    covered,
    auxiliaryWeights,
    colors,
    colorStride,
    frameFaces,
    frameBary,
    maskResidual,
    tintUV,
    sectorU,
    sectorV,
    localColors: localColors.map(baseImage),
    localHeights: localHeights.map(baseImage),
    normalMaps: normalMaps.map((image) => image && baseImage(image)),
    localTintImage: localTintImage ? baseImage(localTintImage) : null,
  };
  const releaseShade = acquireShade ? await acquireShade() : undefined;
  try {
    if (acquireShade?.composedPage) return await acquireShade.composedPage(page);
    const endShade = trace?.("Shade page pixels", source.control.id);
    try {
      return finishComposedTerrainPage(page, shadeComposedTerrainPixels(page, 0, covered.length));
    } finally {
      endShade?.();
    }
  } finally {
    releaseShade?.();
  }
}

export type PreparedComposedPage = Pick<
  ReturnType<typeof raster>,
  | "attributes"
  | "covered"
  | "auxiliaryWeights"
  | "colors"
  | "colorStride"
  | "frameFaces"
  | "frameBary"
  | "tintUV"
> & {
  source: Pick<
    ComposedTerrainSource,
    "control" | "triangles" | "bias" | "gain" | "strength" | "localNormals" | "requireSector"
  > & {
    localTint?: {
      scale: number[];
      sector?: Pick<
        NonNullable<NonNullable<ComposedTerrainSource["localTint"]>["sector"]>,
        "scale" | "amount" | "vertexAmount"
      >;
    };
  };
  inputs: SectorSamplingInputs;
  layers: Awaited<ReturnType<typeof readSectorLayers>>;
  side: number;
  maskResidual: ReturnType<typeof mixLocalMask> | undefined;
  sectorU: Float64Array;
  sectorV: Float64Array;
  localColors: Image[];
  localHeights: Image[];
  normalMaps: (Image | null)[];
  localTintImage: Image | null;
};

export type ComposedTerrainPixels = {
  rgba: Uint8ClampedArray<ArrayBuffer>;
  detailNormal?: Uint8Array<ArrayBuffer>;
};

export function finishComposedTerrainPage(
  { side, covered }: Pick<PreparedComposedPage, "side" | "covered">,
  pixels: ComposedTerrainPixels | null,
): StreetTextureImage | null {
  if (!pixels) return null;
  const { rgba, detailNormal } = pixels;
  extendEdges(side, rgba, covered, detailNormal);
  return { width: side, height: side, rgba, detailNormal };
}

export function shadeComposedTerrainPixels(
  {
    source,
    inputs: { sector, index, weightMap },
    layers,
    side,
    attributes,
    covered,
    auxiliaryWeights,
    colors,
    colorStride,
    frameFaces,
    frameBary,
    maskResidual,
    tintUV,
    sectorU,
    sectorV,
    localColors,
    localHeights,
    normalMaps,
    localTintImage,
  }: PreparedComposedPage,
  start: number,
  end: number,
): ComposedTerrainPixels | null {
  const { control } = source;
  const { primary, secondary, reroute, tintMode } = control.fields;
  const normalStrength = source.localNormals?.strength;
  const frames = source.localNormals?.frames;
  const localSector = source.localTint?.sector;
  const [red, green, blue, residual] = reroute;
  const authoredWeight = (at: number, p: number) => {
    const r = attributes[at + 4],
      g = attributes[at + 5],
      b = attributes[at + 6];
    return red * r + green * g + blue * b + residual * (maskResidual?.[p] ?? unit(1 - r - g - b));
  };
  const sectorWeight = (local: number[]) =>
    red * local[0] + green * local[1] + blue * local[2] + residual * local[3];
  const { material } = layers;
  const rgba = new Uint8ClampedArray((end - start) * 4),
    localPowers = source.strength.map(exponent);
  const scratch = sectorPageScratch();
  const { ids, weights } = scratch;
  const { native, rowColor } = scratch;
  const local = [0, 0, 0, 0],
    base = [0, 0, 0],
    vertexTint = [0, 0, 0];
  const localTintSample = [0, 0, 0],
    tintScale = source.localTint?.scale;
  const detailNormal = normalMaps.some(Boolean) ? new Uint8Array((end - start) * 2) : undefined;
  const rowNormal = [0, 0, 0],
    normalFrame = [0, 0, 0],
    primaryFrame = [0, 0, 0, 0],
    secondaryFrame = [0, 0, 0, 0],
    rotation = [0, 0, 0];
  for (let p = start; p < end; p++) {
    if (!covered[p]) continue;
    const pixel = p - start;
    const at = p * 7,
      up = attributes[at] * primary[0] + primary[2],
      vp = attributes[at + 1] * primary[1] + primary[3],
      us = attributes[at + 2] * secondary[0] + secondary[2],
      vs = attributes[at + 3] * secondary[1] + secondary[3];
    const r = attributes[at + 4],
      g = attributes[at + 5],
      b = attributes[at + 6];
    local[0] = r;
    local[1] = g;
    local[2] = b;
    local[3] = maskResidual?.[p] ?? unit(1 - r - g - b);
    for (let i = 0; i < 4; i++) {
      const primary = (control.fields.primaryMask & (1 << i)) !== 0;
      const h = samplePacked(localHeights[i], primary ? up : us, primary ? vp : vs);
      local[i] = unit(local[i] * Math.max(0.01, (h - source.bias[i]) * source.gain[i]));
    }
    const auxiliary = auxiliaryWeights?.[p] ?? 0;
    let auxiliaryWeight = 0,
      sectorReady = false;
    if (!auxiliary) sharpen(local, localPowers, 0);
    if (
      material.size &&
      (auxiliary > 0 || (authoredWeight(at, p) > 0.01 && sectorWeight(local) > 0))
    ) {
      const u = sectorU[p % side],
        v = sectorV[Math.floor(p / side)];
      corners(index, weightMap, u, v, ids, weights);
      const page = sampleSectorPage(sector, layers, u, v, auxiliary > 0, scratch);
      if (page) {
        const { pageAlpha, surfaceGain } = page;
        sectorReady = true;
        if (auxiliary) {
          // In the top projection the page writer's normal/alpha target
          // supplies the B channel for the deferred auxiliary height.
          const height = Math.max(0.01, sectorBlendHeight(pageAlpha, surfaceGain));
          const { localFadeScale, localFadeStart } = terrainAuxiliaryBlend;
          const localFade = unit(1 - localFadeScale * (auxiliary - localFadeStart));
          for (let i = 0; i < 4; i++) local[i] *= localFade;
          auxiliaryWeight = sharpen(local, localPowers, auxiliary * height);
        }
      }
    }
    if (auxiliary && !sectorReady) {
      if (source.requireSector) return null;
      sharpen(local, localPowers, 0);
    }
    clearTerrainSample(base);
    let nx = 0,
      ny = 0,
      nz = 0;
    if (colors && tintScale)
      for (let c = 0; c < 3; c++) vertexTint[c] = toLinear(colors[p * colorStride + c]);
    let sampledLocalTint = false;
    let mixedFrameValid: boolean | undefined;
    for (let i = 0; i < 4; i++) {
      const localWeight = local[i] * (sectorReady ? 1 - reroute[i] : 1);
      if (localWeight <= 0) continue;
      const primary = (control.fields.primaryMask & (1 << i)) !== 0;
      const u = primary ? up : us,
        v = primary ? vp : vs;
      if (detailNormal && normalStrength) {
        const map = normalMaps[i];
        if (map) {
          clearTerrainSample(rowNormal);
          addColor(map, u, v, 1, rowNormal, unorm);
          const x = (2 * rowNormal[0] - 1) * normalStrength[i],
            y = (2 * rowNormal[1] - 1) * normalStrength[i];
          const z = Math.sqrt(Math.max(0.0001, 1 - x * x - y * y));
          const weight = localWeight / Math.sqrt(x * x + y * y + z * z);
          if (frames && !primary && frameFaces && frameBary) {
            mixedFrameValid ??= mixedFrameAt(
              frames,
              source.triangles,
              frameFaces[p],
              frameBary[p * 2],
              frameBary[p * 2 + 1],
              normalFrame,
              primaryFrame,
              secondaryFrame,
              rotation,
            );
            if (mixedFrameValid) {
              const [cos, sin, handedness] = rotation;
              nx += (cos * x - sin * y * handedness) * weight;
              ny += (sin * x + cos * y * handedness) * weight;
              nz += z * weight;
            } else nz += localWeight;
          } else {
            nx += x * weight;
            ny += y * weight;
            nz += z * weight;
          }
        } else nz += localWeight;
      }
      if (colors && tintScale && (i < 3 || localSector)) {
        clearTerrainSample(rowColor);
        addColor(localColors[i], u, v, 1, rowColor);
        const alpha = samplePacked(localHeights[i], u, v, 3);
        const sectorAmount = localSector?.amount[i] ?? 0;
        const vertexAmount = localSector?.vertexAmount[i] ?? 1;
        const multiplyTint = tintMode[i] === dpm.multiplyTint;
        mixTint(
          rowColor,
          vertexTint,
          tintScale[i],
          vertexAmount * (sectorAmount > 0 && !multiplyTint ? 1 - alpha : alpha),
        );
        if (localSector && localTintImage && sectorAmount > 0) {
          if (!sampledLocalTint) {
            clearTerrainSample(localTintSample);
            const edge = 0.5 / 512;
            const u =
              tintUV?.[p * 2] ??
              Math.max(edge, Math.min(1 - edge, attributes[at] * (508 / 512) + 2 / 512));
            const v =
              tintUV?.[p * 2 + 1] ??
              Math.max(edge, Math.min(1 - edge, attributes[at + 1] * (508 / 512) + 2 / 512));
            addColor(localTintImage, u, v, 1, localTintSample);
            sampledLocalTint = true;
          }
          const amount = sectorAmount * alpha * (1 - colors[p * colorStride + 3]);
          if (multiplyTint) {
            for (let c = 0; c < 3; c++)
              rowColor[c] +=
                amount *
                (unit(rowColor[c] * localTintSample[c] * localSector.scale[i]) - rowColor[c]);
          } else mixTint(rowColor, localTintSample, localSector.scale[i], amount);
        }
        for (let c = 0; c < 3; c++) base[c] += localWeight * rowColor[c];
      } else addColor(localColors[i], u, v, localWeight, base);
    }
    if (sectorReady) {
      const amount = unit(sectorWeight(local) + auxiliaryWeight);
      nz += amount;
      for (let c = 0; c < 3; c++) base[c] += amount * native[c];
    }
    for (let c = 0; c < 3; c++) rgba[pixel * 4 + c] = display(base[c]);
    rgba[pixel * 4 + 3] = 255;
    if (detailNormal) {
      // Preserve the authored mesh normal for missing maps and sector weight.
      const scale = 127 / Math.max(Math.sqrt(nx * nx + ny * ny + nz * nz), 0.00001);
      detailNormal[pixel * 2] = Math.round(128 + nx * scale);
      detailNormal[pixel * 2 + 1] = Math.round(128 + ny * scale);
    }
  }
  return { rgba, detailNormal };
}

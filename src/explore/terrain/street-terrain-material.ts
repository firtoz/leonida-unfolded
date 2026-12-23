import type { Image } from "../../textures/texture";
import type { RoadHeightMip, RoadLayers } from "../materials/street-road-material";
import type { StreetColorBlockLayout } from "../materials/street-color-block-layout";

export type StreetTextureImage = Image & {
  detailNormal?: Uint8Array<ArrayBuffer>;
  sectorRelief?: StreetSectorReliefImage;
  alphaCutout?: boolean;
  authoredMips?: Image[];
  baseLevelOnly?: true;
};
// Worker-produced terrain inputs may share decoded storage. Baked/uploadable
// images retain uniquely owned buffers so they can be transferred normally.
export type StreetTerrainSampleImage = Omit<Image, "rgba"> & {
  rgba: Uint8ClampedArray<ArrayBufferLike>;
};
export type StreetTerrainInput = StreetTerrainSampleImage & {
  authoredMips?: StreetTerrainSampleImage[];
  baseLevelOnly?: true;
};

export type StreetTerrainHeightUpload = {
  levels: RoadHeightMip[];
  generateMips: boolean;
};

// WebGPU reads the original channels for both RGBA and linear BC7 terrain.
export function terrainSurfaceMip({ width, height, rgba }: Image): RoadHeightMip {
  return { width, height, channels: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength) };
}

export function terrainChannels({ width, height, rgba }: Image, channel: 0 | 2): RoadHeightMip {
  const channels = new Uint8Array(width * height * 2);
  for (let i = 0; i < channels.length; i += 2) {
    channels[i] = rgba[i * 2 + channel];
    channels[i + 1] = rgba[i * 2 + channel + 1];
  }
  return { width, height, channels };
}

export type StreetSectorReliefImage = Image & {
  origin: readonly [number, number];
  slices: number[];
};

export const streetSectorRelief = {
  mapSide: 128,
  tableRowTexels: 5,
  maximumRows: 255,
  atlasSlices: 32,
  planarSelector: 1,
  planarScale: 64,
  fadeStart: 10,
  fadeEnd: 15,
  layout: { slice: 0x3c, colorStrength: 0x40, strength: 0x44, scaleX: 0x48, scaleY: 0x4c },
} as const;
export type StreetBlockTexture = {
  format: "bc1" | "bc7";
  levels: {
    width: number;
    height: number;
    blocks: Uint8Array<ArrayBuffer>;
    tileLayout?: StreetColorBlockLayout;
  }[];
  tileLayout?: StreetColorBlockLayout;
  expandRgbaMips?: true;
  alphaCutout?: boolean;
  roadColorLuminance?: number;
  // A number selects one detail slice. Null means a verified mixture.
  maskSlice?: number | null;
};

type Vec4 = [number, number, number, number];

export type TerrainLayers = {
  textures: string[];
  primary: Vec4;
  // Fully authored COLOR1. Each component selects the secondary UV for that layer.
  vertexWeightUV?: Vec4;
  secondaryTransform?: Vec4;
  layerUV?: Vec4;
  vertexBlend?: true;
  projectedDetail?: true;
  nativeLocalBlend?: true;
  // Local SPX uses the same two tangent frames as static SPX, without an atlas fallback.
  spxLocal?: true;
  spxStatic?: true;
  maskClamp?: true;
  surfaceNormal?: {
    texture: string;
    uv: 1 | 2 | 3;
    transform: Vec4;
    strengths: Vec4;
    repeat: boolean;
    inset: boolean;
    usePrimary: boolean;
  };
  grazingRoughness?: Vec4;
  transmission?: Vec4;
  reliefScale?: Vec4;
  reliefBias?: Vec4;
  sectorHeightBlend?: true;
  sectorPage?: string;
  sectorBlendPage?: string;
  sectorReroute?: Vec4;
  parallax?: {
    control: string;
    origin?: readonly [number, number];
    center: Vec4;
    depthScale: Vec4;
    fixedPrimary?: true;
  };
  detail?: NonNullable<RoadLayers["detail"]> & {
    roughnessLow?: Vec4;
    roughnessHigh?: Vec4;
  };
  maskUV?: 3;
  standaloneDpm?: true;
  heightGain: Vec4;
  heightBias: Vec4;
  powers: Vec4;
  normals?: { textures: string[]; strength: Vec4 };
  tint?: {
    repeat?: true;
    texture: string;
    uv?: 2 | 3;
    inset: boolean;
    maskAlpha: boolean;
    mode: Vec4;
    scale: Vec4;
    amount: Vec4;
  };
  vertexTint?: {
    beforeSector: boolean;
    maskAlpha: boolean;
    invertAlpha: Vec4;
    mode: Vec4;
    scale: Vec4;
    amount: Vec4;
  };
};

export const dynamicTerrainPrefix = "dynamic-terrain:";
export const terrainTexturePrefix = "terrain-layer:";
export const signGlyphPrefix = "sign-glyph:";
export const roomGlassTexturePrefix = terrainTexturePrefix + "room-glass:";
// The first lane reuses the water backdrop sampler during the opaque pass.
export const terrainDetailUnits = [18, 29, 30, 31] as const;
export const detailAtlasSlicePrefix = terrainTexturePrefix + "detail-atlas:";
export const materialMaskPrefix = terrainTexturePrefix + "material-mask:";
export const materialMaskChainPrefix = terrainTexturePrefix + "material-mask-chain:";
export const authoredDiffusePrefix = terrainTexturePrefix + "diffuse-chain:";
export const batchSurfacePrefix = terrainTexturePrefix + "batch-surface:";
// Only batches with authored relief need the third channel in GPU memory.
export const batchReliefPrefix = batchSurfacePrefix + "relief:";
export const layeredBatchPrefix = terrainTexturePrefix + "layered-batch:";
// Preserve the archive codecs in two arrays. Each array has a single
// sRGB colour plane. The shader decodes that sample after filtering.
export const batchDetail = {
  prefix: layeredBatchPrefix + "detail:",
  format: "bc1",
  normal: 0,
  spec: 1,
  control: 2,
  color: 3,
  coatingNormal: 4,
  coatingSpec: 5,
  count: 6,
} as const;
export const batchMasks = {
  prefix: layeredBatchPrefix + "masks:",
  format: "bc7",
  tint: 0,
  coatingTint: 1,
  color: 2,
  count: 3,
} as const;
export const isBatchSurface = (spec: string) =>
  spec.startsWith(batchSurfacePrefix) || spec.startsWith(batchMasks.prefix);
export const terrainNormalPrefix = terrainTexturePrefix + "normal:";
export const terrainHeightPrefix = terrainTexturePrefix + "height:";
export const terrainWeightPrefix = terrainTexturePrefix + "weights:";
export const terrainRgbWeightPrefix = terrainWeightPrefix + "rgb:";
export const terrainParallaxControlPrefix = terrainTexturePrefix + "parallax-control:";
export const terrainColorPrefix = terrainTexturePrefix + "color:";
export const terrainNativeColorPrefix = terrainTexturePrefix + "native-color:";
export const terrainColorBytes = ({ width, height }: { width: number; height: number }) =>
  width * height * 4;
export const isTerrainColorChain = (id: string) =>
  id.startsWith(terrainColorPrefix) || id.startsWith(terrainNativeColorPrefix);
export function layeredBatchArray(id: string) {
  return id.startsWith(batchDetail.prefix)
    ? batchDetail
    : id.startsWith(batchMasks.prefix)
      ? batchMasks
      : undefined;
}
export const isTerrainSurfaceChain = (id: string) =>
  id.startsWith(layeredBatchPrefix) ||
  id.startsWith(authoredDiffusePrefix) ||
  id.startsWith(terrainNormalPrefix) ||
  isTerrainColorChain(id);
export const isTerrainBlockChain = (id: string) =>
  isTerrainSurfaceChain(id) || id.startsWith(materialMaskChainPrefix);
export const authoredControlPrefix = terrainTexturePrefix + "control-chain:";
export const streetBlueNoiseId = terrainTexturePrefix + "blue-noise-64";
export const standardPaletteMaterial = 83;
export const waterScumTexturePrefix = "water-scum:";

export const terrainProjectedDetailFloor = 0.015;
export const terrainProjectedDetailMipBias = 4;
export const terrainProjectedDetailGain = { minimum: 0.5, maximum: 1.75 } as const;

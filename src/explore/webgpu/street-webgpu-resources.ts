import type {
  TerrainTableAllocation,
  TerrainTableInput,
  TerrainTableMaterial,
} from "./street-webgpu-terrain-table.hot";
import {
  planTerrainCellBatch,
  type StreetTerrainBatchInput,
  type StreetTerrainCellBatch,
  type StreetTerrainIndexRange,
} from "./street-webgpu-terrain-batch.hot";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { nativeCanopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type {
  InstanceTile,
  StreetChunk,
  StreetDiffuseCutout,
  StreetPlantSurface,
  SurfaceInstancePalette,
} from "../assets/street-mesh";
import type { StreetBlockTexture } from "../terrain/street-terrain-material";
import { streetWebgpuTextureAdmission } from "./street-webgpu-constants";
import type { OrderedMeshSurface, PendingTerrain } from "./street-webgpu-pipeline-types";

export type OrderedMeshInput = StreetTerrainBatchInput & {
  surface: OrderedMeshSurface;
  geometry: GpuGeometry;
  pipeline: GPURenderPipeline;
  material: GpuDiffuse;
  textureShape: string;
  cutout: boolean;
};
export type OrderedMeshResident = StreetTerrainCellBatch & {
  inputs: readonly OrderedMeshInput[];
  group: GPUBindGroup;
  geometryBytes: number;
  pages: readonly OrderedMeshPage[];
  count: number;
  frame: number;
};
export type OrderedMeshArray = NonNullable<
  ReturnType<typeof planTerrainCellBatch>
>["arrays"][number];
export type OrderedMeshPage = {
  texture: GPUTexture;
  shape: string;
  bytes: number;
  capacity: number;
  sources: OrderedMeshArray["sources"];
  references: number;
};
export type PendingTerrainDraw = PendingTerrain & { kind: "batch"; fallback?: () => void };
export type LayeredTerrainBindings = {
  views: readonly GPUTextureView[];
  words: Uint32Array;
  matches?: WeakMap<LayeredTerrainBindings, boolean>;
  tableRows?: WeakMap<GPUTexture, TerrainTableMaterial>;
  tintSampler: GPUSampler;
  maskSampler: GPUSampler;
  surfaceSampler: GPUSampler;
  sectorPage: boolean;
  roadMaterial: boolean;
};
export type PreparedLayeredTerrain = {
  kind: "layered";
  mesh: StreetChunk;
  geometry: GpuGeometry;
  first: number;
  count: number;
  spans: number;
  singleSided: boolean;
  atlasIndex: number;
  pipeline: GPURenderPipeline;
  road: GPUBindGroup;
  material: GpuDiffuse;
  diffuse?: GPUTexture;
  bindings: LayeredTerrainBindings;
};
export type PendingTerrainEntry =
  | PendingTerrainDraw
  | PreparedLayeredTerrain
  | { kind: "fallback"; paint: () => void };

export type ResidentTerrainTable = TerrainTableAllocation & {
  frame: number;
  inputs: readonly TerrainTableInput[];
  origin: readonly [number, number, number];
  surfaceSampler: GPUSampler;
  indexCount: number;
  indexRevision: number;
  indexScratch?: Uint32Array<ArrayBuffer>;
  geometryBytes: number;
  group: GPUBindGroup;
  camera?: { live: GPUBindGroup; batch: GPUBindGroup };
};
export type ResidentTerrainBatch = StreetTerrainCellBatch & {
  inputs: readonly StreetTerrainBatchInput[];
  group: GPUBindGroup;
  surface: GPUBindGroup;
  indexCount: number;
  geometryBytes: number;
  textureBytes: number;
  texturesForInspection: readonly GPUTexture[];
  roadViews: (GPUTextureView | undefined)[];
  roadTextures: Set<GPUTexture>;
  roadBindingsDirty?: true;
  indexInputsDirty?: true;
  origin: readonly [number, number, number];
  atlasOrigins: GPUBuffer;
  camera?: { live: GPUBindGroup; batch: GPUBindGroup };
  indexScratch?: Uint32Array<ArrayBuffer>;
  indexRevision: number;
  vertexCount: number;
  atlasOriginCount: number;
  arraySources: { texture: GPUTexture; mip: number }[][];
  lastFrame?: number;
  invalid?: true;
};

export type GpuGeometry = {
  exteriorDecals?: import("./street-webgpu-decal-pass.hot").ExteriorDecalBindings;
  vertices: GPUBuffer;
  mutableVertices?: Float32Array<ArrayBuffer>;
  overview?: { mask: number; x: number; y: number; buffer: GPUBuffer; group: GPUBindGroup };
  palettePlacements?: GPUBuffer;
  paletteGroups?: Map<SurfaceInstancePalette, GpuInstancePalette>;
  packedVegetationTint?: GPUBuffer;
  road?: GPUBuffer;
  decal?: GPUBuffer;
  bands?: { points: GPUBuffer; shape: GPUBuffer };
  poses?: GPUBuffer;
  poseStorage?: boolean;
  poseSource?: Float32Array<ArrayBuffer>;
  visiblePoses?: {
    buffer: GPUBuffer;
    source: Float32Array<ArrayBuffer>;
    stride: number;
    ranges: NonNullable<StreetWebgpuPropInputs["ranges"]>;
    count: number;
    frame: number;
    revision: number;
  };
  canopyRemap?: {
    buffer: GPUBuffer;
    group: GPUBindGroup;
    ranges: NonNullable<StreetWebgpuPropInputs["ranges"]>;
    count: number;
    frame: number;
  };
  tangents?: GPUBuffer;
  indices: GPUBuffer;
  terrainIndices?: {
    buffer: GPUBuffer;
    ranges: readonly StreetTerrainIndexRange[];
    count: number;
    frame: number;
  };
  fillIndices?: GpuGeometry["terrainIndices"];
  indexFormat: GPUIndexFormat;
  bytes: number;
  frame: number;
  useOrder?: number;
  placedDecalBytes?: number;
};
type GpuInstancePalette = { table: GPUBuffer; mask: GPUTextureView; group: GPUBindGroup };
export type AlternateTint = readonly [number, number, number, number];
export const untintedWear = [0, 0, 0, 0] as const satisfies AlternateTint;
export type GpuPropGroups = WeakMap<
  GPUTextureView,
  { filterVegetation: boolean; words: Uint32Array; group: GPUBindGroup }[]
>;
export type GpuDiffuse = {
  texture: GPUTexture;
  view: GPUTextureView;
  group: GPUBindGroup;
  bytes: number;
  frame: number;
  useOrder?: number;
  sourceKey?: string;
  objectFrame?: number;
  retired?: true;
  surfaceFrame?: number;
  coarseProp?: true;
  ordinaryDirect?: true;
  alternateGroups?: WeakMap<AlternateTint, GPUBindGroup>;
  subtleWearGroups?: WeakMap<AlternateTint, GPUBindGroup>;
  propGroups?: GpuPropGroups;
  plantGroups?: WeakMap<GPUTextureView, GpuPropGroups>;
  plantView?: GPUTextureView;
};
export type ResolvedOpaqueDraw = {
  mesh: StreetChunk;
  first: number;
  count: number;
  geometry: GpuGeometry;
  pipeline: GPURenderPipeline;
  group: GPUBindGroup;
  texture: StreetTextureHandle | null;
  diffuse: GpuDiffuse;
  // Resource table draws carry the texture slot in firstInstance.
  tableSlot?: number;
  // The requested handle may precede the resident texture on a diffuse fallback.
  normalHandle?: StreetTextureHandle;
  normal?: GpuDiffuse;
  tangents?: GPUBuffer;
  firstMip: number;
  cutout: boolean;
  qualityRevision: number;
};
// Immutable submission state. Per-frame residency is still checked before replay.
export type StreetOpaqueBlock = {
  bounds?: readonly import("../../map/native-spatial").Bounds[];
  draws: readonly ResolvedOpaqueDraw[];
  tangents?: GPUBuffer;
  indexCount: number;
  textured: number;
  lastSpan: number;
};
export type ColorMip = { firstMip: number; slots: readonly number[] };
export const fourLayerColorSlots = [1, 2, 3, 4] as const;
export const sectorColorSlots = [1] as const;
export const pairedColorSlots = [0, 1] as const;

export type StreetMeshDebugDraw = {
  color: GPUTextureView;
  cutout?: true;
  instanced?: true;
  first: number;
  count: number;
  ranges?: StreetWebgpuPropInputs["ranges"];
};

export type StreetWebgpuPropInputs = {
  plantLevel?: import("../world/street-plant-levels.hot").PlantLevelDraw;
  plantCommand?: import("./street-webgpu-plant-levels.hot").PlantLevelCommand;
  ranges?: readonly Pick<InstanceTile, "first" | "count">[];
  fullPalette?: boolean;
  maskedPalette?: {
    mask: StreetTextureHandle;
    maskScale: number;
    backBlend: number;
  };
  normal?: StreetTextureHandle;
  strength?: number;
  vehiclePaintNormal?: boolean;
  plantSurface?: StreetPlantSurface;
  plantSpec?: StreetTextureHandle;
  instancePalette?: {
    source: SurfaceInstancePalette;
    mask?: StreetTextureHandle;
    maskScale: number;
    backBlend: number;
  };
  vegetationFade?: readonly [near: number, far: number, mode: number];
  foliageLighting?: boolean;
  diffuseCutout?: StreetDiffuseCutout;
  grassCoverageGain?: number;
};
export const nativeCanopySource = (key: string | undefined) =>
  Boolean(key?.startsWith(nativeCanopyAtlasPrefix));
export const atlasMinimumMipSide = 16;
export type GpuDetailArray = {
  texture: GPUTexture;
  view: GPUTextureView;
  bytes: number;
  frame: number;
  sourceIds: readonly number[];
};
export type ShadowMaskInput = { shadowOf: StreetTextureHandle };
export type SkylineAtlasInput = { skylineOf: StreetTextureHandle };
export type DetailedCanopyInput = { canopyDetailOf: StreetTextureHandle };
export type NativeTextureInput =
  | StreetTextureHandle
  | ShadowMaskInput
  | SkylineAtlasInput
  | DetailedCanopyInput;
export type GpuTextureSource = {
  screenUpgrade?: true;
  format: GPUTextureFormat;
  levels: {
    width: number;
    height: number;
    bytes: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>;
    tileLayout?: StreetBlockTexture["tileLayout"];
  }[];
  blockSide: number;
  blockBytes: number;
  sourceBytes: number;
  sourceKey?: string;
  bytes: number;
  mipLevelCount: number;
  frame: number;
  firstGroundUploadFrame?: number;
  cube?: true;
  arrayLayers?: number;
  tileLayout?: StreetBlockTexture["tileLayout"];
  expandRgbaMips?: true;
  terrainBc1?: true;
};

export function isDirectMaterialTexture(source: GpuTextureSource) {
  return (
    source.sourceKey?.startsWith("0x") === true &&
    !source.cube &&
    !source.tileLayout &&
    !source.expandRgbaMips &&
    source.levels.length === source.mipLevelCount &&
    source.bytes <= streetWebgpuTextureAdmission.maximumDirectTextureBytes
  );
}

import type { StreetTerrainBatchInput } from "./street-webgpu-terrain-batch.hot";
import type { StreetPipelineResolver } from "./street-webgpu-pipeline-variants";
import { StreetWebgpuTextureTable } from "./street-webgpu-bindless";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { StreetCanopyFocusShape } from "../foliage/street-canopy-focus";
import {
  aggregateReceiver,
  groundReceiver,
  objectReceiver,
  surfaceReceiver,
  surfaceStencil,
  terrainReceiver,
  type StreetSkylineStencil,
} from "../world/street-stencil-constants";
import { streetWebgpuFoliageEdgePass } from "./street-webgpu-constants";
import type { StreetWebgpuPropInputs } from "./street-webgpu-resources";

export type SurfaceState = {
  groundSurface?: true;
  overviewCoverage?: true;
  reference: number;
  writeMask: number;
  readMask?: number;
  compare?: GPUCompareFunction;
  passOp?: GPUStencilOperation;
  blend?: boolean;
  tint?: boolean;
  frontOnlyDecal?: boolean;
  topology?: GPUPrimitiveTopology;
};
// The aggregate pass follows the terrain passes. Until then its bit can
// distinguish detailed terrain from base tiles. Both tiers still mark
// terrain coverage for sector proxies and ground coverage for decals.
const detailCoverage = aggregateReceiver;

export const surfacesByKind = {
  object: { reference: objectReceiver, writeMask: surfaceReceiver },
  navigation: { reference: 0, writeMask: 0, topology: "line-list" },
  road: { groundSurface: true, reference: groundReceiver, writeMask: surfaceReceiver },
  terrain: {
    groundSurface: true,
    reference: terrainReceiver | detailCoverage,
    writeMask: surfaceStencil,
  },
  terrainFallback: {
    groundSurface: true,
    reference: terrainReceiver,
    // Resolve overlapping base triangles by depth, including the vertical
    // skirts along cell boundaries. Only detail can veto a nearer base.
    readMask: detailCoverage,
    writeMask: surfaceStencil,
    compare: "equal",
  },
  fill: {
    reference: 0,
    readMask: surfaceStencil,
    writeMask: terrainReceiver,
    compare: "equal",
    passOp: "invert",
  },
  overview: {
    reference: 0,
    readMask: surfaceStencil,
    writeMask: terrainReceiver,
    compare: "equal",
    passOp: "invert",
    overviewCoverage: true,
  },
  groundDecal: {
    groundSurface: true,
    reference: groundReceiver,
    readMask: groundReceiver,
    writeMask: 0,
    compare: "equal",
    blend: true,
  },
  decal: { reference: 0, writeMask: 0, blend: true },
  groundPaletteDecal: {
    groundSurface: true,
    reference: groundReceiver,
    readMask: groundReceiver,
    writeMask: 0,
    compare: "equal",
    blend: true,
    tint: true,
  },
  paletteDecal: { reference: 0, writeMask: 0, blend: true, tint: true },
  frontDecal: { reference: 0, writeMask: 0, blend: true, frontOnlyDecal: true },
  frontPaletteDecal: { reference: 0, writeMask: 0, blend: true, tint: true, frontOnlyDecal: true },
} as const satisfies Record<string, SurfaceState>;
export type StreetWebgpuSurface = keyof typeof surfacesByKind;
export const decalBlend: GPUBlendState = {
  color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
  alpha: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
};
export type LayeredPipeline = "road" | "terrain" | "static" | "decal" | "compactDecal" | "room";
export type SkylinePipeline = (
  state: StreetSkylineStencil,
  singleSided: boolean,
  cutout: boolean,
) => GPURenderPipeline | undefined;
export type FoliageEdgePass =
  (typeof streetWebgpuFoliageEdgePass)[keyof typeof streetWebgpuFoliageEdgePass];
export type FoliageEdgePipeline = (
  base: GPURenderPipeline,
  pass: FoliageEdgePass,
) => GPURenderPipeline | undefined;
export type SurfacePipeline = GPURenderPipeline | StreetPipelineResolver;
export type SurfacePipelines = ReadonlyMap<StreetWebgpuSurface, SurfacePipeline[]>;
export type BindlessOpaque = {
  textures: StreetWebgpuTextureTable;
  pipelines: readonly [GPURenderPipeline, GPURenderPipeline];
};
export type PendingTerrain = StreetTerrainBatchInput & { handle: StreetTextureHandle };
export type OrderedMeshSurface = "object" | "terrain" | "groundDecal" | "groundPaletteDecal";
export type PropVertexMode =
  | "ordinary"
  | "rigid"
  | "normal"
  | "rigidNormal"
  | "rigidPalette"
  | "rigidPaletteNormal"
  | "maskedPalette"
  | "maskedPaletteNormal"
  | "rigidMaskedPalette"
  | "rigidMaskedPaletteNormal"
  | "affine"
  | "affineNormal"
  | "packedTint"
  | "packedTintNormal";
export type StreetFocusCutoutDraw = {
  canopy?: StreetCanopyFocusShape;
  first: number;
  count: number;
  ranges?: StreetWebgpuPropInputs["ranges"];
};

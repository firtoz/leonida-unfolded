import type { StreetCanopyTiles } from "./street-world-visibility.hot";
import type { StreetInteriorProjection } from "./street-interior-projection.hot";
import type { StreetInteractiveRange } from "../webgpu/street-webgpu-selection-budget.hot";
import type { StreetTextureDemand } from "../streaming/street-texture-demand";
import type { StreetLocalGeometry } from "../streaming/street-local-geometry";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { InstanceTile, StreetChunk } from "../assets/street-mesh";
import type { Bounds } from "../../map/native-spatial";
import type { StreetBlockTexture, TerrainLayers } from "../terrain/street-terrain-material";
import type { RoadLayers } from "../materials/street-road-material";
import { matchPlacedCanopyOrdinals } from "../foliage/street-vegetation";
import type { streetFrustum, StreetStreamView } from "../streaming/street-priority";
import { streetLodVariant } from "./street-lod";
import type { IndoorFoliageRoom } from "../foliage/street-indoor-foliage";
import { visibilityPlacement } from "./street-world-placement";

export type PackedTileCell = {
  key: string;
  bounds: Bounds;
  count: number;
  visible: boolean;
  coveredRadius: number;
  minimumPriority: number;
};

export type VisibilityCell = {
  key: string;
  bounds: Bounds;
  count: number;
  drawCandidateCount: number;
  horizon: number;
  visible: boolean;
  contained: boolean;
  candidate: boolean;
};
export type NativeTextureRecipe = { id: string; ground: boolean } & (
  | {
      kind: "color";
      format?: StreetBlockTexture["format"];
      baseOnly: boolean;
      srgb: boolean;
      authoredMips: boolean;
      expandRgbaMips?: true;
      mipSide?: number;
    }
  | { kind: "terrainRG"; channel: 0 | 2 }
  | { kind: "roadHeight"; authored: boolean }
  | { kind: "roadControl" | "generatedNormal" | "roomCube" | "waterCoverage" }
);
export type NativeTextureReload = {
  handle: StreetTextureHandle;
  recipe: NativeTextureRecipe;
  focus?: number;
  shadowMask?: true;
  skyline?: true;
  canopyShadow?: true;
  canopyDetail?: true;
  visibleColor?: true;
};

export type Chunk = {
  mesh: StreetChunk;
  visibilityKind: StreetChunk["kind"];
  visibilityRanges?: readonly number[];
  interior?: StreetChunk["interior"];
  bounds: Bounds;
  tiles?: InstanceTile[];
  visibilityTiles?: Float64Array;
  packedTileCells?: PackedTileCell[];
  packedCanopy?: {
    texture: string;
    first: number;
    count: number;
    instances: number;
    witness: number;
  };
  parentCanopy?: {
    instances: number;
    witness: number;
    poseByOrdinal?: Uint32Array;
  };
  focusTile?: InstanceTile;
  sectorPageBounds?: [string, Bounds][];
  fullTileRange?: { bounds: Bounds; ranges: InstanceRange[] };
  textureBounds?: [string, Bounds][];
  visibilityCell?: VisibilityCell;
  visibilityPass: number;
  horizon: number;
  rangeScale?: "vegetation" | "foliage" | "mesh";
  rigidProp: boolean;
  prefabTarget?: string;
  nativeFoliage: boolean;
  nativeCanopyTexture?: string;
  staticObject: boolean;
  placedFoliageName?: string;
  visibilityPlacement?: ReturnType<typeof visibilityPlacement>;
  terrainLayers?: { terrain: TerrainLayers; bounds?: Bounds }[];
  groundRoads?: { road: RoadLayers; bounds: Bounds }[];
  textureDemand?: StreetTextureDemand;
  spanBounds?: (Bounds | undefined)[];
  skylineSlopes?: StreetLocalGeometry["skylineSlopes"];
  drawColorRoutes?: Uint8Array;
  distantTerrainBases?: WeakMap<Chunk, StreetDrawSpan | null>;
  fallbackAtlasKeys?: string[];
  lodClone?: true;
  lod?: ReturnType<typeof streetLodVariant>;
  lodParent?: string;
  baseDrawPass: number;
  drawTie: number;
  drawOrder: number;
  textureRank: number;
  drawRank: number;
  drawDistance: number;
};
export type InstanceRange = Pick<InstanceTile, "first" | "count">;
export type StreetDrawSpan = NonNullable<StreetChunk["appearance"]>["spans"][number];
export type StreamingDebugItem = {
  chunk: Chunk;
  span?: StreetDrawSpan;
  bounds: Bounds;
  range: number;
  anchor?: readonly [number, number];
};
export type CenterSurfaceCandidates = {
  grouped: Map<VisibilityCell, Chunk[]>;
  ungrouped: Chunk[];
};
export type CenterSurfaceHit = {
  chunk: Chunk;
  span: StreetDrawSpan;
  depth: number;
};
export type VisibilityPlan = {
  frustum: ReturnType<typeof streetFrustum>;
  prepared?: boolean;
  interactiveRange?: StreetInteractiveRange;
  camera: StreetStreamView;
  flightTerrain: boolean;
  visible: Chunk[];
  fallbackTerrain: Set<Chunk>;
  interiorClips: Map<Chunk, Float32Array>;
  interiorLodExteriorClips?: Map<Chunk, Float32Array>;
  interiorClipEdges?: Float32Array[];
  interiorProjection?: StreetInteriorProjection;
  indoorFoliage?: IndoorFoliageRoom;
  aggregateFallback: Set<Chunk>;
  skylineBuildings?: Chunk[];
  instanceRanges: Map<Chunk, InstanceRange[]>;
  canopyTiles?: Map<Chunk, StreetCanopyTiles>;
  replacements: Map<Chunk, Chunk[]>;
  bridgeFallbacks: Map<Chunk, Chunk>;
  bridgeParents: Set<Chunk>;
  skylineChildren: Map<Chunk, Chunk[]>;
  skylineParents?: ReadonlyMap<Chunk, Chunk>;
  terrainFillParents?: Set<Chunk>;
  skylineCoverage: Map<Chunk, { read: number; write: number }>;
  preciseBridgeCoverage: boolean;
  bridgeCoverage?: ReadonlyMap<StreetChunk, number>;
  pairedCanopyChildren: Set<Chunk>;
  placedCanopyChildren: Set<Chunk>;
  placedCanopyReplacements: Map<Chunk, Map<Chunk, ReturnType<typeof matchPlacedCanopyOrdinals>>>;
  drawOrder?: {
    selected: Chunk[];
    sorted: Chunk[];
    ready: Set<Chunk>;
    families: { parents: Chunk[]; clones: Chunk[]; prefabs: Chunk[] };
  };
};
export type TexturePlan = {
  wanted: Set<string>;
  queue: string[];
  foregroundRoad: string[];
  dynamic: string[];
  centerTerrainPage?: string;
};
export type SharedGeometry = {
  key: string;
  vertices: WebGLBuffer;
  indices: WebGLBuffer;
  uv?: WebGLBuffer;
  normals?: WebGLBuffer;
  references: number;
  bytes: number;
  visibleFrame: number;
};
export type Resident = {
  mesh: StreetChunk;
  vao: WebGLVertexArrayObject | null;
  vertices: WebGLBuffer | null;
  indices: WebGLBuffer | null;
  uv?: WebGLBuffer;
  normals?: WebGLBuffer;
  terrainColors?: WebGLBuffer;
  terrainTintUV?: WebGLBuffer;
  terrainTangents?: WebGLBuffer;
  terrainSecondaryTangents?: WebGLBuffer;
  roadUV?: WebGLBuffer;
  roadWeights?: WebGLBuffer;
  decalFactors?: WebGLBuffer;
  poses?: WebGLBuffer;
  instances: number;
  instanceMode: number;
  instanceStart: number;
  count: number;
  frame: number;
  viewFrame?: number;
  opaqueCoverageFrame?: number;
  overviewDrawFrame?: number;
  distantTerrainFrame?: number;
  bytes: number;
  shadowMaterials?: string[];
  shadowOnly?: true;
  indexType?: number;
  indexBytes: 2 | 4;
  shared?: SharedGeometry;
  instanceExtras?: true;
  propInstances?: WebGLBuffer;
  propPalettes?: Map<string, WebGLTexture>;
  propDirtControls?: true;
};

import type { SendStreetTextureRequest } from "./protocol";
import { traceExploreWorker } from "./street-worker-tracing";
import { streetPipelineClock, streetRendererTrace } from "./street-pipeline-trace";
import { prepareStreetTextureDemand, type StreetTextureDemand } from "./street-texture-demand";
import { streetImposterBandGeometry } from "./street-imposter-constants";
import type { StreetWebgpuQualityOptions } from "./street-webgpu-quality";
import { streetMeshLodEconomy, streetModelDistanceScale } from "./street-webgpu-quality";
import { StreetTerrainLipShadows } from "./street-terrain-lip-shadows";
import {
  streetShadowReceiverWorkerInputBytes,
  streetTerrainLipShadow,
} from "./street-shadow-constants";
import type { StreetTextureHandle } from "./street-texture-handle";
import type { StreetWebgpuCanopyEnvironment } from "./street-webgpu-canopy";
import {
  streetWebgpuMeshRecovery,
  streetWebgpuCoarseProps,
  streetWebgpuCanopyResidency,
  streetWebgpuOcclusion,
  streetWebgpuSkylineAtlas,
  streetWebgpuRoomRecovery,
  streetWebgpuFacadeRecovery,
  streetWebgpuCompactMip,
  streetWebgpuNearPropPrefetchLimit,
  streetWebgpuNearPropPrefetchMeters,
  streetWebgpuNearRoadDecalMaskGroups,
  streetWebgpuVisibleRoadDecalGroups,
  streetWebgpuTextureReloadSlots,
  streetWebgpuTextureReloadRetryMs,
  streetWebgpuTextureReloadIntervalMs,
  streetWebgpuStaticLayerRetentionMeters,
} from "./street-webgpu-constants";
import { streetAffineInstanceLayout, streetRigidInstanceLayout } from "./street-instance-layout";
import {
  aggregateReceiver,
  groundReceiver,
  objectReceiver,
  surfaceReceiver,
  surfaceStencil,
  terrainCoverage,
  terrainReceiver,
  waterStencil,
  skylineCoverageBits,
  streetSkylineDepthBias,
  streetSkylineStencil,
} from "./street-stencil-constants";
import { streetCanopyCardDepth, streetCanopyFocusPlacement } from "./street-canopy-focus";
import type {
  ResolvedOpaqueDraw,
  StreetFocusCutoutDraw,
  StreetWebgpuPreview,
  StreetWebgpuSurface,
} from "./street-webgpu-preview";
import type { StreetNearShadowOmission, StreetWebgpuShadowCaster } from "./street-webgpu-shadows";
import {
  streetDecalReceiverInView,
  streetShadowReceiverFootprints,
  validStreetShadowReceiverBounds,
  type collectStreetShadowReceivers,
  type StreetShadowReceiverJob,
} from "./street-shadow-receivers";
import {
  sameStreetShadowContributionVolumes,
  streetShadowContributionVolumes,
  streetShadowIntersectsBounds,
  type StreetShadowSample,
  type StreetShadowTarget,
} from "./street-shadows";
import type { StreetWebgpuSkyMotion } from "./street-webgpu-sky";
import type { StreetCloudAssets } from "./street-cloud-assets";
import {
  streetStaticLayerPowerFloor,
  streetDecalDepthBias,
  surfacePaletteMode,
  streetDrawColorRoute,
  vehiclePropPaintEffect,
  vehiclePropPaintEffects,
} from "./street-material-constants";
import { StreetFocusTriangleRange } from "./street-focus-index";
import { StreetOcclusionReview } from "./street-occlusion-review";
import { prepareGarageMotionOcclusion } from "./street-garage-motion";
import {
  isGarageViewCovered,
  keepNeighborhoodGarageTexture,
  streetGarageOccluder,
  streetGarageDepthOwners,
} from "./street-garage-visibility";
import {
  StreetGarageDeparture,
  garageStreamingViewBoundaryChanged,
  withinGarageSideOfExit,
} from "./street-garage-streaming";
import { streetCameraClipDepths } from "./street-camera-projection";
import {
  streetMeshDebugRange,
  streetStreamingTint,
  type TerrainStreamingPage,
} from "./street-terrain-debug";
import { streetTerrainStreamingViewportPages } from "./street-culling-debug-constants";
import {
  retainsStreetSolidDepth,
  sameStreetOcclusionView,
  streetConfirmedObjectOccluder,
  streetConfirmedSolidDepth,
  streetHasStaticOcclusionBounds,
  streetOcclusionLodParticipants,
  streetOpaqueOccluder,
  trackStreetSolidDepth,
  type StreetDepthTiles,
  type StreetSolidDepthDraw,
} from "./street-webgpu-occlusion";
import { beginOpaque, chooseOpaque, endOpaque, registerOpaqueMesh } from "./street-opaque-program";
import { rendererReview } from "./street-renderer-review";
import type {
  InstanceTile,
  PropMaterialLayers,
  StaticMaterialLayers,
  StaticLayerDetail,
  StreetChunk,
  StreetDiffuseCutout,
  StreetRoomMaterial,
} from "./street-mesh";
import {
  streetCubeFaceCount,
  streetInteriorCubePrefix,
  streetRoomCubeUnit,
  type StreetCubeTexture,
} from "./street-cube-texture";
import { skylineRadius } from "./street-grid";
import { emptyBounds, extendBounds, type Bounds } from "./native-spatial";
import {
  authoredControlPrefix,
  authoredDiffusePrefix,
  detailAtlasSlicePrefix,
  dynamicTerrainPrefix,
  isTerrainBlockChain,
  materialMaskChainPrefix,
  materialMaskPrefix,
  roomGlassTexturePrefix,
  signGlyphPrefix,
  streetBlueNoiseId,
  terrainDetailUnits,
  terrainNormalPrefix,
  terrainParallaxControlPrefix,
  terrainChannels,
  terrainHeightPrefix,
  terrainTexturePrefix,
  terrainWeightPrefix,
  type StreetBlockTexture,
  type StreetSectorReliefImage,
  type StreetTerrainHeightUpload,
  type StreetTextureImage,
  type TerrainLayers,
} from "./street-terrain-material";
import {
  roadDetailFarDepth,
  roadControlPrefix,
  roadHeightPrefix,
  roadSurfacePrefix,
  roadTintPrefix,
  roadSurfaceTintPrefix,
  roadWeightPrefix,
  roadHeightBlueAlpha,
  type RoadHeightMip,
  type RoadLayers,
} from "./street-road-material";
import {
  matchPlacedCanopyOrdinals,
  sameVegetationAffinesByOrdinal,
  uncoveredVegetationRanges,
  vegetationDistance,
  vegetationUpdateSize,
} from "./street-vegetation";
import {
  aerialSkylineRadius,
  flightTerrainAltitude,
  flightTerrainRadius,
  oceanRadius,
  overviewTerrainRadius,
  overviewTerrainTileSize,
  streetNearPlane,
  streetTerrainTileSize,
} from "./street-grid";
import { maximumWalkSlope } from "./walk-surface";
import {
  isolatedCenterTerrainPage,
  streetStreamingFocus,
  streetTexturePlanning,
} from "./street-streaming-constants";
import {
  streetDistance,
  streetScreenMipSide,
  streetScreenProjector,
  streetFrustum,
  streetFocusPriority,
  streetCenterSurface,
  streetHorizon,
  streetRegionSize,
  streetScreenBounds,
  streetTerrainFrustum,
  streetViewChanged,
  type StreetPendingBox,
  type StreetStreamView,
} from "./street-priority";
import { StreetTerrainThumbnails } from "./street-terrain-thumbnail";
import {
  interiorApertureIntersects,
  isInsideAuthoredInterior,
  packInteriorClip,
  trackInteriorCamera,
  visibleInteriorRooms,
  type InteriorCamera,
} from "./street-interior";
import { poseRoller } from "./street-roller";
import {
  closeMaterialPrefix,
  compressedMaterialFormats,
  compressedRoadColorFormats,
  streetBudgets,
} from "./street-capacity";
import {
  authoredLodParent,
  streetLodInRange,
  clonedPrefabName,
  districtAggregate,
  lowSkylineHorizon,
  roadBridgeDrawable,
  sameStreetLodPlacement,
  singleStreetLodReplacement,
  sameStreetPropBatch,
  streetLodVariant,
  streetPropLodVariant,
  terrainSectorLod,
} from "./street-lod";
import { defaultStreetFov, streetProjection } from "./street-destination";
import { StreetWaterReflection } from "./street-water-reflection";
import {
  streetWaterReflectionCandidate,
  streetWaterReflectionDrawable,
  streetWaterReflectionSpan,
  streetWaterReflectionReceiverBounds,
} from "./street-water-reflection-view";
import type { StreetOceanWaves } from "./street-ocean-waves";
import {
  streetWaterHeightCoveragePrefix,
  streetWaterWave,
  streetWaterReflection as reflectionSettings,
} from "./street-water-constants";
import { waterHeightCoverageKey, type StreetWaterHeightCoverage } from "./street-inland-water";
import { createStreetWaveTexture } from "./street-water-spectrum";
import type { StreetWaterOptics } from "./street-water-optics";
import { uploadStreetWaterMips, type StreetWaterMaterials } from "./street-water-materials";
import {
  canopyAtlasPrefix,
  nativeCanopyAtlasPrefix,
  nativeCanopyMaterial,
  type StreetCanopyShadowMip,
} from "./street-canopy-atlas";
import { streetCanopyShadowPriority } from "./street-canopy-shadow-priority";
import { StreetSceneDepth } from "./street-scene-depth";
import { StreetContactShadows } from "./street-contact-shadows";
import { StreetFrameSnapshot } from "./street-frame-snapshot";
import type { StreetLighting } from "./street-lighting";
import {
  hiddenExteriorFoliage,
  indoorFoliageRoom,
  visibleIndoorFoliage,
  type IndoorFoliageRoom,
} from "./street-indoor-foliage";

type VisibilityCell = {
  key: string;
  bounds: Bounds;
  count: number;
  drawCandidateCount: number;
  horizon: number;
  visible: boolean;
  contained: boolean;
  candidate: boolean;
};
type NativeTextureRecipe = { id: string; ground: boolean } & (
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
type NativeTextureReload = {
  handle: StreetTextureHandle;
  recipe: NativeTextureRecipe;
  focus?: number;
  shadowMask?: true;
  skyline?: true;
  canopyShadow?: true;
  canopyDetail?: true;
  visibleColor?: true;
};

type Chunk = {
  mesh: StreetChunk;
  bounds: Bounds;
  tiles?: InstanceTile[];
  sectorPageBounds?: [string, Bounds][];
  fullTileRange?: { bounds: Bounds; ranges: InstanceRange[] };
  textureBounds?: [string, Bounds][];
  visibilityCell?: VisibilityCell;
  visibilityPass: number;
  horizon: number;
  visibilityPlacement?: ReturnType<typeof visibilityPlacement>;
  terrainLayers?: { terrain: TerrainLayers; bounds?: Bounds }[];
  groundRoads?: { road: RoadLayers; bounds: Bounds }[];
  textureDemand?: StreetTextureDemand;
  spanBounds?: (Bounds | undefined)[];
  drawColorRoutes?: Uint8Array;
  fallbackAtlasKeys?: string[];
  lodClone?: true;
  lod?: ReturnType<typeof streetLodVariant>;
  lodParent?: string;
  drawOrder: number;
  drawRank: number;
  drawDistance: number;
};
type InstanceRange = Pick<InstanceTile, "first" | "count">;
type StreetDrawSpan = NonNullable<StreetChunk["appearance"]>["spans"][number];
type StreamingDebugItem = {
  chunk: Chunk;
  span?: StreetDrawSpan;
  bounds: Bounds;
  range: number;
  anchor?: readonly [number, number];
};
type CenterSurfaceCandidates = {
  grouped: Map<VisibilityCell, Chunk[]>;
  ungrouped: Chunk[];
};
type CenterSurfaceHit = {
  chunk: Chunk;
  span: StreetDrawSpan;
  depth: number;
};
type VisibilityPlan = {
  camera: StreetStreamView;
  flightTerrain: boolean;
  visible: Chunk[];
  fallbackTerrain: Set<Chunk>;
  interiorClips: Map<Chunk, Float32Array>;
  indoorFoliage?: IndoorFoliageRoom;
  aggregateFallback: Set<Chunk>;
  instanceRanges: Map<Chunk, InstanceRange[]>;
  replacements: Map<Chunk, Chunk[]>;
  bridgeFallbacks: Map<Chunk, Chunk>;
  bridgeParents: Set<Chunk>;
  skylineChildren: Map<Chunk, Chunk[]>;
  skylineCoverage: Map<Chunk, { read: number; write: number }>;
  preciseBridgeCoverage: boolean;
  bridgeCoverage?: ReadonlyMap<StreetChunk, number>;
  pairedCanopyChildren: Set<Chunk>;
  placedCanopyChildren: Set<Chunk>;
  placedCanopyReplacements: Map<Chunk, Map<Chunk, ReturnType<typeof matchPlacedCanopyOrdinals>>>;
  drawOrder?: { selected: Chunk[]; sorted: Chunk[]; ready: Set<Chunk> };
};
type TexturePlan = {
  wanted: Set<string>;
  queue: string[];
  foregroundRoad: string[];
  dynamic: string[];
  centerTerrainPage?: string;
};
type Face = { a: number; b: number; c: number; bounds: Bounds; groundBlend?: boolean };
type CollisionIndex = { buckets: Map<string, Face[]>; wide: Face[]; side: number };
type SharedGeometry = {
  key: string;
  vertices: WebGLBuffer;
  indices: WebGLBuffer;
  uv?: WebGLBuffer;
  normals?: WebGLBuffer;
  references: number;
  bytes: number;
  visibleFrame: number;
};
type Resident = {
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
export { streetHorizon } from "./street-priority";
const chunkSize = streetTerrainTileSize;
const overviewCellsPerSide = overviewTerrainTileSize / chunkSize;
const meshHorizon = (mesh: StreetChunk) =>
  mesh.vegetation ??
  mesh.drawDistance ??
  (mesh.kind === "skyline"
    ? skylineRadius
    : mesh.overview
      ? overviewTerrainRadius
      : mesh.id.startsWith("ocean:")
        ? oceanRadius
        : mesh.kind === "terrain"
          ? flightTerrainRadius
          : streetHorizon);
function visibilityPlacement(mesh: StreetChunk) {
  const link = mesh.placementLod;
  if (!link) return;
  return {
    key: `${link.map}:${link.ordinal}`,
    parentKey: link.parent?.join(":"),
    cloneOf: mesh.modelName && link.children === 1 ? clonedPrefabName(mesh.modelName) : undefined,
  };
}
const collisionSide = 8;
const groundTextureLimit = streetBudgets.groundTextures;
const closeMaterialLimit = streetBudgets.materialSide === 512 ? 8 : 0;
const dynamicTextureLimit = 24;
const terrainTintPrefix = terrainTexturePrefix + "tint:";
const propLayerRoles = ["diffuse", "diffuse", "material-mask", "material-mask", "color"] as const;
function propLayerTextures(layers: PropMaterialLayers) {
  const diffuse = layers.parallax ? authoredDiffusePrefix : terrainTexturePrefix + "diffuse:";
  const control = layers.parallax ? authoredControlPrefix : terrainTexturePrefix + "color:";
  const mask = materialMaskPrefix;
  const ids = layers.textures.map(
    (key, index) => (index < 2 ? diffuse : index === 4 ? control : mask) + key,
  );
  if (layers.dirt) ids.push(diffuse + layers.dirt);
  if (layers.parallax)
    ids.push(
      detailAtlasSlicePrefix + "7",
      detailAtlasSlicePrefix + "4",
      streetBlueNoiseId,
      ...layers.parallax.materials.map((key) => terrainTexturePrefix + "material-a:" + key),
    );
  return ids;
}
function staticLayerTextures(layers: StaticMaterialLayers) {
  const diffuse =
    layers.normals || layers.secondaryScale
      ? authoredDiffusePrefix
      : terrainTexturePrefix + "diffuse:";
  const [, , mask0, mask1] = layers.textures;
  return layers.textures.map(
    (key, index) =>
      (index < 2
        ? diffuse
        : index === 4 && key !== mask0 && key !== mask1
          ? terrainTexturePrefix + "layer-control:"
          : materialMaskChainPrefix) + key,
  );
}
function staticDetailSlice(
  detail: StaticLayerDetail | undefined,
  maskIndex: number | null | undefined,
  allowRemap: boolean,
) {
  if (!detail) return;
  const [, , , , slice, remap] = detail;
  if (remap && !allowRemap) return;
  return slice ?? (maskIndex == null ? undefined : (remap?.[maskIndex] ?? maskIndex));
}
const roomGlassRoles = [
  "diffuse",
  "room-glass",
  "material-mask",
  "material-mask",
  "material-mask",
] as const;
function roomGlassTextures(glass: NonNullable<StreetRoomMaterial["glass"]>) {
  return glass.textures.map(
    (key, index) => terrainTexturePrefix + roomGlassRoles[index] + ":" + key,
  );
}
const terrainTintLimit = 2;
const terrainNormalLimit = 8;
const largestTerrainWeight = 2048 * 2048;
const terrainWeightBudget = 2 * largestTerrainWeight + 1024 * 1024;
const terrainTextureBudget = 64 * 1024 * 1024;
const canopyTextureLimit = 40;
const compareKeys = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const comparePriority = (a: number, b: number) => Math.fround(a) - Math.fround(b);
function samePackedFoliage(
  before: StreetChunk,
  after: StreetChunk,
  worldOrigin: readonly [number, number, number],
) {
  if (
    !before.packedSlodCenter ||
    !after.packedSlodCenter ||
    !before.geometryKey ||
    before.geometryKey !== after.geometryKey ||
    before.vegetation !== after.vegetation ||
    before.origin.some((value, index) => value !== after.origin[index]) ||
    before.packedSlodCenter.some((value, index) => value !== after.packedSlodCenter![index])
  )
    return false;
  const a = before.instances,
    b = after.instances;
  if (
    !a?.tiles ||
    !b?.tiles ||
    a.poses.length !== b.poses.length ||
    a.tiles.length !== b.tiles.length
  )
    return false;
  for (let i = 0; i < a.tiles.length; i++) {
    const old = a.tiles[i],
      fresh = b.tiles[i];
    if (
      old.first !== fresh.first ||
      old.count !== fresh.count ||
      old.bounds.some((value, axis) => value !== fresh.bounds[axis])
    )
      return false;
  }
  // The installed buffer has already been rebased by locate().
  const [dx, dy, dz] = after.origin.map((value, axis) => value - worldOrigin[axis]);
  const { strideFloats } = streetAffineInstanceLayout;
  for (let at = 0; at < a.poses.length; at += strideFloats) {
    if (
      a.poses[at] !== Math.fround(b.poses[at] + dx) ||
      a.poses[at + 1] !== Math.fround(b.poses[at + 1] + dy) ||
      a.poses[at + 2] !== Math.fround(b.poses[at + 2] + dz)
    )
      return false;
    for (let component = 3; component < strideFloats; component++)
      if (a.poses[at + component] !== b.poses[at + component]) return false;
  }
  return true;
}
function textureOrder(scores: ReadonlyMap<string, number>, limit = Infinity, descending = false) {
  return [...scores]
    .sort(
      ([a, x], [b, y]) =>
        (descending ? comparePriority(y, x) : comparePriority(x, y)) || compareKeys(a, b),
    )
    .slice(0, limit)
    .map(([id]) => id);
}
export const streetWaterBackdropUnit = 18;
const matrixAttributes = [
  [2, 3, streetAffineInstanceLayout.positionOffsetBytes],
  ...streetAffineInstanceLayout.rowOffsetBytes.map((offset, row) => [3 + row, 3, offset]),
];
const matrixExtraAttributes = [
  ...matrixAttributes,
  [15, 4, streetAffineInstanceLayout.extrasOffsetBytes],
];
type StreetMaterialSpan = NonNullable<StreetChunk["appearance"]>["spans"][number];
type StaticSpanTexture = {
  key?: string;
  base?: StreetTextureHandle | null;
  refined?: StreetTextureHandle | null;
  bumpKey?: string;
  authoredBump?: StreetTextureHandle;
};
type ResolvedStaticSpans = {
  draw: ResolvedOpaqueDraw;
  lastSpan: number;
  sources: StaticSpanTexture[];
  generatedNormal?: StreetTextureHandle;
  lightingMaterials: boolean;
};
const staticObjectSpanBounds = (chunk: Chunk) =>
  (chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop") &&
  !chunk.mesh.interior &&
  !chunk.mesh.roller
    ? chunk.spanBounds
    : undefined;
const ordinaryObjectSpan = (span: StreetMaterialSpan) =>
  !span.overlay &&
  !span.cutout &&
  !span.ground &&
  !span.water &&
  !span.road &&
  !span.terrain &&
  !span.room;

function hiddenOpaqueSpans(chunk: Chunk, occludes: (bounds: Bounds) => boolean) {
  const bounds = staticObjectSpanBounds(chunk);
  const spans = chunk.mesh.appearance?.spans;
  if (!bounds || !spans) return;
  let mask: Uint8Array | undefined;
  for (let index = 0; index < spans.length; index++) {
    const bound = bounds[index];
    if (bound && ordinaryObjectSpan(spans[index]) && occludes(bound))
      (mask ??= new Uint8Array(spans.length))[index] = 1;
  }
  return mask;
}

const supportsNativeSimpleDecal = (span: StreetMaterialSpan) =>
  !span.decalLayers &&
  !span.decalTintMasks &&
  !span.decalTintMask &&
  (span.surfacePalette === undefined || span.surfacePalette === true) &&
  !span.surfacePaletteBackBlend &&
  !span.surfaceDecalBlend &&
  !span.propLayers &&
  !span.retroBlend;
const supportsNativeLayeredExteriorDecal = (mesh: StreetChunk, span: StreetMaterialSpan) =>
  (mesh.kind === "structure" || mesh.kind === "prop") &&
  !mesh.interior &&
  !span.ground &&
  Boolean(span.decalLayers) &&
  !span.decalTintMasks &&
  !span.decalTintMask &&
  !span.surfacePalette &&
  !span.surfacePaletteAlternate &&
  !span.surfacePaletteBackBlend &&
  !span.surfaceDecalBlend &&
  !span.propLayers;

const nativeMeshFoliage = (mesh: StreetChunk) =>
  mesh.kind === "foliage" &&
  !mesh.cropCanopy &&
  !mesh.packedSlodCenter &&
  !mesh.appearance?.spans.some((span) => span.texture?.startsWith(canopyAtlasPrefix));
const rigidAttributes = [
  [2, 3, streetRigidInstanceLayout.positionOffsetBytes],
  [3, 4, streetRigidInstanceLayout.rotationOffsetBytes],
  [4, 2, streetRigidInstanceLayout.scaleOffsetBytes],
];
const canopyShadowCaster = (mesh: StreetChunk) =>
  mesh.kind === "foliage" &&
  !mesh.packedSlodCenter &&
  Boolean(mesh.appearance?.spans[0]?.texture?.startsWith(nativeCanopyAtlasPrefix));
const shadowCaster = (mesh: StreetChunk) =>
  !mesh.interior &&
  (canopyShadowCaster(mesh) ||
    (!mesh.visualOnly &&
      !mesh.overview &&
      !mesh.id.endsWith(":lod") &&
      (mesh.kind === "terrain" ||
        mesh.kind === "structure" ||
        mesh.kind === "road" ||
        mesh.kind === "foliage" ||
        mesh.kind === "prop")));
const distantShadowCaster = (mesh: StreetChunk) =>
  !mesh.interior &&
  (canopyShadowCaster(mesh) ||
    ((mesh.kind === "structure" || mesh.kind === "skyline") &&
      mesh.bounds[5] - mesh.bounds[2] >= 7));

export class StreetWorld {
  shadowRevision = 0;
  private lightingMaterials = false;
  private shadowLightDirection?: StreetLighting["sunDirection"];
  private occlusionWaveStrength = 1;
  private get sectorTerrainDetail() {
    return this.webgpuPreview?.authoredTerrainDetail === true;
  }
  private shadowMaterials?: Map<string, number>;
  private flightTerrain = false;
  private distantCanopy = false;
  private readonly chunks = new Map<string, Chunk>();
  private staticSpanView?: VisibilityPlan;
  private staticSpanRuns = new WeakMap<Chunk, Map<number, ResolvedStaticSpans>>();
  private readonly navigation = new Map<string, Chunk>();
  private readonly cache = new Map<Chunk, Resident>();
  private readonly sharedGeometry = new Map<string, SharedGeometry>();
  private readonly canopyTransformMatches = new WeakMap<Chunk, WeakMap<Chunk, boolean>>();
  private readonly collision = new Map<Chunk, CollisionIndex>();
  private readonly textures = new Map<string, StreetTextureHandle | null>();
  private readonly nativeTextureRecipes = new WeakMap<StreetTextureHandle, NativeTextureRecipe>();
  private nativeReloadWanted: ReadonlySet<string> = new Set();
  private nativeReloadFocus = new Map<string, number>();
  private nativeEarlyReloadWanted: ReadonlySet<string> = new Set();
  private nativeMeshReloadWanted: ReadonlySet<string> = new Set();
  private nativeSkylineReloadWanted: ReadonlyMap<string, number> = new Map();
  private readonly nativeReloads = new Map<number, NativeTextureReload>();
  private readonly nativeLodHandoffInputs = new Map<StreetTextureHandle, number>();
  private readonly nativeReloadAfter = new WeakMap<StreetTextureHandle, number>();
  private readonly visibleReloadOrder = new WeakMap<StreetTextureHandle, number>();
  private nativeReloadSerial = 0;
  private nativeReloadNextBatch = 0;
  private visibleReloadNext = false;
  private visibleReloadSequence = 0;
  private readonly closeTextures = new Map<string, StreetTextureHandle | null>();
  private readonly canopyTextures = new Map<string, StreetTextureHandle | null>();
  private readonly canopyPending = new Set<string>();
  private canopyWanted = new Set<string>();
  private closeWanted = new Set<string>();
  private closeGroundWanted = new Set<string>();
  private closeForegroundWanted = new Set<string>();
  private readonly closeRequested = new Set<string>();
  private readonly detailNormals = new Map<StreetTextureHandle, StreetTextureHandle>();
  private readonly sectorReliefs = new Map<
    StreetTextureHandle,
    { image: StreetSectorReliefImage; packed: StreetTextureHandle; atlasIds: string[] }
  >();
  private readonly alphaTextures = new WeakSet<StreetTextureHandle>();
  private readonly compressedRoadHeights = new WeakSet<StreetTextureHandle>();
  private readonly roadColorLuminance = new WeakMap<StreetTextureHandle, number>();
  private readonly pending = new Set<string>();
  private readonly foregroundRoadPending = new Set<string>();
  private readonly groundTextures = new Map<string, StreetTextureHandle | null>();
  private readonly groundPending = new Set<string>();
  private readonly terrainTextures = new Map<string, StreetTextureHandle>();
  private readonly nativeStaticTextureOwners = new WeakMap<StreetTextureHandle, Set<string>>();
  private readonly materialMaskSlices = new Map<string, number | null>();
  private readonly terrainTextureSizes = new Map<string, number>();
  private terrainTextureBytes = 0;
  private readonly terrainPending = new Set<string>();
  private foregroundTerrainTextures: readonly string[] = [];
  private readonly terrainMissing = new Set<string>();
  private readonly terrainWeightSizes = new Map<string, number>();
  private terrainWanted = new Set<string>();
  private layeredMaterialWanted = new Set<string>();
  private groundPlan?: TexturePlan;
  private materialPlan?: TexturePlan;
  private centerTerrainPending?: string;
  private terrainPageSchedulingActive = false;
  private lastTerrainPageOrder?: readonly string[];
  private materialPlanCamera?: StreetStreamView;
  private terrainPageOrderCamera?: StreetStreamView;
  private terrainPageSubmissionWaits?: Map<string, () => void>;
  private streamingDebug?: {
    tint: boolean;
    camera?: StreetStreamView;
    items: StreamingDebugItem[];
  };
  private retireUnreferencedTextures = false;
  private textureView?: {
    centerCutout?: StreetDrawSpan;
    deferredEdgeSamples?: true;
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    aspect: number;
    pixelHeight: number | undefined;
    fov: number;
    time: number;
    readyParents: Set<Chunk>;
    cameraOcclusion?: Set<Chunk>;
  };
  private textureSelectionDirty = false;
  private readonly anisotropy: EXT_texture_filter_anisotropic | null;
  private readonly groundAnisotropy: number;
  private wrappingTerrainMask?: WebGLSampler;
  private terrainDetailSupported?: boolean;
  private readonly gpuMaterialFormats: Record<StreetBlockTexture["format"], number | undefined>;
  private readonly roomGlassCompression?: number;
  private readonly materialCompression: number;
  private readonly roadColorCompression: number;
  private readonly gpuRoadColorFormats: Record<StreetBlockTexture["format"], number | undefined>;
  private waterBackdropSupported?: boolean;
  private waterBackdrop?: { texture: WebGLTexture; width: number; height: number };
  private waveTexture?: WebGLTexture;
  private waterOptics?: {
    source: StreetWaterOptics;
    scattering?: WebGLTexture;
    extinction?: WebGLTexture;
  };
  private waterTileRegion?: StreetWorld["waterOptics"];
  private waterMaterials?: {
    source: StreetWaterMaterials;
    bump?: WebGLTexture;
    foam?: WebGLTexture;
  };
  private waterQuery?: { key: string; query: WebGLQuery };
  private waterVisibility?: { key: string; visible: boolean };
  private readonly waterReflection?: StreetWaterReflection;
  private readonly sceneDepth?: StreetSceneDepth;
  private readonly contactShadows?: StreetContactShadows;
  private readonly roomTexturesSupported: boolean;
  private frameSnapshot?: StreetFrameSnapshot;
  private waterFrame?: { depth: WebGLTexture; draw: () => boolean };
  private reflectionMaterials = 0;
  private canopySampleCoverage?: boolean;
  private meshBytes = 0;
  private frame = 0;
  private region = "";
  private readonly garageDeparture = new StreetGarageDeparture();
  private navigationRegion = "";
  private vegetationRegion = "";
  private canopyView?: StreetStreamView;
  private showNavigation = false;
  private streamCamera?: StreetStreamView;
  private streamDepthCamera?: StreetStreamView;
  private streamShadowAxes?: number[][][];
  private solidStreamPlan?: {
    draws: readonly StreetSolidDepthDraw[];
    owners: ReadonlySet<string>;
    width: number;
    height: number;
  };
  private materialMipTargets = new Map<string, number>();
  private readonly materialMipAttempts = new WeakMap<StreetTextureHandle, number>();
  private readonly materialMipUpgrades = new Map<string, number>();
  private textureProjections?: {
    camera: StreetStreamView;
    project: ReturnType<typeof streetScreenProjector>;
    surfaces: WeakMap<Chunk, CenterSurfaceHit | null>[];
  };

  private readonly focusTriangleRanges = new WeakMap<
    Chunk,
    (StreetFocusTriangleRange | undefined)[]
  >();
  private readonly edgeFocusHits: (CenterSurfaceHit | undefined)[] = [];
  private edgeFocusCursor = 0;
  private focusView?: StreetStreamView;
  private focusCutoutProof?: {
    plan: VisibilityPlan;
    camera: StreetStreamView;
    materials: number;
    stable: boolean;
    hits: readonly (CenterSurfaceHit | undefined)[];
  };
  private visibilityPlan?: VisibilityPlan;
  private visibilityPass = 0;
  private opaqueOcclusion?: {
    plan: VisibilityPlan;
    camera: StreetStreamView;
    materials: number;
    width: number;
    height: number;
    hidden: Set<Chunk>;
    hiddenSpans?: ReadonlyMap<Chunk, Uint8Array>;
    solidProof?: {
      draws: readonly StreetSolidDepthDraw[];
      owners: ReadonlySet<string>;
      occludes: (bounds: Bounds) => boolean;
    };
    garageSupport?: readonly StreetSolidDepthDraw[];
    garageCovered?: boolean;
  };
  private solidOcclusionFrame?: {
    camera: StreetStreamView;
    width: number;
    height: number;
  };
  private garageDepthProof?: {
    camera: StreetStreamView;
    width: number;
    height: number;
    tiles: StreetDepthTiles;
    draws: readonly StreetSolidDepthDraw[];
    covered: boolean;
    occludes: (bounds: Bounds) => boolean;
    spanOccludes?: (bounds: Bounds) => boolean;
    hiddenByChunk: WeakMap<Chunk, boolean>;
    hiddenBySpan: WeakMap<Chunk, Uint8Array | null>;
    nearShadows?: {
      receiverRevision: number;
      proof: ReturnType<StreetWorld["makeGarageShadowProof"]>;
    };
  };
  private garageShadowFallback = false;
  private garageReceiverWorker?: Worker;
  private garageReceiverRevision = 0;
  private garageReceiverBusy = false;
  private garageReceiverUnavailable = false;
  private readonly garageDecalGroups = new WeakMap<Chunk, Map<number, Bounds[]>>();
  private garageMotionProof?: NonNullable<ReturnType<typeof prepareGarageMotionOcclusion>> & {
    hiddenByChunk: WeakMap<Chunk, boolean>;
  };
  private garageMotionHiddenChunks = 0;
  private readonly foliageTileCoverage = new WeakMap<
    (bounds: Bounds) => boolean,
    (bounds: Bounds) => boolean
  >();
  private interiorCamera = new Map<string, InteriorCamera>();
  private interiorComplete = false;
  private readonly rollers = new Map<string, Chunk>();
  private readonly openRollers = new Set<string>();
  private readonly rollerMotion = new Map<
    string,
    {
      closed: Float32Array;
      fraction: number;
      from: number;
      to: number;
      started: number;
      duration: number;
    }
  >();
  private readonly openRollerBounds = new WeakMap<Float32Array, Bounds | null>();
  private attachedLodFamilies?: ReturnType<StreetWorld["buildAttachedLodFamilies"]>;
  private occlusionReview?: StreetOcclusionReview;
  private occlusionRevision = 0;
  private occlusionLighting?: StreetLighting;
  private visibilityCells?: Map<string, VisibilityCell>;
  private readonly visibilityFallback = new Set<Chunk>();
  private visibilityOrder?: {
    chunks: Chunk[];
    masks: Map<VisibilityCell, number[]>;
    fallback: Uint32Array;
    candidates: Uint32Array;
    selected: Chunk[];
  };
  private pendingBoxes = new Map<string, Pick<StreetPendingBox, "kind" | "bounds" | "archive">>();
  private readingGeometry?: string;
  private readingGeometryArchives = new Set<number>();
  private readingTerrain: StreetPendingBox[] = [];
  private terrainReadFailures = new Set<string>();
  private terrainPlan: StreetPendingBox[] = [];
  private readonly terrainThumbnails = new StreetTerrainThumbnails();
  private legacyTerrainDraws?: Set<StreetChunk>;
  private meshDebugEnabled = false;
  private meshDebugFrame?: { plan: VisibilityPlan; occluded?: ReadonlySet<Chunk> };
  private collectingLegacyTerrainDraws = false;
  private boxBuffers?: { vao: WebGLVertexArrayObject; vertices: WebGLBuffer };
  private scheduleTerrainPages = false;

  stopPipelineTiming() {
    this.terrainPageSubmissionWaits = undefined;
    this.webgpuPreview?.stopPipelineTiming();
  }

  setTerrainScheduler(enabled: boolean) {
    if (enabled === this.scheduleTerrainPages) return;
    this.scheduleTerrainPages = enabled;
    if (!enabled) {
      this.terrainPageSchedulingActive = false;
      this.terrainPageOrderCamera = undefined;
      this.lastTerrainPageOrder = undefined;
      this.reportTerrainPageOrder?.([]);
    }
  }

  loading = true;
  error = "";

  constructor(
    private readonly gl: WebGL2RenderingContext | null,
    readonly origin: readonly [number, number, number],
    private request: (point: readonly [number, number], known: string[]) => void,
    private requestTexture: SendStreetTextureRequest,
    private requestNavigation?: (point: readonly [number, number], known: string[]) => void,
    private readonly karstWalk = false,
    private requestVegetation?: (
      point: readonly [number, number],
      known: string[],
      lookOnly?: true,
    ) => void,
    private reportView?: (view: StreetStreamView) => void,
    private readonly oceanWaves?: StreetOceanWaves,
    private readonly webgpuPreview?: StreetWebgpuPreview,
    private reportDepth?: (
      depth?: { camera: StreetStreamView; tiles: StreetDepthTiles },
      stockOnly?: true,
    ) => void,
    private readonly requestFrame?: () => void,
    private readonly reportTerrainPageOrder?: (pages: readonly string[]) => void,
  ) {
    webgpuPreview?.setTextureReloadRecipe((handle) => {
      const recipe = this.nativeTextureRecipes.get(handle);
      return recipe?.kind === "color" && !recipe.ground ? recipe : undefined;
    });
    webgpuPreview?.setGeometryEvictionListener((owner) => this.invalidateOcclusionSupport(owner));
    if (gl) {
      this.waterReflection = new StreetWaterReflection(gl);
      this.sceneDepth = new StreetSceneDepth(gl);
      this.contactShadows = new StreetContactShadows(gl);
    }
    const srgbS3tc = gl?.getExtension("WEBGL_compressed_texture_s3tc_srgb");
    this.roomTexturesSupported = Boolean(
      webgpuPreview ||
      (gl && srgbS3tc && gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > streetRoomCubeUnit),
    );
    this.anisotropy = gl?.getExtension("EXT_texture_filter_anisotropic") ?? null;
    this.groundAnisotropy =
      gl && this.anisotropy
        ? Math.min(8, gl.getParameter(this.anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT))
        : 1;
    const bptc = gl?.getExtension("EXT_texture_compression_bptc");
    this.roomGlassCompression = bptc?.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT;
    this.gpuMaterialFormats = {
      bc1: gl?.getExtension("WEBGL_compressed_texture_s3tc")?.COMPRESSED_RGBA_S3TC_DXT1_EXT,
      bc7: bptc?.COMPRESSED_RGBA_BPTC_UNORM_EXT,
    };
    this.materialCompression =
      (this.gpuMaterialFormats.bc1 ? compressedMaterialFormats.bc1 : 0) |
      (this.gpuMaterialFormats.bc7 ? compressedMaterialFormats.bc7 : 0);
    this.gpuRoadColorFormats = {
      bc1: srgbS3tc?.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT,
      bc7: this.roomGlassCompression,
    };
    this.roadColorCompression =
      (this.gpuRoadColorFormats.bc1 ? compressedRoadColorFormats.bc1 : 0) |
      (this.gpuRoadColorFormats.bc7 ? compressedRoadColorFormats.bc7 : 0);
  }

  update(x: number, y: number, refresh = false, camera?: StreetStreamView, moving = false) {
    const point = [this.origin[0] + x, this.origin[1] + y] as const;
    const navKey = point.map((value) => Math.floor(value / chunkSize)).join(",");
    if (this.showNavigation && (refresh || navKey !== this.navigationRegion)) {
      this.navigationRegion = navKey;
      this.requestNavigation?.(point, refresh ? [] : [...this.navigation.keys()]);
    }
    const priorCanopy = this.distantCanopy;
    if (camera) {
      const altitude = camera.eye[2] + this.origin[2];
      this.flightTerrain = altitude >= flightTerrainAltitude - (this.flightTerrain ? 8 : 0);
      this.distantCanopy = true;
    }
    const key =
      point.map((value) => Math.floor(value / streetRegionSize)).join(",") +
      (this.flightTerrain ? ":flight" : "");
    const vegetationCell = point.map((value) => Math.floor(value / vegetationUpdateSize));
    const vegetationKey = vegetationCell.join(",") + (this.distantCanopy ? ":extended" : "");
    const vegetationCellChanged = Boolean(
      this.requestVegetation && vegetationKey !== this.vegetationRegion,
    );
    const depth = this.streamDepthCamera;
    const depthInvalidated = Boolean(
      depth &&
      (refresh ||
        moving ||
        (camera &&
          (depth.eye.some((value, axis) => value !== camera.eye[axis]) ||
            depth.yaw !== camera.yaw ||
            depth.pitch !== camera.pitch ||
            depth.fov !== camera.fov ||
            depth.aspect !== camera.aspect ||
            depth.farPlane !== camera.farPlane ||
            depth.pixelHeight !== camera.pixelHeight))),
    );
    if (depthInvalidated) this.invalidateStreamingDepth();
    if (refresh || key !== this.region) this.garageDeparture.reset();
    const garageDeparted =
      camera &&
      this.webgpuPreview &&
      rendererReview.garageStreamingHandoff &&
      this.garageDeparture.update(camera, this.origin);
    if (garageDeparted) this.textureSelectionDirty = true;
    const previous = this.streamCamera;
    const garageBoundaryChanged =
      camera &&
      previous &&
      this.webgpuPreview &&
      rendererReview.garageStreaming &&
      !this.garageDeparture.departed &&
      garageStreamingViewBoundaryChanged(previous, camera, this.origin);
    const canopyView = this.canopyView;
    const canopyViewChanged = Boolean(
      camera &&
      canopyView &&
      this.distantCanopy &&
      (Math.abs((camera.farPlane ?? 0) - (canopyView.farPlane ?? 0)) >= 8 ||
        streetViewChanged(camera, canopyView) ||
        Math.abs(camera.eye[2] - canopyView.eye[2]) >= 8),
    );
    if (
      camera &&
      (!previous ||
        refresh ||
        depthInvalidated ||
        garageBoundaryChanged ||
        garageDeparted ||
        key !== this.region ||
        priorCanopy !== this.distantCanopy ||
        canopyViewChanged ||
        vegetationCellChanged ||
        camera.aspect !== previous.aspect ||
        camera.pixelHeight !== previous.pixelHeight ||
        camera.fov !== previous.fov ||
        Math.abs(camera.yaw - previous.yaw) + Math.abs(camera.pitch - previous.pitch) > 0.18 ||
        streetDistance([...previous.eye, ...previous.eye], camera.eye) > 64)
    ) {
      this.streamCamera = camera;
      const eye = camera.eye.map((value, i) => value + this.origin[i]) as [number, number, number];
      this.reportView?.({
        ...camera,
        eye,
        flightTerrain: this.flightTerrain,
        distantCanopy: this.distantCanopy,
      });
    } else if (refresh && previous) {
      const eye = previous.eye.map((value, i) => value + this.origin[i]) as [
        number,
        number,
        number,
      ];
      this.reportView?.({
        ...previous,
        eye,
        flightTerrain: this.flightTerrain,
        distantCanopy: this.distantCanopy,
      });
    }
    if (refresh || key !== this.region) {
      this.region = key;
      this.loading = true;
      this.error = "";
      this.terrainPlan = [];
      this.readingTerrain = [];
      this.terrainReadFailures.clear();
      this.request(
        point,
        refresh
          ? []
          : [...this.chunks]
              .filter(
                ([, { mesh }]) =>
                  !mesh.foregroundPreview && !mesh.interior && mesh.vegetation === undefined,
              )
              .map(([id]) => id),
      );
    }
    const lookOnly = !refresh && vegetationKey === this.vegetationRegion && canopyViewChanged;
    // A turn changes the distant canopy selection, while the nearby
    // placements still belong to the same cell. Keep the current selection
    // through the turn and start one replacement once the camera settles.
    if (
      this.requestVegetation &&
      (refresh || vegetationCellChanged || (canopyViewChanged && (!lookOnly || !moving)))
    ) {
      this.vegetationRegion = vegetationKey;
      this.canopyView = this.distantCanopy ? (camera ?? previous) : undefined;
      const [left, bottom] = vegetationCell.map((value) => (value + 0.5) * vegetationUpdateSize);
      this.requestVegetation(
        [left, bottom],
        refresh
          ? []
          : [...this.chunks]
              .filter(([, chunk]) => chunk.mesh.vegetation !== undefined)
              .map(([id]) => id),
        lookOnly ? true : undefined,
      );
    }
  }

  installTerrainPlan(tiles: StreetPendingBox[]) {
    this.terrainPlan = tiles;
  }

  setCullingDebug(terrain: boolean, meshes: boolean) {
    this.webgpuPreview?.setTerrainDebug(terrain);
    this.legacyTerrainDraws = terrain && !this.webgpuPreview ? new Set() : undefined;
    this.terrainThumbnails.setEnabled(terrain);
    this.webgpuPreview?.setMeshDebug(meshes);
    this.meshDebugEnabled = meshes;
    if (!meshes) this.meshDebugFrame = undefined;
  }

  meshDebugView(closeup: boolean, zoom?: number) {
    const frame = this.meshDebugFrame;
    if (!frame) return;
    const { plan, occluded } = frame;
    const { near, far } = streetCameraClipDepths(plan.camera);
    const intersects = streetFrustum(plan.camera, 1, far, near);
    const submitted = this.webgpuPreview?.submittedMeshes;
    const [x, y, z] = this.origin;
    const camera = {
      ...plan.camera,
      flightTerrain: plan.flightTerrain,
      eye: [plan.camera.eye[0] + x, plan.camera.eye[1] + y, plan.camera.eye[2] + z] as const,
    };
    const [east, north] = plan.camera.eye;
    const range = streetMeshDebugRange(camera, closeup, zoom);
    const meshes = [];
    let bottom = plan.camera.eye[2],
      top = bottom;
    for (const [mesh, draws] of submitted ?? []) {
      if (mesh.kind === "terrain" || mesh.kind === "collision" || mesh.kind === "water") continue;
      const chunk = this.chunks.get(mesh.id);
      if (chunk?.mesh !== mesh || occluded?.has(chunk) || !intersects(chunk.bounds, Infinity))
        continue;
      const [left, south, low, right, upper, high] = chunk.bounds;
      if (
        left > east + range ||
        right < east - range ||
        south > north + range ||
        upper < north - range
      )
        continue;
      bottom = Math.min(bottom, low);
      top = Math.max(top, high);
      meshes.push({ mesh, draws });
    }
    return {
      camera,
      meshes,
      localEye: plan.camera.eye,
      depth: [bottom - 1, top + 1] as const,
      range,
      occlusion: occluded !== undefined,
      native: this.usesNativeRenderer,
    };
  }

  paintMeshMap(
    canvas: HTMLCanvasElement,
    view: NonNullable<ReturnType<StreetWorld["meshDebugView"]>>,
  ) {
    this.webgpuPreview?.paintMeshMap(canvas, view.localEye, view.range, view.depth, view.meshes);
  }

  terrainDebugView() {
    const plan = this.visibilityPlan;
    if (!plan) return;
    const camera = { ...plan.camera, flightTerrain: plan.flightTerrain };
    const [x, y, z] = this.origin;
    const debugCamera = {
      ...camera,
      eye: [camera.eye[0] + x, camera.eye[1] + y, camera.eye[2] + z] as const,
    };
    const visibleTerrain = new Set(plan.visible.filter((chunk) => chunk.mesh.kind === "terrain"));
    const rendered = this.webgpuPreview?.submittedTerrain ?? this.legacyTerrainDraws;
    const intersects = streetTerrainFrustum(debugCamera);
    this.terrainThumbnails.begin();
    const tiles = [...this.chunks.values()]
      .filter((chunk) => chunk.mesh.kind === "terrain")
      .sort((a, b) => streetDistance(a.bounds, camera.eye) - streetDistance(b.bounds, camera.eye))
      .map((chunk) => {
        const { mesh } = chunk,
          [left, bottom, low, right, top, high] = chunk.bounds;
        return {
          id: mesh.id,
          bounds: [left + x, bottom + y, low + z, right + x, top + y, high + z] as Bounds,
          visible: visibleTerrain.has(chunk),
          resident: true,
          rendered: rendered?.has(mesh) ?? false,
          overview: Boolean(mesh.overview),
          detail: Boolean(mesh.replaces || mesh.indexedTerrain),
          image: this.terrainThumbnails.preview(
            mesh,
            chunk.bounds,
            this.origin,
            this.groundTextures,
          ),
        };
      });
    return {
      camera: debugCamera,
      pendingImagery: this.terrainThumbnails.pending,
      tiles: [
        ...this.terrainPlan.flatMap(({ id, bounds }) =>
          this.chunks.has(id)
            ? []
            : [
                {
                  id,
                  bounds,
                  visible: intersects(bounds),
                  resident: false,
                  rendered: false,
                  detail: id.endsWith(":detail"),
                },
              ],
        ),
        ...tiles,
      ],
    };
  }

  setTerrainStreamingDebug(enabled: boolean, tint: boolean) {
    this.streamingDebug = enabled ? { tint, items: [] } : undefined;
    if (!enabled) {
      this.readingGeometry = undefined;
      this.readingGeometryArchives.clear();
      this.readingTerrain = [];
      this.terrainReadFailures.clear();
    }
    if (enabled) this.textureSelectionDirty = true;
    if (!tint) this.webgpuPreview?.setStreamingTints();
  }

  terrainStreamingDebugView() {
    const debug = this.streamingDebug;
    const camera = debug?.camera ?? this.streamCamera;
    if (!debug || !camera) return;
    const inView = streetFrustum(camera);
    const geometry: TerrainStreamingPage[] = [];
    let rank = 0;
    for (const [id, { kind, bounds, archive }] of this.pendingBoxes) {
      rank++;
      if (inView(bounds))
        geometry.push({
          bounds,
          rank,
          kind: kind ?? "mesh",
          status:
            archive !== undefined && this.readingGeometryArchives.has(archive)
              ? "Reading archive"
              : id === this.readingGeometry
                ? "Decoding geometry"
                : "Queued",
          geometry: true,
        });
    }
    if (this.loading || this.readingTerrain.length) {
      const reading = new Set(this.readingTerrain.map(({ id }) => id));
      const tiles = new Map(this.terrainPlan.map((tile) => [tile.id, tile]));
      for (const tile of this.readingTerrain) tiles.set(tile.id, tile);
      const [x, y, z] = this.origin;
      const terrainInView = streetTerrainFrustum({ ...camera, flightTerrain: this.flightTerrain });
      const focus = streetFocusPriority(camera);
      const pending = [...tiles.values()].flatMap(({ id, bounds: [x0, y0, z0, x1, y1, z1] }) => {
        const bounds: Bounds = [x0 - x, y0 - y, z0 - z, x1 - x, y1 - y, z1 - z];
        return this.chunks.has(id) || !terrainInView(bounds)
          ? []
          : [{ id, bounds, score: focus(bounds) }];
      });
      pending.sort((a, b) => comparePriority(a.score, b.score) || compareKeys(a.id, b.id));
      for (const [index, { id, bounds }] of pending.entries()) {
        const detail = id.endsWith(":detail");
        let status: TerrainStreamingPage["status"] = "Queued";
        if (reading.has(id)) status = "Loading terrain";
        else if (this.terrainReadFailures.has(id))
          status =
            detail && this.chunks.has(id.slice(0, -":detail".length))
              ? "Fallback"
              : "Source unavailable";
        geometry.push({
          bounds,
          rank: index + 1,
          kind: detail ? "Terrain detail" : "Terrain mesh",
          status,
          geometry: true,
          terrainGeometry: true,
        });
      }
    }
    return {
      camera,
      pages: [
        ...debug.items
          .slice(0, streetTerrainStreamingViewportPages)
          .map((item, index) => this.streamingDebugRow(item, index + 1)),
        ...geometry,
      ],
    };
  }

  private streamingDebugRow(item: StreamingDebugItem, rank: number): TerrainStreamingPage {
    const { bounds, chunk, span: selected, anchor } = item;
    const { mesh } = chunk;
    type TextureStatus = NonNullable<TerrainStreamingPage["textureStatus"]>;
    let status: TextureStatus = "Resident";
    let unsupportedEffect: number | undefined;
    let pageRank: number | undefined;
    const states: TextureStatus[] = [
      "Resident",
      "Not queued",
      "Awaiting upload",
      "Needs reload",
      "Queued",
      "Loading",
      "Reloading",
      "Baking",
      "Source unavailable",
      "Fallback",
    ];
    function track(next: TextureStatus) {
      if (states.indexOf(next) > states.indexOf(status)) status = next;
    }
    const check = (id: string, groundDemand = false) => {
      const page = id.startsWith(dynamicTerrainPrefix);
      const ground = groundDemand && !page;
      if (page) {
        const index = this.materialPlan?.dynamic.indexOf(id) ?? -1;
        if (index >= 0) pageRank = Math.min(pageRank ?? Infinity, index + 1);
      }
      const layer =
        id.startsWith(terrainTexturePrefix) ||
        id.startsWith(streetInteriorCubePrefix) ||
        id.startsWith(detailAtlasSlicePrefix) ||
        id.startsWith(streetWaterHeightCoveragePrefix);
      const canopy = id.startsWith(canopyAtlasPrefix);
      const handle = layer
        ? this.terrainTextures.get(id)
        : canopy
          ? this.canopyTextures.get(id)
          : ground
            ? this.groundTextures.get(id)
            : (this.closeTextures.get(id) ?? this.textures.get(id));
      if (handle) {
        const preview = this.webgpuPreview;
        if (this.usesNativeRenderer && preview && !preview.hasResidentTexture(handle)) {
          if (preview.hasTextureInput(handle)) track("Awaiting upload");
          else if (!this.nativeTextureRecipes.has(handle)) track("Source unavailable");
          else {
            let reloading = false;
            for (const request of this.nativeReloads.values())
              if (
                request.handle === handle &&
                !request.shadowMask &&
                !request.skyline &&
                !request.canopyShadow &&
                !request.canopyDetail
              ) {
                reloading = true;
                break;
              }
            track(reloading ? "Reloading" : "Needs reload");
          }
        }
        return;
      }
      const pending = layer
        ? this.terrainPending
        : canopy
          ? this.canopyPending
          : ground
            ? this.groundPending
            : this.pending;
      if (pending.has(id)) track(page ? "Baking" : "Loading");
      else if (handle === null || this.terrainMissing.has(id)) track("Fallback");
      else {
        const wanted = layer
          ? this.terrainWanted
          : canopy
            ? this.canopyWanted
            : ground
              ? this.groundPlan?.wanted
              : this.materialPlan?.wanted;
        track(wanted?.has(id) ? "Queued" : "Not queued");
      }
    };
    for (const span of selected ? [selected] : (mesh.appearance?.spans ?? [])) {
      if (span.overlay && !selected) continue;
      unsupportedEffect ??= span.unsupportedEffect;
      if (span.overlay) {
        if (span.texture) check(span.texture);
        for (const id of span.decalLayers ?? []) if (id) check(id);
        for (const id of span.decalTintMasks ?? []) check(id);
        if (span.decalTintMask) check(span.decalTintMask);
        if (span.surfaceDecalBlend) {
          check(span.surfaceDecalBlend.control);
          check(span.surfaceDecalBlend.dirt);
        }
      } else if (span.terrain) {
        const { sectorPage, sectorBlendPage, textures } = span.terrain;
        if (
          sectorPage &&
          this.sectorTerrainDetail &&
          this.usesNativeRenderer &&
          span.textureBounds
        ) {
          check(sectorPage);
          const color = this.textures.get(sectorPage);
          const normal = color && this.detailNormals.get(color);
          const preview = this.webgpuPreview;
          if (color && preview?.hasResidentTexture(color)) {
            if (!normal) track("Fallback");
            else if (preview.hasResidentTexture(normal)) continue;
            else track(preview.hasTextureInput(normal) ? "Awaiting upload" : "Source unavailable");
          }
        }
        if (sectorBlendPage) check(sectorBlendPage);
        for (const id of textures) check(id);
      } else if (span.road) {
        for (const id of span.road.textures) check(id);
        if (span.road.height && !span.road.height.optional)
          for (const id of span.road.height.textures) if (id) check(id);
      } else if (span.staticLayers) {
        for (const id of staticLayerTextures(span.staticLayers)) check(id);
      } else if (span.propLayers) {
        for (const id of propLayerTextures(span.propLayers)) check(id);
      } else if (span.room) {
        check(streetInteriorCubePrefix + span.room.colorCube);
        check(terrainTexturePrefix + "diffuse:" + span.room.projected);
        if (span.room.glass) for (const id of roomGlassTextures(span.room.glass)) check(id);
      } else if (span.texture) check(span.texture, span.ground ?? mesh.kind === "terrain");
      else if (span.bump && this.lightingMaterials) check(span.bump);
      else if (span.fallback || mesh.kind === "prop") track("Fallback");
    }
    if (rendererReview.waterHeightCoverage && mesh.inlandWater?.uv)
      for (const part of mesh.inlandWater.parts) {
        if (selected && part.first !== selected.first) continue;
        const id = waterHeightCoverageKey(part);
        if (id) check(id);
      }
    const kind = selected?.overlay ? "decal" : selected?.water ? "water" : mesh.kind;
    if (unsupportedEffect !== undefined)
      return {
        bounds,
        rank,
        pageRank,
        kind,
        status: "Unsupported material",
        anchor,
        materialIssue: vehiclePropPaintEffects.has(unsupportedEffect)
          ? "Paint data unavailable"
          : undefined,
        textureStatus: status,
      };
    return { bounds, rank, pageRank, kind, status, anchor };
  }

  installPending(boxes: StreetPendingBox[]) {
    if (!this.loading) return false;
    const next = new Map<string, Pick<StreetPendingBox, "kind" | "bounds" | "archive">>();
    const [x, y, z] = this.origin;
    for (const {
      id,
      kind,
      archive,
      bounds: [x0, y0, z0, x1, y1, z1],
    } of boxes)
      if (!this.chunks.has(id))
        next.set(id, { kind, archive, bounds: [x0 - x, y0 - y, z0 - z, x1 - x, y1 - y, z1 - z] });
    const inView = this.streamCamera && streetFrustum(this.streamCamera);
    const order = this.streamingDebug ? [...this.pendingBoxes.keys()] : undefined;
    const changed =
      [...this.pendingBoxes].some(
        ([id, { bounds }]) => !next.has(id) && (!inView || inView(bounds)),
      ) ||
      [...next].some(
        ([id, { bounds }]) =>
          (!inView || inView(bounds)) &&
          bounds.some((value, i) => value !== this.pendingBoxes.get(id)?.bounds[i]),
      ) ||
      Boolean(
        order &&
        [...next].some(
          ([id, { bounds, archive }], index) =>
            (order[index] !== id || this.pendingBoxes.get(id)?.archive !== archive) &&
            (!inView || inView(bounds)),
        ),
      );
    this.pendingBoxes = next;
    if (!next.size) {
      this.readingGeometry = undefined;
      this.readingGeometryArchives.clear();
    }
    return changed;
  }

  installGeometryRead(
    id: string | undefined,
    archives: number[],
    terrain: StreetPendingBox[] = [],
    terrainFailures: string[] = [],
  ) {
    if (
      !this.streamingDebug ||
      (id === this.readingGeometry &&
        archives.length === this.readingGeometryArchives.size &&
        archives.every((archive) => this.readingGeometryArchives.has(archive)) &&
        terrain.length === this.readingTerrain.length &&
        terrain.every((tile, index) => tile.id === this.readingTerrain[index].id) &&
        terrainFailures.length === this.terrainReadFailures.size &&
        terrainFailures.every((id) => this.terrainReadFailures.has(id)))
    )
      return false;
    this.readingGeometry = id;
    this.readingGeometryArchives = new Set(archives);
    this.readingTerrain = terrain;
    this.terrainReadFailures = new Set(terrainFailures);
    return true;
  }

  hasOverviewGround(x: number, y: number) {
    const worldX = this.origin[0] + x,
      worldY = this.origin[1] + y;
    const base = `${Math.floor(worldX / chunkSize)},${Math.floor(worldY / chunkSize)}`;
    if (this.chunks.has(base) || this.chunks.has(`${base}:detail`)) return false;
    const tile = `overview:${Math.floor(worldX / overviewTerrainTileSize)},${Math.floor(worldY / overviewTerrainTileSize)}`;
    return this.chunks.has(tile);
  }

  paintMinimap(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    x: number,
    y: number,
    span: number,
  ) {
    const { width, height } = ctx.canvas;
    const left = x - span / 2,
      top = y + span / 2;
    ctx.fillStyle = "#161f2b";
    ctx.fillRect(0, 0, width, height);
    const colors = {
      terrain: "#3a4943",
      water: "#234d61",
      road: "#969080",
      structure: "#6d6776",
    } as const;
    const boxes: Record<keyof typeof colors, Bounds[]> = {
      terrain: [],
      water: [],
      road: [],
      structure: [],
    };
    for (const { mesh, bounds } of this.chunks.values()) {
      const { kind } = mesh;
      if (
        (kind !== "terrain" && kind !== "water" && kind !== "road" && kind !== "structure") ||
        mesh.replaces ||
        mesh.visualOnly
      )
        continue;
      const [x0, y0, , x1, y1] = bounds;
      if (x0 > left + span || x1 < left || y0 > top || y1 < top - span) continue;
      if (kind !== "terrain" && Math.min(x1 - x0, y1 - y0) > span / 2) continue;
      boxes[kind].push(bounds);
    }
    for (const kind of ["terrain", "water", "road", "structure"] as const) {
      ctx.fillStyle = colors[kind];
      for (const [x0, y0, , x1, y1] of boxes[kind]) {
        ctx.fillRect(
          ((x0 - left) * width) / span,
          ((top - y1) * height) / span,
          ((x1 - x0) * width) / span,
          ((y1 - y0) * height) / span,
        );
      }
    }
  }

  private addVisibilityCell(chunk: Chunk) {
    const { mesh, bounds } = chunk,
      [left, bottom, , right, top] = bounds;
    this.visibilityOrder = undefined;
    if (mesh.kind === "collision") return;
    if (right - left > 192 || top - bottom > 192) {
      this.visibilityFallback.add(chunk);
      return;
    }
    const key = `${Math.floor((left + right) / 192)},${Math.floor((bottom + top) / 192)}`;
    const cells = (this.visibilityCells ??= new Map());
    let cell = cells.get(key);
    const { horizon } = chunk;
    if (!cell) {
      cell = {
        key,
        bounds: [...bounds],
        count: 0,
        drawCandidateCount: 0,
        horizon,
        visible: false,
        contained: false,
        candidate: false,
      };
      cells.set(key, cell);
    } else {
      for (let i = 0; i < 3; i++) {
        cell.bounds[i] = Math.min(cell.bounds[i], bounds[i]);
        cell.bounds[i + 3] = Math.max(cell.bounds[i + 3], bounds[i + 3]);
      }
      cell.horizon = Math.max(horizon, cell.horizon);
    }
    cell.count++;
    chunk.visibilityCell = cell;
    // Terrain has a separate frustum. Interior tracking runs even when the
    // owning chunk is outside the view.
    if (mesh.kind === "terrain" || mesh.interior) this.visibilityFallback.add(chunk);
    else cell.drawCandidateCount++;
  }

  private removeVisibilityCell(chunk: Chunk) {
    this.visibilityOrder = undefined;
    const fallback = this.visibilityFallback.delete(chunk);
    const cell = chunk.visibilityCell;
    if (cell) {
      if (!fallback) cell.drawCandidateCount--;
      if (!--cell.count) this.visibilityCells?.delete(cell.key);
    }
  }

  private visibilityCandidates() {
    if (!this.visibilityOrder) {
      const chunks = [...this.chunks.values()];
      const fallback = new Uint32Array(Math.ceil(chunks.length / 32));
      const masks = new Map<VisibilityCell, number[]>();
      for (let ordinal = 0; ordinal < chunks.length; ordinal++) {
        const chunk = chunks[ordinal];
        const word = ordinal >>> 5;
        const bit = 1 << (ordinal & 31);
        if (this.visibilityFallback.has(chunk)) {
          fallback[word] |= bit;
          continue;
        }
        const cell = chunk.visibilityCell;
        if (!cell) continue;
        let mask = masks.get(cell);
        if (!mask) masks.set(cell, (mask = []));
        const last = mask.length - 1;
        if (mask[last - 1] === word) mask[last] |= bit;
        else mask.push(word, bit);
      }
      this.visibilityOrder = {
        chunks,
        masks,
        fallback,
        candidates: new Uint32Array(fallback.length),
        selected: [],
      };
    }
    const { chunks, masks, fallback, candidates, selected } = this.visibilityOrder;
    candidates.set(fallback);
    for (const [cell, mask] of masks) {
      if (!cell.candidate) continue;
      for (let i = 0; i < mask.length; i += 2) candidates[mask[i]] |= mask[i + 1];
    }
    // Read set bits in map order so representation selection and equal
    // sort keys are stable even when replacements move to another cell.
    selected.length = 0;
    for (let word = 0; word < candidates.length; word++) {
      let bits = candidates[word];
      while (bits !== 0) {
        const bit = 31 - Math.clz32(bits & -bits);
        selected.push(chunks[(word << 5) + bit]);
        bits &= bits - 1;
      }
    }
    return selected;
  }

  private locate(mesh: StreetChunk): Chunk {
    const [dx, dy, dz] = mesh.origin.map((value, i) => value - this.origin[i]);
    const { vertices, bounds, instances } = mesh;
    const positions = instances?.poses ?? vertices,
      stride = instances?.affine
        ? streetAffineInstanceLayout.strideFloats
        : instances
          ? streetRigidInstanceLayout.strideFloats
          : 4;
    for (let i = 0; i < positions.length; i += stride) {
      positions[i] += dx;
      positions[i + 1] += dy;
      positions[i + 2] += dz;
    }
    const collision = mesh.collision?.vertices;
    if (collision)
      for (let i = 0; i < collision.length; i += 3) {
        collision[i] += dx;
        collision[i + 1] += dy;
        collision[i + 2] += dz;
      }
    const local = ([x0, y0, z0, x1, y1, z1]: Bounds): Bounds => [
      x0 + dx,
      y0 + dy,
      z0 + dz,
      x1 + dx,
      y1 + dy,
      z1 + dz,
    ];
    let textureBounds: Chunk["textureBounds"],
      sectorPageBounds: Chunk["sectorPageBounds"],
      terrainLayers: Chunk["terrainLayers"],
      groundRoads: Chunk["groundRoads"];
    const spans = mesh.appearance?.spans;
    const spanBounds = !instances
      ? spans?.map((span) => span.textureBounds && local(span.textureBounds))
      : undefined;
    const drawColorRoutes = spans && new Uint8Array(spans.length);
    const ordinaryStructure = mesh.kind === "structure" && !instances;
    const rigidProp = mesh.kind === "prop" && instances && !instances.affine;
    let fallbackAtlasKeys: string[] | undefined;
    for (let index = 0; spans && index < spans.length; index++) {
      const span = spans[index];
      const dynamicPage = span.texture?.startsWith(dynamicTerrainPrefix) ? span.texture : undefined;
      const blendPage = span.terrain?.sectorBlendPage;
      const closePage = span.terrain?.sectorPage;
      let terrainBounds = span.textureBounds && local(span.textureBounds);
      if (!instances && mesh.kind === "terrain" && span.count && (span.terrain || dynamicPage)) {
        // Projected texture bounds can cover a whole part, including triangles
        // assigned to another material. Rank the work against this draw's mesh.
        const bounds = emptyBounds();
        for (let at = span.first; at < span.first + span.count; at++) {
          const vertex = mesh.indices[at] * 4;
          for (let axis = 0; axis < 3; axis++) {
            bounds[axis] = Math.min(bounds[axis], vertices[vertex + axis]);
            bounds[axis + 3] = Math.max(bounds[axis + 3], vertices[vertex + axis]);
          }
        }
        terrainBounds = bounds;
        if (spanBounds) spanBounds[index] = bounds;
      }
      if (terrainBounds) {
        if (dynamicPage) (textureBounds ??= []).push([dynamicPage, terrainBounds]);
        if (blendPage) (textureBounds ??= []).push([blendPage, terrainBounds]);
        if (closePage) (sectorPageBounds ??= []).push([closePage, terrainBounds]);
      }
      if (span.terrain)
        (terrainLayers ??= []).push({ terrain: span.terrain, bounds: terrainBounds });
      if (span.road?.primaryLayers && span.textureBounds)
        (groundRoads ??= []).push({ road: span.road, bounds: local(span.textureBounds) });
      const ground = span.ground ?? mesh.kind === "terrain";
      if (span.texture) {
        if (mesh.kind === "skyline" && !span.overlay) (fallbackAtlasKeys ??= []).push(span.texture);
        const closePropDecal = span.overlay && rigidProp && supportsNativeSimpleDecal(span);
        drawColorRoutes![index] = span.texture.startsWith(canopyAtlasPrefix)
          ? streetDrawColorRoute.canopy
          : ground
            ? streetDrawColorRoute.ground
            : closePropDecal ||
                (ordinaryStructure &&
                  !span.overlay &&
                  (!span.staticLayers || span.staticLayers.authoredProp) &&
                  !span.room)
              ? streetDrawColorRoute.preferredRefinement
              : span.overlay
                ? streetDrawColorRoute.base
                : streetDrawColorRoute.refined;
      }
    }
    const tiles = instances?.tiles?.map((tile) => ({ ...tile, bounds: local(tile.bounds) }));
    let fullTileRange: Chunk["fullTileRange"];
    if (tiles && tiles.length > 1 && (mesh.kind !== "prop" || instances?.affine)) {
      const bounds = emptyBounds();
      const first = tiles[0].first;
      let next = first;
      let index = 0;
      for (; index < tiles.length; index++) {
        const tile = tiles[index];
        if (tile.first !== next) break;
        extendBounds(bounds, tile.bounds);
        next += tile.count;
      }
      if (index === tiles.length) {
        fullTileRange = { bounds, ranges: [{ first, count: next - first }] };
      }
    }
    return {
      mesh,
      bounds: local(bounds),
      visibilityPass: 0,
      horizon: meshHorizon(mesh),
      visibilityPlacement: visibilityPlacement(mesh),
      tiles,
      fullTileRange,
      textureBounds,
      sectorPageBounds,
      terrainLayers,
      groundRoads,
      textureDemand: mesh.textureDemand ?? prepareStreetTextureDemand(mesh),
      drawColorRoutes,
      fallbackAtlasKeys,
      lodClone: mesh.modelName && /_lod_cln$/i.test(mesh.modelName) ? true : undefined,
      drawOrder: 0,
      drawRank: 0,
      drawDistance: 0,
      spanBounds,
      lodParent: mesh.modelName ? authoredLodParent(mesh.modelName) : undefined,
      lod: !mesh.modelName
        ? undefined
        : instances && mesh.kind === "prop" && !instances.affine
          ? streetPropLodVariant(mesh.modelName)
          : !instances && mesh.kind !== "skyline" && mesh.kind !== "terrain"
            ? streetLodVariant(mesh.modelName)
            : undefined,
    };
  }

  setNavigation(enabled: boolean) {
    this.showNavigation = enabled;
    this.navigationRegion = "";
    if (!enabled) this.installNavigation([], []);
  }

  installNavigation(wanted: string[], meshes: StreetChunk[]) {
    this.visibilityPlan = undefined;
    if (this.showNavigation)
      for (const mesh of meshes) {
        const previous = this.navigation.get(mesh.id);
        const gpu = previous && this.cache.get(previous);
        if (gpu) {
          this.release(gpu);
          this.cache.delete(previous);
        }
        this.navigation.set(mesh.id, this.locate(mesh));
      }
    const keep = new Set(this.showNavigation ? wanted : []);
    for (const [id, chunk] of this.navigation) {
      if (keep.has(id)) continue;
      const gpu = this.cache.get(chunk);
      if (gpu) {
        this.release(gpu);
        this.cache.delete(chunk);
      }
      this.navigation.delete(id);
    }
  }

  installInteriors(wanted: string[] | null, meshes: StreetChunk[], complete: boolean) {
    const wasComplete = this.interiorComplete;
    this.interiorComplete = wanted !== null && complete;
    return (
      this.install(wanted, meshes, undefined, "interior") || wasComplete !== this.interiorComplete
    );
  }

  install(
    wanted: string[] | null,
    meshes: StreetChunk[],
    error?: string,
    lane: "region" | "vegetation" | "interior" = "region",
  ) {
    if (this.occlusionReview) this.occlusionRevision++;
    if (wanted !== null) this.visibilityPlan = undefined;
    const camera = this.streamCamera,
      inView = camera && streetFrustum(camera, 1.18);
    let redraw = wanted !== null;
    for (const mesh of meshes) {
      const previous = this.chunks.get(mesh.id);
      if (mesh.foregroundPreview && previous) continue;
      this.pendingBoxes.delete(mesh.id);
      // Packed selections can be refreshed by a turn or nearby cell change
      // even when this group's authored instances are identical.
      if (previous && samePackedFoliage(previous.mesh, mesh, this.origin)) continue;
      this.invalidateOcclusionSupport(mesh.id);
      this.visibilityPlan = undefined;
      if (mesh.placementLod || previous?.mesh.placementLod) this.attachedLodFamilies = undefined;
      if (previous) {
        this.removeVisibilityCell(previous);
        const gpu = this.cache.get(previous);
        if (gpu) {
          this.release(gpu);
          this.cache.delete(previous);
        }
        this.collision.delete(previous);
      }
      const chunk = this.locate(mesh);
      this.addVisibilityCell(chunk);
      this.chunks.set(mesh.id, chunk);
      this.garageReceiverRevision++;
      this.webgpuPreview?.updateFoliageCoverage(mesh, chunk.bounds);
      const priorMotion = this.rollerMotion.get(mesh.id);
      this.rollerMotion.delete(mesh.id);
      if (mesh.roller && !mesh.instances) {
        this.rollers.set(mesh.id, chunk);
        const target = Number(this.openRollers.has(mesh.id));
        if (priorMotion || target) {
          const closed = mesh.vertices.slice();
          const state = priorMotion
            ? { ...priorMotion, closed }
            : { closed, fraction: target, from: target, to: target, started: 0, duration: 0 };
          this.rollerMotion.set(mesh.id, state);
          this.applyRoller(chunk, closed, state.fraction);
        }
      } else this.rollers.delete(mesh.id);
      if (!redraw) {
        const horizon = meshHorizon(mesh);
        redraw =
          !inView ||
          (mesh.kind !== "collision" &&
            (inView(chunk.bounds, horizon) || (!!previous && inView(previous.bounds, horizon))));
      }
    }
    if (lane === "region" && wanted !== null && this.loading) redraw = true;
    if (redraw) this.textureSelectionDirty = true;
    if (wanted === null) return redraw;
    if (lane === "region") {
      this.loading = false;
      this.error = error ?? "";
      this.pendingBoxes.clear();
    }
    const keep = new Set(wanted);
    for (const [key, chunk] of this.chunks) {
      const owner = chunk.mesh.interior
        ? "interior"
        : chunk.mesh.vegetation !== undefined
          ? "vegetation"
          : "region";
      if (owner !== lane || (keep.has(key) && !chunk.mesh.foregroundPreview)) continue;
      const alternate = key.endsWith(":lod") ? key.slice(0, -4) : `${key}:lod`;
      if (
        lane === "region" &&
        !chunk.mesh.foregroundPreview &&
        keep.has(alternate) &&
        !this.chunks.has(alternate)
      )
        continue;
      this.invalidateOcclusionSupport(key);
      const gpu = this.cache.get(chunk);
      if (gpu) {
        this.release(gpu);
        this.cache.delete(chunk);
      }
      this.collision.delete(chunk);
      this.removeVisibilityCell(chunk);
      this.chunks.delete(key);
      this.garageReceiverRevision++;
      this.webgpuPreview?.removeFoliageCoverage(key);
      if (this.usesNativeRenderer) {
        this.retireUnreferencedTextures = true;
        this.textureSelectionDirty = true;
      }
      this.rollers.delete(key);
      this.rollerMotion.delete(key);
      if (chunk.mesh.placementLod) this.attachedLodFamilies = undefined;
    }
    return redraw;
  }

  resetInteriorCamera() {
    this.invalidateViewDepth();
    if (!this.interiorCamera.size) return;
    this.interiorCamera.clear();
    this.visibilityPlan = undefined;
  }

  rollerButton(view: StreetStreamView) {
    const {
      eye: [x, y, z],
      yaw,
      pitch,
      aspect,
      fov,
    } = view;
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw),
      ct = Math.cos(pitch),
      st = Math.sin(pitch),
      scale = streetProjection(fov);
    let nearest = 12;
    let result: { id: string; x: number; y: number; open: boolean } | undefined;
    for (const [id, { mesh }] of this.rollers) {
      const { anchor, travel, up } = mesh.roller!;
      const dx = anchor[0] - this.origin[0] - x + up[0] * travel * 0.5;
      const dy = anchor[1] - this.origin[1] - y + up[1] * travel * 0.5;
      const dz = anchor[2] - this.origin[2] - z + up[2] * travel * 0.5;
      const distance = Math.hypot(dx, dy, dz),
        ahead = dx * cos + dy * sin,
        depth = ahead * ct + dz * st;
      if (distance >= nearest || depth <= streetNearPlane) continue;
      const sx = ((dx * sin - dy * cos) * scale) / (depth * aspect),
        sy = ((dz * ct - ahead * st) * scale) / depth;
      if (
        Math.abs(sx) > 0.88 ||
        Math.abs(sy) > 0.84 ||
        this.rollerOccluded(id, [x, y, z], [dx, dy, dz])
      )
        continue;
      nearest = distance;
      result = {
        id,
        x: (sx + 1) * 50,
        y: (1 - sy) * 50,
        open: this.rollerMotion.get(id)?.to === 1,
      };
    }
    return result;
  }

  toggleRoller(id: string, now: number, duration: number) {
    const chunk = this.rollers.get(id);
    if (!chunk) return false;
    const prior = this.rollerMotion.get(id),
      fraction = prior?.fraction ?? 0,
      to = prior?.to === 1 ? 0 : 1;
    if (to) this.openRollers.add(id);
    else this.openRollers.delete(id);
    this.rollerMotion.set(id, {
      closed: prior?.closed ?? chunk.mesh.vertices.slice(),
      fraction,
      from: fraction,
      to,
      started: now,
      duration: duration * Math.abs(to - fraction),
    });
    // Reopen streaming for the aperture before the next animation frame.
    if (this.usesNativeRenderer) this.invalidateRenderingDepth();
    return true;
  }

  private applyRoller({ mesh }: Chunk, closed: Float32Array, fraction: number) {
    const roller = mesh.roller!;
    const anchor = roller.anchor.map((n, i) => n - this.origin[i]) as [number, number, number];
    poseRoller(roller, anchor, closed, mesh.vertices, fraction);
  }

  updateRollers(now: number) {
    let moving = false;
    for (const [id, state] of this.rollerMotion) {
      const chunk = this.rollers.get(id)!;
      const { mesh } = chunk;
      const t = state.duration
        ? Math.max(0, Math.min(1, (now - state.started) / state.duration))
        : 1;
      moving ||= t < 1;
      const fraction = state.from + (state.to - state.from) * t * t * (3 - 2 * t);
      if (state.fraction === fraction) continue;
      state.fraction = fraction;
      this.applyRoller(chunk, state.closed, fraction);
      this.collision.delete(chunk);
      const gpu = this.cache.get(chunk);
      if (this.gl && gpu?.vertices) {
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, gpu.vertices);
        this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, mesh.vertices);
      }
      this.webgpuPreview?.updateRollerGeometry(mesh);
      if (this.usesNativeRenderer) this.invalidateRenderingDepth();
      this.shadowRevision++;
    }
    return moving;
  }

  private revokeSolidStreamingDepth() {
    if (!this.solidStreamPlan) return;
    this.solidStreamPlan = undefined;
    this.reportDepth?.(undefined, true);
  }

  private clearGarageDepthProof() {
    if (!this.garageDepthProof) return;
    this.garageDepthProof = undefined;
    if (this.opaqueOcclusion?.garageSupport) this.opaqueOcclusion = undefined;
    this.textureSelectionDirty = true;
    this.invalidateStreamingDepth();
  }

  private invalidateOcclusionSupport(owner: string) {
    if (
      this.solidStreamPlan?.owners.has(owner) ||
      this.opaqueOcclusion?.solidProof?.owners.has(owner) ||
      this.garageDepthProof?.draws.some((draw) => draw.owner === owner) ||
      this.garageMotionProof?.draws.some((draw) => draw.owner === owner)
    )
      this.invalidateRenderingDepth();
  }

  private invalidateRenderingDepth() {
    this.reflectionMaterials++;
    this.focusCutoutProof = undefined;
    this.solidOcclusionFrame = undefined;
    this.opaqueOcclusion = undefined;
    this.garageMotionProof = undefined;
    this.invalidateStreamingDepth();
    this.clearGarageDepthProof();
    this.textureSelectionDirty = true;
  }

  invalidateViewDepth() {
    if (
      this.focusCutoutProof ||
      this.solidOcclusionFrame ||
      this.opaqueOcclusion ||
      this.streamDepthCamera ||
      this.garageDepthProof ||
      this.garageMotionProof
    )
      this.invalidateRenderingDepth();
  }

  private reportOccludingDepth(
    camera: StreetStreamView,
    { width, height, columns, values, solid }: StreetDepthTiles,
    draws?: readonly StreetSolidDepthDraw[],
    garageShell?: true,
  ) {
    if (!this.reportDepth) return;
    const view = {
      ...camera,
      eye: camera.eye.map((value, axis) => value + this.origin[axis]) as [number, number, number],
    };
    if (solid && !sameStreetOcclusionView(camera, this.streamCamera)) {
      this.streamCamera = camera;
      this.reportView?.({
        ...view,
        flightTerrain: this.flightTerrain,
        distantCanopy: this.distantCanopy,
      });
    }
    this.streamDepthCamera = camera;
    if (solid && draws) {
      this.solidStreamPlan = {
        draws,
        owners: new Set(draws.map(({ owner }) => owner)),
        width,
        height,
      };
    }
    this.reportDepth({
      camera: view,
      tiles: {
        width,
        height,
        columns,
        // The worker transfer detaches these buffers. Camera proofs and the
        // garage shell must retain their original depth tiles for later draws.
        values: values.slice(),
        solid: solid?.slice(),
        retainSolid: solid && draws ? true : undefined,
        priorityWaveStrength: solid && draws ? this.occlusionWaveStrength : undefined,
        ...(garageShell && { garageShell: true }),
        priorityShadowVolumes:
          solid && draws
            ? this.streamShadowAxes?.map((axes) =>
                axes.map(([a, b, c, d]) => [
                  a,
                  b,
                  c,
                  d - a * this.origin[0] - b * this.origin[1] - c * this.origin[2],
                ]),
              )
            : undefined,
      },
    });
  }

  private invalidateStreamingDepth() {
    if (!this.streamDepthCamera) return;
    this.streamDepthCamera = undefined;
    this.solidStreamPlan = undefined;
    this.reportDepth?.();
  }

  private rollerOutsideView(camera: StreetStreamView) {
    let visible: ReturnType<typeof streetFrustum> | undefined;
    for (const [id, state] of this.rollerMotion) {
      if (state.fraction === 0 && state.to === 0) continue;
      // Retain the conservative fallback for an animating roller. For a
      // fully open roller, check both its original occluder and current mesh.
      if (state.fraction !== 1 || state.to !== 1) return false;
      const vertices = this.rollers.get(id)?.mesh.vertices;
      if (!vertices?.length || vertices.length !== state.closed.length) return false;
      let bounds = this.openRollerBounds.get(state.closed);
      if (bounds === undefined) {
        const closedAndOpen: Bounds = [
          Infinity,
          Infinity,
          Infinity,
          -Infinity,
          -Infinity,
          -Infinity,
        ];
        for (let at = 0; at < vertices.length; at += 4)
          for (let axis = 0; axis < 3; axis++) {
            const closed = state.closed[at + axis],
              open = vertices[at + axis];
            closedAndOpen[axis] = Math.min(closedAndOpen[axis], closed - 1 / 16, open - 1 / 16);
            closedAndOpen[axis + 3] = Math.max(
              closedAndOpen[axis + 3],
              closed + 1 / 16,
              open + 1 / 16,
            );
          }
        bounds = closedAndOpen.every(Number.isFinite) ? closedAndOpen : null;
        this.openRollerBounds.set(state.closed, bounds);
      }
      visible ??= streetFrustum(camera, 1.015);
      if (!bounds || visible(bounds, Infinity)) return false;
    }
    return true;
  }

  private rollerOccluded(
    id: string,
    [x, y, z]: readonly [number, number, number],
    [dx, dy, dz]: readonly [number, number, number],
  ) {
    const left = Math.min(x, x + dx),
      right = Math.max(x, x + dx),
      bottom = Math.min(y, y + dy),
      top = Math.max(y, y + dy);
    const low = Math.min(z, z + dz),
      high = Math.max(z, z + dz);
    for (const chunk of this.chunks.values()) {
      const {
        mesh,
        bounds: [a, b, c, d, e, f],
      } = chunk;
      if (
        mesh.id === id ||
        mesh.instances ||
        mesh.visualOnly ||
        (mesh.kind !== "structure" && mesh.kind !== "terrain" && mesh.kind !== "collision") ||
        a > right ||
        d < left ||
        b > top ||
        e < bottom ||
        c > high ||
        f < low
      )
        continue;
      for (const face of this.collisionFaces(chunk, left, bottom, right, top)) {
        if (face.groundBlend || face.bounds[2] > high || face.bounds[5] < low) continue;
        const p = this.vertex(chunk, face.a),
          q = this.vertex(chunk, face.b),
          r = this.vertex(chunk, face.c);
        const [ux, uy, uz] = q.map((n, i) => n - p[i]),
          [vx, vy, vz] = r.map((n, i) => n - p[i]);
        const cx = dy * vz - dz * vy,
          cy = dz * vx - dx * vz,
          cz = dx * vy - dy * vx;
        const divisor = ux * cx + uy * cy + uz * cz;
        if (Math.abs(divisor) < 1e-9) continue;
        const tx = x - p[0],
          ty = y - p[1],
          tz = z - p[2];
        const u = (tx * cx + ty * cy + tz * cz) / divisor;
        if (u < 0 || u > 1) continue;
        const ex = ty * uz - tz * uy,
          ey = tz * ux - tx * uz,
          ez = tx * uy - ty * ux;
        const v = (dx * ex + dy * ey + dz * ez) / divisor;
        if (v < 0 || u + v > 1) continue;
        const t = (vx * ex + vy * ey + vz * ez) / divisor;
        if (t > 0.002 && t < 0.98) return true;
      }
    }
    return false;
  }

  installBridgeLods(links: [string, NonNullable<StreetChunk["placementLod"]>][]) {
    let changed = false;
    for (const [id, link] of links) {
      const chunk = this.chunks.get(id);
      if (!chunk || chunk.mesh.placementLod?.distance === link.distance) continue;
      chunk.mesh.placementLod = link;
      chunk.visibilityPlacement = visibilityPlacement(chunk.mesh);
      changed = true;
    }
    if (changed) {
      this.visibilityPlan = undefined;
      this.attachedLodFamilies = undefined;
      this.textureSelectionDirty = true;
    }
    return changed;
  }

  refreshTextures() {
    if (this.occlusionReview) this.occlusionRevision++;
    this.shadowRevision++;
    this.reflectionMaterials++;
    this.textureView = undefined;
    for (const texture of this.textures.values()) if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.closeTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.groundTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.terrainTextures.values()) this.deleteMaterialTexture(texture);
    for (const texture of this.canopyTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    this.nativeReloads.clear();
    this.nativeReloadFocus.clear();
    this.visibleReloadNext = false;
    this.textures.clear();
    this.pending.clear();
    this.materialMipTargets.clear();
    this.materialMipUpgrades.clear();
    this.foregroundRoadPending.clear();
    this.closeTextures.clear();
    this.closeWanted.clear();
    this.closeGroundWanted.clear();
    this.closeRequested.clear();
    this.canopyTextures.clear();
    this.canopyPending.clear();
    this.canopyWanted.clear();
    this.groundTextures.clear();
    this.groundPending.clear();
    this.terrainTextures.clear();
    this.terrainPending.clear();
    this.foregroundTerrainTextures = [];
    this.terrainMissing.clear();
    this.terrainWeightSizes.clear();
    this.terrainTextureSizes.clear();
    this.terrainTextureBytes = 0;
  }

  setLighting(lighting?: Pick<StreetLighting, "sunDirection" | "sunlight" | "waveStrength">) {
    const enabled = lighting !== undefined;
    const direction = lighting && lighting.sunlight[0] > 0 ? lighting.sunDirection : undefined;
    const previous = this.shadowLightDirection;
    const sameDirection =
      direction === previous ||
      (direction && previous && direction.every((value, axis) => value === previous[axis]));
    const waveStrength = Math.fround(lighting?.waveStrength ?? 1);
    if (
      this.lightingMaterials === enabled &&
      sameDirection &&
      waveStrength === this.occlusionWaveStrength
    )
      return;
    this.lightingMaterials = enabled;
    this.shadowLightDirection = direction;
    this.occlusionWaveStrength = waveStrength;
    this.streamShadowAxes = undefined;
    this.invalidateRenderingDepth();
  }

  setLiveGraphicsQuality(quality: StreetWebgpuQualityOptions) {
    const preview = this.webgpuPreview;
    if (!preview) return;
    this.invalidateRenderingDepth();
    const needsCoverage = quality.foliageCoverage && !preview.usesFoliageCoverage;
    const handoff = preview.usesFoliageShadowHandoff;
    const terrainLips = preview.usesTerrainLipShadows;
    const detail = preview.usesLocalShadowDetail;
    const meshLod = preview.meshLodScale;
    const foliageLod = preview.foliageLodScale;
    const bands = preview.distanceQuality;
    preview.setLiveQuality(quality);
    const lodChanged =
      meshLod !== preview.meshLodScale ||
      foliageLod !== preview.foliageLodScale ||
      bands?.nearMeters !== preview.distanceQuality?.nearMeters ||
      bands?.farMeters !== preview.distanceQuality?.farMeters;
    if (lodChanged) this.visibilityPlan = undefined;
    if (terrainLips && !preview.usesTerrainLipShadows) this.terrainLipShadows.stop();
    if (
      handoff !== preview.usesFoliageShadowHandoff ||
      terrainLips !== preview.usesTerrainLipShadows ||
      detail !== preview.usesLocalShadowDetail ||
      lodChanged
    )
      this.shadowRevision++;
    if (needsCoverage)
      for (const { mesh, bounds } of this.chunks.values())
        preview.updateFoliageCoverage(mesh, bounds);
    this.textureSelectionDirty = true;
    return preview;
  }

  setWaterOptics(source: StreetWaterOptics) {
    if (this.waterOptics?.source === source) return false;
    this.deleteWaterOptics(this.waterOptics);
    if (this.usesNativeRenderer) {
      this.waterOptics = { source };
      return Boolean(this.webgpuPreview?.setWaterOptics(source));
    }
    this.waterOptics = this.uploadWaterOptics(source);
    return Boolean(this.waterOptics.scattering && this.waterOptics.extinction);
  }

  setWaterTileRegion(source?: StreetWaterOptics) {
    if (this.waterTileRegion?.source === source) return false;
    this.deleteWaterOptics(this.waterTileRegion);
    if (this.usesNativeRenderer) {
      this.waterTileRegion = source ? { source } : undefined;
      this.webgpuPreview?.setWaterOptics(source, true);
    } else this.waterTileRegion = source ? this.uploadWaterOptics(source) : undefined;
    return true;
  }

  private deleteWaterOptics(optics: StreetWorld["waterOptics"]) {
    if (optics?.scattering) this.gl?.deleteTexture(optics.scattering);
    if (optics?.extinction) this.gl?.deleteTexture(optics.extinction);
  }

  private uploadWaterOptics(source: StreetWaterOptics) {
    const { gl } = this;
    if (!gl) return { source };
    const format = gl.getExtension(
      "EXT_texture_compression_bptc",
    )?.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT;
    if (!format) return { source };
    const upload = ({ width, height, bytes }: StreetWaterOptics["scattering"]) => {
      const texture = gl.createTexture();
      if (!texture) return;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.compressedTexImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, bytes);
      return texture;
    };
    gl.activeTexture(gl.TEXTURE2);
    const scattering = upload(source.scattering),
      extinction = upload(source.extinction);
    gl.activeTexture(gl.TEXTURE1);
    return { source, scattering, extinction };
  }

  setWaterMaterials(source: StreetWaterMaterials) {
    if (this.waterMaterials?.source === source) return false;
    const { gl } = this;
    if (this.waterMaterials?.bump) gl?.deleteTexture(this.waterMaterials.bump);
    if (this.waterMaterials?.foam) gl?.deleteTexture(this.waterMaterials.foam);
    if (this.usesNativeRenderer) {
      this.waterMaterials = { source };
      return Boolean(this.webgpuPreview?.setWaterMaterials(source));
    }
    if (!gl) return false;
    const bc3 = gl.getExtension("WEBGL_compressed_texture_s3tc")?.COMPRESSED_RGBA_S3TC_DXT5_EXT;
    const bc7 = this.gpuMaterialFormats.bc7;
    gl.activeTexture(gl.TEXTURE11);
    const bump = uploadStreetWaterMips(gl, source.bump, bc3);
    gl.activeTexture(gl.TEXTURE4);
    const foam = uploadStreetWaterMips(gl, source.foam, bc7);
    gl.activeTexture(gl.TEXTURE1);
    this.waterMaterials = { source, bump, foam };
    return Boolean(bump || foam);
  }

  private deleteMaterialTexture(texture: StreetTextureHandle) {
    const relief = this.sectorReliefs.get(texture);
    if (relief) {
      this.webgpuPreview?.deleteTexture(relief.packed);
      this.sectorReliefs.delete(texture);
    }
    const normal = this.detailNormals.get(texture);
    if (normal) {
      this.nativeTextureRecipes.delete(normal);
      this.webgpuPreview?.deleteTexture(normal);
      if (normal.webgl) this.gl?.deleteTexture(normal.webgl);
      this.detailNormals.delete(texture);
    }
    this.nativeTextureRecipes.delete(texture);
    this.webgpuPreview?.deleteTexture(texture);
    if (texture.webgl) this.gl?.deleteTexture(texture.webgl);
  }

  private rememberNativeStaticTextures(
    chunk: Chunk,
    handles: readonly (StreetTextureHandle | undefined)[],
  ) {
    if (chunk.drawDistance > streetWebgpuStaticLayerRetentionMeters ** 2) return;
    for (const handle of handles) {
      if (!handle) continue;
      let owners = this.nativeStaticTextureOwners.get(handle);
      if (!owners) this.nativeStaticTextureOwners.set(handle, (owners = new Set()));
      owners.add(chunk.mesh.id);
    }
  }

  private retainsNativeStaticTexture(texture: StreetTextureHandle) {
    const eye = this.streamCamera?.eye,
      owners = this.nativeStaticTextureOwners.get(texture);
    if (!eye || !owners) return false;
    let nearby = false;
    for (const id of owners) {
      const chunk = this.chunks.get(id);
      if (!chunk) owners.delete(id);
      else if (streetDistance(chunk.bounds, eye) <= streetWebgpuStaticLayerRetentionMeters ** 2)
        nearby = true;
    }
    return nearby;
  }

  private trimTerrainTextures() {
    if (this.loading || this.terrainTextureBytes <= terrainTextureBudget) return;
    for (const [id, texture] of this.terrainTextures) {
      // Keep a painted nearby layer group intact while the camera turns away.
      // Native device residency and regional chunk ownership still apply.
      if (this.terrainWanted.has(id) || this.retainsNativeStaticTexture(texture)) continue;
      this.deleteMaterialTexture(texture);
      this.terrainTextures.delete(id);
      this.terrainTextureBytes -= this.terrainTextureSizes.get(id) ?? 0;
      this.terrainTextureSizes.delete(id);
      if (this.terrainTextureBytes <= terrainTextureBudget) break;
    }
  }

  private stageNativeColor(
    texture: StreetTextureHandle,
    id: string,
    ground: boolean,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
    srgb: boolean,
    authoredMips = true,
    mipSide?: number,
    screenUpgrade = false,
  ) {
    const preview = this.webgpuPreview;
    if (!preview?.acceptsStreamingSources) return;
    this.nativeTextureRecipes.set(texture, {
      id,
      ground,
      kind: "color",
      format: compressed?.format,
      baseOnly,
      srgb,
      authoredMips,
      expandRgbaMips: compressed?.expandRgbaMips,
      mipSide,
    });
    preview.installTexture(
      texture,
      image && !authoredMips ? { ...image, authoredMips: undefined } : image,
      compressed,
      baseOnly,
      srgb,
      id,
      false,
      ground && id.startsWith("0x"),
      screenUpgrade,
    );
  }

  private stageNativeRoadControl(
    texture: StreetTextureHandle,
    id: string,
    ground: boolean,
    image: StreetTextureImage,
  ) {
    const preview = this.webgpuPreview;
    if (!preview?.acceptsStreamingSources) return;
    const red = new Uint8Array(image.width * image.height);
    for (let i = 0; i < red.length; i++) red[i] = image.rgba[i * 4];
    this.nativeTextureRecipes.set(texture, { id, ground, kind: "roadControl" });
    preview.installRoadControl(texture, image.width, image.height, red, id);
  }

  private terrainColorBlockFormats(id: string) {
    if (id.startsWith(authoredDiffusePrefix)) return this.gpuRoadColorFormats;
    if (id.startsWith(materialMaskChainPrefix)) return this.gpuMaterialFormats;
  }

  private textureRequestCompression(id: string, ground: boolean) {
    const native = this.usesNativeRenderer;
    const { bc1, bc7, tiled } = compressedMaterialFormats;
    if (id.startsWith(terrainTexturePrefix)) {
      if (id.startsWith(terrainWeightPrefix))
        return native || this.gpuMaterialFormats.bc1 ? bc1 : undefined;
      if (
        (native || this.roomGlassCompression !== undefined) &&
        id.startsWith(roomGlassTexturePrefix)
      )
        return bc7;
      if (native && isTerrainBlockChain(id)) return bc1 | bc7;
      const formats = this.terrainColorBlockFormats(id);
      if (formats) return (formats.bc1 ? bc1 : 0) | (formats.bc7 ? bc7 : 0);
      return;
    }
    const material = native ? bc1 | bc7 : this.materialCompression;
    if (id.startsWith(closeMaterialPrefix)) {
      const roadColor = native
        ? compressedRoadColorFormats.bc1 | compressedRoadColorFormats.bc7
        : this.roadColorCompression;
      return id.startsWith(closeMaterialPrefix + roadSurfacePrefix)
        ? roadColor
        : ground
          ? 0
          : native
            ? material | tiled
            : material;
    }
    if (ground) return;
    if (native && id.startsWith("0x")) return material | tiled;
    const format = id.startsWith(roadHeightPrefix)
      ? bc1 | bc7
      : id.startsWith("0x") || id.startsWith(roadWeightPrefix)
        ? bc1
        : 0;
    return material & format || undefined;
  }

  private requestNativeTextureReloads() {
    const preview = this.webgpuPreview;
    if (
      !preview?.acceptsStreamingSources ||
      this.nativeReloads.size >= streetWebgpuTextureReloadSlots
    )
      return;
    const now = performance.now();
    let next = Infinity;
    const candidates: NativeTextureReload[] = [],
      visibleCandidates: NativeTextureReload[] = [];
    const inflight = new Set([...this.nativeReloads.values()].map(({ handle }) => handle));
    const gather = (
      handles: Iterable<StreetTextureHandle>,
      kind?: "shadow" | "skyline" | "canopyShadow" | "canopyDetail",
    ) => {
      for (const handle of handles) {
        const recipe = this.nativeTextureRecipes.get(handle);
        const focus =
          recipe && (!kind || kind === "canopyDetail")
            ? this.nativeReloadFocus.get(recipe.id)
            : undefined;
        const visibleColor =
          !kind &&
          focus === undefined &&
          recipe?.kind === "color" &&
          !this.nativeReloadWanted.has(recipe.id) &&
          preview.wantsVisibleColorTexture(handle);
        if (
          !recipe ||
          inflight.has(handle) ||
          (kind === "shadow" || kind === "canopyShadow" || kind === "canopyDetail"
            ? recipe.kind !== "color"
            : kind === "skyline"
              ? recipe.kind !== "color" || !this.nativeSkylineReloadWanted.has(recipe.id)
              : !this.nativeReloadWanted.has(recipe.id) &&
                focus === undefined &&
                !preview.isCanopyShadowInput(handle) &&
                !visibleColor)
        )
          continue;
        const after = Math.max(this.nativeReloadNextBatch, this.nativeReloadAfter.get(handle) ?? 0);
        if (after > now) {
          next = Math.min(next, after);
          continue;
        }
        if (
          rendererReview.canopySourceBudget &&
          recipe.id.startsWith(nativeCanopyAtlasPrefix) &&
          (kind === undefined || kind === "canopyDetail") &&
          !preview.canReloadCanopySource(handle, recipe.id, kind === "canopyDetail")
        )
          continue;
        if (visibleColor && !this.visibleReloadOrder.has(handle))
          this.visibleReloadOrder.set(handle, ++this.visibleReloadSequence);
        (visibleColor ? visibleCandidates : candidates).push({
          handle,
          recipe,
          focus,
          shadowMask: kind === "shadow" ? true : undefined,
          skyline: kind === "skyline" ? true : undefined,
          canopyShadow: kind === "canopyShadow" ? true : undefined,
          canopyDetail: kind === "canopyDetail" ? true : undefined,
          visibleColor: visibleColor ? true : undefined,
        });
        inflight.add(handle);
        if (kind === "shadow" || kind === "canopyShadow") break;
      }
    };
    gather(preview.requestedTextureInputs);
    const active = [...this.nativeReloads.values()];
    if (!active.some(({ shadowMask }) => shadowMask))
      gather(preview.requestedShadowMaskInputs(), "shadow");
    let skylineInFlight = active.some(({ skyline }) => skyline);
    let canopyInFlight = active.some(({ recipe }) => recipe.id.startsWith(nativeCanopyAtlasPrefix));
    if (!canopyInFlight) {
      gather(preview.requestedDetailedCanopyInputs, "canopyDetail");
      gather(preview.requestedCanopyShadowInputs());
      gather(preview.requestedPackedCanopyShadowInputs(), "canopyShadow");
    }
    if (!skylineInFlight) gather(preview.requestedSkylineTextureInputs, "skyline");
    const priority = ({ recipe: { id }, shadowMask, skyline }: NativeTextureReload) =>
      shadowMask
        ? -1
        : skyline
          ? -2 - this.nativeSkylineReloadWanted.get(id)!
          : this.nativeEarlyReloadWanted.has(id)
            ? 2
            : id.startsWith(nativeCanopyAtlasPrefix)
              ? -0.5
              : this.nativeMeshReloadWanted.has(id)
                ? 0
                : 1;
    const handoffRank = ({ handle }: NativeTextureReload) =>
      this.nativeLodHandoffInputs.get(handle) ?? Infinity;
    const compareReloads = (a: NativeTextureReload, b: NativeTextureReload) =>
      comparePriority(handoffRank(a), handoffRank(b)) ||
      comparePriority(a.focus ?? Infinity, b.focus ?? Infinity) ||
      priority(b) - priority(a);
    candidates.sort(compareReloads);
    visibleCandidates.sort(
      (a, b) =>
        comparePriority(handoffRank(a), handoffRank(b)) ||
        this.visibleReloadOrder.get(a.handle)! - this.visibleReloadOrder.get(b.handle)!,
    );
    let planned = 0,
      visible = 0;
    // Serve the sampled surfaces first, then alternate planned and visible
    // work even when only one slot becomes free at a time.
    while (
      this.nativeReloads.size < streetWebgpuTextureReloadSlots &&
      (planned < candidates.length || visible < visibleCandidates.length)
    ) {
      const visibleReady = visible < visibleCandidates.length;
      const plannedNext = candidates[planned];
      const visibleNext = visibleCandidates[visible];
      const plannedRank = plannedNext ? handoffRank(plannedNext) : Infinity;
      const visibleRank = visibleNext ? handoffRank(visibleNext) : Infinity;
      const reload =
        visibleReady &&
        (!plannedNext ||
          visibleRank < plannedRank ||
          (visibleRank === Infinity &&
            plannedRank === Infinity &&
            this.visibleReloadNext &&
            plannedNext.focus === undefined))
          ? visibleCandidates[visible++]
          : candidates[planned++];
      if (reload.skyline && skylineInFlight) continue;
      const { handle, recipe } = reload,
        { id, ground } = recipe;
      const canopy = id.startsWith(nativeCanopyAtlasPrefix);
      if (canopy && canopyInFlight) continue;
      skylineInFlight ||= Boolean(reload.skyline);
      canopyInFlight ||= canopy;
      const useRgba =
        recipe.kind === "color" && recipe.expandRgbaMips && (reload.shadowMask || reload.skyline);
      const compression =
        recipe.kind === "color" && recipe.format && !useRgba
          ? this.textureRequestCompression(id, ground)
          : undefined;
      const compactCanopy =
        rendererReview.canopyCompactReload &&
        canopy &&
        !reload.canopyDetail &&
        !reload.canopyShadow &&
        recipe.kind === "color" &&
        !recipe.baseOnly;
      const mipSide = compactCanopy
        ? streetWebgpuCanopyResidency.maximumWidth
        : !canopy && recipe.kind === "color"
          ? recipe.mipSide
          : undefined;
      if (reload.visibleColor) {
        this.visibleReloadOrder.delete(handle);
        this.visibleReloadNext = false;
      } else if (visibleReady) this.visibleReloadNext = true;
      const serial = ++this.nativeReloadSerial;
      this.nativeReloadAfter.set(handle, now + streetWebgpuTextureReloadRetryMs);
      this.nativeReloads.set(serial, reload);
      this.nativeReloadNextBatch = now + streetWebgpuTextureReloadIntervalMs;
      this.requestTexture(id, ground, {
        compression,
        nativeReload: serial,
        nativeSkyline: reload.skyline,
        nativeCanopyShadow: reload.canopyShadow,
        mipSide,
        terrainHeightUpload:
          recipe.kind === "terrainRG" && id.startsWith(terrainHeightPrefix) ? true : undefined,
      });
    }
    return this.nativeReloads.size < streetWebgpuTextureReloadSlots && Number.isFinite(next)
      ? Math.max(1, next - now)
      : undefined;
  }

  private restoreNativeTexture(
    serial: number,
    image: StreetTextureImage | null,
    compressed?: StreetBlockTexture,
    roadHeightMips?: RoadHeightMip[],
    cube?: StreetCubeTexture,
    canopyShadowMips?: StreetCanopyShadowMip[],
    waterCoverage?: StreetWaterHeightCoverage,
    packedTerrainHeight?: StreetTerrainHeightUpload,
  ) {
    const pending = this.nativeReloads.get(serial);
    this.nativeReloads.delete(serial);
    const preview = this.webgpuPreview;
    if (!pending || !preview?.acceptsStreamingSources) return;
    const { recipe, handle } = pending,
      { id } = recipe;
    if (this.nativeTextureRecipes.get(handle) !== recipe) return;
    if (pending.canopyDetail) {
      if (recipe.kind === "color" && image)
        preview.installDetailedCanopy(handle, image, id, recipe.srgb);
      return;
    }
    if (pending.canopyShadow) {
      if (canopyShadowMips && preview.installPackedCanopyShadow(handle, canopyShadowMips))
        this.shadowRevision++;
      return;
    }
    if (pending.shadowMask) {
      if (
        recipe.kind !== "color" ||
        !preview.wantsShadowMask(handle) ||
        !(recipe.format && !recipe.expandRgbaMips ? compressed?.format === recipe.format : image)
      )
        return;
      const rgba = image && !recipe.authoredMips ? { ...image, authoredMips: undefined } : image;
      if (
        preview.installShadowMask(
          handle,
          rgba,
          recipe.format ? compressed : undefined,
          recipe.baseOnly,
        )
      )
        this.shadowRevision++;
      return;
    }
    if (pending.skyline) {
      if (
        recipe.kind === "color" &&
        this.nativeSkylineReloadWanted.has(id) &&
        !preview.hasTextureInput(handle) &&
        (recipe.format && !recipe.expandRgbaMips ? compressed?.format === recipe.format : image)
      )
        preview.installSkylineAtlas(
          handle,
          image,
          recipe.format ? compressed : undefined,
          recipe.baseOnly,
          recipe.srgb,
          id,
        );
      return;
    }
    const canopyShadow = preview.isCanopyShadowInput(handle);
    if (
      (!this.nativeReloadWanted.has(id) &&
        !this.nativeReloadFocus.has(id) &&
        !canopyShadow &&
        !(pending.visibleColor && preview.wantsVisibleColorTexture(handle))) ||
      preview.hasTextureReloadInput(handle)
    )
      return;
    switch (recipe.kind) {
      case "color":
        if (recipe.format ? compressed?.format === recipe.format : image)
          preview.installTexture(
            handle,
            image && !recipe.authoredMips ? { ...image, authoredMips: undefined } : image,
            recipe.format ? compressed : undefined,
            recipe.baseOnly,
            recipe.srgb,
            id,
            true,
          );
        break;
      case "terrainRG":
        if (packedTerrainHeight) {
          const { levels, generateMips } = packedTerrainHeight;
          preview.installRoadHeight(handle, levels, generateMips, id);
        } else if (image) {
          const mips = image.baseLevelOnly ? [] : (image.authoredMips ?? []);
          preview.installRoadHeight(
            handle,
            [image, ...mips].map((level) => terrainChannels(level, recipe.channel)),
            !image.baseLevelOnly && !mips.length,
            id,
          );
        }
        break;
      case "roadHeight":
        if (recipe.authored) {
          if (roadHeightMips?.length) preview.installRoadHeight(handle, roadHeightMips, false, id);
        } else if (image)
          preview.installRoadHeight(handle, [terrainChannels(image, 2)], !image.baseLevelOnly, id);
        break;
      case "roadControl":
        if (image) {
          const red = new Uint8Array(image.width * image.height);
          for (let i = 0; i < red.length; i++) red[i] = image.rgba[i * 4];
          preview.installRoadControl(handle, image.width, image.height, red, id);
        }
        break;
      case "generatedNormal":
        if (image?.detailNormal)
          preview.installRoadHeight(
            handle,
            [{ width: image.width, height: image.height, channels: image.detailNormal }],
            true,
            id,
          );
        break;
      case "roomCube":
        if (cube) preview.installRoomCube(handle, cube, id);
        break;
      case "waterCoverage":
        if (waterCoverage) preview.installWaterHeightCoverage(handle, waterCoverage, id);
        break;
    }
    preview.markReloadedTexture(handle);
    if (canopyShadow && preview.hasTextureInput(handle)) this.shadowRevision++;
  }

  installTexture(
    id: string,
    image: StreetTextureImage | null,
    ground: boolean,
    compressed?: StreetBlockTexture,
    cube?: StreetCubeTexture,
    roadHeightMips?: RoadHeightMip[],
    nativeReload?: number,
    canopyShadowMips?: StreetCanopyShadowMip[],
    waterCoverage?: StreetWaterHeightCoverage,
    mipSide?: number,
    packedTerrainHeight?: StreetTerrainHeightUpload,
  ) {
    if (nativeReload !== undefined) {
      this.restoreNativeTexture(
        nativeReload,
        image,
        compressed,
        roadHeightMips,
        cube,
        canopyShadowMips,
        waterCoverage,
        packedTerrainHeight,
      );
      return;
    }
    if (id.startsWith(streetWaterHeightCoveragePrefix)) {
      if (!this.terrainPending.delete(id)) return;
      const preview = this.webgpuPreview;
      if (!waterCoverage || !preview?.acceptsStreamingSources) {
        this.terrainMissing.add(id);
        this.textureSelectionDirty = true;
        return;
      }
      const texture: StreetTextureHandle = { webgl: null },
        size = waterCoverage.bytes.byteLength;
      this.terrainTextures.set(id, texture);
      this.terrainTextureSizes.set(id, size);
      this.terrainTextureBytes += size;
      this.nativeTextureRecipes.set(texture, { id, ground, kind: "waterCoverage" });
      preview.installWaterHeightCoverage(texture, waterCoverage, id);
      this.trimTerrainTextures();
      return;
    }
    const { gl } = this;
    const legacy = gl && !this.usesNativeRenderer;
    if (this.occlusionReview) this.occlusionRevision++;
    if (!ground && (image || compressed) && this.shadowMaterials?.has(id)) this.shadowRevision++;
    if (!ground && (image || compressed) && id.startsWith("0x")) this.reflectionMaterials++;
    if (id.startsWith(streetInteriorCubePrefix)) {
      if (!this.terrainPending.delete(id)) return;
      const format =
        cube?.format === "bc1-srgb"
          ? gl?.getExtension("WEBGL_compressed_texture_s3tc_srgb")
              ?.COMPRESSED_SRGB_ALPHA_S3TC_DXT1_EXT
          : gl?.getExtension("EXT_texture_compression_bptc")
              ?.COMPRESSED_RGB_BPTC_UNSIGNED_FLOAT_EXT;
      const texture: StreetTextureHandle = {
        webgl: legacy && cube && format !== undefined ? gl.createTexture() : null,
      };
      if (!cube || (legacy && (!texture.webgl || format === undefined))) {
        this.terrainMissing.add(id);
        this.textureSelectionDirty = true;
        return;
      }
      const size = cube.levels.reduce((total, level) => total + level.blocks.byteLength, 0);
      if (legacy) {
        gl.activeTexture(gl.TEXTURE0 + streetRoomCubeUnit);
        gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture.webgl);
        for (const [level, { side, blocks }] of cube.levels.entries()) {
          const stride = blocks.length / streetCubeFaceCount;
          for (let face = 0; face < streetCubeFaceCount; face++)
            gl.compressedTexImage2D(
              gl.TEXTURE_CUBE_MAP_POSITIVE_X + face,
              level,
              format!,
              side,
              side,
              0,
              blocks.subarray(face * stride, (face + 1) * stride),
            );
        }
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAX_LEVEL, cube.levels.length - 1);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
        gl.activeTexture(gl.TEXTURE1);
      }
      this.terrainTextures.set(id, texture);
      this.terrainTextureSizes.set(id, size);
      this.terrainTextureBytes += size;
      if (this.webgpuPreview?.acceptsStreamingSources) {
        this.nativeTextureRecipes.set(texture, { id, ground, kind: "roomCube" });
        this.webgpuPreview.installRoomCube(texture, cube, id);
      }
      this.trimTerrainTextures();
      return;
    }
    if (id.startsWith(terrainTexturePrefix)) {
      if (!this.terrainPending.delete(id)) return;
      const preview = this.webgpuPreview;
      if (packedTerrainHeight && preview && this.usesNativeRenderer) {
        const { levels, generateMips } = packedTerrainHeight;
        const inputBytes = levels.reduce((sum, level) => sum + level.channels.byteLength, 0);
        const bytes = generateMips ? Math.ceil((inputBytes * 4) / 3) : inputBytes;
        const texture: StreetTextureHandle = { webgl: null };
        this.nativeTextureRecipes.set(texture, { id, ground, kind: "terrainRG", channel: 2 });
        preview.installRoadHeight(texture, levels, generateMips, id);
        this.terrainTextures.set(id, texture);
        this.terrainTextureSizes.set(id, bytes);
        this.terrainTextureBytes += bytes;
        this.trimTerrainTextures();
        return;
      }
      const roomGlass = id.startsWith(roomGlassTexturePrefix);
      const weights = id.startsWith(terrainWeightPrefix);
      const blocksOnlyNormal =
        !image && this.usesNativeRenderer && id.startsWith(terrainNormalPrefix);
      const standaloneFormat =
        weights && compressed?.format === "bc1"
          ? this.gpuMaterialFormats.bc1
          : roomGlass && compressed?.format === "bc7"
            ? this.roomGlassCompression
            : undefined;
      if (
        compressed &&
        (standaloneFormat !== undefined ||
          (!legacy &&
            (blocksOnlyNormal ||
              (weights && compressed.format === "bc1") ||
              (roomGlass && compressed.format === "bc7"))))
      ) {
        const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
        const bytes = compressed.levels.reduce(
          (total, level) => total + level.blocks.byteLength,
          0,
        );
        if (legacy) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
          for (const [level, { width, height, blocks }] of compressed.levels.entries()) {
            gl.compressedTexImage2D(
              gl.TEXTURE_2D,
              level,
              standaloneFormat!,
              width,
              height,
              0,
              blocks,
            );
          }
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, compressed.levels.length - 1);
          gl.texParameteri(
            gl.TEXTURE_2D,
            gl.TEXTURE_MIN_FILTER,
            weights ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
          );
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        }
        if (weights) {
          if (legacy) {
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          }
          const { width, height } = compressed.levels[0],
            pixels = width * height;
          if (this.loading && pixels !== (this.terrainWeightSizes.get(id) ?? largestTerrainWeight))
            this.textureSelectionDirty = true;
          this.terrainWeightSizes.set(id, pixels);
        }
        this.terrainTextures.set(id, texture);
        this.terrainTextureSizes.set(id, bytes);
        this.terrainTextureBytes += bytes;
        this.stageNativeColor(
          texture,
          id,
          ground,
          null,
          compressed,
          weights || (blocksOnlyNormal && compressed.levels.length === 1),
          !weights && !blocksOnlyNormal,
        );
        this.trimTerrainTextures();
        return;
      }
      if (!image) {
        this.terrainMissing.add(id);
        this.textureSelectionDirty = true;
        return;
      }
      if (id.startsWith(materialMaskChainPrefix) && !this.materialMaskSlices.has(id)) {
        const slice = Math.min(15, Math.floor((image.rgba[1] * 16) / 255));
        // Linear filtering and generated mips cannot leave a shared slice bin.
        // Keep a margin for rounding to the next RGBA8 value.
        const low = Math.ceil((slice * 255) / 16),
          high = slice === 15 ? 255 : Math.ceil(((slice + 1) * 255) / 16) - 1;
        const withinSlice = [image, ...(image.authoredMips ?? [])].every(({ rgba }) => {
          for (let i = 1; i < rgba.length; i += 4)
            if (rgba[i] < low || rgba[i] > high) return false;
          return rgba.length > 0;
        });
        this.materialMaskSlices.set(id, withinSlice ? slice : null);
        if (withinSlice) this.textureSelectionDirty = true;
      }
      if (id.startsWith(terrainWeightPrefix)) {
        const pixels = image.width * image.height;
        if (this.loading && pixels !== (this.terrainWeightSizes.get(id) ?? largestTerrainWeight))
          this.textureSelectionDirty = true;
        this.terrainWeightSizes.set(id, pixels);
      }
      const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
      if (legacy) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
      }
      const normal = id.startsWith(terrainNormalPrefix);
      const twoChannels = normal || id.startsWith(terrainHeightPrefix);
      const tint = id.startsWith(terrainTintPrefix);
      const diffuse =
        id.startsWith(terrainTexturePrefix + "diffuse:") ||
        id.startsWith(terrainTexturePrefix + "native-color:") ||
        id.startsWith(authoredDiffusePrefix);
      const srgb = tint || diffuse || roomGlass;
      const baseLevelOnly = image.baseLevelOnly;
      const blockFormat = compressed && this.terrainColorBlockFormats(id)?.[compressed.format];
      const nativePacked =
        twoChannels && this.webgpuPreview && !compressed ? ([] as RoadHeightMip[]) : undefined;
      const uploadLevel = (level: number, { width, height, rgba }: StreetTextureImage) => {
        if (twoChannels) {
          const packed = terrainChannels({ width, height, rgba }, normal ? 0 : 2);
          if (legacy)
            gl.texImage2D(
              gl.TEXTURE_2D,
              level,
              gl.RG8,
              width,
              height,
              0,
              gl.RG,
              gl.UNSIGNED_BYTE,
              packed.channels,
            );
          if (!baseLevelOnly || level === 0) nativePacked?.push(packed);
        } else if (legacy)
          gl.texImage2D(
            gl.TEXTURE_2D,
            level,
            srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8,
            width,
            height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            rgba,
          );
      };
      if (legacy && twoChannels) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const mips = image.authoredMips ?? [];
      const authoredChain =
        roomGlass || mips.length > 0 || baseLevelOnly || id === streetBlueNoiseId;
      let bytes = 0;
      if (compressed && (blockFormat !== undefined || !legacy)) {
        for (const [level, { width, height, blocks }] of compressed.levels.entries()) {
          if (legacy)
            gl.compressedTexImage2D(gl.TEXTURE_2D, level, blockFormat!, width, height, 0, blocks);
          bytes += blocks.byteLength;
        }
        if (legacy)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, compressed.levels.length - 1);
      } else {
        uploadLevel(0, image);
        if (legacy) {
          if (authoredChain) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, mips.length);
          else gl.generateMipmap(gl.TEXTURE_2D);
        }
        for (const [level, mip] of mips.entries()) uploadLevel(level + 1, mip);
        const pixelBytes = twoChannels ? 2 : 4;
        bytes = authoredChain
          ? mips.reduce((size, mip) => size + mip.width * mip.height, image.width * image.height) *
            pixelBytes
          : Math.ceil((image.width * image.height * pixelBytes * 4) / 3);
      }
      if (legacy) {
        if (tint || id.startsWith(terrainWeightPrefix)) {
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          image.baseLevelOnly ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
        );
        if (
          this.anisotropy &&
          (diffuse ||
            id.startsWith(terrainTexturePrefix + "color:") ||
            id.startsWith(detailAtlasSlicePrefix))
        )
          gl.texParameterf(
            gl.TEXTURE_2D,
            this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
            Math.min(4, this.groundAnisotropy),
          );
        if (twoChannels) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      }
      if (nativePacked?.length) {
        this.nativeTextureRecipes.set(texture, {
          id,
          ground,
          kind: "terrainRG",
          channel: normal ? 0 : 2,
        });
        this.webgpuPreview?.installRoadHeight(texture, nativePacked, !authoredChain, id);
      } else if (id.startsWith(terrainParallaxControlPrefix))
        this.stageNativeRoadControl(texture, id, ground, image);
      else if (
        compressed ||
        tint ||
        diffuse ||
        roomGlass ||
        id === streetBlueNoiseId ||
        id.startsWith(terrainWeightPrefix) ||
        id.startsWith(terrainTexturePrefix + "color:") ||
        id.startsWith(detailAtlasSlicePrefix) ||
        id.startsWith(materialMaskChainPrefix) ||
        id.startsWith(materialMaskPrefix) ||
        id.startsWith(terrainTexturePrefix + "layer-control:")
      )
        this.stageNativeColor(
          texture,
          id,
          ground,
          image,
          compressed,
          Boolean(image.baseLevelOnly),
          srgb,
        );
      this.terrainTextures.set(id, texture);
      this.terrainTextureSizes.set(id, bytes);
      this.terrainTextureBytes += bytes;
      this.trimTerrainTextures();
      return;
    }
    const upgrade = this.materialMipUpgrades.get(id);
    if (!ground && upgrade !== undefined) {
      this.materialMipUpgrades.delete(id);
      if (!this.pending.delete(id)) return;
      const current = this.textures.get(id);
      if (current) {
        this.materialMipAttempts.set(current, upgrade);
        if (image || compressed) {
          if (image?.alphaCutout || compressed?.alphaCutout) this.alphaTextures.add(current);
          this.stageNativeColor(
            current,
            id,
            false,
            image,
            compressed,
            false,
            false,
            false,
            mipSide,
            true,
          );
        }
      }
      return;
    }
    const close = id.startsWith(closeMaterialPrefix),
      canopy = id.startsWith(canopyAtlasPrefix);
    const key = close ? id.slice(closeMaterialPrefix.length) : id;
    const roadColor = key.startsWith(roadSurfacePrefix);
    const textures = canopy
      ? this.canopyTextures
      : close
        ? this.closeTextures
        : ground
          ? this.groundTextures
          : this.textures;
    if (close) {
      if (!this.closeRequested.delete(key)) return;
      if (!this.closeWanted.has(key)) return;
      if (this.webgpuPreview?.acceptsStreamingSources) this.textureSelectionDirty = true;
    } else if (
      !(canopy ? this.canopyPending : ground ? this.groundPending : this.pending).delete(id)
    )
      return;
    if (
      !ground &&
      !close &&
      !canopy &&
      this.foregroundRoadPending.delete(id) &&
      !this.foregroundRoadPending.size
    )
      this.textureSelectionDirty = true;
    if (roadHeightMips?.length) {
      const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
      if (legacy) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        for (const [level, { width, height, channels }] of roadHeightMips.entries())
          gl.texImage2D(
            gl.TEXTURE_2D,
            level,
            gl.RG8,
            width,
            height,
            0,
            gl.RG,
            gl.UNSIGNED_BYTE,
            channels,
          );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, roadHeightMips.length - 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      }
      textures.set(key, texture);
      if (this.webgpuPreview?.acceptsStreamingSources) {
        this.nativeTextureRecipes.set(texture, { id, ground, kind: "roadHeight", authored: true });
        this.webgpuPreview.installRoadHeight(texture, roadHeightMips, false, id);
      }
      return;
    }
    const roadLuminance = compressed?.roadColorLuminance;
    const compressedFormat = compressed
      ? (roadLuminance === undefined ? this.gpuMaterialFormats : this.gpuRoadColorFormats)[
          compressed.format
        ]
      : undefined;
    if (compressed && (!legacy || compressedFormat)) {
      const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
      const mask = id.startsWith(roadWeightPrefix);
      const height = id.startsWith(roadHeightPrefix);
      if (legacy) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
        for (const [level, { width, height, blocks }] of compressed.levels.entries())
          gl.compressedTexImage2D(
            gl.TEXTURE_2D,
            level,
            compressedFormat!,
            width,
            height,
            0,
            blocks,
          );
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, compressed.levels.length - 1);
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          mask ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
        );
        if (!mask && !height && this.anisotropy)
          gl.texParameterf(
            gl.TEXTURE_2D,
            this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
            Math.min(4, this.groundAnisotropy),
          );
      }
      if (height) this.compressedRoadHeights.add(texture);
      if (roadLuminance !== undefined) this.roadColorLuminance.set(texture, roadLuminance);
      const resident = this.textures.get(key);
      if (compressed.alphaCutout || (resident && this.alphaTextures.has(resident)))
        this.alphaTextures.add(texture);
      textures.set(key, texture);
      if (!canopy) this.stageNativeColor(texture, id, ground, null, compressed, mask, false);
      return;
    }
    if (image && id.startsWith(dynamicTerrainPrefix)) {
      const limit =
        this.webgpuPreview?.maxTextureDimension2D ??
        (gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 0);
      if (image.width > limit || image.height > limit) image = null;
    }
    if (!image) {
      // Keep failed lookups until an explicit texture refresh. The number of
      // resident textures can exceed the old cap in dense views, which made
      // the queue repeatedly retry visible materials it had already checked.
      textures.set(key, null);
      this.textureSelectionDirty = true;
      return;
    }
    const texture: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
    if (legacy) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
    }
    const roadHeight = id.startsWith(roadHeightPrefix);
    const roadSurfaceTint = id.startsWith(roadSurfaceTintPrefix);
    const srgb = id.startsWith(roadTintPrefix) || roadSurfaceTint;
    if (roadHeight) {
      const channels = roadHeightBlueAlpha(image.rgba);
      if (this.webgpuPreview?.acceptsStreamingSources) {
        this.nativeTextureRecipes.set(texture, { id, ground, kind: "roadHeight", authored: false });
        this.webgpuPreview.installRoadHeight(
          texture,
          [{ width: image.width, height: image.height, channels }],
          !image.baseLevelOnly,
          id,
        );
      }
      if (legacy) {
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RG8,
          image.width,
          image.height,
          0,
          gl.RG,
          gl.UNSIGNED_BYTE,
          channels,
        );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      }
    } else if (id.startsWith(roadControlPrefix)) {
      this.stageNativeRoadControl(texture, id, ground, image);
      if (legacy) {
        const red = new Uint8Array(image.width * image.height);
        for (let i = 0; i < red.length; i++) red[i] = image.rgba[i * 4];
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.R8,
          image.width,
          image.height,
          0,
          gl.RED,
          gl.UNSIGNED_BYTE,
          red,
        );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      }
    } else if (legacy)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8,
        image.width,
        image.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        image.rgba,
      );
    const refinedRoadColor = close && roadColor;
    const authoredMips =
      ground || refinedRoadColor || roadSurfaceTint || id.startsWith(nativeCanopyAtlasPrefix)
        ? image.authoredMips
        : undefined;
    if (legacy) {
      if (canopy || id.startsWith(roadTintPrefix) || id.startsWith(roadControlPrefix)) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }
      if ((ground || roadSurfaceTint) && authoredMips?.length)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, authoredMips.length);
      if (id.startsWith(nativeCanopyAtlasPrefix))
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MAX_LEVEL,
          authoredMips?.length ??
            Math.max(0, Math.floor(Math.log2(Math.min(image.width, image.height) / 16))),
        );
      gl.texParameteri(
        gl.TEXTURE_2D,
        gl.TEXTURE_MIN_FILTER,
        image.baseLevelOnly ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR,
      );
      if (image.baseLevelOnly) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
      if (!roadHeight && !roadSurfaceTint && !image.baseLevelOnly && this.anisotropy)
        gl.texParameterf(
          gl.TEXTURE_2D,
          this.anisotropy.TEXTURE_MAX_ANISOTROPY_EXT,
          ground && !roadColor ? this.groundAnisotropy : Math.min(4, this.groundAnisotropy),
        );
      if (authoredMips?.length) {
        const tail = authoredMips.at(-1)!;
        // Projected roads still use a 1×1 color reference. Keep the generated
        // tail below the last authored level for that approximation.
        if (refinedRoadColor && Math.max(tail.width, tail.height) > 1)
          gl.generateMipmap(gl.TEXTURE_2D);
        for (const [index, mip] of authoredMips.entries())
          gl.texImage2D(
            gl.TEXTURE_2D,
            index + 1,
            srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8,
            mip.width,
            mip.height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            mip.rgba,
          );
      } else if (!image.baseLevelOnly) gl.generateMipmap(gl.TEXTURE_2D);
    }
    if (image.alphaCutout) this.alphaTextures.add(texture);
    textures.set(key, texture);
    if (id.startsWith(dynamicTerrainPrefix)) this.textureSelectionDirty = true;
    if (this.webgpuPreview && image.sectorRelief) {
      this.sectorReliefs.set(texture, {
        image: image.sectorRelief,
        packed: { webgl: null },
        atlasIds: image.sectorRelief.slices.map((slice) => detailAtlasSlicePrefix + slice),
      });
      this.textureSelectionDirty = true;
    }
    if (textures === this.groundTextures)
      this.terrainThumbnails.install(texture, image, image.authoredMips);
    if (
      (!canopy || id.startsWith(nativeCanopyAtlasPrefix)) &&
      !roadHeight &&
      !id.startsWith(roadControlPrefix)
    )
      this.stageNativeColor(
        texture,
        id,
        ground,
        image,
        undefined,
        false,
        srgb,
        authoredMips === image.authoredMips,
        mipSide,
      );
    if (
      !close &&
      !canopy &&
      !ground &&
      image.detailNormal?.length === image.width * image.height * 2
    ) {
      const normal: StreetTextureHandle = { webgl: legacy ? gl.createTexture() : null };
      if (legacy) {
        gl.bindTexture(gl.TEXTURE_2D, normal.webgl);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RG8,
          image.width,
          image.height,
          0,
          gl.RG,
          gl.UNSIGNED_BYTE,
          image.detailNormal,
        );
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
      this.detailNormals.set(texture, normal);
      if (this.webgpuPreview?.acceptsStreamingSources) {
        this.nativeTextureRecipes.set(normal, { id, ground, kind: "generatedNormal" });
        this.webgpuPreview.installRoadHeight(
          normal,
          [{ width: image.width, height: image.height, channels: image.detailNormal }],
          true,
          id,
        );
      }
    }
  }

  private textureProjector(camera: StreetStreamView) {
    const previous = this.textureProjections;
    if (previous && sameStreetOcclusionView(camera, previous.camera)) return previous.project;
    // Texture arrivals can rebuild priorities without changing the view.
    // Located chunk and span bounds are replaced when geometry is relocated.
    const sampledCamera: StreetStreamView = { ...camera, eye: [...camera.eye] };
    const project = streetScreenProjector(sampledCamera);
    const projections = new WeakMap<Bounds, NonNullable<ReturnType<typeof project>> | null>();
    const cachedProject = (bounds: Bounds) => {
      const cached = projections.get(bounds);
      if (cached !== undefined) return cached ?? undefined;
      const rectangle = project(bounds);
      projections.set(bounds, rectangle ?? null);
      return rectangle;
    };
    this.textureProjections = {
      camera: sampledCamera,
      project: cachedProject,
      surfaces: [],
    };
    return cachedProject;
  }

  private centerSurfaceCandidates(
    visible: readonly Chunk[],
    occluded?: ReadonlySet<Chunk>,
  ): CenterSurfaceCandidates {
    const grouped = new Map<VisibilityCell, Chunk[]>();
    const ungrouped: Chunk[] = [];
    for (const chunk of visible) {
      const { mesh, visibilityCell } = chunk;
      if (
        !mesh.appearance?.spans.length ||
        mesh.kind === "foliage" ||
        mesh.kind === "skyline" ||
        occluded?.has(chunk) ||
        this.superseded(mesh)
      )
        continue;
      if (!visibilityCell) ungrouped.push(chunk);
      else {
        const group = grouped.get(visibilityCell);
        if (group) group.push(chunk);
        else grouped.set(visibilityCell, [chunk]);
      }
    }
    return { grouped, ungrouped };
  }

  private closestCenterSurface(
    { grouped, ungrouped }: CenterSurfaceCandidates,
    ray: ReturnType<typeof streetCenterSurface>,
    sample: number,
  ) {
    const caches = this.textureProjections!.surfaces;
    const cached = (caches[sample] ??= new WeakMap());
    const candidates: { chunk: Chunk; entry: number }[] = [];
    const append = (chunks: readonly Chunk[]) => {
      for (const chunk of chunks) {
        const entry = ray.boundsEntry(chunk.bounds, Infinity);
        if (entry !== undefined) candidates.push({ chunk, entry });
      }
    };
    append(ungrouped);
    for (const [cell, chunks] of grouped) if (ray.intersects(cell.bounds, Infinity)) append(chunks);
    // Trace near bounds first so an actual surface can rule out every model
    // behind it. Bounds alone cannot prove a hit through a doorway or hole.
    candidates.sort((a, b) => a.entry - b.entry);
    let nearest: CenterSurfaceHit | null = null;
    for (const { chunk, entry } of candidates) {
      if (nearest && entry > nearest.depth) break;
      const { mesh } = chunk;
      let hit = cached.get(chunk);
      if (hit === undefined) {
        hit = null;
        let closestDepth = Infinity;
        const spans = (mesh.appearance?.spans ?? []).flatMap((span, index) =>
          span.overlay || span.water || span.cutout ? [] : [{ span, index }],
        );
        let ranges = this.focusTriangleRanges.get(chunk);
        // A roller can deform its vertex stream in place between renders.
        if (!ranges && !mesh.roller) {
          ranges = [];
          this.focusTriangleRanges.set(chunk, ranges);
        }
        const trace = (local: Pick<typeof ray, "intersects" | "boundsEntry" | "depth">) => {
          for (const { index, span } of spans) {
            const bounds = mesh.instances ? span.textureBounds : chunk.spanBounds?.[index];
            if (bounds && !local.intersects(bounds, closestDepth)) continue;
            const range =
              ranges && span.count >= streetStreamingFocus.minimumIndexedTriangles * 3
                ? (ranges[index] ??= new StreetFocusTriangleRange(
                    mesh.vertices,
                    mesh.indices,
                    span.first,
                    span.count,
                  ))
                : undefined;
            const depth = range
              ? range.depth(local, closestDepth)
              : local.depth(mesh.vertices, mesh.indices, span.first, span.count, closestDepth);
            if (depth < closestDepth) {
              closestDepth = depth;
              hit = { chunk, span, depth };
            }
          }
        };
        if (!mesh.instances) trace(ray);
        else if (spans.length) {
          const { poses, affine } = mesh.instances;
          const stride = (affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
            .strideFloats;
          const poseRay = affine ? ray.affinePose : ray.rigidPose;
          for (const { bounds, first, count } of chunk.tiles ?? [
            { bounds: chunk.bounds, first: 0, count: poses.length / stride },
          ]) {
            if (!ray.intersects(bounds, closestDepth)) continue;
            for (let at = first * stride; at < (first + count) * stride; at += stride) {
              const local = poseRay(poses, at);
              if (local) trace(local);
            }
          }
        }
        cached.set(chunk, hit);
      }
      if (
        hit &&
        (!nearest ||
          hit.depth < nearest.depth ||
          (hit.depth === nearest.depth && compareKeys(chunk.mesh.id, nearest.chunk.mesh.id) < 0))
      )
        nearest = hit;
    }
    return nearest;
  }

  private matchFocusCutouts(
    camera: StreetStreamView,
    visible: readonly Chunk[],
    rendered: ReadonlyMap<Chunk, StreetFocusCutoutDraw[]>,
    { width, height, focus }: StreetDepthTiles,
    occluded?: ReadonlySet<Chunk>,
  ) {
    if (!focus?.length || !rendered.size) return [];
    const { surfaceSamples, surfaceDepthTolerance } = streetStreamingFocus;
    const { scale, near, far } = streetCameraClipDepths(camera);
    const pixel = (size: number, coord: number) =>
      Math.floor(Math.fround(size * Math.fround(0.5 + Math.fround(coord) * 0.5)));
    this.textureProjector(camera);
    const candidates = this.centerSurfaceCandidates(visible, occluded);
    return surfaceSamples.map(([x, y], sample) => {
      const depth = focus[sample];
      if (!(depth >= 0 && depth < 1)) return;
      const ndcX = (2 * (pixel(width, x) + 0.5)) / width - 1;
      const ndcY = 1 - (2 * (pixel(height, -y) + 0.5)) / height;
      const ray = streetCenterSurface(camera, ndcX, ndcY);
      // Keep pixel-aligned cache entries separate from the nominal streaming rays.
      const opaque = this.closestCenterSurface(candidates, ray, sample + surfaceSamples.length);
      if (
        opaque &&
        Math.abs(scale - streetNearPlane / opaque.depth - depth) <= surfaceDepthTolerance
      )
        return;
      const min = Math.max(near, streetNearPlane / (scale - depth + surfaceDepthTolerance));
      const max =
        streetNearPlane / Math.max(streetNearPlane / far, scale - depth - surfaceDepthTolerance);
      let match: CenterSurfaceHit | undefined;
      for (const [chunk, draws] of rendered) {
        if (!ray.intersects(chunk.bounds, max, min)) continue;
        const { mesh } = chunk;
        for (const [index, span] of (mesh.appearance?.spans ?? []).entries()) {
          if (span.overlay || span.water || !span.texture) continue;
          const bounds = mesh.instances ? span.textureBounds : chunk.spanBounds?.[index];
          let hit = max;
          const trace = (local: Pick<typeof ray, "intersects" | "depth">) => {
            if (bounds && !local.intersects(bounds, hit, min)) return;
            hit = local.depth(mesh.vertices, mesh.indices, span.first, span.count, hit, min);
          };
          for (const draw of draws) {
            // Ordinary draws can merge adjacent spans with the same inputs.
            if (span.first < draw.first || span.first + span.count > draw.first + draw.count)
              continue;
            if (!mesh.instances) {
              trace(ray);
              continue;
            }
            const { affine, poses } = mesh.instances;
            const stride = (affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
              .strideFloats;
            const poseRay = affine ? ray.affinePose : ray.rigidPose;
            for (const tile of chunk.tiles ?? [
              { bounds: chunk.bounds, first: 0, count: poses.length / stride },
            ]) {
              if (!ray.intersects(tile.bounds, hit, min)) continue;
              for (let instance = tile.first; instance < tile.first + tile.count; instance++) {
                if (
                  draw.ranges &&
                  !draw.ranges.some(
                    ({ first, count }) => instance >= first && instance < first + count,
                  )
                )
                  continue;
                const offset = instance * stride;
                const shape = draw.canopy;
                if (shape && !streetCanopyFocusPlacement(mesh, poses, offset, camera.eye, shape))
                  continue;
                const local = poseRay(poses, offset);
                if (!local) continue;
                if (!shape) trace(local);
                else {
                  const { indicesPerBand } = streetImposterBandGeometry;
                  for (
                    let at = span.first;
                    at + indicesPerBand <= span.first + span.count;
                    at += indicesPerBand
                  )
                    hit = streetCanopyCardDepth(
                      local.eye,
                      local.direction,
                      mesh,
                      mesh.indices[at],
                      shape,
                      min,
                      hit,
                    );
                }
              }
            }
          }
          if (hit >= max) continue;
          if (match) return;
          match = { chunk, span, depth: hit };
        }
      }
      return match;
    });
  }

  private prepareTextures(
    visible: Chunk[],
    camera: StreetStreamView,
    inView: (bounds: Bounds, horizon: number) => boolean,
    fallbackAtlases: readonly string[],
    deferEdgeSamples: boolean,
    garageHidden?: (chunk: Chunk) => boolean,
    occluded?: ReadonlySet<Chunk>,
  ) {
    const eye = camera.eye;
    const [x, y, z] = eye;
    const nativeRenderer = this.usesNativeRenderer;
    const projectedBounds = this.textureProjector(camera);
    const focus = streetFocusPriority(camera, projectedBounds);
    const { surfaceSamples: samples, centerSurfaceSamples } = streetStreamingFocus;
    const proof = this.focusCutoutProof;
    const cutoutHits =
      proof && proof.plan === this.visibilityPlan && sameStreetOcclusionView(camera, proof.camera)
        ? proof.hits
        : undefined;
    const sampledChunks = new Map<Chunk, number>();
    const sampledSpans = new Map<StreetDrawSpan, number>();
    const debugChunkAnchors = this.streamingDebug && new Map<Chunk, readonly [number, number]>();
    const debugSpanAnchors =
      this.streamingDebug && new Map<StreetDrawSpan, readonly [number, number]>();
    const sampledPages = new Map<string, number>();
    const sampledOuterPages = new Map<string, number>();
    const sampledLayers = new Map<TerrainLayers, number>();
    const sampledRoads = new Map<RoadLayers, number>();
    const sampledGround = new Map<string, number>();
    const sampledMaterials = new Map<string, number>();
    const sampledPropMaterials = new Map<string, number>();
    const sampledCutoutNormals = new Map<string, number>();
    const sampledCanopies = new Map<string, number>();
    const promote = <Key>(ranks: Map<Key, number>, key: Key, rank: number) => {
      if (rank < (ranks.get(key) ?? Infinity)) ranks.set(key, rank);
    };
    const candidates = this.centerSurfaceCandidates(visible, occluded);
    const traceSample = (index: number) => {
      const [screenX, screenY] = samples[index];
      const hit = cutoutHits?.[index];
      return hit && visible.includes(hit.chunk) && !occluded?.has(hit.chunk)
        ? hit
        : (this.closestCenterSurface(
            candidates,
            streetCenterSurface(camera, screenX, screenY),
            index,
          ) ?? undefined);
    };
    const centerHits = Array.from({ length: centerSurfaceSamples }, (_, index) =>
      traceSample(index),
    );
    const edgeCount = samples.length - centerSurfaceSamples;
    if (!deferEdgeSamples) {
      this.edgeFocusCursor = 0;
      for (let index = 0; index < edgeCount; index++)
        this.edgeFocusHits[index] = traceSample(centerSurfaceSamples + index);
    } else {
      const deadline = performance.now() + streetStreamingFocus.movingEdgeBudgetMilliseconds;
      for (let i = 0; i < streetStreamingFocus.movingEdgeSamplesPerPlan; i++) {
        const index = this.edgeFocusCursor;
        this.edgeFocusHits[index] = traceSample(centerSurfaceSamples + index);
        this.edgeFocusCursor = (index + 1) % edgeCount;
        if (performance.now() >= deadline) break;
      }
    }
    for (const [index, [screenX, screenY]] of samples.entries()) {
      const hit =
        index < centerSurfaceSamples
          ? centerHits[index]
          : this.edgeFocusHits[index - centerSurfaceSamples];
      if (
        hit &&
        index >= centerSurfaceSamples &&
        deferEdgeSamples &&
        (!visible.includes(hit.chunk) ||
          occluded?.has(hit.chunk) ||
          this.superseded(hit.chunk.mesh))
      )
        continue;
      if (!hit) continue;
      const { chunk, span, depth } = hit;
      const rank = index === 0 ? -1 : -1 / (1 + depth);
      const outer = index >= centerSurfaceSamples;
      for (const page of [
        span.texture,
        span.terrain?.sectorBlendPage,
        this.sectorTerrainDetail ? span.terrain?.sectorPage : undefined,
      ])
        if (page?.startsWith(dynamicTerrainPrefix))
          promote(outer ? sampledOuterPages : sampledPages, page, rank);
      if (outer) continue;
      if (rank < (sampledChunks.get(chunk) ?? Infinity))
        debugChunkAnchors?.set(chunk, [screenX, screenY]);
      if (rank < (sampledSpans.get(span) ?? Infinity))
        debugSpanAnchors?.set(span, [screenX, screenY]);
      promote(sampledChunks, chunk, rank);
      promote(sampledSpans, span, rank);
      if (span.terrain) promote(sampledLayers, span.terrain, rank);
      if (span.road) promote(sampledRoads, span.road, rank);
      if (span.texture) {
        const ground = span.ground ?? chunk.mesh.kind === "terrain";
        const visibleMaterials = span.texture.startsWith(nativeCanopyAtlasPrefix)
          ? sampledCanopies
          : ground
            ? sampledGround
            : sampledMaterials;
        promote(visibleMaterials, span.texture, rank);
      }
      if (
        (hit === cutoutHits?.[index] || span.unsupportedEffect === vehiclePropPaintEffect) &&
        span.bump &&
        chunk.mesh.terrainTangents &&
        this.lightingMaterials &&
        (chunk.mesh.kind !== "foliage" || this.webgpuPreview?.authoredTreeNormals)
      )
        promote(sampledCutoutNormals, span.bump, rank);
    }
    const chunkFocus = (chunk: Chunk) => {
      if (occluded?.has(chunk)) return Infinity;
      const sampled = sampledChunks.get(chunk);
      if (sampled !== undefined) return sampled;
      let score = Infinity;
      for (const tile of chunk.tiles ?? [])
        if (inView(tile.bounds, chunk.horizon)) score = Math.min(score, focus(tile.bounds));
      return Number.isFinite(score) ? score : focus(chunk.bounds);
    };
    const distance = ([left, bottom, , right, top]: Bounds) =>
      Math.max(0, left - x, x - right) ** 2 + Math.max(0, bottom - y, y - top) ** 2;
    const ordered = visible
      .map((chunk) => ({ chunk, range: chunkFocus(chunk) }))
      .sort(
        (a, b) =>
          Number(a.chunk.mesh.kind === "skyline") - Number(b.chunk.mesh.kind === "skyline") ||
          comparePriority(a.range, b.range) ||
          compareKeys(a.chunk.mesh.id, b.chunk.mesh.id),
      )
      .map(({ chunk }) => chunk);
    this.canopyWanted = new Set(textureOrder(sampledCanopies));
    for (const { mesh, textureDemand } of ordered) {
      if (mesh.vegetation === undefined) continue;
      for (const id of textureDemand?.canopy ?? []) this.canopyWanted.add(id);
    }
    // Fill the visible queue first, then retain the textures for resident
    // packed groups so a quick turn can use their atlases immediately.
    for (const chunk of this.chunks.values()) {
      const { mesh, textureDemand } = chunk;
      if (!mesh.packedSlodCenter) continue;
      const hidden = garageHidden?.(chunk);
      for (const id of textureDemand?.canopy ?? [])
        if (!hidden || this.canopyTextures.has(id) || this.canopyPending.has(id))
          this.canopyWanted.add(id);
    }
    const roadDetailVisible = streetFrustum(camera, 1, roadDetailFarDepth);
    const dynamic = new Map<string, number>();
    if (this.streamingDebug) {
      this.streamingDebug.camera = camera;
      const items: StreamingDebugItem[] = [];
      for (const chunk of ordered) {
        const { mesh, bounds } = chunk;
        if (
          mesh.kind === "collision" ||
          mesh.kind === "navigation" ||
          occluded?.has(chunk) ||
          this.superseded(mesh)
        )
          continue;
        const spans = mesh.appearance?.spans ?? [];
        const splitTerrain = mesh.kind === "terrain" && mesh.replaces && spans.length;
        if (!splitTerrain)
          items.push({
            chunk,
            bounds,
            range: chunkFocus(chunk),
            anchor: debugChunkAnchors?.get(chunk),
          });
        for (const [index, span] of spans.entries()) {
          if (span.overlay) {
            if (span.noDecalColor || this.webgpuPreview?.decalsEnabled === false) continue;
          } else if (!splitTerrain) continue;
          const extent = chunk.spanBounds?.[index] ?? (span.overlay ? bounds : undefined);
          if (!extent || !inView(extent, streetHorizon)) continue;
          items.push({
            chunk,
            span,
            bounds: extent,
            range: sampledSpans.get(span) ?? focus(extent),
            anchor: debugSpanAnchors?.get(span),
          });
        }
      }
      items.sort(
        (a, b) =>
          Number(a.chunk.mesh.kind === "skyline") - Number(b.chunk.mesh.kind === "skyline") ||
          comparePriority(a.range, b.range) ||
          compareKeys(a.chunk.mesh.id, b.chunk.mesh.id),
      );
      this.streamingDebug.items = items;
    }
    function rankPage(id: string, bounds: Bounds) {
      const near = sampledPages.get(id) ?? focus(bounds);
      if (near >= (dynamic.get(id) ?? Infinity)) return;
      dynamic.set(id, near);
    }
    const visibleSectorPages =
      nativeRenderer && this.sectorTerrainDetail ? new Set<string>() : undefined;
    for (const { textureBounds, sectorPageBounds } of ordered) {
      if (visibleSectorPages && sectorPageBounds)
        for (const [id, bounds] of sectorPageBounds) {
          if (this.textures.get(id) === null || !roadDetailVisible(bounds)) continue;
          visibleSectorPages.add(id);
          rankPage(id, bounds);
        }
      if (!textureBounds) continue;
      for (const [id, bounds] of textureBounds) {
        if (this.textures.get(id) === null || !inView(bounds, streetHorizon)) continue;
        rankPage(id, bounds);
      }
    }
    const rankedPages = textureOrder(dynamic, dynamicTextureLimit);
    // Edge hits can recover a page that missed the bounds-only cutoff. Keep
    // the first lookahead batch for the center and nearest geometry.
    const edgePages = textureOrder(sampledOuterPages).filter((id) => dynamic.has(id));
    const nearbyDynamic = [
      ...new Set([
        ...rankedPages.slice(0, streetTexturePlanning.terrainPagesInFlight),
        ...edgePages,
        ...rankedPages,
      ]),
    ].slice(0, dynamicTextureLimit);
    const rankedRoads: { group: NonNullable<Chunk["groundRoads"]>[number]; range: number }[] = [];
    for (const chunk of visible)
      for (const group of chunk.groundRoads ?? []) {
        if (inView(group.bounds, streetHorizon))
          rankedRoads.push({ group, range: sampledRoads.get(group.road) ?? focus(group.bounds) });
      }
    rankedRoads.sort(
      (a, b) =>
        comparePriority(a.range, b.range) ||
        compareKeys(a.group.road.textures[0], b.group.road.textures[0]),
    );
    const groundRoads = rankedRoads.map(({ group }) => group);
    this.groundPlan = this.planTextureSet(ordered, true, [], [], textureOrder(sampledGround));
    this.webgpuPreview?.setGroundTextureDemand(this.groundPlan.wanted);
    const materials = new Map<string, number>(),
      nearbyMaterials = new Map<string, number>(),
      nearbyGroundMaterials = new Map<string, number>(),
      decals = new Map<string, number>();
    const visibleFacades = new Map<string, number>(),
      visiblePanels = new Map<string, number>(),
      closeMaterials = new Map<string, number>();
    const skylineCloseMaterials = new Map<string, number>();
    const nativeSkylineScores = this.webgpuPreview?.acceptsStreamingSources
      ? new Map<string, number>()
      : undefined;
    const nearbyProps: { range: number; surface: string; other: string[] }[] = [];
    const skylineMaterials = new Map<string, number>(),
      lowSkylineMaterials = new Map<string, number>(),
      waterDecals = new Map<string, number>();
    const waterCoverage =
      rendererReview.waterHeightCoverage && this.webgpuPreview?.acceptsStreamingSources
        ? new Map<string, number>()
        : undefined;
    const objectNormals = new Map(sampledCutoutNormals);
    const layeredMaterials: { ids: string[]; score: number; focus?: number }[] = [];
    const onScreen = streetFrustum(camera);
    const mipTargets = new Map<string, number>();
    function materialScore(bounds: Bounds, range: number, visible: boolean) {
      const [x0, y0, z0, x1, y1, z1] = bounds;
      const dx = x1 - x0,
        dy = y1 - y0,
        dz = z1 - z0;
      return (
        (Math.max(dx * dy, dx * dz, dy * dz) / (25 + range)) *
        (visible ? 1 + 0.9 / (1 + range / 1024) : 0.12)
      );
    }
    const roadNormalVisible = streetFrustum(camera, 1, 32);
    const nativeSurfaceSources = this.webgpuPreview ? new Set<string>() : undefined;
    const nativeEarlySurfaceSources = nativeSurfaceSources && new Set<string>();
    for (const id of nearbyDynamic) {
      nativeEarlySurfaceSources?.add(id);
      if (visibleSectorPages?.has(id)) nativeSurfaceSources?.add(id);
    }
    const nativeRoadDecalMaskGroups =
      nativeSurfaceSources && new Map<string, { ids: [string, string]; score: number }>();
    const nativeVisibleRoadDecals =
      nativeSurfaceSources && new Map<string, { ids: string[]; score: number }>();
    type ProjectedInputs = {
      ids: string[];
      area: number;
      glass?: true;
      compactDirt?: string;
      instanced?: true;
    };
    const nativeRoomGroups = nativeSurfaceSources && new Map<string, ProjectedInputs>();
    const nativeLayeredFacades = new Map<string, ProjectedInputs>();
    const nativeOpaqueFacades = new Map<string, ProjectedInputs>();
    const nativeDistantFacades = nativeSurfaceSources && new Map<string, ProjectedInputs>();
    const nativePaletteCutoutFacades = new Map<string, ProjectedInputs>();
    const nativePalettePropGroups = new Map<string, ProjectedInputs>();
    const nativeCoarsePropGroups = new Map<string, ProjectedInputs>();
    const closePropInputs = new Set<string>();
    const nativeExteriorDecals = nativeSurfaceSources && new Map<string, number>();
    const nativeLayeredExteriorDecals = nativeSurfaceSources && new Map<string, ProjectedInputs>();
    const nativeSignGroups = new Map<string, ProjectedInputs>();
    const nativeFoliageGroups = new Map<string, ProjectedInputs>();
    const nativeMixedFoliageGroups = new Map<string, ProjectedInputs>();
    const nativeCanopyScores = nativeSurfaceSources && new Map<string, number>();
    const compactMaterialSides = new Map<string, number>();
    const recordFacade = (
      groups: typeof nativeLayeredFacades,
      ids: string[],
      extent: Bounds,
      compactDirt?: string,
      instanced?: true,
    ) => {
      const screen = projectedBounds(extent);
      if (!screen) return;
      const [x0, y0, x1, y1] = screen;
      const area =
        Math.max(0, Math.min(1, x1) - Math.max(-1, x0)) *
        Math.max(0, Math.min(1, y1) - Math.max(-1, y0));
      const score =
        area /
        (1 + Math.sqrt(streetDistance(extent, camera.eye)) / streetWebgpuNearPropPrefetchMeters);
      const key = ids.join(",");
      const previous = groups.get(key);
      if (score > (previous?.area ?? 0))
        groups.set(key, {
          ids,
          area: score,
          compactDirt,
          instanced: instanced || previous?.instanced,
        });
      else if (instanced && previous) previous.instanced = true;
    };
    const nearPaletteProps = new Map<string, { range: number; bump?: string; mask?: string }>();
    const visibleAffine =
      nativeSurfaceSources && new Map<string, { score: number; bump?: string }>();
    const visibleRigid =
      nativeSurfaceSources && new Map<string, { score: number; bump?: string }>();
    const visibleFoliage =
      nativeSurfaceSources && new Map<string, { score: number; bump?: string }>();
    const visiblePackedGrass =
      nativeSurfaceSources && new Map<string, { score: number; bump?: string }>();
    const nearNativeMesh =
      nativeSurfaceSources && streetFrustum(camera, 1, streetWebgpuMeshRecovery.foliageRangeMeters);
    for (const { road, bounds } of groundRoads) {
      const near = roadNormalVisible(bounds);
      // Distant visible roads still need the authored base layers and height blend.
      if (nativeSurfaceSources && !near && onScreen(bounds, streetHorizon)) {
        for (const key of road.textures)
          nativeSurfaceSources.add(this.closeTextures.get(key) ? closeMaterialPrefix + key : key);
        for (const key of road.height?.textures ?? []) if (key) nativeSurfaceSources.add(key);
        if (road.tint && !road.tint.surfaceAlpha) nativeSurfaceSources.add(road.tint.texture);
      }
      if (nativeSurfaceSources && near) {
        for (const key of road.textures) {
          nativeSurfaceSources.add(key);
          nativeSurfaceSources.add(closeMaterialPrefix + key);
        }
        for (const key of road.height?.textures ?? []) if (key) nativeSurfaceSources.add(key);
        for (const key of road.normals?.textures ?? []) nativeSurfaceSources.add(key);
        for (const key of road.detail?.textures ?? []) nativeSurfaceSources.add(key);
        if (road.tint) nativeSurfaceSources.add(road.tint.texture);
        if (road.parallax) nativeSurfaceSources.add(road.parallax.texture);
      }
      if (road.detail && roadDetailVisible(bounds))
        layeredMaterials.push({
          ids: [...new Set(road.detail.textures)],
          score: materialScore(bounds, streetDistance(bounds, camera.eye), true),
          focus: sampledRoads.get(road),
        });
      if (road.normals && near) {
        this.terrainDetailSupported ??= Boolean(
          this.webgpuPreview ||
          (this.gl &&
            this.gl.getParameter(this.gl.MAX_TEXTURE_IMAGE_UNITS) > terrainDetailUnits[3]),
        );
        if (this.terrainDetailSupported)
          layeredMaterials.push({
            ids: [...new Set(road.normals.textures)],
            score: materialScore(bounds, streetDistance(bounds, camera.eye), true),
            focus: sampledRoads.get(road),
          });
      }
    }
    for (const chunk of visible) {
      const { mesh, bounds, spanBounds, textureDemand } = chunk;
      if (
        nativeCanopyScores &&
        mesh.kind === "foliage" &&
        mesh.instances?.affine &&
        !mesh.packedSlodCenter &&
        mesh.appearance?.spans.length === 1 &&
        onScreen(bounds, meshHorizon(mesh))
      ) {
        const id = mesh.appearance.spans[0].texture;
        if (id?.startsWith(nativeCanopyAtlasPrefix)) {
          const score = materialScore(bounds, streetDistance(bounds, camera.eye), true);
          nativeCanopyScores.set(id, Math.max(score, nativeCanopyScores.get(id) ?? 0));
        }
      }
      if (nearNativeMesh && !mesh.roller) {
        const horizon = meshHorizon(mesh);
        const selected =
          mesh.kind === "prop" &&
          mesh.instances?.affine &&
          !mesh.packedSlodCenter &&
          !mesh.packedVegetationTint
            ? visibleAffine
            : nearNativeMesh(bounds) && nativeMeshFoliage(mesh)
              ? mesh.packedVegetationTint
                ? visiblePackedGrass
                : visibleFoliage
              : undefined;
        const groupInputs = selected && selected === visibleFoliage ? new Set<string>() : undefined;
        let hasOpaque = false,
          hasCutout = false;
        if (selected && onScreen(bounds, horizon))
          for (const index of textureDemand?.nativeMeshSpans ?? []) {
            const span = mesh.appearance!.spans[index];
            const { texture } = span;
            const bump =
              mesh.kind !== "foliage" || this.webgpuPreview?.authoredTreeNormals
                ? span.bump
                : undefined;
            if (!texture || this.textures.get(texture) === null) continue;
            const extent = spanBounds?.[index] ?? bounds;
            if (!(mesh.kind === "foliage" ? nearNativeMesh(extent) : onScreen(extent, horizon)))
              continue;
            const score = materialScore(extent, streetDistance(extent, camera.eye), true);
            if (score > (selected.get(texture)?.score ?? 0)) selected.set(texture, { score, bump });
            if (groupInputs) {
              hasCutout ||= Boolean(span.cutout);
              hasOpaque ||= !span.cutout;
              groupInputs.add(texture);
              if (this.closeTextures.get(texture)) groupInputs.add(closeMaterialPrefix + texture);
              if (bump && this.lightingMaterials) {
                groupInputs.add(bump);
                const range = streetDistance(extent, camera.eye);
                if (range < (objectNormals.get(bump) ?? Infinity)) objectNormals.set(bump, range);
              }
            }
          }
        if (groupInputs?.size)
          recordFacade(
            hasOpaque && hasCutout ? nativeMixedFoliageGroups : nativeFoliageGroups,
            [...groupInputs],
            bounds,
          );
      }
      if (
        nativeSurfaceSources &&
        (mesh.kind === "terrain" || mesh.kind === "road") &&
        (roadNormalVisible(bounds) || onScreen(bounds, streetHorizon))
      ) {
        for (const index of textureDemand?.groundDecalSpans ?? []) {
          const span = mesh.appearance!.spans[index];
          if (!span.texture) continue;
          const extent = spanBounds?.[index] ?? bounds,
            near = roadNormalVisible(extent);
          const masks = span.decalLayers && span.decalTintMasks;
          if (near) {
            nativeSurfaceSources.add(span.texture);
            for (const id of span.decalLayers ?? []) if (id) nativeSurfaceSources.add(id);
            for (const id of masks ?? []) nativeSurfaceSources.add(id);
          }
          if (
            !masks ||
            !span.decalLayers ||
            span.decalTintMask ||
            span.frontOnlyDecal ||
            span.surfacePalette ||
            span.surfacePaletteAlternate ||
            span.surfacePaletteBackBlend ||
            span.surfaceDecalBlend ||
            span.propLayers
          )
            continue;
          const score = materialScore(extent, streetDistance(extent, camera.eye), true);
          if (near && nativeRoadDecalMaskGroups) {
            const key = masks.join(",");
            if (score > (nativeRoadDecalMaskGroups.get(key)?.score ?? 0))
              nativeRoadDecalMaskGroups.set(key, { ids: masks, score });
          } else if (nativeVisibleRoadDecals && onScreen(extent, streetHorizon)) {
            const [second, control] = span.decalLayers;
            const ids = control
              ? [span.texture, second, control, ...masks]
              : [span.texture, second, ...masks];
            const key = ids.join(",");
            if (score > (nativeVisibleRoadDecals.get(key)?.score ?? 0))
              nativeVisibleRoadDecals.set(key, { ids, score });
          }
        }
      }
      if (mesh.kind === "skyline") {
        const selected =
          mesh.drawDistance === lowSkylineHorizon ? lowSkylineMaterials : skylineMaterials;
        for (const [i, { texture, overlay, ground }] of (mesh.appearance?.spans ?? []).entries()) {
          if (!texture || overlay || ground || this.textures.get(texture) === null) continue;
          const extent = spanBounds?.[i] ?? bounds;
          if (!onScreen(extent, meshHorizon(mesh))) continue;
          const score = materialScore(extent, streetDistance(extent, camera.eye), true);
          selected.set(texture, Math.max(score, selected.get(texture) ?? 0));
          // A skyline drawable can be the only authored shell for a large
          // object. Let its atlas compete with nearby opaque surfaces.
          if (selected === skylineMaterials)
            skylineCloseMaterials.set(
              texture,
              Math.max(score, skylineCloseMaterials.get(texture) ?? 0),
            );
          if (nativeSkylineScores) {
            const projected = projectedBounds(extent);
            const area = projected
              ? Math.max(0, Math.min(1, projected[2]) - Math.max(-1, projected[0])) *
                Math.max(0, Math.min(1, projected[3]) - Math.max(-1, projected[1]))
              : 4;
            nativeSkylineScores.set(texture, Math.max(area, nativeSkylineScores.get(texture) ?? 0));
          }
        }
        continue;
      }
      if (mesh.kind === "water") {
        if (!onScreen(bounds)) continue;
        const range = streetDistance(bounds, camera.eye);
        if (waterCoverage)
          for (const part of mesh.inlandWater?.parts ?? []) {
            const key = waterHeightCoverageKey(part);
            if (
              key &&
              !this.terrainMissing.has(key) &&
              range < (waterCoverage.get(key) ?? Infinity)
            )
              waterCoverage.set(key, range);
          }
        for (const { texture, overlay } of mesh.appearance?.spans ?? [])
          if (
            overlay &&
            texture &&
            this.textures.get(texture) !== null &&
            range < (waterDecals.get(texture) ?? Infinity)
          )
            waterDecals.set(texture, range);
        continue;
      }
      const bridgeMaterials =
        mesh.kind === "road" && this.webgpuPreview?.authoredBridgeMaterials === true;
      if (mesh.kind === "terrain" || bridgeMaterials) {
        for (const [
          i,
          { texture, ground, overlay, fallback, decalTintMasks, staticLayers, surfacePalette },
        ] of (mesh.appearance?.spans ?? []).entries()) {
          const extent = spanBounds?.[i] ?? bounds;
          const range = streetDistance(extent, camera.eye);
          if (
            staticLayers &&
            (bridgeMaterials ? staticLayers.bridgePalette && !overlay : range < 24 ** 2) &&
            onScreen(extent, streetHorizon)
          ) {
            const score = materialScore(extent, range, true);
            const ids = staticLayerTextures(staticLayers);
            layeredMaterials.push({ ids, score });
            for (const id of ids) nativeEarlySurfaceSources?.add(id);
            if (
              staticLayers.dirt &&
              (!staticLayers.dirtOverlayUv1 || this.webgpuPreview?.authoredPavementDetail) &&
              (nativeRenderer || staticLayers.pavementDirtGain === undefined)
            )
              layeredMaterials.push({ ids: [authoredDiffusePrefix + staticLayers.dirt], score });
            if (this.webgpuPreview?.authoredPavementDetail) {
              const details = this.staticLayerDetailInputs(staticLayers, ids);
              if (details.length) layeredMaterials.push({ ids: details, score });
            }
            const normalKeys = this.staticLayerNormalKeys(staticLayers);
            if (normalKeys) {
              const normals = normalKeys.map((key) => terrainNormalPrefix + key);
              layeredMaterials.push({ ids: normals, score });
              for (const id of normals) nativeEarlySurfaceSources?.add(id);
            }
          }
          if (bridgeMaterials) continue;
          if (decalTintMasks && onScreen(extent, streetHorizon))
            layeredMaterials.push({
              ids: decalTintMasks,
              score: materialScore(extent, range, true),
            });
          if (
            typeof surfacePalette === "string" &&
            range < 24 ** 2 &&
            onScreen(extent, streetHorizon)
          )
            layeredMaterials.push({
              ids: [surfacePalette],
              score: materialScore(extent, range, true),
            });
          if (
            !mesh.replaces ||
            !texture ||
            ground !== false ||
            overlay ||
            !fallback ||
            texture.startsWith(dynamicTerrainPrefix) ||
            this.textures.get(texture) === null
          )
            continue;
          if (
            range < 24 ** 2 &&
            range < (nearbyGroundMaterials.get(texture) ?? Infinity) &&
            onScreen(extent, streetHorizon)
          )
            nearbyGroundMaterials.set(texture, range);
        }
        continue;
      }
      if (mesh.kind !== "structure" && mesh.kind !== "prop") continue;
      const horizon = meshHorizon(mesh);
      const objectRange = streetDistance(bounds, camera.eye),
        objectInFrame = onScreen(bounds, horizon);
      const objectScore = materialScore(bounds, objectRange, objectInFrame);
      const spans = mesh.appearance?.spans;
      const propFocus = sampledChunks.get(chunk);
      const objectWithinRoadFrustum = roadNormalVisible(bounds);
      if (
        nativeEarlySurfaceSources &&
        objectInFrame &&
        objectWithinRoadFrustum &&
        spans?.some((span) => span.overlay && span.texture?.startsWith(signGlyphPrefix))
      ) {
        const ids = new Set<string>();
        for (const span of spans) {
          const { texture, bump } = span;
          if (
            !texture ||
            span.noDecalColor ||
            (span.overlay && !texture.startsWith(signGlyphPrefix))
          )
            continue;
          ids.add(texture);
          if (this.closeTextures.get(texture)) ids.add(closeMaterialPrefix + texture);
          if (bump && this.lightingMaterials) ids.add(bump);
        }
        if (ids.size) recordFacade(nativeSignGroups, [...ids], bounds);
      }
      let propRange = Infinity;
      if (
        mesh.kind === "prop" &&
        mesh.instances &&
        !mesh.instances.affine &&
        objectRange < 32 ** 2
      ) {
        const { poses } = mesh.instances;
        for (let at = 0; at < poses.length; at += streetRigidInstanceLayout.strideFloats) {
          const px = poses[at],
            py = poses[at + 1],
            pz = poses[at + 2];
          const range = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
          if (
            range < 32 ** 2 &&
            range < propRange &&
            onScreen([px - 1, py - 1, pz - 1, px + 1, py + 1, pz + 1], horizon)
          )
            propRange = range;
        }
      }
      let propSurface: string | undefined,
        propSurfaceCount = 0;
      let paletteCutoutDecals: string[] | undefined;
      const propTextures = Number.isFinite(propRange) ? new Set<string>() : undefined;
      const coarseProp =
        !propTextures &&
        objectInFrame &&
        mesh.kind === "prop" &&
        mesh.instances &&
        !mesh.instances.affine &&
        objectRange >= 32 ** 2 &&
        objectRange < streetWebgpuCoarseProps.rangeMeters ** 2;
      const palettePropInputs =
        nativeEarlySurfaceSources && (propTextures || coarseProp)
          ? new Map<string, { bump?: string; mask?: string }>()
          : undefined;
      for (const index of textureDemand?.objectSpans ?? []) {
        const span = spans![index];
        const {
          texture,
          bump,
          overlay,
          ground,
          count,
          propLayers: authored,
          staticLayers: decodedStaticLayers,
          room,
          decalTintMask,
          surfacePalette,
          surfaceDecalBlend,
        } = span;
        const staticLayers =
          decodedStaticLayers?.authoredProp && !this.webgpuPreview?.authoredPropMaterials
            ? undefined
            : decodedStaticLayers;
        const extent = spanBounds?.[index];
        const inFrame = extent ? onScreen(extent, horizon) : objectInFrame;
        const surfaceFocus = sampledSpans.get(span);
        if (!texture && bump && inFrame && this.lightingMaterials) {
          const range = streetDistance(extent ?? bounds, camera.eye);
          if (!this.loading || range < streetWebgpuNearPropPrefetchMeters ** 2) {
            if (range < (objectNormals.get(bump) ?? Infinity)) objectNormals.set(bump, range);
            nativeSurfaceSources?.add(bump);
          }
        }
        const demandLayers = (ids: string[]) =>
          layeredMaterials.push({ ids, score: objectScore, focus: surfaceFocus });
        const closeFacade = Boolean(
          nativeEarlySurfaceSources &&
          mesh.kind === "structure" &&
          !mesh.instances &&
          (extent ? roadNormalVisible(extent) : objectWithinRoadFrustum),
        );
        const instanceMask =
          span.instancePalette && typeof surfacePalette === "string" ? surfacePalette : undefined;
        const nativePaletteProp =
          !span.pairedSignBacking &&
          !span.surfacePaletteAlternate &&
          (span.instancePalette
            ? surfacePalette === true || instanceMask
            : surfacePalette === true && !span.surfacePaletteBackBlend);
        if (
          nativeEarlySurfaceSources &&
          texture &&
          nativePaletteProp &&
          !overlay &&
          propRange <= streetWebgpuNearPropPrefetchMeters ** 2 &&
          (extent ? roadNormalVisible(extent) : objectWithinRoadFrustum) &&
          propRange < (nearPaletteProps.get(texture)?.range ?? Infinity)
        )
          nearPaletteProps.set(texture, { range: propRange, bump, mask: instanceMask });
        if (
          (authored ||
            staticLayers ||
            room ||
            decalTintMask ||
            surfacePalette ||
            surfaceDecalBlend) &&
          inFrame
        ) {
          if (
            authored &&
            mesh.instances?.propLayerControls &&
            (!authored.dirt || mesh.instances.propDirtControls)
          )
            demandLayers(propLayerTextures(authored));
          if (staticLayers) {
            const ids = staticLayerTextures(staticLayers);
            demandLayers(ids);
            const drawInputs = closeFacade ? [...ids] : undefined;
            const dirt = staticLayers.dirt ? authoredDiffusePrefix + staticLayers.dirt : undefined;
            if (dirt) {
              demandLayers([dirt]);
              drawInputs?.push(dirt);
            }
            const normalKeys = this.staticLayerNormalKeys(staticLayers);
            if (normalKeys) drawInputs?.push(...normalKeys.map((key) => terrainNormalPrefix + key));
            const details = this.staticLayerDetailInputs(staticLayers, ids);
            if (details.length) {
              demandLayers(details);
              drawInputs?.push(...details);
            }
            if (drawInputs && !overlay)
              recordFacade(nativeLayeredFacades, [...new Set(drawInputs)], extent ?? bounds, dirt);
          }
          if (decalTintMask) demandLayers([decalTintMask]);
          if (typeof surfacePalette === "string") demandLayers([surfacePalette]);
          if (surfaceDecalBlend) demandLayers([surfaceDecalBlend.control, surfaceDecalBlend.dirt]);
          if (room && this.roomTexturesSupported) {
            const ids = [
              streetInteriorCubePrefix + room.colorCube,
              terrainTexturePrefix + "diffuse:" + room.projected,
            ];
            demandLayers(ids);
            const glass = room.glass && roomGlassTextures(room.glass);
            if (glass) demandLayers(glass);
            if (nativeRoomGroups) {
              const screen = projectedBounds(extent ?? bounds);
              if (screen) {
                const [x0, y0, x1, y1] = screen;
                const area =
                  Math.max(0, Math.min(1, x1) - Math.max(-1, x0)) *
                  Math.max(0, Math.min(1, y1) - Math.max(-1, y0));
                const group = [
                  ...ids,
                  ...(glass ?? []),
                  ...(texture
                    ? [this.closeTextures.get(texture) ? closeMaterialPrefix + texture : texture]
                    : []),
                ];
                const weighted =
                  area /
                  (1 +
                    Math.sqrt(streetDistance(extent ?? bounds, camera.eye)) /
                      streetWebgpuNearPropPrefetchMeters);
                const key = group.join(",");
                if (weighted > (nativeRoomGroups.get(key)?.area ?? 0))
                  nativeRoomGroups.set(key, {
                    ids: group,
                    area: weighted,
                    glass: glass ? true : undefined,
                  });
              }
            }
          }
        }
        if (
          texture &&
          !ground &&
          !texture.startsWith(dynamicTerrainPrefix) &&
          this.textures.get(texture) !== null
        ) {
          const range = extent ? streetDistance(extent, eye) : objectRange;
          if (
            nativeRenderer &&
            inFrame &&
            texture.startsWith("0x") &&
            mipTargets.get(texture) !== streetBudgets.materialSide
          ) {
            const ordinary =
              !overlay &&
              !authored &&
              (!staticLayers || staticLayers.authoredProp) &&
              !room &&
              !span.cutout &&
              !span.road &&
              !span.instancePalette &&
              !surfacePalette;
            const target = ordinary
              ? streetScreenMipSide(
                  extent ?? bounds,
                  camera,
                  streetBudgets.materialSide,
                  projectedBounds,
                )
              : streetBudgets.materialSide;
            mipTargets.set(texture, Math.max(mipTargets.get(texture) ?? 0, target));
          }
          const score =
            (extent ? materialScore(extent, range, inFrame) + objectScore * 0.08 : objectScore) *
            (mesh.kind === "prop" ? 0.45 : 1);
          propTextures?.add(texture);
          if (overlay) {
            if (inFrame) {
              decals.set(texture, Math.max(score, decals.get(texture) ?? 0));
              if (propTextures && supportsNativeSimpleDecal(span))
                closeMaterials.set(texture, Math.max(score, closeMaterials.get(texture) ?? 0));
              if (texture.startsWith(signGlyphPrefix)) nativeEarlySurfaceSources?.add(texture);
              else if (
                nativeLayeredExteriorDecals &&
                span.decalLayers &&
                supportsNativeLayeredExteriorDecal(mesh, span)
              ) {
                const [secondary, control] = span.decalLayers;
                recordFacade(
                  nativeLayeredExteriorDecals,
                  control ? [texture, secondary, control] : [texture, secondary],
                  extent ?? bounds,
                  undefined,
                  mesh.instances ? true : undefined,
                );
              } else if (
                nativeExteriorDecals &&
                !mesh.interior &&
                supportsNativeSimpleDecal(span) &&
                (closeFacade ||
                  (mesh.kind === "prop" &&
                    !mesh.instances?.affine &&
                    (extent ? roadNormalVisible(extent) : objectWithinRoadFrustum)))
              )
                nativeExteriorDecals.set(
                  texture,
                  Math.max(score, nativeExteriorDecals.get(texture) ?? 0),
                );
            }
            continue;
          }
          if (
            palettePropInputs &&
            nativePaletteProp &&
            !authored &&
            !staticLayers &&
            !room &&
            inFrame
          )
            palettePropInputs.set(texture, { bump, mask: instanceMask });
          if (
            visibleRigid &&
            propTextures &&
            inFrame &&
            !nativePaletteProp &&
            !mesh.packedSlodCenter &&
            !mesh.packedVegetationTint &&
            !authored &&
            !staticLayers &&
            !room &&
            !span.water &&
            !span.terrain &&
            !span.road &&
            !span.instancePalette &&
            !span.pairedSignBacking &&
            !span.surfacePaletteAlternate &&
            !span.surfacePaletteBackBlend &&
            typeof surfacePalette !== "string"
          ) {
            const score = 1 / (1 + propRange);
            if (score > (visibleRigid.get(texture)?.score ?? 0))
              visibleRigid.set(texture, { score, bump });
            // A sampled nearby prop owns these other visible opaque spans.
            // Keep their inputs ahead of background work, after direct hits.
            if (propFocus !== undefined) promote(sampledPropMaterials, texture, 1 + propFocus);
          }
          if (nativeEarlySurfaceSources && objectRange < 32 ** 2 && inFrame) {
            closePropInputs.add(
              this.closeTextures.get(texture) ? closeMaterialPrefix + texture : texture,
            );
            if (bump && this.lightingMaterials) closePropInputs.add(bump);
          }
          if (closeFacade && !staticLayers && !room && !authored) {
            const paletteCutout =
              surfacePalette === true &&
              span.cutout &&
              !span.instancePalette &&
              !span.pairedSignBacking &&
              !span.surfacePaletteAlternate &&
              !span.surfacePaletteBackBlend;
            if (!surfacePalette || paletteCutout) {
              const ids = [
                this.closeTextures.get(texture) ? closeMaterialPrefix + texture : texture,
              ];
              if (bump && this.lightingMaterials) ids.push(bump);
              if (paletteCutout && !mesh.interior) {
                if (!paletteCutoutDecals) {
                  const decals = new Map<string, number>();
                  for (const [decalIndex, decal] of spans?.entries() ?? []) {
                    if (
                      !decal.texture ||
                      this.textures.get(decal.texture) === null ||
                      !decal.overlay ||
                      decal.ground ||
                      decal.noDecalColor ||
                      !supportsNativeSimpleDecal(decal)
                    )
                      continue;
                    const decalBounds = spanBounds?.[decalIndex] ?? bounds;
                    if (!roadNormalVisible(decalBounds)) continue;
                    const score = materialScore(
                      decalBounds,
                      streetDistance(decalBounds, camera.eye),
                      true,
                    );
                    decals.set(decal.texture, Math.max(score, decals.get(decal.texture) ?? 0));
                  }
                  paletteCutoutDecals = textureOrder(
                    decals,
                    streetWebgpuFacadeRecovery.paletteCutoutDecalsPerGroup,
                    true,
                  );
                }
                ids.push(...paletteCutoutDecals);
              }
              recordFacade(
                paletteCutout ? nativePaletteCutoutFacades : nativeOpaqueFacades,
                ids,
                extent ?? bounds,
              );
            }
          }
          if (mesh.kind === "structure" && inFrame && range < 32 ** 2) {
            nearbyMaterials.set(texture, Math.min(range, nearbyMaterials.get(texture) ?? Infinity));
          }
          if (inFrame && (mesh.kind === "structure" ? range < 32 ** 2 : propTextures !== undefined))
            closeMaterials.set(texture, Math.max(score, closeMaterials.get(texture) ?? 0));
          const visibleFacade = mesh.kind === "structure" && inFrame && range < 128 ** 2;
          if (visibleFacade)
            visibleFacades.set(texture, Math.max(score, visibleFacades.get(texture) ?? 0));
          if (
            nativeDistantFacades &&
            visibleFacade &&
            !mesh.instances &&
            !mesh.interior &&
            !closeFacade &&
            !authored &&
            !staticLayers &&
            !room &&
            !span.terrain &&
            !span.road &&
            !span.water &&
            !span.instancePalette &&
            !span.pairedSignBacking &&
            !span.surfacePaletteAlternate &&
            !span.surfacePaletteBackBlend &&
            typeof surfacePalette !== "string"
          ) {
            const ids = [this.closeTextures.get(texture) ? closeMaterialPrefix + texture : texture];
            if (bump && this.lightingMaterials && mesh.terrainTangents) ids.push(bump);
            recordFacade(nativeDistantFacades, ids, extent ?? bounds);
          }
          if (mesh.kind === "structure" && inFrame && extent && range >= 32 ** 2) {
            const dx = extent[3] - extent[0],
              dy = extent[4] - extent[1],
              height = extent[5] - extent[2];
            // Thin upright faces such as signs are easy to lose in the area
            // ranking for entire buildings, even when their artwork is visible.
            if (height > 0 && Math.min(dx, dy) <= 0.5 * Math.min(height, Math.max(dx, dy))) {
              const screen = projectedBounds(extent);
              if (screen) {
                const [left, bottom, right, top] = screen;
                const width = Math.max(0, Math.min(1, right) - Math.max(-1, left));
                const screenHeight = Math.max(0, Math.min(1, top) - Math.max(-1, bottom));
                const area = width * screenHeight;
                if (area >= 0.0005 && area <= 0.04)
                  visiblePanels.set(texture, Math.max(area, visiblePanels.get(texture) ?? 0));
              }
            }
          }
          if (propTextures) {
            if (
              count > propSurfaceCount ||
              (count === propSurfaceCount && propSurface !== undefined && texture < propSurface)
            ) {
              propSurface = texture;
              propSurfaceCount = count;
            }
          }
          if (
            this.lightingMaterials &&
            bump &&
            inFrame &&
            (!this.loading || range < 128 ** 2) &&
            range < (objectNormals.get(bump) ?? Infinity)
          )
            objectNormals.set(bump, range);
          materials.set(texture, Math.max(score, materials.get(texture) ?? 0));
        }
      }
      if (palettePropInputs) {
        const ids = new Set<string>();
        for (const [id, { bump, mask }] of palettePropInputs) {
          ids.add(this.closeTextures.get(id) ? closeMaterialPrefix + id : id);
          if (bump && this.lightingMaterials) ids.add(bump);
          if (mask) ids.add(mask);
        }
        if (ids.size > 1)
          recordFacade(
            coarseProp ? nativeCoarsePropGroups : nativePalettePropGroups,
            [...ids],
            bounds,
          );
      }
      if (propSurface && propTextures) {
        propTextures.delete(propSurface);
        nearbyProps.push({ range: propRange, surface: propSurface, other: [...propTextures] });
      }
    }
    // Keep small nearby facade pieces from losing every slot to larger roofs and walls.
    const nearLimit = Math.floor(streetBudgets.materialTextures * 0.16);
    const nearby = textureOrder(nearbyMaterials, nearLimit);
    nearbyProps.sort(
      (a, b) => comparePriority(a.range, b.range) || compareKeys(a.surface, b.surface),
    );
    const propBudget = Math.min(64, Math.floor(streetBudgets.materialTextures * 0.26));
    // Give each close prop a useful surface before fetching secondary spans.
    const propSurfaces = [...new Set(nearbyProps.map((prop) => prop.surface))].slice(
      0,
      Math.ceil(propBudget * 0.6),
    );
    const props = [
      ...new Set([...propSurfaces, ...nearbyProps.flatMap((prop) => prop.other)]),
    ].slice(0, propBudget);
    if (closeMaterialLimit) {
      const readable = (id: string) =>
        this.closeTextures.get(id) !== null &&
        (mipTargets.get(id) ?? streetBudgets.materialSide) >= streetBudgets.materialSide;
      const roadUpgrades = new Set<string>();
      for (const { road, bounds } of groundRoads) {
        if (distance(bounds) >= 32 ** 2) break;
        if (!onScreen(bounds, streetHorizon)) continue;
        for (const id of road.textures.slice(road.vertexOnly ? 0 : 1))
          if (id.startsWith(roadSurfacePrefix) && readable(id)) roadUpgrades.add(id);
      }
      const upgrades = this.loading
        ? [...this.closeWanted].filter(
            (id) =>
              !this.closeGroundWanted.has(id) &&
              (!this.usesNativeRenderer || (closeMaterials.has(id) && readable(id))),
          )
        : textureOrder(closeMaterials, Infinity, true).filter(readable);
      this.closeForegroundWanted = new Set(
        textureOrder(closeMaterials, closeMaterialLimit, true).filter(readable),
      );
      const skylineUpgrades = this.loading
        ? []
        : textureOrder(skylineCloseMaterials, Infinity, true)
            .filter(readable)
            .slice(0, closeMaterialLimit);
      const directGround = textureOrder(nearbyGroundMaterials).filter(readable);
      this.closeGroundWanted = new Set([...roadUpgrades, ...directGround]);
      this.closeWanted = new Set([
        ...this.closeGroundWanted,
        ...this.closeForegroundWanted,
        ...upgrades,
        ...skylineUpgrades,
      ]);
    }
    for (const [id, texture] of this.closeTextures)
      if (texture && !this.closeWanted.has(id) && !garageHidden) {
        if (
          this.usesNativeRenderer &&
          mipTargets.has(id) &&
          !this.closeGroundWanted.has(id) &&
          id.startsWith("0x")
        )
          continue;
        this.deleteMaterialTexture(texture);
        this.closeTextures.delete(id);
      }
    const byArea = textureOrder(materials, Infinity, true);
    const baseBudget = Math.max(
      nearby.length,
      Math.floor(streetBudgets.materialTextures * 0.55) - props.length,
    );
    const base = [...new Set([...nearby, ...byArea])].slice(0, baseBudget);
    const visibleDecals = textureOrder(decals, 16, true);
    const visibleWaterDecals = textureOrder(waterDecals, 6);
    // Aerial views expose many more of the authored skyline atlases. Give
    // them part of the existing fallback allowance after nearby loads settle.
    const standardSkylineLimit = Math.min(24, Math.floor(streetBudgets.materialTextures / 12));
    const aerialSkylineAllowance =
      this.flightTerrain && streetBudgets.materialSide >= 512
        ? Math.floor(streetBudgets.materialTextures / 10)
        : 0;
    const skylineLimit = this.loading ? 8 : standardSkylineLimit + aerialSkylineAllowance;
    const skyline = textureOrder(skylineMaterials, skylineLimit, true);
    const lowSkyline = textureOrder(lowSkylineMaterials, this.loading ? 0 : 4, true);
    const nearestGround = textureOrder(nearbyGroundMaterials, 4);
    const primary = new Set([
      ...textureOrder(sampledMaterials),
      ...textureOrder(sampledPropMaterials),
      ...fallbackAtlases,
      ...base.slice(0, 4),
      ...nearestGround,
      ...base.slice(4, 8),
      ...props,
      ...base.slice(8, 16),
      ...visibleDecals,
      ...visibleWaterDecals,
      ...base.slice(16),
      ...skyline,
      ...lowSkyline,
    ]);
    // Share the added allowance between visible panels and nearby facades.
    const visibleLimit = Math.floor(streetBudgets.materialTextures / 8);
    const panels = textureOrder(visiblePanels, Infinity, true)
      .filter((id) => !primary.has(id))
      .slice(0, Math.floor(visibleLimit / 2));
    for (const id of panels) primary.add(id);
    for (const id of textureOrder(visibleFacades, Infinity, true)
      .filter((id) => !primary.has(id))
      .slice(0, visibleLimit - panels.length))
      primary.add(id);
    this.materialMipTargets = mipTargets;
    this.materialPlanCamera = { ...camera, eye: [...camera.eye] };
    this.materialPlan = this.planTextureSet(ordered, false, nearbyDynamic, groundRoads, [
      ...primary,
    ]);
    const firstPage = nearbyDynamic[0];
    if (firstPage && sampledPages.get(firstPage) === -1)
      this.materialPlan.centerTerrainPage = firstPage;
    // A long tunnel can have several visible material groups at different depths.
    const layers: { terrain: TerrainLayers; near: number; center: number; focus?: number }[] = [];
    for (const chunk of visible) {
      for (const { terrain, bounds } of chunk.terrainLayers ?? []) {
        if (bounds && !inView(bounds, streetHorizon)) continue;
        const extent = bounds ?? chunk.bounds;
        const [x0, y0, z0, x1, y1, z1] = extent;
        if (terrain.detail && roadDetailVisible(extent)) {
          this.terrainDetailSupported ??= Boolean(
            this.webgpuPreview ||
            (this.gl &&
              this.gl.getParameter(this.gl.MAX_TEXTURE_IMAGE_UNITS) > terrainDetailUnits[3]),
          );
          if (this.terrainDetailSupported)
            layeredMaterials.push({
              ids: [...new Set(terrain.detail.textures)],
              score: materialScore(extent, streetDistance(extent, camera.eye), true),
              focus: sampledLayers.get(terrain),
            });
        }
        const surfaceFocus = sampledLayers.get(terrain);
        layers.push({
          terrain,
          focus: surfaceFocus,
          near: surfaceFocus ?? focus(extent),
          center: (x - (x0 + x1) / 2) ** 2 + (y - (y0 + y1) / 2) ** 2 + (z - (z0 + z1) / 2) ** 2,
        });
      }
    }
    layers.sort(
      (a, b) =>
        comparePriority(a.near, b.near) ||
        comparePriority(a.center, b.center) ||
        compareKeys(a.terrain.textures[0], b.terrain.textures[0]),
    );
    const visibleObjectNormals = textureOrder(objectNormals);
    layeredMaterials.sort(
      (a, b) =>
        comparePriority(a.focus ?? 0, b.focus ?? 0) ||
        comparePriority(b.score, a.score) ||
        compareKeys(a.ids[0], b.ids[0]),
    );
    this.prepareTerrainTextures(
      layers,
      visibleObjectNormals,
      layeredMaterials,
      nativeSurfaceSources,
      waterCoverage ? textureOrder(waterCoverage) : undefined,
      visibleSectorPages,
      nativeEarlySurfaceSources,
    );
    if (nativeSurfaceSources && nativeExteriorDecals) {
      for (const id of textureOrder(
        nativeExteriorDecals,
        streetWebgpuFacadeRecovery.decalMaterials,
        true,
      )) {
        nativeSurfaceSources.add(id);
        if (this.closeForegroundWanted.has(id)) nativeSurfaceSources.add(closeMaterialPrefix + id);
      }
    }
    if (nativeEarlySurfaceSources && nativeVisibleRoadDecals) {
      const ranked = [...nativeVisibleRoadDecals.values()].sort((a, b) =>
        comparePriority(b.score, a.score),
      );
      for (const { ids } of ranked.slice(0, streetWebgpuVisibleRoadDecalGroups))
        for (const id of ids) {
          nativeEarlySurfaceSources.add(id);
          compactMaterialSides.set(id, streetWebgpuCompactMip.minimumSide);
        }
    }
    const placedDecalSources = new Set<string>();
    if (nativeEarlySurfaceSources) {
      for (const [groups, limit] of [
        [nativeRoomGroups, streetWebgpuRoomRecovery.visibleGroups],
        [nativeLayeredFacades, streetWebgpuFacadeRecovery.layeredGroups],
        [nativeOpaqueFacades, streetWebgpuFacadeRecovery.opaqueGroups],
        [nativeLayeredExteriorDecals, streetWebgpuFacadeRecovery.layeredDecalGroups],
        [nativePaletteCutoutFacades, streetWebgpuFacadeRecovery.paletteCutoutGroups],
        [nativePalettePropGroups, streetWebgpuMeshRecovery.palettePropGroups],
        [nativeSignGroups, streetWebgpuMeshRecovery.signGroups],
        [nativeFoliageGroups, streetWebgpuMeshRecovery.foregroundFoliageGroups],
        [nativeMixedFoliageGroups, streetWebgpuMeshRecovery.mixedFoliageGroups],
      ] as const) {
        if (!groups?.size) continue;
        const sorted = [...groups.values()];
        const ranked: ProjectedInputs[] = [];
        if (groups === nativeMixedFoliageGroups) {
          // Compare the screen coverage gained per additional material.
          const covered = new Set(nativeEarlySurfaceSources);
          while (ranked.length < limit) {
            let best: ProjectedInputs | undefined,
              bestScore = 0;
            for (const group of sorted) {
              let missing = 0;
              for (const id of group.ids) if (!covered.has(id)) missing++;
              if (!missing) continue;
              const score = group.area / missing;
              if (score > bestScore) {
                best = group;
                bestScore = score;
              }
            }
            if (!best) break;
            ranked.push(best);
            for (const id of best.ids) covered.add(id);
          }
        } else {
          sorted.sort((a, b) => b.area - a.area);
          ranked.push(...sorted.slice(0, limit));
        }
        if (groups === nativeRoomGroups && !ranked.some((group) => group.glass)) {
          const glass = sorted.find((group) => group.glass);
          if (glass) ranked[ranked.length - 1] = glass;
        }
        if (groups === nativeLayeredExteriorDecals && !ranked.some((group) => group.instanced)) {
          const instanced = sorted.find((group) => group.instanced);
          if (instanced) ranked[ranked.length - 1] = instanced;
        }
        for (const { ids, glass, compactDirt, instanced } of ranked) {
          for (const id of ids) {
            nativeEarlySurfaceSources.add(id);
            if (instanced && groups === nativeLayeredExteriorDecals) placedDecalSources.add(id);
          }
          if (
            groups === nativeLayeredFacades ||
            groups === nativeLayeredExteriorDecals ||
            groups === nativeSignGroups ||
            groups === nativePalettePropGroups ||
            groups === nativeMixedFoliageGroups ||
            glass
          )
            for (const id of ids) {
              const minimum =
                id === compactDirt
                  ? streetWebgpuFacadeRecovery.minimumDirtMipSide
                  : streetWebgpuCompactMip.minimumSide;
              compactMaterialSides.set(id, Math.max(minimum, compactMaterialSides.get(id) ?? 0));
            }
        }
      }
    }
    if (
      nativeSurfaceSources &&
      nativeEarlySurfaceSources &&
      visibleAffine &&
      visibleRigid &&
      visibleFoliage &&
      visiblePackedGrass
    ) {
      // Admit material uploads for actual central hits before peripheral groups.
      const foregroundSources = new Set<string>();
      for (const id of [...textureOrder(sampledMaterials), ...textureOrder(sampledPropMaterials)])
        if (!id.startsWith(dynamicTerrainPrefix))
          foregroundSources.add(this.closeTextures.get(id) ? closeMaterialPrefix + id : id);
      for (const id of textureOrder(sampledCutoutNormals)) foregroundSources.add(id);
      for (const { ids, focus } of layeredMaterials) {
        if (focus === undefined) break;
        for (const id of ids) foregroundSources.add(id);
      }
      // Keep close palette groups small so they can stream together with the road.
      const closePaletteProps = [...nearPaletteProps].sort(
        (a, b) => comparePriority(a[1].range, b[1].range) || compareKeys(a[0], b[0]),
      );
      const terrainPageUploads = nearbyDynamic
        .map((id) => this.textures.get(id))
        .filter((handle): handle is StreetTextureHandle => Boolean(handle));
      const visibleCanopyAtlases = [
        ...new Set([
          ...textureOrder(sampledCanopies),
          ...(nativeCanopyScores
            ? textureOrder(nativeCanopyScores, streetWebgpuCanopyResidency.atlasGroups, true)
            : []),
        ]),
      ].slice(0, streetWebgpuCanopyResidency.atlasGroups);
      if (nativeRoadDecalMaskGroups?.size) {
        const ranked = [...nativeRoadDecalMaskGroups.values()].sort((a, b) =>
          comparePriority(b.score, a.score),
        );
        for (const { ids } of ranked.slice(0, streetWebgpuNearRoadDecalMaskGroups))
          for (const id of ids) foregroundSources.add(id);
      }
      for (const [id, { bump, mask }] of closePaletteProps.slice(
        0,
        streetWebgpuNearPropPrefetchLimit,
      )) {
        foregroundSources.add(this.closeTextures.get(id) ? closeMaterialPrefix + id : id);
        if (bump && this.lightingMaterials) foregroundSources.add(bump);
        if (mask) foregroundSources.add(mask);
      }
      for (const id of foregroundSources) nativeEarlySurfaceSources.add(id);
      for (const id of nativeEarlySurfaceSources) nativeSurfaceSources.add(id);
      const nativeMeshSources = new Set<string>();
      for (const [materials, limit] of [
        [visibleAffine, streetWebgpuMeshRecovery.affineMaterials],
        [visibleRigid, streetWebgpuMeshRecovery.rigidMaterials],
        [visiblePackedGrass, streetWebgpuMeshRecovery.packedGrassMaterials],
        [visibleFoliage, streetWebgpuMeshRecovery.foliageMaterials],
      ] as const) {
        const ranked = [...materials].sort(
          (a, b) => comparePriority(b[1].score, a[1].score) || compareKeys(a[0], b[0]),
        );
        let selected = 0;
        for (const [id, { bump }] of ranked) {
          const color = this.closeTextures.get(id) ? closeMaterialPrefix + id : id;
          if (
            materials === visibleRigid &&
            nativeSurfaceSources.has(color) &&
            (!bump || !this.lightingMaterials || nativeSurfaceSources.has(bump))
          )
            continue;
          if (
            materials === visiblePackedGrass &&
            (nativeSurfaceSources.has(color) || nativeMeshSources.has(color)) &&
            (!bump ||
              !this.lightingMaterials ||
              nativeSurfaceSources.has(bump) ||
              nativeMeshSources.has(bump))
          )
            continue;
          if (!nativeSurfaceSources.has(color)) nativeMeshSources.add(color);
          if (bump && this.lightingMaterials && !nativeSurfaceSources.has(bump))
            nativeMeshSources.add(bump);
          if (++selected === limit) break;
        }
      }
      const distantFacades = [...(nativeDistantFacades?.values() ?? [])].sort(
        (a, b) => comparePriority(b.area, a.area) || compareKeys(a.ids[0], b.ids[0]),
      );
      let distantGroups = 0;
      for (const { ids } of distantFacades) {
        const needed = ids.filter(
          (id) => !nativeSurfaceSources.has(id) && !nativeMeshSources.has(id),
        );
        if (!needed.length) continue;
        for (const id of needed) nativeMeshSources.add(id);
        if (++distantGroups === streetWebgpuFacadeRecovery.distantGroups) break;
      }
      const nativeCoarsePropKeys = new Set<string>();
      let coarseBytes = 0;
      for (const { ids } of [...nativeCoarsePropGroups.values()].sort((a, b) => b.area - a.area)) {
        const needed = ids.filter(
          (id) =>
            !closePropInputs.has(id) &&
            !nativeSurfaceSources.has(id) &&
            !nativeMeshSources.has(id) &&
            !nativeCoarsePropKeys.has(id),
        );
        const bytes = needed.length * streetWebgpuCoarseProps.estimatedTextureBytes;
        if (coarseBytes + bytes > streetWebgpuCoarseProps.textureBudgetBytes) continue;
        for (const id of needed) nativeCoarsePropKeys.add(id);
        coarseBytes += bytes;
      }
      const nativeCanopyKeys = new Set(
        [
          ...new Set([
            ...visibleCanopyAtlases,
            ...[...this.canopyWanted].filter((id) => id.startsWith(nativeCanopyAtlasPrefix)),
          ]),
        ].slice(0, streetWebgpuCanopyResidency.atlasGroups),
      );
      const nativeSkylineKeys = new Map<string, number>();
      if (nativeSkylineScores) {
        const ranked = textureOrder(nativeSkylineScores, Infinity, true).filter(
          (id) => this.textures.get(id) || this.closeTextures.get(id),
        );
        for (const [rank, id] of ranked.slice(0, streetWebgpuSkylineAtlas.groups).entries()) {
          // A coarse WebGL handle can supply the same authored UVs. Request
          // only one compact copy and leave shared full-resolution inputs alone.
          const key = this.textures.get(id) ? id : closeMaterialPrefix + id;
          if (!nativeSurfaceSources.has(key) && !nativeMeshSources.has(key))
            nativeSkylineKeys.set(key, rank);
        }
      }
      this.webgpuPreview?.setPlacedDecalSources(placedDecalSources);
      this.webgpuPreview?.setSurfaceSourceKeys(
        nativeSurfaceSources,
        nativeEarlySurfaceSources,
        nativeMeshSources,
        foregroundSources,
        nativeSkylineKeys,
        nativeCanopyKeys,
        compactMaterialSides,
        visibleCanopyAtlases,
        nativeCoarsePropKeys,
        terrainPageUploads,
      );
      this.nativeSkylineReloadWanted = nativeSkylineKeys;
      const reloadFocus = this.nativeReloadFocus;
      reloadFocus.clear();
      for (const group of [sampledGround, sampledMaterials, sampledPages, sampledPropMaterials])
        for (const [id, rank] of group) {
          promote(reloadFocus, id, rank);
          if (this.closeTextures.get(id)) promote(reloadFocus, closeMaterialPrefix + id, rank);
        }
      for (const [id, rank] of sampledCutoutNormals) promote(reloadFocus, id, rank);
      for (const [id, rank] of sampledCanopies) promote(reloadFocus, id, rank);
      for (const [terrain, rank] of sampledLayers) {
        for (const id of terrain.textures) promote(reloadFocus, id, rank);
        if (terrain.tint) promote(reloadFocus, terrain.tint.texture, rank);
        if (terrain.parallax) promote(reloadFocus, terrain.parallax.control, rank);
        if (this.lightingMaterials)
          for (const id of terrain.normals?.textures ?? []) promote(reloadFocus, id, rank);
      }
      for (const [road, rank] of sampledRoads) {
        for (const id of road.textures) {
          promote(reloadFocus, id, rank);
          if (this.closeTextures.get(id)) promote(reloadFocus, closeMaterialPrefix + id, rank);
        }
        for (const id of road.height?.textures ?? []) if (id) promote(reloadFocus, id, rank);
        if (road.tint) promote(reloadFocus, road.tint.texture, rank);
        if (road.parallax) promote(reloadFocus, road.parallax.texture, rank);
        if (this.lightingMaterials)
          for (const id of road.normals?.textures ?? []) promote(reloadFocus, id, rank);
      }
      for (const { ids, focus } of layeredMaterials) {
        if (focus === undefined) break;
        for (const id of ids) promote(reloadFocus, id, focus);
      }
      this.nativeReloadWanted = new Set([
        ...nativeSurfaceSources,
        ...nativeMeshSources,
        ...nativeCanopyKeys,
        ...nativeCoarsePropKeys,
      ]);
      this.nativeEarlyReloadWanted = nativeEarlySurfaceSources;
      this.nativeMeshReloadWanted = new Set([...nativeMeshSources, ...nativeCoarsePropKeys]);
    }
    if (this.retireUnreferencedTextures && !this.loading) {
      this.retireUnreferencedTextures = false;
      this.retireDepartedTextures();
    }
  }

  private retireDepartedTextures() {
    // Keep offscreen materials for meshes still owned by the current regions.
    const referenced = new Set([
      ...this.materialPlan!.wanted,
      ...this.groundPlan!.wanted,
      ...this.nativeReloadWanted,
    ]);
    for (const { mesh } of this.chunks.values())
      for (const { texture, fallback, decalLayers, road, terrain } of mesh.appearance?.spans ??
        []) {
        if (texture) referenced.add(texture);
        if (this.sectorTerrainDetail && terrain?.sectorPage) referenced.add(terrain.sectorPage);
        if (terrain?.sectorBlendPage) referenced.add(terrain.sectorBlendPage);
        if (fallback) referenced.add(fallback);
        for (const id of decalLayers ?? []) if (id) referenced.add(id);
        if (!road) continue;
        for (const id of road.textures) referenced.add(id);
        for (const id of road.height?.textures ?? []) if (id) referenced.add(id);
        if (road.tint) referenced.add(road.tint.texture);
        if (road.parallax) referenced.add(road.parallax.texture);
      }
    for (const [textures, pending] of [
      [this.textures, this.pending],
      [this.groundTextures, this.groundPending],
    ] as const) {
      for (const [id, texture] of textures) {
        // Preserve failed lookups until the user refreshes textures.
        if (!texture || referenced.has(id)) continue;
        this.deleteMaterialTexture(texture);
        textures.delete(id);
      }
      for (const id of pending)
        if (!referenced.has(id)) {
          pending.delete(id);
          this.materialMipUpgrades.delete(id);
          this.foregroundRoadPending.delete(id);
        }
    }
  }

  private prepareTerrainTextures(
    ordered: readonly { terrain: TerrainLayers; focus?: number }[],
    objectNormals: readonly string[],
    layeredMaterials: readonly { ids: string[]; focus?: number }[],
    nativeSurfaceSources?: Set<string>,
    waterCoverage: readonly string[] = [],
    visibleSectorPages?: ReadonlySet<string>,
    nativeEarlySurfaceSources?: Set<string>,
  ) {
    const wanted = new Set<string>(),
      masks = new Set<string>(),
      tints = new Set<string>(),
      normals = new Set<string>();
    const focused = new Map<string, number>();
    const promote = (id: string, rank?: number) => {
      if (rank !== undefined && rank < (focused.get(id) ?? Infinity)) focused.set(id, rank);
    };
    let foreground: string[] = [];
    let weightPixels = 0;
    for (const { terrain, focus } of ordered) {
      const tint = terrain.tint?.texture;
      const required = [...terrain.textures];
      if ((terrain.vertexWeightUV || terrain.nativeLocalBlend || terrain.parallax) && tint)
        required.push(tint);
      if (terrain.parallax) required.push(terrain.parallax.control);
      if (required.some((id) => this.terrainMissing.has(id))) continue;
      const mask = terrain.vertexWeightUV ? undefined : terrain.textures[0];
      const extra =
        !mask || masks.has(mask) ? 0 : (this.terrainWeightSizes.get(mask) ?? largestTerrainWeight);
      if (
        this.loading &&
        (weightPixels + extra > terrainWeightBudget ||
          wanted.size + required.filter((id) => !wanted.has(id)).length > 27)
      )
        continue;
      if (mask) masks.add(mask);
      weightPixels += extra;
      for (const id of required) {
        wanted.add(id);
        promote(id, focus);
      }
      if (!foreground.length && required.some((id) => !this.terrainTextures.has(id)))
        foreground = required;
      // A terrain group can be far enough to miss road detail priority and
      // still cover visible ground. Preserve the inputs of planned groups.
      if (nativeSurfaceSources) for (const id of required) nativeSurfaceSources.add(id);
      if (terrain.sectorBlendPage && nativeEarlySurfaceSources?.has(terrain.sectorBlendPage))
        for (const id of required) nativeEarlySurfaceSources.add(id);
      if (
        tint &&
        !terrain.vertexWeightUV &&
        (!this.loading || tints.size < terrainTintLimit) &&
        !this.terrainMissing.has(tint)
      ) {
        tints.add(tint);
        nativeSurfaceSources?.add(tint);
      }
      const normal = terrain.normals;
      normal?.textures.forEach((id, i) => {
        if (
          (!this.loading || normals.size < terrainNormalLimit) &&
          normal.strength[i] > 0 &&
          !this.terrainMissing.has(id)
        ) {
          normals.add(id);
          nativeSurfaceSources?.add(id);
        }
      });
      if (nativeSurfaceSources)
        for (const id of terrain.detail?.textures ?? []) nativeSurfaceSources.add(id);
    }
    for (const tint of tints) wanted.add(tint);
    for (const normal of normals) wanted.add(normal);
    let added = 0;
    for (const id of objectNormals) {
      if (this.loading && added >= 8) break;
      if (!wanted.has(id) && !this.terrainMissing.has(id)) {
        wanted.add(id);
        added++;
      }
    }
    const layeredWanted = new Set<string>();
    for (const { ids, focus } of layeredMaterials) {
      if (
        ids.some((id) => this.terrainMissing.has(id)) ||
        (this.loading &&
          layeredWanted.size + ids.filter((id) => !layeredWanted.has(id)).length > 32)
      )
        continue;
      for (const id of ids) {
        layeredWanted.add(id);
        promote(id, focus);
      }
    }
    for (const id of layeredWanted) wanted.add(id);
    for (const id of visibleSectorPages ?? []) {
      const page = this.textures.get(id);
      const relief = page && this.sectorReliefs.get(page);
      if (!relief || relief.atlasIds.some((atlasId) => this.terrainMissing.has(atlasId))) continue;
      for (const atlasId of relief.atlasIds) {
        wanted.add(atlasId);
        nativeSurfaceSources?.add(atlasId);
      }
    }
    for (const key of waterCoverage) nativeSurfaceSources?.add(key);
    this.terrainWanted = waterCoverage.length ? new Set([...waterCoverage, ...wanted]) : wanted;
    const focusOrder = [...focused].sort((a, b) => comparePriority(a[1], b[1]));
    this.foregroundTerrainTextures = [...new Set([...focusOrder.map(([id]) => id), ...foreground])];
    this.layeredMaterialWanted = layeredWanted;
    this.trimTerrainTextures();
  }

  private requestTerrainTextures() {
    if (this.terrainPending.size >= streetBudgets.terrainReads) return;
    for (const id of this.foregroundTerrainTextures) {
      if (this.terrainPending.size >= streetBudgets.terrainReads) return;
      if (!this.terrainTextures.has(id) && !this.terrainPending.has(id))
        this.requestTerrainTexture(id);
    }
    // Finish visible material groups alongside the ground queue, so terrain
    // layers and optional normals cannot delay every input to an opaque surface.
    if (![...this.terrainPending].some((id) => this.layeredMaterialWanted.has(id))) {
      for (const id of this.layeredMaterialWanted) {
        if (this.terrainTextures.has(id)) continue;
        this.requestTerrainTexture(id);
        break;
      }
    }
    for (const id of this.terrainWanted) {
      if (this.terrainPending.size >= streetBudgets.terrainReads) break;
      if (this.terrainTextures.has(id) || this.terrainPending.has(id)) continue;
      this.requestTerrainTexture(id);
    }
  }
  private staticLayerNormalKeys(material: StaticMaterialLayers) {
    if (
      this.lightingMaterials &&
      (!material.groundedNormalFrame || this.webgpuPreview?.authoredGroundNormals)
    )
      return material.normals;
  }
  private staticLayerDetailInputs(material: StaticMaterialLayers, layerIds: readonly string[]) {
    const inputs: string[] = [];
    let noise = false;
    for (const [index, detail] of (material.detail ?? []).entries()) {
      const slice = staticDetailSlice(
        detail,
        this.materialMaskSlices.get(layerIds[index + 2]),
        this.webgpuPreview?.authoredPavementDetail === true,
      );
      if (slice === undefined || !detail) continue;
      const id = detailAtlasSlicePrefix + slice;
      if (this.terrainMissing.has(id)) continue;
      if (!inputs.includes(id)) inputs.push(id);
      noise ||= detail[3] === 1;
    }
    if (noise) inputs.push(streetBlueNoiseId);
    return inputs;
  }
  private requestTerrainTexture(id: string) {
    this.terrainPending.add(id);
    const blocksOnly =
      rendererReview.terrainNormalBlocksOnly &&
      this.usesNativeRenderer &&
      id.startsWith(terrainNormalPrefix);
    this.requestTexture(id, false, {
      compression: this.textureRequestCompression(id, false),
      terrainNormalBlocksOnly: blocksOnly ? true : undefined,
      terrainHeightUpload:
        this.usesNativeRenderer && id.startsWith(terrainHeightPrefix) ? true : undefined,
    });
  }
  private requestCanopyTextures() {
    if (this.loading || this.canopyPending.size >= 4) return;
    const limit = Math.max(canopyTextureLimit, this.canopyWanted.size);
    for (const [key, texture] of this.canopyTextures) {
      if (this.canopyTextures.size + this.canopyPending.size < limit) break;
      if (this.canopyWanted.has(key)) continue;
      if (texture) this.deleteMaterialTexture(texture);
      if (texture && this.shadowMaterials?.has(key)) this.shadowRevision++;
      this.canopyTextures.delete(key);
    }
    for (const id of this.canopyWanted) {
      if (
        this.canopyPending.size >= 4 ||
        this.canopyTextures.size + this.canopyPending.size >= limit
      )
        break;
      if (this.canopyTextures.has(id) || this.canopyPending.has(id)) continue;
      this.canopyPending.add(id);
      this.requestTexture(id, false);
    }
  }
  private planTextureSet(
    ordered: Chunk[],
    ground: boolean,
    dynamic: string[],
    groundRoads: NonNullable<Chunk["groundRoads"]> = [],
    primary: string[] = [],
  ): TexturePlan {
    const textures = ground ? this.groundTextures : this.textures;
    const pending = ground ? this.groundPending : this.pending;
    const foliageMaterials = new Set<string>();
    if (!ground)
      for (const { textureDemand } of ordered)
        for (const id of textureDemand?.foliage ?? [])
          if (textures.get(id) !== null) foliageMaterials.add(id);
    // Keep foreground work ahead of other materials during initial loading.
    // Once the scene is ready, let its actual texture demand drive residency.
    const bounded = this.loading;
    const limit = !bounded
      ? Infinity
      : ground
        ? groundTextureLimit
        : streetBudgets.materialTextures + foliageMaterials.size;
    const wanted = new Set([...primary, ...dynamic]);
    const wantLimit = limit - dynamic.length;
    const detailTextures = new Set<string>();
    let nearestRoad: string[] = [];
    const hasStructures =
      !ground && ordered.some(({ mesh }) => mesh.kind !== "terrain" && mesh.appearance);
    if (!ground) {
      for (const { mesh } of ordered) {
        if (mesh.kind !== "road" && !mesh.decalBlend) continue;
        for (const { road, texture, overlay, decalLayers } of mesh.appearance?.spans ?? []) {
          if (
            overlay &&
            texture &&
            (mesh.kind === "road" || decalLayers) &&
            wanted.size < wantLimit &&
            textures.get(texture) !== null
          )
            wanted.add(texture);
          if (decalLayers)
            for (const id of decalLayers)
              if (id && wanted.size < wantLimit && textures.get(id) !== null) wanted.add(id);
          if (!road || road.textures.some((id) => textures.get(id) === null)) continue;
          for (const id of road.textures) if (wanted.size < wantLimit) wanted.add(id);
        }
      }
      for (const { road } of groundRoads) {
        const keys = new Set(road.textures);
        const heights = road.height?.textures ?? [];
        if (
          (!road.localVertexColor && !road.height?.optional) ||
          !heights.some((id) => id && textures.get(id) === null)
        )
          for (const height of heights) if (height) keys.add(height);
        if (road.tint && (!road.tint.surfaceAlpha || textures.get(road.tint.texture) !== null))
          keys.add(road.tint.texture);
        const mask = road.textures[0];
        if (road.useProjectedColor && !road.vertexOnly && textures.get(mask) === null)
          keys.delete(mask);
        if ([...keys].some((id) => textures.get(id) === null)) continue;
        if (bounded && wanted.size + [...keys].filter((id) => !wanted.has(id)).length > wantLimit)
          continue;
        for (const id of keys) wanted.add(id);
        // A complete or already-requested group cannot benefit from priority.
        // Keep advancing to the next visible group as its neighbors finish.
        if (!nearestRoad.length) {
          const control = road.parallax?.texture;
          const needsControl =
            control !== undefined &&
            !textures.has(control) &&
            !pending.has(control) &&
            (wanted.has(control) || wanted.size < wantLimit);
          if (needsControl || [...keys].some((id) => !textures.has(id) && !pending.has(id))) {
            nearestRoad = [...keys];
            if (needsControl) {
              wanted.add(control);
              nearestRoad.push(control);
            }
          }
        }
      }
      for (const { road } of groundRoads) {
        const control = road.parallax?.texture;
        if (control && textures.get(control) !== null && wanted.size < wantLimit)
          wanted.add(control);
      }
      for (const id of foliageMaterials) wanted.add(id);
    }
    let terrainOverlays = 0,
      objectOverlays = 0;
    for (const { mesh, textureDemand } of ordered) {
      if (bounded && mesh.replaces && hasStructures && detailTextures.size >= 64) continue;
      const terrain = mesh.kind === "terrain";
      for (const { id, overlay } of (ground ? textureDemand?.ground : textureDemand?.material) ??
        []) {
        // A detailed ground cell can have dozens of overlays. Keep a separate
        // allowance so its materials don't crowd out nearby structure decals.
        if (bounded && overlay && (terrain ? terrainOverlays >= 24 : objectOverlays >= 24))
          continue;
        if (wanted.size < wantLimit && !wanted.has(id) && textures.get(id) !== null) {
          wanted.add(id);
          if (mesh.replaces && !ground) detailTextures.add(id);
          if (overlay) {
            if (terrain) terrainOverlays++;
            else objectOverlays++;
          }
        }
        if (wanted.size === wantLimit) break;
        if (bounded && mesh.replaces && hasStructures && detailTextures.size >= 64) break;
      }
      if (wanted.size === wantLimit) break;
    }
    const requests = [...wanted].filter(
      (id) => !id.startsWith(dynamicTerrainPrefix) && !textures.has(id) && !pending.has(id),
    );
    const detailRequests = requests.filter((id) => detailTextures.has(id));
    const otherRequests = requests.filter((id) => !detailTextures.has(id));
    // Let structures and terrain make progress even when one tile has dozens of layers.
    const priority = new Set([...primary.slice(0, 8), ...nearestRoad, ...primary.slice(8)]);
    const queue = [...priority].filter(
      (id) => !id.startsWith(dynamicTerrainPrefix) && !textures.has(id) && !pending.has(id),
    );
    for (let i = 0; i < Math.max(detailRequests.length, otherRequests.length); i++) {
      if (otherRequests[i] && !priority.has(otherRequests[i])) queue.push(otherRequests[i]);
      if (detailRequests[i]) queue.push(detailRequests[i]);
    }
    return { wanted, queue, foregroundRoad: nearestRoad, dynamic };
  }

  private updateTerrainPageOrder(plan: TexturePlan) {
    const camera = this.materialPlanCamera;
    if (!camera || sameStreetOcclusionView(camera, this.terrainPageOrderCamera)) return;
    this.terrainPageOrderCamera = camera;
    const previous = this.lastTerrainPageOrder;
    if (
      previous?.length === plan.dynamic.length &&
      plan.dynamic.every((page, index) => page === previous[index])
    )
      return;
    this.lastTerrainPageOrder = plan.dynamic;
    this.reportTerrainPageOrder?.(plan.dynamic);
  }

  private trackTerrainPageSubmission(plan: TexturePlan) {
    const trace = streetRendererTrace;
    if (!trace) return;
    const waits = (this.terrainPageSubmissionWaits ??= new Map());
    const candidates = new Set(
      plan.dynamic.filter((page) => !this.pending.has(page) && !this.textures.has(page)),
    );
    for (const [page, end] of waits) {
      if (candidates.has(page)) continue;
      end();
      waits.delete(page);
    }
    for (const page of candidates) {
      if (!waits.has(page)) waits.set(page, trace("Wait to submit page", page));
    }
  }

  private requestTextureSet(ground: boolean, plan: TexturePlan) {
    const pending = ground ? this.groundPending : this.pending;
    const parallel = ground ? streetBudgets.groundReads : streetBudgets.materialReads;
    const textures = ground ? this.groundTextures : this.textures;
    // A short lookahead overlaps page inputs while the worker builds each page.
    // Ordinary archive reads retain their own slots.
    let dynamicPending = 0;
    if (!ground) {
      dynamicPending = [...pending].filter((id) => id.startsWith(dynamicTerrainPrefix)).length;
      // Let the first visible bake finish before overlapping more page inputs.
      const hasBakedPage = plan.dynamic.some((page) => Boolean(textures.get(page)));
      const scheduleFollowups =
        this.scheduleTerrainPages &&
        hasBakedPage &&
        (!plan.centerTerrainPage || textures.has(plan.centerTerrainPage));
      // Keep re-ranking after a view change even if the new center is still missing.
      this.terrainPageSchedulingActive ||= scheduleFollowups;
      if (this.terrainPageSchedulingActive) this.updateTerrainPageOrder(plan);
      this.trackTerrainPageSubmission(plan);
      const pageBudget = hasBakedPage
        ? scheduleFollowups
          ? streetTexturePlanning.terrainScheduledPagesAfterFirstBake
          : streetTexturePlanning.terrainPagesInFlightAfterFirstBake
        : streetTexturePlanning.terrainPagesInFlight;
      // A view without a terrain hit still refines its surroundings, while
      // its foreground geometry can use the CPU and read budget.
      const parallelPages =
        this.scheduleTerrainPages && this.loading && !plan.centerTerrainPage
          ? Math.min(pageBudget, streetTexturePlanning.backgroundTerrainPagesDuringGeometryLoad)
          : pageBudget;
      for (const [rank, page] of plan.dynamic.entries()) {
        if (pending.has(page) || textures.has(page)) continue;
        const centerTerrainLookahead = dynamicPending >= parallelPages;
        if (centerTerrainLookahead) {
          // A confirmed center hit can change while the worker is busy with
          // a previous view. Allow one such page beyond the regular queue.
          if (
            page !== plan.centerTerrainPage ||
            dynamicPending >
              Math.max(parallelPages, streetTexturePlanning.terrainPagesInFlightAfterFirstBake) ||
            (this.centerTerrainPending && pending.has(this.centerTerrainPending))
          )
            break;
          this.centerTerrainPending = page;
        }
        const isolateCenter =
          !hasBakedPage && dynamicPending === 0 && page === plan.centerTerrainPage;
        pending.add(page);
        dynamicPending++;
        this.terrainPageSubmissionWaits?.get(page)?.();
        this.terrainPageSubmissionWaits?.delete(page);
        this.requestTexture(page, false, {
          centerTerrainLookahead: isolateCenter
            ? isolatedCenterTerrainPage
            : centerTerrainLookahead
              ? true
              : undefined,
          terrainPageRank:
            this.terrainPageSchedulingActive && !isolateCenter
              ? page === plan.centerTerrainPage
                ? -1
                : rank
              : undefined,
        });
      }
      streetRendererTrace?.snapshot?.({
        queue: "visible-pages",
        planned: plan.dynamic.length,
        waitingToSubmit: plan.dynamic.filter((page) => !pending.has(page) && !textures.has(page))
          .length,
        pending: dynamicPending,
        pageLimit: parallelPages,
      });
    }
    // A road needs its full material group before it can draw. Give the first
    // visible group its own admission while the region is still receiving meshes.
    if (!ground && this.loading && !this.foregroundRoadPending.size) {
      for (const id of plan.foregroundRoad) {
        if (pending.has(id) || textures.has(id)) continue;
        pending.add(id);
        this.foregroundRoadPending.add(id);
        this.requestTexture(id, false, { compression: this.textureRequestCompression(id, false) });
      }
    }
    const scheduled = () =>
      pending.size - (ground ? 0 : this.foregroundRoadPending.size + dynamicPending);
    if (scheduled() >= parallel) return;
    for (const id of plan.queue) {
      if (scheduled() >= parallel) break;
      if (pending.has(id) || textures.has(id)) continue;
      pending.add(id);
      const mipSide = ground ? undefined : this.materialMipTargets.get(id);
      this.requestTexture(id, ground, {
        compression: this.textureRequestCompression(id, ground),
        mipSide,
      });
    }
    if (ground) return;
    for (const [id, target] of this.materialMipTargets) {
      if (scheduled() >= parallel) break;
      if (pending.has(id) || !plan.wanted.has(id)) continue;
      const current = textures.get(id);
      if (!current || this.closeTextures.get(id)) continue;
      const recipe = this.nativeTextureRecipes.get(current);
      if (
        recipe?.kind !== "color" ||
        recipe.mipSide === undefined ||
        target <= (this.materialMipAttempts.get(current) ?? recipe.mipSide)
      )
        continue;
      pending.add(id);
      this.materialMipUpgrades.set(id, target);
      this.requestTexture(id, false, {
        compression: this.textureRequestCompression(id, false),
        mipSide: target,
      });
    }
  }

  refillTextureSlots() {
    if (this.textureSelectionDirty) return;
    this.requestPlannedTextures();
  }

  private requestPlannedTextures() {
    if (this.groundPlan) this.requestTextureSet(true, this.groundPlan);
    this.requestTerrainTextures();
    if (this.materialPlan) this.requestTextureSet(false, this.materialPlan);
    this.requestCanopyTextures();
  }

  private superseded(mesh: StreetChunk) {
    return mesh.kind === "terrain" && !mesh.replaces && this.chunks.has(`${mesh.id}:detail`);
  }

  private vertex(chunk: Chunk, index: number) {
    const collision = chunk.mesh.collision;
    const vertices = collision?.vertices ?? chunk.mesh.vertices,
      at = index * (collision ? 3 : 4);
    return [vertices[at], vertices[at + 1], vertices[at + 2]] as const;
  }

  private upload(chunk: Chunk, deferLegacy = false): Resident {
    const { gl } = this,
      mesh = chunk.mesh,
      { vertices, instances } = mesh;
    const instanceCount = instances
      ? instances.poses.length /
        (instances.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout).strideFloats
      : 0;
    const instanceMode = instances?.affine ? 2 : instances ? 1 : 0;
    let shadowMaterials: string[] | undefined;
    if (shadowCaster(mesh) || distantShadowCaster(mesh)) {
      this.shadowRevision++;
      shadowMaterials = [
        ...new Set(
          mesh.appearance?.spans.flatMap((span) =>
            span.texture && !span.overlay && !span.water && (span.cutout || mesh.kind === "foliage")
              ? [span.texture]
              : [],
          ),
        ),
      ];
      const references = (this.shadowMaterials ??= new Map());
      for (const id of shadowMaterials) references.set(id, (references.get(id) ?? 0) + 1);
    }
    // Native geometry is built from this mesh on demand. A user-selected
    // switch to WebGL creates a fresh world and uploads its own buffers.
    if (!gl || deferLegacy)
      return {
        mesh,
        vao: null,
        vertices: null,
        indices: null,
        instances: instanceCount,
        instanceMode,
        instanceStart: 0,
        count: mesh.indices.length,
        frame: this.frame,
        bytes: 0,
        indexBytes: 4,
        shadowMaterials,
      };
    // 0xffff is reserved for fixed primitive restart in WebGL2.
    const compact = mesh.indices.BYTES_PER_ELEMENT === 2 || vertices.length <= 0xffff * 4;
    const geometryKey =
      instances && mesh.geometryKey
        ? [
            mesh.geometryKey,
            vertices.length,
            mesh.indices.length,
            Number(compact),
            mesh.appearance?.uv.length ?? 0,
            mesh.normals?.length ?? 0,
          ].join(":")
        : undefined;
    let shared = geometryKey ? this.sharedGeometry.get(geometryKey) : undefined;
    const vao = gl.createVertexArray(),
      vertexBuffer = shared?.vertices ?? gl.createBuffer(),
      indexBuffer = shared?.indices ?? gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    if (!shared) gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    if (!shared)
      gl.bufferData(
        gl.ELEMENT_ARRAY_BUFFER,
        compact && mesh.indices.BYTES_PER_ELEMENT === 4
          ? new Uint16Array(mesh.indices)
          : mesh.indices,
        gl.STATIC_DRAW,
      );
    let uv: WebGLBuffer | undefined;
    if (chunk.mesh.appearance) {
      uv = shared?.uv ?? gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, uv);
      if (!shared) gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.appearance.uv, gl.STATIC_DRAW);
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 8, 0);
      gl.enableVertexAttribArray(1);
    }
    let normals: WebGLBuffer | undefined;
    if (chunk.mesh.normals) {
      normals = shared?.normals ?? gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normals);
      if (!shared) gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.normals, gl.STATIC_DRAW);
      gl.vertexAttribPointer(6, 3, gl.SHORT, true, 6, 0);
      gl.enableVertexAttribArray(6);
    }
    let terrainColors: WebGLBuffer | undefined;
    if (chunk.mesh.terrainColors) {
      terrainColors = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, terrainColors);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.terrainColors, gl.STATIC_DRAW);
      gl.vertexAttribPointer(11, 4, gl.UNSIGNED_BYTE, true, 4, 0);
      gl.enableVertexAttribArray(11);
    }
    let terrainTintUV: WebGLBuffer | undefined;
    if (chunk.mesh.terrainTintUV) {
      terrainTintUV = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, terrainTintUV);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.terrainTintUV, gl.STATIC_DRAW);
      gl.vertexAttribPointer(13, 2, gl.FLOAT, false, 8, 0);
      gl.enableVertexAttribArray(13);
    }
    let terrainTangents: WebGLBuffer | undefined;
    if (chunk.mesh.terrainTangents) {
      terrainTangents = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, terrainTangents);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.terrainTangents, gl.STATIC_DRAW);
      gl.vertexAttribPointer(12, 4, gl.SHORT, true, 8, 0);
      gl.enableVertexAttribArray(12);
    }
    let terrainSecondaryTangents: WebGLBuffer | undefined;
    if (chunk.mesh.terrainSecondaryTangents) {
      terrainSecondaryTangents = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, terrainSecondaryTangents);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.terrainSecondaryTangents, gl.STATIC_DRAW);
      gl.vertexAttribPointer(14, 4, gl.SHORT, true, 8, 0);
      gl.enableVertexAttribArray(14);
    }
    let roadUV: WebGLBuffer | undefined, roadWeights: WebGLBuffer | undefined;
    if (chunk.mesh.road) {
      roadUV = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, roadUV);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.road.uv, gl.STATIC_DRAW);
      gl.vertexAttribPointer(7, 2, gl.FLOAT, false, 8, 0);
      gl.enableVertexAttribArray(7);
      roadWeights = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, roadWeights);
      gl.bufferData(gl.ARRAY_BUFFER, chunk.mesh.road.weights, gl.STATIC_DRAW);
      gl.vertexAttribPointer(8, 4, gl.UNSIGNED_BYTE, true, 4, 0);
      gl.enableVertexAttribArray(8);
    }
    // Firefox's Mesa link check counts gl_VertexID as an attribute. Keep
    // opacity and blend in one slot so the shader fits the 16-slot limit.
    const { decalOpacity, decalBlend } = mesh;
    let decalData = decalOpacity;
    if (decalBlend) {
      decalData = new Uint8Array(decalBlend.length * 2);
      for (let i = 0; i < decalBlend.length; i++) {
        decalData[i * 2] = decalOpacity?.[i] ?? 255;
        decalData[i * 2 + 1] = decalBlend[i];
      }
    }
    let decalFactors: WebGLBuffer | undefined;
    if (decalData) {
      decalFactors = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, decalFactors);
      gl.bufferData(gl.ARRAY_BUFFER, decalData, gl.STATIC_DRAW);
      gl.vertexAttribPointer(9, decalBlend ? 2 : 1, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.enableVertexAttribArray(9);
    }
    let poses: WebGLBuffer | undefined, propInstances: WebGLBuffer | undefined;
    let propPalettes: Map<string, WebGLTexture> | undefined,
      propBytes = 0,
      propDirtControls: true | undefined;
    const instanceExtras =
      instances?.affine && (mesh.packedSlodCenter || mesh.packedVegetationTint) ? true : undefined;
    if (instances) {
      poses = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, poses);
      gl.bufferData(gl.ARRAY_BUFFER, instances.poses, gl.STATIC_DRAW);
      const attributes = instanceExtras
        ? matrixExtraAttributes
        : instances.affine
          ? matrixAttributes
          : rigidAttributes;
      for (const [attribute, size, offset] of attributes) {
        gl.enableVertexAttribArray(attribute);
        gl.vertexAttribPointer(
          attribute,
          size,
          gl.FLOAT,
          false,
          (instances.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout).strideBytes,
          offset,
        );
        gl.vertexAttribDivisor(attribute, 1);
      }
      const selectors = instances.tintSelectors,
        controls = instances.propLayerControls,
        dirt = instances.propDirtControls;
      const hasInstancePalette =
        dirt?.length === instanceCount &&
        mesh.appearance?.spans.some((span) => span.instancePalette);
      if (
        !instances.affine &&
        selectors?.length === instanceCount &&
        (controls?.length === instanceCount || hasInstancePalette)
      ) {
        propDirtControls = dirt?.length === selectors.length ? true : undefined;
        const data = new Uint8Array(selectors.length * 3);
        for (let index = 0; index < selectors.length; index++) {
          data[index * 3] = selectors[index];
          data[index * 3 + 1] = controls?.[index] ?? 0;
          data[index * 3 + 2] = dirt?.[index] ?? 0;
        }
        propInstances = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, propInstances);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(15);
        gl.vertexAttribPointer(15, 3, gl.UNSIGNED_BYTE, false, 3, 0);
        gl.vertexAttribDivisor(15, 1);
        propBytes = data.byteLength;
        propPalettes = new Map();
        gl.activeTexture(gl.TEXTURE7);
        for (const span of mesh.appearance?.spans ?? []) {
          const layer = span.propLayers ?? span.instancePalette;
          if (!layer || propPalettes.has(layer.paletteKey)) continue;
          const texture = gl.createTexture();
          const pitch = Math.min(layer.palette.length / 4, 1024);
          const height = Math.ceil(layer.palette.length / (4 * pitch));
          const image = height === 1 ? layer.palette : new Uint8Array(pitch * height * 4);
          if (height > 1) image.set(layer.palette);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.SRGB8_ALPHA8,
            pitch,
            height,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            image,
          );
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          propPalettes.set(layer.paletteKey, texture);
          propBytes += image.byteLength;
        }
        gl.activeTexture(gl.TEXTURE1);
      }
    }
    if (rendererReview.opaque) registerOpaqueMesh(vao, vertices);
    const geometryBytes =
      vertices.byteLength +
      mesh.indices.length * (compact ? 2 : 4) +
      (mesh.appearance?.uv.byteLength ?? 0) +
      (mesh.normals?.byteLength ?? 0);
    if (geometryKey && !shared) {
      shared = {
        key: geometryKey,
        vertices: vertexBuffer,
        indices: indexBuffer,
        uv,
        normals,
        bytes: geometryBytes,
        references: 0,
        visibleFrame: -1,
      };
      this.sharedGeometry.set(geometryKey, shared);
      this.meshBytes += geometryBytes;
    }
    if (shared) shared.references++;
    const bytes =
      propBytes +
      (shared ? 0 : geometryBytes) +
      [
        mesh.terrainColors,
        mesh.terrainTintUV,
        mesh.terrainTangents,
        mesh.terrainSecondaryTangents,
        mesh.road?.uv,
        mesh.road?.weights,
        decalData,
        instances?.poses,
      ].reduce((sum, buffer) => sum + (buffer?.byteLength ?? 0), 0);
    this.meshBytes += bytes;
    return {
      mesh,
      vao,
      vertices: vertexBuffer,
      indices: indexBuffer,
      uv,
      normals,
      terrainColors,
      terrainTintUV,
      terrainTangents,
      terrainSecondaryTangents,
      roadUV,
      roadWeights,
      decalFactors,
      poses,
      instances: instanceCount,
      instanceMode,
      instanceStart: 0,
      instanceExtras,
      propInstances,
      propPalettes,
      propDirtControls,
      count: mesh.indices.length,
      indexType: compact ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT,
      indexBytes: compact ? 2 : 4,
      frame: this.frame,
      bytes,
      shadowMaterials,
      shared,
    };
  }

  private drawTriangles(gpu: Resident, first: number, count: number, ranges?: InstanceRange[]) {
    const { gl } = this;
    if (!gl || !gpu.vao || gpu.indexType === undefined) return;
    if (this.occlusionReview) {
      const selected = this.occlusionReview.filter(gpu, ranges);
      if (selected === null) return;
      ranges = selected;
    }
    if (rendererReview.opaque) chooseOpaque(gl, gpu.vao);
    if (
      this.collectingLegacyTerrainDraws &&
      gpu.mesh.kind === "terrain" &&
      count &&
      ranges?.length !== 0
    )
      this.legacyTerrainDraws?.add(gpu.mesh);
    const start = first * gpu.indexBytes;
    if (!gpu.instances) {
      gl.drawElements(gl.TRIANGLES, count, gpu.indexType, start);
      return;
    }
    if (!ranges && gpu.instanceStart === 0) {
      gl.drawElementsInstanced(gl.TRIANGLES, count, gpu.indexType, start, gpu.instances);
      return;
    }
    const affine = gpu.instanceMode === 2,
      stride = (affine ? streetAffineInstanceLayout : streetRigidInstanceLayout).strideBytes;
    let posesBound = false;
    for (const range of ranges ?? [{ first: 0, count: gpu.instances }]) {
      if (gpu.instanceStart !== range.first) {
        if (!posesBound) {
          gl.bindBuffer(gl.ARRAY_BUFFER, gpu.poses!);
          posesBound = true;
        }
        for (const [attribute, size, offset] of gpu.instanceExtras
          ? matrixExtraAttributes
          : affine
            ? matrixAttributes
            : rigidAttributes)
          gl.vertexAttribPointer(
            attribute,
            size,
            gl.FLOAT,
            false,
            stride,
            offset + stride * range.first,
          );
        if (gpu.propInstances) {
          gl.bindBuffer(gl.ARRAY_BUFFER, gpu.propInstances);
          gl.vertexAttribPointer(15, 3, gl.UNSIGNED_BYTE, false, 3, range.first * 3);
          posesBound = false;
        }
        gpu.instanceStart = range.first;
      }
      gl.drawElementsInstanced(gl.TRIANGLES, count, gpu.indexType, start, range.count);
    }
  }

  private captureWaterBackdrop(
    pitch: number,
    fov: number,
    uniform: (name: string) => WebGLUniformLocation | null,
  ) {
    const { gl } = this;
    if (!gl) return 0;
    const width = gl.drawingBufferWidth;
    const horizon = (0.5 - 0.5 * Math.tan(pitch) * streetProjection(fov)) * gl.drawingBufferHeight;
    // Ocean surface fragments sit below the horizon. Leave a small edge for filtering.
    const height = Math.min(gl.drawingBufferHeight, Math.max(0, Math.ceil(horizon + 4)));
    this.waterBackdropSupported ??=
      gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) > streetWaterBackdropUnit;
    if (!this.waterBackdropSupported || !width || !height) return 0;
    gl.activeTexture(gl.TEXTURE0 + streetWaterBackdropUnit);
    if (
      !this.waterBackdrop ||
      this.waterBackdrop.width < width ||
      this.waterBackdrop.height < height
    ) {
      const texture = gl.createTexture();
      if (!texture) {
        gl.activeTexture(gl.TEXTURE1);
        return 0;
      }
      const previous = this.waterBackdrop;
      const capacityX = Math.max(width, previous?.width ?? 0),
        capacityY = Math.max(height, previous?.height ?? 0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      const format = gl.getContextAttributes()?.alpha ? gl.RGBA8 : gl.RGB8;
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, capacityX, capacityY);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (previous) gl.deleteTexture(previous.texture);
      this.waterBackdrop = { texture, width: capacityX, height: capacityY };
    } else gl.bindTexture(gl.TEXTURE_2D, this.waterBackdrop.texture);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
    gl.uniform1i(uniform("waterBackdrop"), streetWaterBackdropUnit);
    gl.uniform2f(uniform("waterViewport"), width, height);
    gl.activeTexture(gl.TEXTURE1);
    return height;
  }

  private beginWaterVisibility(key: string) {
    const { gl } = this,
      pending = this.waterQuery;
    if (!gl) return false;
    if (pending && gl.getQueryParameter(pending.query, gl.QUERY_RESULT_AVAILABLE)) {
      this.waterVisibility = {
        key: pending.key,
        visible: Boolean(gl.getQueryParameter(pending.query, gl.QUERY_RESULT)),
      };
      gl.deleteQuery(pending.query);
      this.waterQuery = undefined;
    }
    if (!key || this.waterQuery || this.waterVisibility?.key === key) return false;
    const query = gl.createQuery();
    if (!query) return false;
    this.waterQuery = { key, query };
    gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, query);
    return true;
  }

  private readonly reprojectShadow = new WeakMap<StreetChunk, boolean>();
  takeGarageShadowFallback() {
    const fallback = this.garageShadowFallback;
    this.garageShadowFallback = false;
    return fallback;
  }

  private queueGarageShadowProof(depth: NonNullable<StreetWorld["garageDepthProof"]>) {
    if (this.garageReceiverBusy || this.garageReceiverUnavailable) return;
    const receiverRevision = this.garageReceiverRevision;
    const scope: NonNullable<typeof depth.nearShadows> = { receiverRevision, proof: undefined };
    depth.nearShadows = scope;
    if (!depth.covered || !depth.spanOccludes || typeof Worker === "undefined") return;
    const confirmed = streetConfirmedSolidDepth(depth.tiles);
    if (!confirmed) return;
    const inView = streetFrustum(depth.camera, 1 + 2 / Math.min(depth.width, depth.height));
    const makeJob = (): StreetShadowReceiverJob => ({
      camera: depth.camera,
      tiles: depth.tiles,
      confirmed,
      canopy: [],
      decalFallback: [],
      cachedDecals: [],
      decals: [],
    });
    const makeBatch = () => ({
      job: makeJob(),
      decalSources: [] as { chunk: Chunk; spans: number[] }[],
    });
    let batch = makeBatch();
    const batches = [batch];
    const included = new Set<ArrayBufferLike>();
    let bytes = 0;
    const admit = (...arrays: ArrayBufferView[]) => {
      const buffers = [...new Set(arrays.map(({ buffer }) => buffer))];
      const addedBytes = buffers.reduce(
        (total, buffer) => total + (included.has(buffer) ? 0 : buffer.byteLength),
        0,
      );
      if (bytes + addedBytes > streetShadowReceiverWorkerInputBytes) {
        bytes = buffers.reduce((total, buffer) => total + buffer.byteLength, 0);
        if (bytes > streetShadowReceiverWorkerInputBytes) return false;
        included.clear();
        batches.push((batch = makeBatch()));
      } else bytes += addedBytes;
      for (const buffer of buffers) {
        included.add(buffer);
      }
      return true;
    };
    // Read installed receivers even if their textures are still pending.
    for (const chunk of this.chunks.values()) {
      const { mesh } = chunk;
      const ranges: StreetShadowReceiverJob["decals"][number]["ranges"] = [];
      const spans: number[] = [];
      const cached = this.garageDecalGroups.get(chunk);
      let canopy = false;
      for (const [index, span] of (mesh.appearance?.spans ?? []).entries()) {
        canopy ||= span.texture?.startsWith(canopyAtlasPrefix) === true;
        if (!span.overlay || !span.texture || span.noDecalColor) continue;
        const bounds = chunk.spanBounds?.[index] ?? chunk.bounds;
        if (!validStreetShadowReceiverBounds(bounds)) return;
        if (!streetDecalReceiverInView(bounds, inView)) continue;
        const groups = cached?.get(index);
        if (groups) {
          batch.job.cachedDecals.push(groups);
          continue;
        }
        ranges.push({ first: span.first, count: span.count, bounds });
        spans.push(index);
      }
      if (ranges.length) {
        if (mesh.instances || mesh.roller) {
          // The indexed vertices do not describe the placed decal. Send
          // only its conservative fallback box.
          for (const { bounds } of ranges) batch.job.decalFallback.push(bounds);
        } else {
          if (!admit(mesh.vertices, mesh.indices)) return;
          batch.job.decals.push({ vertices: mesh.vertices, indices: mesh.indices, ranges });
          batch.decalSources.push({ chunk, spans });
        }
      }
      if (!canopy || !mesh.instances?.affine) continue;
      const uv = mesh.appearance?.uv;
      if (!uv || !admit(mesh.vertices, mesh.instances.poses, uv)) return;
      const { affine, poses, tiles } = mesh.instances;
      batch.job.canopy.push({
        vertices: mesh.vertices,
        appearance: { uv },
        instances: { affine, poses, tiles },
      });
    }

    const failed = () => {
      this.garageReceiverWorker?.terminate();
      this.garageReceiverWorker = undefined;
      this.garageReceiverUnavailable = true;
      this.garageReceiverBusy = false;
    };
    try {
      const path = import.meta.hot
        ? "./street-shadow-receivers-worker.ts"
        : "./street-shadow-receivers-worker.js";
      const worker = (this.garageReceiverWorker ??= traceExploreWorker(
        new Worker(new URL(path, import.meta.url), { type: "module" }),
        "Shadow receivers worker",
      ));
      worker.onerror = failed;
      worker.onmessageerror = failed;
      const exceptional: Bounds[] = [];
      let next = 0;
      const current = () =>
        this.garageDepthProof === depth && this.garageReceiverRevision === receiverRevision;
      worker.onmessage = ({
        data,
      }: MessageEvent<ReturnType<typeof collectStreetShadowReceivers>>) => {
        if (data) {
          for (const [index, { chunk, spans }] of batches[next - 1].decalSources.entries()) {
            let cached = this.garageDecalGroups.get(chunk);
            if (!cached) this.garageDecalGroups.set(chunk, (cached = new Map()));
            spans.forEach((span, range) => cached!.set(span, data.decalGroups[index][range]));
          }
        }
        if (data && current()) {
          for (const bounds of data.exceptional) exceptional.push(bounds);
          if (next < batches.length) {
            try {
              worker.postMessage(batches[next++].job);
            } catch {
              failed();
            }
            return;
          }
          scope.proof = this.makeGarageShadowProof(depth, confirmed, exceptional);
          if (scope.proof) this.shadowRevision++;
        }
        worker.onmessage = null;
        this.garageReceiverBusy = false;
        this.requestFrame?.();
      };
      this.garageReceiverBusy = true;
      worker.postMessage(batches[next++].job);
    } catch {
      failed();
    }
  }

  private makeGarageShadowProof(
    depth: NonNullable<StreetWorld["garageDepthProof"]>,
    confirmed: Float32Array,
    exceptional: readonly Bounds[],
  ) {
    const project = streetShadowReceiverFootprints(
      depth.camera,
      depth.tiles,
      confirmed,
      exceptional,
    );
    if (!project) return;
    const projected = new WeakMap<
      number[][],
      { size: number; excludes: ReturnType<typeof project> }
    >();
    const excludedRanges: StreetNearShadowOmission["excludedRanges"] = ({ mesh }, axes, size) => {
      let cached = projected.get(axes);
      if (cached?.size !== size)
        projected.set(axes, (cached = { size, excludes: project(axes, size, "near") }));
      const excludes = cached.excludes;
      const chunk = this.chunks.get(mesh.id);
      if (!excludes || chunk?.mesh !== mesh || !mesh.instances?.affine) return;
      return chunk.tiles?.length
        ? chunk.tiles
            .filter(({ bounds }) => excludes(bounds))
            .map(({ first, count }) => ({ first, count }))
        : excludes(chunk.bounds)
          ? [
              {
                first: 0,
                count: mesh.instances.poses.length / streetAffineInstanceLayout.strideFloats,
              },
            ]
          : undefined;
    };
    return {
      camera: depth.camera,
      width: depth.width,
      height: depth.height,
      origin: this.origin,
      excludedRanges,
      unavailable: () => {
        this.garageShadowFallback = true;
        this.requestFrame?.();
      },
    };
  }

  private readonly terrainLipShadows = new StreetTerrainLipShadows(() => {
    this.shadowRevision++;
    this.requestFrame?.();
  });
  setShadowSampling(
    near: StreetShadowSample | undefined,
    distant: StreetShadowSample | undefined,
    detail?: StreetShadowSample,
    overhead?: StreetShadowSample,
    samplesComplete = true,
  ) {
    this.webgpuPreview?.setShadowSampling(near, distant, detail, overhead);
    if (
      !rendererReview.solidDepthOcclusion &&
      !rendererReview.occlusionStreamPriority &&
      !rendererReview.garageOcclusion &&
      !rendererReview.garageStreaming &&
      !rendererReview.garageMotionOcclusion
    )
      return;
    // The ray pass and ground foliage field read the vegetation independently
    // of the cascades. Their influence is unknown to this streaming proof.
    const axes =
      !samplesComplete ||
      this.webgpuPreview?.usesFoliageRayShadows ||
      this.webgpuPreview?.usesFoliageCoverage
        ? undefined
        : streetShadowContributionVolumes(near, distant, detail, overhead);
    if (sameStreetShadowContributionVolumes(axes, this.streamShadowAxes)) return;
    this.streamShadowAxes = axes;
    const garageStreaming = rendererReview.garageStreaming && this.garageDepthProof;
    if (garageStreaming) this.textureSelectionDirty = true;
    if ((rendererReview.occlusionStreamPriority || garageStreaming) && this.solidStreamPlan) {
      // The worker also needs the caster volumes. The camera still verifies
      // its opaque support against the draws recorded in the current frame.
      this.textureSelectionDirty = true;
      this.revokeSolidStreamingDepth();
    }
  }

  get presentsNativeShadows() {
    return Boolean(
      this.usesNativeRenderer &&
      this.webgpuPreview?.acceptsShadows &&
      !this.occlusionReview &&
      !rendererReview.occlusion &&
      !rendererReview.foliageOcclusion &&
      !rendererReview.opaque &&
      !rendererReview.shadows,
    );
  }

  get usesNativeRenderer() {
    return Boolean(this.webgpuPreview && !this.occlusionReview && !rendererReview.opaque);
  }

  get supportsNativeSky() {
    return Boolean(this.webgpuPreview?.acceptsStreamingSources);
  }
  deferNativeFrame(wake: () => void) {
    return !this.occlusionReview && !rendererReview.opaque && this.webgpuPreview?.deferFrame(wake);
  }
  setNativeClouds(assets: StreetCloudAssets) {
    return this.webgpuPreview?.setNativeClouds(assets);
  }
  setCloudNoise(noise: Uint8Array<ArrayBuffer>) {
    return this.webgpuPreview?.setCloudNoise(noise);
  }
  setNativeWaterTime(time: number) {
    this.webgpuPreview?.setWaterTime(time);
  }
  setCanopyEnvironment(environment: StreetWebgpuCanopyEnvironment | undefined) {
    this.webgpuPreview?.setCanopyEnvironment(environment);
  }
  setSkyMotion(motion: StreetWebgpuSkyMotion) {
    this.webgpuPreview?.setSkyMotion(motion);
  }

  paintShadows(
    center: StreetStreamView["eye"],
    inside: (bounds: Bounds) => boolean,
    settled: boolean,
    uniform: (name: string) => WebGLUniformLocation | null,
    distant = false,
    bindFixed?: () => typeof uniform,
    native?: {
      target: StreetShadowTarget;
      axes: number[][];
      eye: StreetStreamView["eye"];
      camera: StreetStreamView;
      receiverZ?: number;
    },
  ) {
    const preview = this.webgpuPreview;
    if (native?.target.detail && preview?.usesTerrainLipShadows) {
      const casters: StreetWebgpuShadowCaster[] = [];
      for (const { mesh, bounds } of this.cache.keys()) {
        if (mesh.kind !== "terrain" || !mesh.id.endsWith(":detail")) continue;
        const [x, y] = native.eye;
        const dx = Math.max(bounds[0] - x, x - bounds[3], 0);
        const dy = Math.max(bounds[1] - y, y - bounds[4], 0);
        if (dx * dx + dy * dy > streetTerrainLipShadow.radiusMeters ** 2) continue;
        for (const first of this.terrainLipShadows.ranges(mesh, native.eye))
          casters.push({ mesh, first, count: 3, mask: null, range: 0 });
      }
      preview.queueShadowCascade(
        { ...native.target, terrainLips: true },
        native.axes,
        native.eye,
        casters,
      );
    }
    if (native?.target.detail && !preview?.usesLocalShadowDetail) return;

    const { gl } = this,
      alpha = uniform("alphaLayer"),
      instanced = uniform("instanced");
    const nativeCasters: StreetWebgpuShadowCaster[] | undefined =
      native && this.webgpuPreview?.acceptsShadows ? [] : undefined;
    const drawLegacyShadow = gl && !this.usesNativeRenderer;
    const vegetationRange = uniform("vegetationRange");
    let canopyRange = 0;
    if (drawLegacyShadow) {
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.STENCIL_TEST);
      gl.activeTexture(gl.TEXTURE1);
    }
    if (settled && !this.loading && !native?.target.detail && !native?.target.overhead) {
      const start = performance.now();
      let extraCount = 0,
        extraBytes = 0;
      for (const gpu of this.cache.values())
        if (gpu.shadowOnly) {
          extraCount++;
          extraBytes += gpu.bytes;
        }
      const nearby =
        extraCount < 24 && extraBytes < 12 * 1024 * 1024
          ? [...this.chunks.values()]
              .filter((chunk) => {
                const { mesh, bounds } = chunk;
                return (
                  mesh.kind === "structure" &&
                  shadowCaster(mesh) &&
                  !this.cache.has(chunk) &&
                  bounds[5] - bounds[2] > 5 &&
                  mesh.vertices.byteLength * 3 + mesh.indices.byteLength < 2 * 1024 * 1024 &&
                  inside(bounds)
                );
              })
              .sort((a, b) => streetDistance(a.bounds, center) - streetDistance(b.bounds, center))
          : [];
      // A building can cast into view even when its own camera bounds are outside.
      for (const chunk of nearby.slice(0, Math.min(4, 24 - extraCount))) {
        const gpu = this.upload(chunk, !drawLegacyShadow);
        gpu.shadowOnly = true;
        this.cache.set(chunk, gpu);
        extraBytes += gpu.bytes;
        if (extraBytes >= 12 * 1024 * 1024 || performance.now() - start > 1.5) break;
      }
    }
    const shadowImpact =
      native?.receiverZ !== undefined
        ? streetCanopyShadowPriority(native.camera, native.receiverZ, native.axes[2])
        : undefined;
    let shadowFootprint: number | undefined;
    let instanceMode = 0,
      lastMask: StreetTextureHandle | null = null,
      masked = false;
    let defer = false,
      currentRange = 0,
      nativeMesh: StreetChunk | undefined,
      maskDistance: number | undefined,
      nativeCanopy: true | undefined;
    const ordinary: {
      gpu: Resident;
      first: number;
      count: number;
      mask: StreetTextureHandle | null;
      ranges?: InstanceRange[];
      fade: number;
    }[] = [];
    const draw = (
      gpu: Resident,
      first: number,
      count: number,
      mask: StreetTextureHandle | null,
      ranges?: InstanceRange[],
    ) => {
      if (nativeMesh)
        nativeCasters?.push({
          mesh: nativeMesh,
          first,
          count,
          mask,
          ranges,
          range: currentRange,
          maskDistance,
          canopy: nativeCanopy,
          shadowFootprint,
        });
      if (!gl || !drawLegacyShadow || !gpu.vao) return;
      if (defer) {
        ordinary.push({ gpu, first, count, mask, ranges, fade: currentRange });
        return;
      }
      if (masked !== Boolean(mask)) {
        masked = Boolean(mask);
        gl.uniform1i(alpha, masked ? 2 : 0);
      }
      if (mask && mask !== lastMask) {
        gl.bindTexture(gl.TEXTURE_2D, mask.webgl);
        lastMask = mask;
      }
      this.drawTriangles(gpu, first, count, ranges);
    };
    for (const [chunk, gpu] of this.cache) {
      const { mesh, bounds } = chunk;
      // The close pass resolves object and foliage shadows. Terrain and road
      // coverage remains in the broad pass, where near-coincident ground LODs
      // cannot imprint high-frequency self-shadow bands on visible paving.
      if (
        ((native?.target.detail || native?.target.overhead) && mesh.kind === "terrain") ||
        (native?.target.detail && mesh.kind === "road")
      )
        continue;
      if (!(distant ? distantShadowCaster(mesh) : shadowCaster(mesh)) || !inside(bounds)) continue;
      if (
        mesh.kind === "prop" &&
        this.visibilityPlan?.replacements.get(chunk)?.some((candidate) => this.cache.has(candidate))
      )
        continue;
      let ranges: InstanceRange[] | undefined;
      if (chunk.tiles) {
        ranges = [];
        for (const { bounds, first, count } of chunk.tiles) {
          if (!inside(bounds)) continue;
          const previous = ranges.at(-1);
          if (previous && previous.first + previous.count === first) previous.count += count;
          else ranges.push({ first, count });
        }
        if (!ranges.length) continue;
        if (ranges.length === 1 && ranges[0].count === gpu.instances) ranges = undefined;
      }
      if (bindFixed) {
        let reproject = this.reprojectShadow.get(mesh);
        if (reproject === undefined) {
          reproject = false;
          for (let i = 3; i < mesh.vertices.length; i += 4)
            if (mesh.vertices[i] === nativeCanopyMaterial) {
              reproject = true;
              break;
            }
          this.reprojectShadow.set(mesh, reproject);
        }
        defer = !reproject;
      }
      const foliageScale = mesh.vegetationLod?.fallback
        ? 1
        : (this.webgpuPreview?.modelLodScaleAt(
            native ? streetDistance(bounds, native.eye) : chunk.drawDistance,
            true,
          ) ?? 1);
      const range =
        canopyShadowCaster(mesh) || mesh.vegetationFadeStart !== undefined
          ? (mesh.vegetation ?? 0) * foliageScale
          : 0;
      currentRange = range;
      nativeCanopy = mesh.instances?.affine && canopyShadowCaster(mesh) ? true : undefined;
      nativeMesh =
        nativeCasters &&
        !mesh.packedSlodCenter &&
        (nativeCanopy ||
          !mesh.appearance?.spans.some((span) => span.texture?.startsWith(canopyAtlasPrefix)))
          ? mesh
          : undefined;
      maskDistance = nativeMesh && native ? streetDistance(bounds, native.eye) : undefined;
      shadowFootprint = nativeCanopy && shadowImpact ? shadowImpact(bounds) : undefined;
      if (drawLegacyShadow && !defer) {
        gl.bindVertexArray(gpu.vao);
        if (range !== canopyRange) {
          gl.uniform3f(vegetationRange, range, range, 0);
          canopyRange = range;
        }
        if (instanceMode !== gpu.instanceMode) {
          instanceMode = gpu.instanceMode;
          gl.uniform1i(instanced, instanceMode);
        }
      }
      const spans = mesh.appearance?.spans;
      if (!spans) {
        if (mesh.kind !== "foliage") draw(gpu, 0, gpu.count, null, ranges);
        continue;
      }
      let first = 0,
        count = 0;
      for (const span of spans) {
        if (span.overlay || span.water) continue;
        if (span.cutout || (mesh.kind === "foliage" && !span.vertexPalette)) {
          if (count) {
            draw(gpu, first, count, null, ranges);
            count = 0;
          }
          const texture =
            span.texture &&
            (this.canopyTextures.get(span.texture) ?? this.textures.get(span.texture));
          if (texture) draw(gpu, span.first, span.count, texture, ranges);
        } else {
          if (count && first + count !== span.first) {
            draw(gpu, first, count, null, ranges);
            count = 0;
          }
          if (!count) first = span.first;
          count += span.count;
        }
      }
      if (count) draw(gpu, first, count, null, ranges);
    }
    if (drawLegacyShadow) {
      gl.uniform1i(alpha, 0);
      gl.uniform1i(instanced, 0);
      if (canopyRange) gl.uniform3f(vegetationRange, 0, 0, 0);
    }
    if (gl && bindFixed && ordinary.length) {
      const locations = bindFixed();
      const alpha = locations("alphaLayer"),
        instanced = locations("instanced"),
        vegetation = locations("vegetationRange");
      let mode = -1,
        range = -1,
        cutout: StreetTextureHandle | null | undefined,
        vao: WebGLVertexArrayObject | null | undefined;
      for (const { gpu, first, count, mask, ranges, fade } of ordinary) {
        if (vao !== gpu.vao) {
          vao = gpu.vao;
          gl.bindVertexArray(vao);
        }
        if (mode !== gpu.instanceMode) {
          mode = gpu.instanceMode;
          gl.uniform1i(instanced, mode);
        }
        if (range !== fade) {
          range = fade;
          gl.uniform3f(vegetation, range, range, 0);
        }
        if (cutout !== mask) {
          if (cutout === undefined || Boolean(cutout) !== Boolean(mask))
            gl.uniform1i(alpha, mask ? 2 : 0);
          cutout = mask;
          if (mask) gl.bindTexture(gl.TEXTURE_2D, mask.webgl);
        }
        this.drawTriangles(gpu, first, count, ranges);
      }
    }
    if (native && nativeCasters)
      this.webgpuPreview?.queueShadowCascade(native.target, native.axes, native.eye, nativeCasters);
  }

  private *waterReflectionPackets(camera: StreetStreamView, plane: number, visible: Chunk[]) {
    const settings = reflectionSettings;
    const candidates = visible
      .filter(streetWaterReflectionCandidate(camera, plane))
      .sort((a, b) => a.drawDistance - b.drawDistance);
    let remainingIndices: number = settings.maximumIndices,
      remainingDraws: number = settings.maximumDraws;
    for (const chunk of candidates) {
      const gpu = this.cache.get(chunk);
      if (!gpu || gpu.viewFrame !== this.frame || gpu.instances) continue;
      for (const span of chunk.mesh.appearance?.spans ?? []) {
        if (!streetWaterReflectionSpan(span, remainingIndices)) continue;
        const texture = span.texture ? (this.textures.get(span.texture) ?? null) : null;
        if (span.cutout && !texture) continue;
        yield {
          gpu,
          mesh: chunk.mesh,
          first: span.first,
          count: span.count,
          texture,
          cutout: Boolean(span.cutout),
        };
        remainingIndices -= span.count;
        if (--remainingDraws <= 0) return;
      }
    }
  }

  private paintWaterReflection(
    packets: Iterable<{
      gpu: Resident;
      first: number;
      count: number;
      texture: StreetTextureHandle | null;
      cutout: boolean;
    }>,
    uniform: (name: string) => WebGLUniformLocation | null,
  ) {
    const { gl } = this;
    if (!gl) return;
    let lastTexture: StreetTextureHandle | null = null,
      lastVao: WebGLVertexArrayObject | null | undefined,
      masked = false;
    gl.uniform1i(uniform("instanced"), 0);
    gl.uniform1i(uniform("useMaterial"), 0);
    gl.uniform1i(uniform("alphaLayer"), 0);
    for (const { gpu, first, count, texture, cutout } of packets) {
      if (gpu.vao !== lastVao) {
        gl.bindVertexArray(gpu.vao);
        lastVao = gpu.vao;
      }
      if (texture !== lastTexture) {
        if (texture) gl.bindTexture(gl.TEXTURE_2D, texture.webgl);
        if (Boolean(texture) !== Boolean(lastTexture))
          gl.uniform1i(uniform("useMaterial"), Number(Boolean(texture)));
        lastTexture = texture;
      }
      if (masked !== cutout) {
        masked = cutout;
        gl.uniform1i(uniform("alphaLayer"), masked ? 2 : 0);
      }
      this.drawTriangles(gpu, first, count);
    }
  }

  private buildAttachedLodFamilies() {
    const attached = new Map<string, Chunk | null>(),
      bridgeIds = new Map<string, Chunk | null>();
    for (const chunk of this.chunks.values()) {
      const { mesh } = chunk,
        lod = mesh.placementLod;
      if (!lod) continue;
      const key = `${lod.map}:${lod.ordinal}`;
      attached.set(key, attached.has(key) ? null : chunk);
      if (!mesh.instances && lod.distance && roadBridgeDrawable(mesh.modelName ?? ""))
        bridgeIds.set(key, bridgeIds.has(key) ? null : chunk);
    }
    const skyline = new Map<Chunk, Chunk[]>(),
      bridges = new Map<Chunk, Chunk[]>(),
      bridgeCoverageParents = new Map<Chunk, Chunk>();
    for (const [ids, families] of [
      [attached, skyline],
      [bridgeIds, bridges],
    ] as const) {
      for (const child of ids.values()) {
        const link = child?.mesh.placementLod;
        if (!child || !link?.parent) continue;
        const parent = ids.get(link.parent.join(":")),
          parentLink = parent?.mesh.placementLod;
        if (!parent || !parentLink?.children || link.level >= parentLink.level) continue;
        if (
          families === bridges &&
          child.mesh.kind === "road" &&
          attached.get(`${link.map}:${link.ordinal}`) === child &&
          attached.get(link.parent.join(":")) === parent
        )
          bridgeCoverageParents.set(child, parent);
        if (families === skyline && (child.mesh.kind !== "skyline" || parentLink.children <= 1))
          continue;
        const siblings = families.get(parent);
        if (siblings) siblings.push(child);
        else families.set(parent, [child]);
      }
    }
    return { skyline, bridges, bridgeCoverageParents };
  }

  private visibleChunks(
    camera: StreetStreamView,
    inView: ReturnType<typeof streetFrustum>,
    hasStencil: boolean,
  ): VisibilityPlan {
    const preciseBridgeCoverage = hasStencil && this.webgpuPreview?.preciseBridgeCoverage === true;
    const detail = this.webgpuPreview;
    const bands = detail?.distanceQuality;
    const fixedMeshScale = detail?.meshLodScale ?? 1;
    const fixedFoliageScale = detail?.foliageLodScale ?? 1;
    const prior = this.visibilityPlan,
      {
        eye: [x, y, z],
        yaw,
        pitch,
        aspect,
        fov,
      } = camera;
    if (
      prior &&
      prior.preciseBridgeCoverage === preciseBridgeCoverage &&
      prior.flightTerrain === this.flightTerrain &&
      prior.camera.yaw === yaw &&
      prior.camera.pitch === pitch &&
      prior.camera.aspect === aspect &&
      prior.camera.fov === fov &&
      prior.camera.farPlane === camera.farPlane &&
      prior.camera.eye[0] === x &&
      prior.camera.eye[1] === y &&
      prior.camera.eye[2] === z
    )
      return prior;
    const visible: Chunk[] = [],
      fallbackTerrain = new Set<Chunk>(),
      aggregateFallback = new Set<Chunk>();
    const indexedDetailCells = new Set<string>();
    const terrainFallbackCandidates: Chunk[] = [];
    const lodGroups = new Map<string, Chunk[]>();
    const lodCandidates: Chunk[] = [];
    const clonedPrefabs = new Map<string, Chunk[]>();
    const prefabDetails: Chunk[] = [];
    const placementIds = new Map<string, Chunk | null>();
    const canopyParents = new Map<string, Chunk | null>();
    const canopyChildren: Chunk[] = [];
    const placedFoliage = new Map<string, Chunk[]>();
    const pass = ++this.visibilityPass;
    const terrainInView = streetTerrainFrustum({ ...camera, flightTerrain: this.flightTerrain });
    const instanceRanges = new Map<Chunk, InstanceRange[]>();
    const packedInView = streetFrustum(camera, 1, camera.farPlane);
    const interiorRooms = new Map<string, ReturnType<typeof visibleInteriorRooms>>();
    const interiorCamera = new Map<string, InteriorCamera>();
    const indoorRooms: (IndoorFoliageRoom | undefined)[] = [];
    const clipsByMembership = new Map<string, Float32Array | undefined>(),
      interiorClips = new Map<Chunk, Float32Array>();
    const worldCamera = {
      ...camera,
      eye: [x + this.origin[0], y + this.origin[1], z + this.origin[2]] as const,
    };
    const trace = streetRendererTrace;
    const visibilityStarted = trace && streetPipelineClock();
    const maxHorizonScale = Math.max(1, fixedMeshScale, fixedFoliageScale);
    let skipped = 0;
    let cellMembers = 0;
    for (const cell of this.visibilityCells?.values() ?? []) {
      cell.visible = inView(cell.bounds, cell.horizon);
      cell.contained = cell.visible && inView.contains(cell.bounds);
      // A changed LOD horizon bypasses the existing cell test. Use a
      // conservative upper bound for candidate selection only.
      cell.candidate =
        cell.visible ||
        (maxHorizonScale > 1 && inView(cell.bounds, cell.horizon * maxHorizonScale));
      if (!cell.candidate) skipped += cell.drawCandidateCount;
      cellMembers += cell.drawCandidateCount;
    }
    const chunks = skipped ? this.visibilityCandidates() : this.chunks.values();
    for (const collection of [chunks, this.navigation.values()])
      for (const chunk of collection) {
        const { mesh } = chunk;
        const { kind } = mesh;
        if (kind === "collision") continue;
        const foliage =
          kind === "foliage" || mesh.vegetation !== undefined || mesh.modelName?.startsWith("veg_");
        const adjustFoliage = foliage && !mesh.vegetationLod?.fallback;
        const adjustMesh = !foliage && (kind === "structure" || kind === "prop");
        const distance =
          bands && (adjustFoliage || (adjustMesh && fixedMeshScale > 1))
            ? streetDistance(chunk.bounds, camera.eye)
            : undefined;
        const foliageScale = !adjustFoliage
          ? 1
          : distance === undefined
            ? fixedFoliageScale
            : detail!.modelLodScaleAt(distance, true);
        const meshScale =
          adjustMesh && fixedMeshScale > 1
            ? Math.max(
                1,
                distance === undefined ? fixedMeshScale : detail!.modelLodScaleAt(distance),
              )
            : 1;
        const horizon =
          chunk.horizon *
          (foliage
            ? mesh.vegetation === undefined
              ? Math.max(1, foliageScale)
              : foliageScale
            : meshScale);
        const scene = mesh.interior?.scene;
        if (scene && !interiorCamera.has(scene.id))
          interiorCamera.set(
            scene.id,
            trackInteriorCamera(scene, worldCamera.eye, this.interiorCamera.get(scene.id)),
          );
        const cell = horizon === chunk.horizon ? chunk.visibilityCell : undefined;
        const [left, bottom, , right, top] = chunk.bounds;
        const radius =
          mesh.vegetation === undefined ? mesh.drawDistance : mesh.vegetation * foliageScale;
        if (kind === "terrain") {
          if (!terrainInView(chunk.bounds, mesh.overview)) continue;
        } else if (cell && !cell.visible) continue;
        else if (cell?.contained) {
          if (
            left > x + horizon ||
            right < x - horizon ||
            bottom > y + horizon ||
            top < y - horizon
          )
            continue;
        } else if (!inView(chunk.bounds, horizon)) continue;
        let aggregate = false;
        if (kind === "skyline") {
          const link = mesh.placementLod;
          const name = mesh.modelName ?? "";
          if (mesh.drawDistance === aerialSkylineRadius && link?.distance) {
            const skylineScale =
              bands && fixedMeshScale > 1
                ? detail!.modelLodScaleAt(streetDistance(chunk.bounds, camera.eye))
                : fixedMeshScale;
            if (
              !streetLodInRange(chunk.bounds, camera.eye, link.distance * Math.max(1, skylineScale))
            )
              continue;
          }
          const district = hasStencil && (mesh.aggregate || districtAggregate.test(name));
          if (
            !district &&
            left > x - streetHorizon &&
            right < x + streetHorizon &&
            bottom > y - streetHorizon &&
            top < y + streetHorizon &&
            !(link?.distance && roadBridgeDrawable(name))
          )
            continue;
          // Authored multi-child SLODs cover gaps behind the same stencil
          // as district proxies, even when their names are not district names.
          aggregate = Boolean(
            district ||
            (hasStencil &&
              link &&
              link.level >= 2 &&
              link.children > 1 &&
              streetDistance(chunk.bounds, camera.eye) < streetHorizon ** 2),
          );
        }
        if (mesh.interior) {
          const { scene, rooms } = mesh.interior;
          let selected = interiorRooms.get(scene.id);
          if (!selected) {
            const tracked = interiorCamera.get(scene.id);
            selected = visibleInteriorRooms(scene, worldCamera, tracked?.rooms);
            interiorRooms.set(scene.id, selected);
            if (tracked?.rooms.length && !tracked.rooms.includes(0))
              indoorRooms.push(
                isInsideAuthoredInterior(scene, worldCamera.eye, tracked.rooms)
                  ? indoorFoliageRoom(scene, selected.get(0) ?? [], this.origin)
                  : undefined,
              );
          }
          const screen = streetScreenBounds(chunk.bounds, camera);
          const openings = (
            rooms.length ? rooms : [...selected.keys()].filter((room) => room !== 0)
          ).flatMap((room) => selected.get(room) ?? []);
          if (!openings.some((opening) => !screen || interiorApertureIntersects(opening, screen)))
            continue;
          const key = `${scene.id}:${rooms.join(",")}`;
          if (!clipsByMembership.has(key)) clipsByMembership.set(key, packInteriorClip(openings));
          const clip = clipsByMembership.get(key);
          if (clip) interiorClips.set(chunk, clip);
        }
        const rigidProp = mesh.kind === "prop" && !mesh.instances?.affine;
        if (chunk.tiles && (!rigidProp || (!cell?.contained && !inView.contains(chunk.bounds)))) {
          const tileInView = mesh.packedSlodCenter ? packedInView : inView;
          const full = chunk.fullTileRange;
          let ranges: InstanceRange[] | undefined;
          if (full) {
            const bounds = full.bounds;
            const farX = Math.max(Math.abs(bounds[0] - x), Math.abs(bounds[3] - x));
            const farY = Math.max(Math.abs(bounds[1] - y), Math.abs(bounds[4] - y));
            if (
              farX <= horizon &&
              farY <= horizon &&
              (radius === undefined || Math.hypot(farX, farY) <= radius) &&
              tileInView.contains(bounds)
            )
              ranges = full.ranges;
          }
          if (!ranges) {
            ranges = [];
            // Rigid props keep the batch's distance and LOD policy. Their
            // tighter bounds only discard instances outside the view.
            for (const tile of chunk.tiles) {
              if (
                !tileInView(tile.bounds, rigidProp ? Infinity : horizon) ||
                (!rigidProp &&
                  radius !== undefined &&
                  vegetationDistance(
                    x,
                    y,
                    tile.bounds[0],
                    tile.bounds[1],
                    tile.bounds[3],
                    tile.bounds[4],
                  ) > radius)
              )
                continue;
              const prior = ranges.at(-1);
              if (prior && prior.first + prior.count === tile.first) prior.count += tile.count;
              else ranges.push({ first: tile.first, count: tile.count });
            }
          }
          if (!ranges.length && !rigidProp) continue;
          instanceRanges.set(chunk, ranges);
        }
        if (mesh.indexedTerrain && mesh.replaces) indexedDetailCells.add(mesh.replaces);
        else if (mesh.indexedTerrain || this.superseded(mesh)) fallbackTerrain.add(chunk);
        if (mesh.kind === "terrain" && !mesh.indexedTerrain) terrainFallbackCandidates.push(chunk);
        if (hasStencil && mesh.kind === "skyline" && terrainSectorLod.test(mesh.modelName ?? ""))
          fallbackTerrain.add(chunk);
        if (aggregate) aggregateFallback.add(chunk);
        chunk.drawDistance = distance ?? streetDistance(chunk.bounds, camera.eye);
        chunk.visibilityPass = pass;
        visible.push(chunk);

        const { lod, visibilityPlacement: placement } = chunk;
        if (lod) {
          if (lod.rank && !lodGroups.has(lod.name)) lodGroups.set(lod.name, []);
          lodCandidates.push(chunk);
        }
        if (placement) {
          if (placement.cloneOf) {
            const clones = clonedPrefabs.get(placement.cloneOf);
            if (clones) clones.push(chunk);
            else clonedPrefabs.set(placement.cloneOf, [chunk]);
          }
          placementIds.set(placement.key, placementIds.has(placement.key) ? null : chunk);
        }
        if (rigidProp && mesh.instances && mesh.modelName) prefabDetails.push(chunk);
        const canopy = mesh.vegetationLod;
        if (canopy?.fallback)
          canopyParents.set(canopy.key, canopyParents.has(canopy.key) ? null : chunk);
        if (canopy?.parent) canopyChildren.push(chunk);
        if (
          !canopy &&
          !mesh.interior &&
          mesh.modelName &&
          ((mesh.kind === "foliage" && mesh.instances && !mesh.instances.affine) ||
            (mesh.kind === "structure" && !mesh.instances && mesh.modelName.startsWith("veg_")))
        ) {
          const group = placedFoliage.get(mesh.modelName);
          if (group) group.push(chunk);
          else placedFoliage.set(mesh.modelName, [chunk]);
        }
      }
    trace?.(
      "Select visible chunks",
      `${cellMembers + this.visibilityFallback.size + this.navigation.size - skipped} candidates · ${skipped} skipped by ${this.visibilityCells?.size ?? 0} cells`,
      visibilityStarted,
    )();
    if (indexedDetailCells.size)
      for (const chunk of terrainFallbackCandidates)
        if (indexedDetailCells.has(chunk.mesh.replaces ?? chunk.mesh.id))
          fallbackTerrain.add(chunk);
    if (lodGroups.size)
      for (const chunk of lodCandidates) lodGroups.get(chunk.lod!.name)?.push(chunk);
    const replacements = new Map<Chunk, Chunk[]>();
    for (const group of lodGroups.values()) {
      for (const coarse of group) {
        if (!coarse.lod?.rank) continue;
        const better = group.filter((candidate) => {
          if (candidate.lod!.rank >= coarse.lod!.rank || candidate.mesh.kind !== coarse.mesh.kind)
            return false;
          if (!coarse.mesh.instances && !candidate.mesh.instances)
            return sameStreetLodPlacement(
              coarse.mesh.origin,
              candidate.mesh.origin,
              coarse.bounds,
              candidate.bounds,
            );
          if (
            !coarse.mesh.instances ||
            !candidate.mesh.instances ||
            candidate.mesh.indices.length <= coarse.mesh.indices.length
          )
            return false;
          const sameBounds = coarse.bounds.every(
            (value, i) => Math.abs(value - candidate.bounds[i]) <= 0.8,
          );
          return (
            sameBounds &&
            sameStreetPropBatch(coarse.mesh.instances.poses, candidate.mesh.instances.poses)
          );
        });
        if (better.length) replacements.set(coarse, better);
      }
    }
    // A cloned prefab can have an authored parent but no link to the
    // instanced detail draw. Its name and pivot identify the same placement.
    if (clonedPrefabs.size)
      for (const detail of prefabDetails) {
        const { mesh } = detail,
          instances = mesh.instances!;
        const clones = clonedPrefabs.get(mesh.modelName!);
        if (!clones) continue;
        const ranges = instanceRanges.get(detail) ?? [
          { first: 0, count: instances.poses.length / streetRigidInstanceLayout.strideFloats },
        ];
        for (const clone of clones) {
          const [px, py, pz] = clone.mesh.origin.map((value, axis) => value - this.origin[axis]);
          const matched = ranges.some(({ first, count }) => {
            for (let i = first; i < first + count; i++) {
              const at = i * 9;
              if (
                Math.hypot(
                  instances.poses[at] - px,
                  instances.poses[at + 1] - py,
                  instances.poses[at + 2] - pz,
                ) < 0.025
              )
                return true;
            }
            return false;
          });
          if (matched) replacements.set(clone, [detail]);
        }
      }
    for (const child of placementIds.values()) {
      const link = child?.mesh.placementLod;
      const parentKey = child?.visibilityPlacement?.parentKey;
      if (!link || !parentKey) continue;
      const parent = placementIds.get(parentKey);
      const parentLink = parent?.mesh.placementLod;
      // A multi-child parent may still cover unresolved pieces. Suppress only
      // an unambiguous single-child replacement in the same draw category.
      if (
        child &&
        parent &&
        parentLink &&
        singleStreetLodReplacement(parentLink, link) &&
        child.mesh.kind === parent.mesh.kind
      )
        replacements.set(parent, [child]);
    }
    const skylineChildren = new Map<Chunk, Chunk[]>();
    const skylineCoverage: VisibilityPlan["skylineCoverage"] = new Map();
    let bridgeCoverage: Map<StreetChunk, number> | undefined;
    const families = (this.attachedLodFamilies ??= this.buildAttachedLodFamilies());
    if (aggregateFallback.size) {
      // Off-screen siblings may be attached. Include their identities when
      // proving completeness, but require a draw only for selected children.
      const incomplete: Chunk[] = [];
      const parents = new Map<Chunk, Chunk>();
      for (const [parent, children] of families.skyline) {
        if (!aggregateFallback.has(parent)) continue;
        const needed = children.filter((child) => child.visibilityPass === pass);
        const expected = parent.mesh.placementLod!.children;
        if (children.length <= expected) for (const child of needed) parents.set(child, parent);
        if (
          children.length !== expected ||
          !needed.length ||
          children.some((child) => child.visibilityPass !== pass && inView(child.bounds, Infinity))
        ) {
          if (needed.length && children.length <= expected) incomplete.push(parent);
        } else skylineChildren.set(parent, needed);
      }
      incomplete.sort(
        (a, b) =>
          comparePriority(a.drawDistance, b.drawDistance) || compareKeys(a.mesh.id, b.mesh.id),
      );
      const bridgeParents = preciseBridgeCoverage ? families.bridgeCoverageParents : undefined;
      const coverageParent = (child: Chunk) => bridgeParents?.get(child) ?? parents.get(child);
      const bridgeWriters = bridgeParents
        ? [...bridgeParents.keys()].filter((child) => child.visibilityPass === pass)
        : [];
      if (incomplete.length <= skylineCoverageBits.length) {
        for (const [i, parent] of incomplete.entries())
          skylineCoverage.set(parent, { read: skylineCoverageBits[i], write: 0 });
      } else {
        // Include every descendant that could write a branch's bit, even if
        // its geometry extends beyond the parent mesh.
        const footprints = new Map(
          incomplete.map((parent) => [parent, [...parent.bounds] as Bounds]),
        );
        const writers = bridgeWriters.length
          ? [...parents.keys(), ...bridgeWriters]
          : parents.keys();
        for (const child of writers)
          for (let parent = coverageParent(child); parent; parent = coverageParent(parent)) {
            const footprint = footprints.get(parent);
            if (!footprint) continue;
            for (let axis = 0; axis < 3; axis++) {
              footprint[axis] = Math.min(footprint[axis], child.bounds[axis]);
              footprint[axis + 3] = Math.max(footprint[axis + 3], child.bounds[axis + 3]);
            }
          }
        type ScreenBounds = NonNullable<ReturnType<typeof streetScreenBounds>>;
        const lanes = skylineCoverageBits.map((bit) => ({
          bit,
          boxes: [] as (ScreenBounds | undefined)[],
        }));
        for (const parent of incomplete) {
          const box = streetScreenBounds(footprints.get(parent)!, camera);
          // A small NDC gap keeps floating-point and edge rasterization from
          // turning adjacent bounding rectangles into shared samples.
          const gap = 0.002;
          const lane = lanes.find(({ boxes }) =>
            boxes.every(
              (other) =>
                box &&
                other &&
                (box[2] + gap < other[0] ||
                  other[2] + gap < box[0] ||
                  box[3] + gap < other[1] ||
                  other[3] + gap < box[1]),
            ),
          );
          if (!lane) continue;
          lane.boxes.push(box);
          skylineCoverage.set(parent, { read: lane.bit, write: 0 });
        }
      }
      if (skylineCoverage.size)
        for (const child of parents.keys()) {
          let write = 0;
          for (let parent = parents.get(child); parent; parent = parents.get(parent))
            write |= skylineCoverage.get(parent)?.read ?? 0;
          if (write)
            skylineCoverage.set(child, { read: skylineCoverage.get(child)?.read ?? 0, write });
        }
      if (skylineCoverage.size)
        for (const child of bridgeWriters) {
          let write = 0;
          for (let parent = coverageParent(child); parent; parent = coverageParent(parent))
            write |= skylineCoverage.get(parent)?.read ?? 0;
          if (write) (bridgeCoverage ??= new Map()).set(child.mesh, write);
        }
    }
    const pairedCanopyChildren = new Set<Chunk>();
    for (const child of canopyChildren) {
      const lod = child.mesh.vegetationLod!;
      const parent = canopyParents.get(lod.parent!),
        ranges = instanceRanges.get(child);
      const parentLod = parent?.mesh.vegetationLod;
      if (!parent || !parentLod || lod.level >= parentLod.level) continue;
      if (parentLod.instanceSlots) {
        if (
          lod.parentIndices !== undefined ||
          (lod.parentInstance !== undefined && lod.parentInstance >= 0)
        )
          replacements.set(parent, [...(replacements.get(parent) ?? []), child]);
        continue;
      }
      if (lod.parentInstance !== -1 || parentLod.count !== lod.count) continue;
      // Equal authored transforms let the whole-batch link hand off individual
      // ordinals while the remaining instances still need the fallback.
      // Placement transforms are fixed once a chunk is installed. A new
      // chunk identity invalidates this comparison on either side.
      let matches = this.canopyTransformMatches.get(child);
      if (!matches) {
        matches = new WeakMap();
        this.canopyTransformMatches.set(child, matches);
      }
      let paired = matches.get(parent);
      if (paired === undefined) {
        paired = sameVegetationAffinesByOrdinal(
          parent.mesh.instances,
          child.mesh.instances,
          lod.count,
        );
        matches.set(parent, paired);
      }
      if (paired) {
        pairedCanopyChildren.add(child);
        replacements.set(parent, [...(replacements.get(parent) ?? []), child]);
        continue;
      }
      if (ranges?.length !== 1 || ranges[0].first !== 0 || ranges[0].count !== lod.count) continue;
      const [left, bottom, low, right, top, high] = child.bounds;
      const fullCoverage =
        (child.mesh.vegetationFadeStart ?? child.mesh.vegetation ?? 0) *
        (child.mesh.vegetationLod?.fallback
          ? 1
          : (detail?.modelLodScaleAt(child.drawDistance, true) ?? 1));
      if (
        Math.hypot(
          Math.max(Math.abs(left - x), Math.abs(right - x)),
          Math.max(Math.abs(bottom - y), Math.abs(top - y)),
          Math.max(Math.abs(low - z), Math.abs(high - z)),
        ) <= fullCoverage
      ) {
        // Conflicting links leave the fallback in place.
        replacements.set(parent, [...(replacements.get(parent) ?? []), child]);
      }
    }
    const placedCanopyChildren = new Set<Chunk>();
    const placedCanopyReplacements: VisibilityPlan["placedCanopyReplacements"] = new Map();
    for (const parent of canopyParents.values()) {
      if (!parent || replacements.has(parent) || !parent.mesh.vegetationLod?.instanceSlots)
        continue;
      const name = parent.mesh.modelName,
        instances = parent.mesh.instances,
        ranges = instanceRanges.get(parent);
      if (!name || !instances || !ranges) continue;
      const candidates = placedFoliage.get(name);
      if (!candidates) continue;
      // A vegetation impostor can back a rigid batch or a standalone drawable.
      // Join only matching model pivots in the current world coordinates.
      const matches = new Map<Chunk, ReturnType<typeof matchPlacedCanopyOrdinals>>();
      for (const child of candidates) {
        const pivots =
          child.mesh.instances?.poses ??
          child.mesh.origin.map((value, axis) => value - this.origin[axis]);
        const ordinals = matchPlacedCanopyOrdinals(instances, pivots, ranges);
        if (ordinals.length) {
          matches.set(child, ordinals);
          placedCanopyChildren.add(child);
        }
      }
      if (matches.size) {
        placedCanopyReplacements.set(parent, matches);
        replacements.set(parent, [...matches.keys()]);
      }
    }
    const bridgeFallbacks = new Map<Chunk, Chunk>(),
      bridgeParents = new Set<Chunk>();
    for (const [parent, children] of families.bridges) {
      if (parent.visibilityPass !== pass) continue;
      bridgeParents.add(parent);
      const lod = parent.mesh.placementLod!;
      replacements.delete(parent);
      const selected: Chunk[] = [];
      for (const child of children) {
        if (child.visibilityPass !== pass) continue;
        const detailScale =
          children.length === 1 && lod.children === 1
            ? (detail?.modelLodScaleAt(child.drawDistance) ?? 1)
            : 1;
        if (
          streetLodInRange(
            child.bounds,
            camera.eye,
            child.mesh.placementLod!.distance! * detailScale,
          )
        )
          selected.push(child);
        else if (streetLodInRange(parent.bounds, camera.eye, lod.distance!))
          bridgeFallbacks.set(child, parent);
      }
      if (children.length === lod.children && selected.length) replacements.set(parent, selected);
    }
    this.interiorCamera = interiorCamera;
    const indoorFoliage = indoorRooms.length === 1 ? indoorRooms[0] : undefined;
    return (this.visibilityPlan = {
      camera,
      indoorFoliage,
      flightTerrain: this.flightTerrain,
      visible,
      fallbackTerrain,
      aggregateFallback,
      instanceRanges,
      replacements,
      bridgeFallbacks,
      bridgeParents,
      skylineChildren,
      skylineCoverage,
      preciseBridgeCoverage,
      bridgeCoverage,
      pairedCanopyChildren,
      placedCanopyChildren,
      placedCanopyReplacements,
      interiorClips,
    });
  }

  replayWater(width: number, height: number, program: WebGLProgram) {
    const snapshot = this.waterFrame;
    if (
      this.usesNativeRenderer ||
      !snapshot ||
      !this.frameSnapshot?.restore(width, height, snapshot.depth, program)
    )
      return null;
    return snapshot.draw();
  }

  paint(
    camera: StreetStreamView,
    viewport: readonly [number, number],
    moving: boolean,
    lighting: StreetLighting | undefined,
    useMaterial: WebGLUniformLocation | null,
    alphaLayer: WebGLUniformLocation | null,
    groundAtlas: WebGLUniformLocation | null,
    instanced: WebGLUniformLocation | null,
    uniform: (name: string) => WebGLUniformLocation | null,
    program: WebGLProgram | null,
    allowWaterReplay: boolean,
    drawSky?: () => void,
    redraw?: () => void,
  ) {
    this.waterFrame = undefined;
    this.legacyTerrainDraws?.clear();
    this.collectingLegacyTerrainDraws = Boolean(this.legacyTerrainDraws);
    this.frame++;
    const { eye, aspect, yaw, pitch, fov = defaultStreetFov } = camera,
      [x, y, z] = eye,
      inView = streetFrustum(camera);
    const { gl } = this;
    const nativeRenderer = this.usesNativeRenderer;
    const legacyGl = nativeRenderer ? undefined : gl;
    const [frameWidth, frameHeight] = legacyGl
      ? [legacyGl.drawingBufferWidth, legacyGl.drawingBufferHeight]
      : viewport;
    const projectCanopyBounds = nativeRenderer ? streetScreenProjector(camera) : undefined;
    const needsCanopyDetail = (bounds: Bounds) => {
      if (
        streetDistance(bounds, eye) >= streetWebgpuCanopyResidency.detailRangeMeters ** 2 ||
        !inView(bounds)
      )
        return false;
      const screen = projectCanopyBounds?.(bounds);
      // A close visible tile can straddle the near plane even if much of
      // its canopy is on screen. Do not reject it as unprojectable.
      return (
        !screen ||
        ((Math.min(1, screen[3]) - Math.max(-1, screen[1])) * frameHeight) / 2 >=
          streetWebgpuCanopyResidency.detailMinimumProjectedPixels
      );
    };
    const hasVisibleCanopyDetail = (chunk: Chunk, ranges: InstanceRange[] | undefined) =>
      chunk.tiles?.length
        ? chunk.tiles.some(
            ({ first, count, bounds }) =>
              (!ranges ||
                ranges.some(
                  (range) => first < range.first + range.count && range.first < first + count,
                )) &&
              needsCanopyDetail(bounds),
          )
        : needsCanopyDetail(chunk.bounds);
    legacyGl?.activeTexture(legacyGl.TEXTURE1);
    const canopySampleCoverage = legacyGl
      ? (this.canopySampleCoverage ??= legacyGl.getParameter(legacyGl.SAMPLES) > 1)
      : false;
    legacyGl?.uniform1i(uniform("canopySampleCoverage"), Number(canopySampleCoverage));
    let draws = 0,
      uploads = 0,
      textured = 0,
      groundDraws = 0,
      detailDraws = 0,
      navigationDraws = 0,
      roadDraws = 0,
      roadDecals = 0,
      terrainDraws = 0,
      vegetationDraws = 0;
    let last: StreetTextureHandle | null = null;
    let normalTexture: StreetTextureHandle | undefined;
    let normalStrength: number | undefined;
    const bumpiness = uniform("detailNormalBumpiness");
    const useDetailNormal = (normal?: StreetTextureHandle, strength?: number) => {
      if (!legacyGl) return;
      if (normalStrength !== strength) {
        normalStrength = strength;
        legacyGl?.uniform2f(bumpiness, Number(strength !== undefined), strength ?? 1);
      }
      if (normalTexture !== normal) {
        normalTexture = normal;
        legacyGl?.uniform1i(uniform("hasDetailNormal"), Number(Boolean(normal)));
        if (normal) {
          legacyGl?.activeTexture(legacyGl.TEXTURE12);
          legacyGl?.bindTexture(legacyGl.TEXTURE_2D, normal?.webgl ?? null);
          legacyGl?.activeTexture(legacyGl.TEXTURE1);
        }
      }
    };
    let projection: Chunk | null = null;
    let cutout = false;
    let drawBatch = 0;
    const vegetationRange = uniform("vegetationRange");
    const packedSlodUniform = uniform("packedSlodCenter");
    let packedSlodCenter: StreetChunk["packedSlodCenter"];
    let fadeStart = 0,
      fadeEnd = 0,
      linearFade = 0;
    const cropChildRange = uniform("cropChildRange");
    let cropFadeStart = 0,
      cropFadeEnd = 0;
    const hasStencil = nativeRenderer || Boolean(legacyGl?.getContextAttributes()?.stencil);
    const canUseOpaqueProof = nativeRenderer && !this.webgpuPreview?.filtersInspectedScene;
    const scopedGarage =
      canUseOpaqueProof &&
      (rendererReview.garageOcclusion ||
        rendererReview.garageShadowReceivers ||
        rendererReview.garageStreaming ||
        rendererReview.garageMotionOcclusion) &&
      (!moving || (rendererReview.garageMotionOcclusion && this.garageMotionProof)) &&
      withinGarageSideOfExit(camera, this.origin) &&
      this.rollerOutsideView(camera)
        ? streetGarageDepthOwners.flatMap((id) => this.chunks.get(id) ?? [])
        : undefined;
    const visibility = this.visibleChunks(camera, inView, hasStencil);
    if (rendererReview.staticSpanCache && this.staticSpanView !== visibility) {
      this.staticSpanView = visibility;
      this.staticSpanRuns = new WeakMap();
    }
    const focusViewUnchanged = sameStreetOcclusionView(camera, this.focusView);
    this.focusView = camera;
    const focusProof = this.focusCutoutProof;
    if (
      focusProof &&
      (focusProof.plan !== visibility || !sameStreetOcclusionView(camera, focusProof.camera))
    )
      this.focusCutoutProof = undefined;
    const garageShell =
      scopedGarage?.length === streetGarageDepthOwners.length &&
      scopedGarage.every((chunk) => visibility.visible.includes(chunk))
        ? scopedGarage.map(({ mesh }) => mesh)
        : undefined;
    const cameraSolidOcclusion =
      rendererReview.solidDepthOcclusion || rendererReview.spanDepthOcclusion;
    this.solidOcclusionFrame =
      !moving && (cameraSolidOcclusion || rendererReview.solidDepthStreaming || garageShell)
        ? { camera, width: frameWidth, height: frameHeight }
        : undefined;
    this.webgpuPreview?.setBridgeCoverage(visibility.bridgeCoverage);
    const garageDepth = this.garageDepthProof;
    const validGarageDepth =
      garageDepth &&
      !moving &&
      garageShell &&
      sameStreetOcclusionView(camera, garageDepth.camera) &&
      frameWidth === garageDepth.width &&
      frameHeight === garageDepth.height &&
      this.webgpuPreview?.retainsGarageShell(garageShell, garageDepth.draws)
        ? garageDepth
        : undefined;
    if (garageDepth && !validGarageDepth) this.clearGarageDepthProof();
    const garageMotion = this.garageMotionProof;
    const validGarageMotion =
      garageMotion &&
      rendererReview.garageMotionOcclusion &&
      garageShell?.includes(garageMotion.proxy[0]) &&
      garageMotion.contains(camera) &&
      this.webgpuPreview?.retainsGarageShell(garageMotion.proxy, garageMotion.draws)
        ? garageMotion
        : undefined;
    if (garageMotion && !validGarageMotion) this.garageMotionProof = undefined;
    const priorOcclusion = this.opaqueOcclusion;
    const occlusionMaterials = this.reflectionMaterials;
    const solidStream = this.solidStreamPlan;
    const meshForSolidOwner = (id: string) => this.chunks.get(id)?.mesh;
    let retainedStreamDraws: readonly StreetSolidDepthDraw[] | undefined;
    if (solidStream) {
      if (
        !canUseOpaqueProof ||
        moving ||
        !sameStreetOcclusionView(camera, this.streamDepthCamera) ||
        solidStream.width !== frameWidth ||
        solidStream.height !== frameHeight ||
        !this.webgpuPreview?.retainsSolidGeometry(solidStream.draws, meshForSolidOwner)
      )
        this.invalidateStreamingDepth();
      else retainedStreamDraws = solidStream.draws;
    }
    const validStockOcclusion =
      canUseOpaqueProof &&
      !moving &&
      !garageShell &&
      !priorOcclusion?.garageSupport &&
      priorOcclusion?.plan === visibility &&
      sameStreetOcclusionView(camera, priorOcclusion.camera) &&
      priorOcclusion.materials === occlusionMaterials &&
      priorOcclusion.width === frameWidth &&
      priorOcclusion.height === frameHeight &&
      (!rendererReview.solidDepthOcclusion ||
        !priorOcclusion.hidden.size ||
        priorOcclusion.solidProof) &&
      (!priorOcclusion.solidProof ||
        priorOcclusion.solidProof.draws === retainedStreamDraws ||
        this.webgpuPreview?.retainsSolidGeometry(
          priorOcclusion.solidProof.draws,
          meshForSolidOwner,
        ));
    const validOcclusion = Boolean(validGarageDepth || validStockOcclusion);
    let garageHidden: Set<Chunk> | undefined;
    this.garageMotionHiddenChunks = 0;
    if (validGarageDepth && garageShell) {
      if (
        priorOcclusion?.garageSupport === validGarageDepth.draws &&
        priorOcclusion.plan === visibility
      ) {
        garageHidden = priorOcclusion.hidden;
      } else {
        garageHidden = new Set();
        const { hiddenByChunk, occludes } = validGarageDepth;
        for (const chunk of visibility.visible) {
          let hidden = hiddenByChunk.get(chunk);
          if (hidden === undefined) {
            const { mesh } = chunk;
            const { kind } = mesh;
            hidden =
              !garageShell.includes(mesh) &&
              !mesh.interior &&
              streetHasStaticOcclusionBounds(mesh) &&
              (kind === "structure" ||
                kind === "prop" ||
                kind === "foliage" ||
                kind === "skyline" ||
                kind === "terrain" ||
                kind === "road") &&
              occludes(chunk.bounds);
            hiddenByChunk.set(chunk, hidden);
          }
          if (hidden) garageHidden.add(chunk);
        }
        this.opaqueOcclusion = {
          plan: visibility,
          camera,
          materials: occlusionMaterials,
          width: frameWidth,
          height: frameHeight,
          hidden: garageHidden,
          garageSupport: validGarageDepth.draws,
          garageCovered: validGarageDepth.covered,
        };
      }
    }
    const seaLevel = -this.origin[2];
    const aboveOcean = z + this.origin[2] > 0.3;
    // Reflection packets still require the camera loop to prepare their geometry.
    const reflectionCandidate =
      (garageHidden?.size ||
        validGarageDepth?.spanOccludes ||
        (moving && validGarageMotion) ||
        priorOcclusion?.hidden.size) &&
      lighting &&
      !this.loading &&
      aboveOcean &&
      z - seaLevel < reflectionSettings.maximumHeightMeters &&
      visibility.visible.some(({ mesh }) => mesh.id.startsWith("ocean:"))
        ? streetWaterReflectionCandidate(camera, seaLevel)
        : undefined;
    const needsReflectionPreparation =
      reflectionCandidate &&
      ((chunk: Chunk) =>
        reflectionCandidate(chunk) &&
        // Keep representation and room participants in the selection walk.
        (!validStockOcclusion ||
          !priorOcclusion.solidProof ||
          chunk.mesh.kind !== "structure" ||
          chunk.mesh.interior ||
          chunk.mesh.roller ||
          chunk.mesh.aggregate ||
          chunk.mesh.overview ||
          chunk.mesh.replaces ||
          chunk.mesh.placementLod ||
          chunk.lodParent ||
          chunk.lodClone ||
          streetWaterReflectionDrawable(chunk.mesh)));
    const needsShadowResidency = (chunk: Chunk) =>
      lighting &&
      this.webgpuPreview?.acceptsShadows &&
      (shadowCaster(chunk.mesh) || distantShadowCaster(chunk.mesh)) &&
      (!this.streamShadowAxes ||
        this.streamShadowAxes.some((axes) => streetShadowIntersectsBounds(axes, chunk.bounds)));
    const garageTextureHidden =
      validGarageDepth &&
      garageHidden &&
      rendererReview.garageStreaming &&
      !this.garageDeparture.departed
        ? (chunk: Chunk) =>
            (garageHidden.has(chunk) ||
              (validGarageDepth?.covered === true &&
                chunk.mesh.packedSlodCenter !== undefined &&
                !inView(chunk.bounds, chunk.horizon))) &&
            !keepNeighborhoodGarageTexture(eye, chunk.bounds) &&
            !needsReflectionPreparation?.(chunk) &&
            !needsShadowResidency(chunk)
        : undefined;
    const pendingSolidProof = validStockOcclusion ? priorOcclusion.solidProof : undefined;
    const pendingHidden =
      rendererReview.solidDepthOcclusion && validStockOcclusion && pendingSolidProof
        ? priorOcclusion.hidden
        : undefined;
    const occluded = validStockOcclusion && !pendingHidden ? priorOcclusion.hidden : undefined;
    const confirmSolidDepth = pendingSolidProof && trackStreetSolidDepth(pendingSolidProof.draws);
    const activeGarageProof = validGarageDepth ?? (moving ? validGarageMotion : undefined);
    const confirmGarageDepth = activeGarageProof && trackStreetSolidDepth(activeGarageProof.draws);
    const verifiedHidden = pendingHidden && this.meshDebugEnabled ? new Set<Chunk>() : undefined;
    const cameraDepthReady = () =>
      Boolean(preview && confirmSolidDepth?.(preview.submittedSolidOccluders()));
    const garageDepthReady = () =>
      Boolean(preview && confirmGarageDepth?.(preview.submittedSolidOccluders()));
    const occludedSpans =
      rendererReview.spanDepthOcclusion && validStockOcclusion && !this.loading
        ? priorOcclusion.hiddenSpans
        : undefined;
    const needsSpanProof =
      !garageShell &&
      rendererReview.spanDepthOcclusion &&
      !occludedSpans &&
      !moving &&
      !this.loading;
    const needsStreamingProof =
      !garageShell &&
      rendererReview.occlusionStreamPriority &&
      this.streamShadowAxes !== undefined &&
      !this.solidStreamPlan;
    if (!validOcclusion && priorOcclusion) {
      this.opaqueOcclusion = undefined;
    }
    let preview: StreetWebgpuPreview | undefined;
    let portalClip: Float32Array | undefined,
      clipScaleSet = false;
    const useInteriorClip = (edges?: Float32Array) => {
      if (portalClip === edges) return;
      portalClip = edges;
      preview?.setInteriorClip(edges);
      if (edges) {
        if (!clipScaleSet) {
          legacyGl?.uniform2f(uniform("interiorClipScale"), 2 / frameWidth, 2 / frameHeight);
          clipScaleSet = true;
        }
        legacyGl?.uniform4fv(uniform("interiorClipEdges[0]"), edges);
      }
      legacyGl?.uniform1i(uniform("interiorClipEdgeCount"), (edges?.length ?? 0) / 4);
    };
    // Keep draw order independent of visibility order. Texture priority and
    // prefab matching use the same enumeration on every repaint.
    const {
      fallbackTerrain,
      aggregateFallback,
      replacements,
      bridgeFallbacks,
      bridgeParents,
      skylineChildren,
      skylineCoverage,
      pairedCanopyChildren,
      placedCanopyChildren,
      placedCanopyReplacements,
    } = visibility;
    const bridgeCanDraw = (chunk: Chunk) => {
      const parent = bridgeFallbacks.get(chunk);
      return !parent || this.cache.get(parent)?.viewFrame === undefined;
    };
    let visible = visibility.visible.filter((chunk) => {
      return (!occluded?.has(chunk) || needsReflectionPreparation?.(chunk)) && bridgeCanDraw(chunk);
    });
    let instanceRanges = visibility.instanceRanges;
    const room = visibility.indoorFoliage;
    // A streamed or moving shell can expose areas beyond authored apertures.
    // Wait for its structural draws to be resident before pruning foliage.
    const roomReady =
      room &&
      this.interiorComplete &&
      !this.loading &&
      this.rollerOutsideView(camera) &&
      visible.some(
        (chunk) =>
          chunk.mesh.interior?.scene.id === room.scene.id && chunk.mesh.kind === "structure",
      ) &&
      !visible.some(
        (chunk) =>
          chunk.mesh.interior?.scene.id === room.scene.id &&
          chunk.mesh.kind === "structure" &&
          !this.cache.has(chunk),
      );
    const hiddenFoliage = roomReady
      ? hiddenExteriorFoliage(room, camera, frameWidth, frameHeight)
      : undefined;
    const propState = uniform("propLayerState");
    const parallaxMarch = uniform("propParallaxMarch");
    const staticLayerState = uniform("staticLayerState");
    const staticLayerDirt = uniform("staticLayerDirt");
    const staticLayerDirtUV1 = uniform("staticLayerDirtUV1");
    const staticLayerMarch = uniform("staticLayerMarch");
    const staticLayerControlChannels = uniform("staticLayerControlChannels");
    const staticLayerPaletteStrength = uniform("staticLayerPaletteStrength");
    const staticLayerSecondaryScale = uniform("staticLayerSecondaryScale");
    const staticLayerControlUV0 = uniform("staticLayerControlUV0");
    const staticLayerNormals = uniform("staticLayerNormals");
    const staticDetailUniforms = [uniform("staticDetail0"), uniform("staticDetail1")];
    const roomState = this.roomTexturesSupported ? uniform("roomState") : null;
    const roomHasProjection = roomState ? uniform("roomHasProjection") : null;
    const roomDensity = roomState ? uniform("roomDensity") : null,
      roomAbsorption = roomState ? uniform("roomAbsorption") : null;
    const readyPropMaterial = (gpu: Resident, authored: PropMaterialLayers) => {
      if (authored.dirt && !gpu.propDirtControls) return;
      const palette = gpu.propPalettes?.get(authored.paletteKey);
      if (!palette) return;
      const layers = propLayerTextures(authored).map((id) => this.terrainTextures.get(id));
      if (layers.every((layer) => layer !== undefined))
        return {
          palette,
          layers,
          width: authored.palette.length / 4,
          reciprocal: 1 / Math.max(0.001, authored.weightPower ** 2),
          parallax: authored.parallax?.march,
        };
    };
    const bindPropMaterial = ({
      palette,
      layers,
      width,
      reciprocal,
      parallax,
    }: NonNullable<ReturnType<typeof readyPropMaterial>>) => {
      for (const [index, texture] of layers.entries()) {
        legacyGl?.activeTexture(legacyGl.TEXTURE0 + (index < 5 ? index + 2 : index + 3));
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture?.webgl ?? null);
      }
      legacyGl?.activeTexture(legacyGl.TEXTURE7);
      legacyGl?.bindTexture(legacyGl.TEXTURE_2D, palette);
      legacyGl?.activeTexture(legacyGl.TEXTURE1);
      legacyGl?.uniform2f(propState, width, reciprocal);
      if (parallax) legacyGl?.uniform4f(parallaxMarch, ...parallax);
    };
    type Overlay = {
      gpu: Resident;
      first: number;
      count: number;
      texture: StreetTextureHandle;
      road: boolean;
      groundOnly: boolean;
      frontOnly?: boolean;
      clip?: Float32Array;
      singleSided?: boolean;
      nativeMesh?: StreetChunk;
      exteriorDecal?: boolean;
      layers?: [StreetTextureHandle, StreetTextureHandle?];
      nativeLayerKey?: object;
      retroBlend?: number;
      retroPrimaryUV0?: true;
      tintMasks?: [StreetTextureHandle, StreetTextureHandle];
      ranges?: InstanceRange[];
      tintMask?: StreetTextureHandle;
      fullTint?: true;
      alternateTint?: [number, number, number, number];
      surfaceBlend?: {
        control: StreetTextureHandle;
        dirt: StreetTextureHandle;
        reciprocal: number;
      };
      propMaterial?: ReturnType<typeof readyPropMaterial>;
    };
    const overlays: Overlay[] = [],
      waterOverlays: Overlay[] = [];
    const water: {
      gpu: Resident;
      mesh: StreetChunk;
      first: number;
      count: number;
      ranges?: InstanceRange[];
      ocean: boolean;
      clip?: Float32Array;
      coveredByOpaqueDepth: boolean;
    }[] = [];
    let animateWater = false;
    const waterWaveStrength = lighting?.waveStrength ?? 1;
    const stockWaterDepth =
      rendererReview.solidDepthOcclusion && validStockOcclusion
        ? priorOcclusion.solidProof
        : undefined;
    const scopedWaterDepth = validGarageDepth?.spanOccludes ? validGarageDepth : undefined;
    const waterOccludes = scopedWaterDepth?.spanOccludes ?? stockWaterDepth?.occludes;
    const waterDepthProof = Number.isFinite(Math.fround(waterWaveStrength))
      ? (scopedWaterDepth ?? stockWaterDepth)
      : undefined;
    const queueWater = (
      chunk: Chunk,
      gpu: Resident,
      first: number,
      count: number,
      ranges?: InstanceRange[],
    ) => {
      water.push({
        gpu,
        mesh: chunk.mesh,
        first,
        count,
        ranges,
        ocean: chunk.mesh.id.startsWith("ocean:"),
        clip: visibility.interiorClips.get(chunk),
        coveredByOpaqueDepth:
          (waterDepthProof &&
            waterOccludes?.(
              streetWaterReflectionReceiverBounds(chunk.bounds, waterWaveStrength),
            )) ??
          false,
      });
      if (chunk.drawDistance < streetWaterWave.farMeters ** 2) animateWater = true;
    };
    const fills: {
      gpu: Resident;
      chunk: Chunk;
      first: number;
      count: number;
      texture: StreetTextureHandle | null;
    }[] = [];
    const coveredOverviewCells = new Map<string, number>();
    const childNames = new Set(visible.flatMap(({ lodParent }) => (lodParent ? [lodParent] : [])));
    const fallbackParents = new Map<string, Chunk[]>();
    const readyParents = new Set<Chunk>(),
      fallbackAtlases = new Set<string>();
    if (childNames.size) {
      const candidates = visible
        .filter(
          (chunk) =>
            aggregateFallback.has(chunk) &&
            childNames.has(chunk.mesh.modelName ?? "") &&
            streetDistance(chunk.bounds, eye) < streetHorizon ** 2,
        )
        .sort(
          (a, b) =>
            comparePriority(streetDistance(a.bounds, eye), streetDistance(b.bounds, eye)) ||
            compareKeys(a.mesh.id, b.mesh.id),
        );
      for (const parent of candidates) {
        const keys = parent.fallbackAtlasKeys;
        if (!keys?.length) continue;
        // Keep the priority slots tied to the authored keys. A failed key
        // is already recorded in the texture cache and won't be requested again.
        if (!garageTextureHidden?.(parent))
          for (const id of keys) if (fallbackAtlases.size < 16) fallbackAtlases.add(id);
        if (!keys.every((id) => this.textures.get(id))) continue;
        readyParents.add(parent);
        const name = parent.mesh.modelName!;
        const group = fallbackParents.get(name) ?? [];
        group.push(parent);
        fallbackParents.set(name, group);
      }
    }
    const coveredClones = new Set<Chunk>(),
      prefabClones = new Map<string, Array<StreetChunk["origin"]>>();
    if (fallbackParents.size)
      for (const chunk of visible) {
        const { lodParent, mesh } = chunk;
        if (!lodParent || !chunk.lodClone) continue;
        const parents = fallbackParents.get(lodParent);
        if (!parents) continue;
        const [left, bottom, low, right, top, high] = chunk.bounds;
        if (
          !parents.some(
            ({ bounds: b }) =>
              left >= b[0] - 0.5 &&
              bottom >= b[1] - 0.5 &&
              low >= b[2] - 0.5 &&
              right <= b[3] + 0.5 &&
              top <= b[4] + 0.5 &&
              high <= b[5] + 0.5,
          )
        )
          continue;
        coveredClones.add(chunk);
        const name = clonedPrefabName(mesh.modelName!);
        if (!name) continue;
        const positions = prefabClones.get(name) ?? [];
        positions.push(mesh.origin);
        prefabClones.set(name, positions);
      }
    const coveredPrefabs = new Set<Chunk>();
    if (prefabClones.size)
      for (const chunk of visible) {
        const { mesh } = chunk,
          instances = mesh.instances;
        if (mesh.kind !== "prop" || !instances || instances.affine) continue;
        const name = mesh.modelName ?? mesh.id.split(":", 3)[1];
        const clones = prefabClones.get(name);
        if (!clones) continue;
        const ranges: InstanceRange[] = [];
        const candidates = instanceRanges.get(chunk) ?? [
          { first: 0, count: instances.poses.length / streetRigidInstanceLayout.strideFloats },
        ];
        let suppressed = false;
        for (const { first, count } of candidates)
          for (let i = first; i < first + count; i++) {
            const at = i * 9;
            if (
              clones.some(
                (origin) =>
                  Math.hypot(
                    instances.poses[at] + this.origin[0] - origin[0],
                    instances.poses[at + 1] + this.origin[1] - origin[1],
                    instances.poses[at + 2] + this.origin[2] - origin[2],
                  ) < 0.025,
              )
            ) {
              suppressed = true;
              continue;
            }
            const prior = ranges.at(-1);
            if (prior && prior.first + prior.count === i) prior.count++;
            else ranges.push({ first: i, count: 1 });
          }
        if (!ranges.length) coveredPrefabs.add(chunk);
        else if (suppressed) {
          if (instanceRanges === visibility.instanceRanges)
            instanceRanges = new Map(instanceRanges);
          instanceRanges.set(chunk, ranges);
        }
      }
    const time = performance.now(),
      previous = this.textureView;
    const cameraOcclusion = occluded?.size ? occluded : undefined;
    // A solid proof validated later in the frame cannot trim this texture plan.
    if (previous && previous.cameraOcclusion !== cameraOcclusion) this.textureSelectionDirty = true;
    const centerCutout = this.focusCutoutProof?.hits[0]?.span;
    const planInterval =
      nativeRenderer && !this.loading
        ? streetTexturePlanning.warmWebgpuMilliseconds
        : streetTexturePlanning.regularMilliseconds;
    const changed =
      previous &&
      (x !== previous.x ||
        y !== previous.y ||
        z !== previous.z ||
        yaw !== previous.yaw ||
        pitch !== previous.pitch);
    // Retain small camera changes until the throttled replan can run, even if
    // nothing else will redraw the settled view.
    if (changed || (previous && fov !== previous.fov)) this.textureSelectionDirty = true;
    if (
      previous &&
      (readyParents.size !== previous.readyParents.size ||
        [...readyParents].some((parent) => !previous.readyParents.has(parent)))
    )
      this.textureSelectionDirty = true;
    // Keep refilling the existing queues during small movements. The first view,
    // larger camera changes and viewport resizes still need current priorities.
    if (
      !previous ||
      (centerCutout && centerCutout !== previous.centerCutout) ||
      (!moving && previous.deferredEdgeSamples) ||
      aspect !== previous.aspect ||
      camera.pixelHeight !== previous.pixelHeight ||
      Math.abs(fov - previous.fov) > streetTexturePlanning.immediateZoomDegrees ||
      (previous.x - x) ** 2 + (previous.y - y) ** 2 + (previous.z - z) ** 2 >
        streetTexturePlanning.immediateMoveMeters ** 2 ||
      Math.abs(previous.yaw - yaw) + Math.abs(previous.pitch - pitch) >
        streetTexturePlanning.immediateTurnRadians ||
      (time - previous.time >= planInterval && this.textureSelectionDirty)
    ) {
      const preload = streetFrustum(camera, 1.18);
      const approaching = this.usesNativeRenderer
        ? []
        : [...this.chunks.values()].filter(
            ({ mesh, bounds }) =>
              (mesh.kind === "structure" || mesh.kind === "prop") &&
              !inView(bounds) &&
              preload(bounds),
          );
      const endTexturePlan = streetRendererTrace?.("Plan visible textures", "Visible scene");
      const deferEdgeSamples = nativeRenderer && moving && previous !== undefined;
      this.prepareTextures(
        [
          ...visible.filter(
            (chunk) =>
              (chunk.mesh.vegetationLod?.fallback || !replacements.has(chunk)) &&
              !garageTextureHidden?.(chunk) &&
              !coveredClones.has(chunk) &&
              !coveredPrefabs.has(chunk),
          ),
          ...approaching,
        ],
        camera,
        preload,
        [...fallbackAtlases],
        deferEdgeSamples,
        garageTextureHidden,
        cameraOcclusion,
      );
      endTexturePlan?.();
      this.textureView = {
        centerCutout,
        deferredEdgeSamples: deferEdgeSamples || undefined,
        x,
        y,
        z,
        yaw,
        pitch,
        aspect,
        pixelHeight: camera.pixelHeight,
        fov,
        time,
        readyParents,
        cameraOcclusion,
      };
      this.textureSelectionDirty = false;
    }
    this.requestPlannedTextures();
    // Give visible ground and the closest foreground materials a refinement
    // slot while the remaining region and skyline are still streaming.
    for (const id of this.closeWanted) {
      const ground = this.closeGroundWanted.has(id),
        road = id.startsWith(roadSurfacePrefix);
      if (
        !ground &&
        !this.closeForegroundWanted.has(id) &&
        (this.loading || this.pending.size >= 2)
      )
        break;
      if (this.closeTextures.has(id) || this.closeRequested.has(id) || !this.textures.get(id))
        continue;
      // Allow the four authored layers of a road to refine together.
      if (this.closeRequested.size >= (road ? 4 : 1)) break;
      this.closeRequested.add(id);
      // Projected roads sample the coarsest mip as their color reference.
      // Generate the complete chain from the larger authored color image.
      const key = closeMaterialPrefix + id;
      this.requestTexture(key, ground, {
        compression: this.textureRequestCompression(key, ground),
      });
    }
    const lowMeshDetail =
      preview && (preview.distanceQuality || preview.meshLodScale === streetModelDistanceScale.low);
    const reviewCoarse = rendererReview.lod || lowMeshDetail ? new Set<Chunk>() : undefined;
    if (reviewCoarse && lowMeshDetail && preview) {
      for (const [parent, children] of replacements) {
        const child = children[0];
        const { mesh } = parent;
        if (
          children.length !== 1 ||
          preview.modelLodScaleAt(child.drawDistance) !== streetModelDistanceScale.low ||
          (mesh.kind !== "structure" && mesh.kind !== "prop") ||
          coveredClones.has(parent) ||
          coveredPrefabs.has(parent) ||
          occluded?.has(parent) ||
          mesh.interior ||
          mesh.instances ||
          child.mesh.instances ||
          mesh.modelName?.startsWith("veg_") ||
          mesh.indices.length >= child.mesh.indices.length ||
          child.drawDistance < streetMeshLodEconomy.minimumMeters ** 2
        )
          continue;
        const box = streetScreenBounds(child.bounds, camera);
        if (
          !box ||
          Math.max((box[2] - box[0]) * frameWidth, (box[3] - box[1]) * frameHeight) * 0.5 >
            streetMeshLodEconomy.maximumPixels
        )
          continue;
        const textures: StreetTextureHandle[] = [];
        const spans = mesh.appearance?.spans;
        if (
          !spans?.length ||
          !spans.every((span) => {
            if (
              span.overlay ||
              span.water ||
              span.cutout ||
              span.staticLayers ||
              span.room ||
              span.fallback
            )
              return false;
            if (!span.texture) return Boolean(span.vertexPalette);
            const handle = this.closeTextures.get(span.texture) ?? this.textures.get(span.texture);
            if (!handle) return false;
            textures.push(handle);
            return true;
          })
        )
          continue;
        if (preview.hasResidentModel(mesh, textures)) reviewCoarse.add(child);
      }
    }
    if (reviewCoarse && rendererReview.lod) {
      for (const [parent, children] of replacements) {
        if (
          children.length !== 1 ||
          !parent.mesh.vegetationLod?.fallback ||
          !this.cache.has(parent) ||
          coveredClones.has(parent) ||
          coveredPrefabs.has(parent)
        )
          continue;
        const child = children[0];
        if (
          !pairedCanopyChildren.has(child) ||
          parent.mesh.indices.length >= child.mesh.indices.length ||
          streetDistance(child.bounds, eye) < 64 ** 2
        )
          continue;
        const ranges = instanceRanges.get(parent),
          placements = parent.mesh.instances?.ordinals?.length;
        if (
          !placements ||
          (ranges &&
            (ranges.length !== 1 || ranges[0].first !== 0 || ranges[0].count !== placements))
        )
          continue;
        const [left, bottom, low, right, top, high] = parent.bounds;
        const fullOpacity = parent.mesh.vegetationFadeStart ?? parent.mesh.vegetation ?? 0;
        if (
          Math.hypot(
            Math.max(Math.abs(left - x), Math.abs(right - x)),
            Math.max(Math.abs(bottom - y), Math.abs(top - y)),
            Math.max(Math.abs(low - z), Math.abs(high - z)),
          ) > fullOpacity
        )
          continue;
        const spans = parent.mesh.appearance?.spans;
        if (
          !spans?.length ||
          spans.some(
            (span) =>
              span.overlay ||
              span.water ||
              span.fallback ||
              ((!span.vertexPalette || span.cutout) &&
                (!span.texture ||
                  !(span.texture.startsWith(canopyAtlasPrefix)
                    ? this.canopyTextures.get(span.texture)
                    : this.closeTextures.get(span.texture) || this.textures.get(span.texture)))),
          )
        )
          continue;
        const box = streetScreenBounds(child.bounds, camera);
        const coarseBox = streetScreenBounds(parent.bounds, camera);
        if (!box || !coarseBox) continue;
        const width =
          (Math.max(box[2], coarseBox[2]) - Math.min(box[0], coarseBox[0])) * frameWidth * 0.5;
        const height =
          (Math.max(box[3], coarseBox[3]) - Math.min(box[1], coarseBox[1])) * frameHeight * 0.5;
        if (Math.max(width, height) <= 24) reviewCoarse.add(child);
      }
    }
    const runOcclusion =
      (rendererReview.occlusion || rendererReview.foliageOcclusion) && !reviewCoarse?.size;
    const canSampleOcclusion =
      runOcclusion &&
      !moving &&
      !this.loading &&
      !this.pendingBoxes.size &&
      !visibility.indoorFoliage &&
      ![...this.rollerMotion.values()].some((state) => state.fraction !== 0 || state.to !== 0);
    if (gl && runOcclusion) this.occlusionReview ??= new StreetOcclusionReview(gl);
    if (this.occlusionReview) {
      if (this.occlusionLighting !== lighting) {
        this.occlusionLighting = lighting;
        this.occlusionRevision++;
      }
      const foliage = rendererReview.occlusion ? undefined : new Set<Resident>();
      if (foliage && canSampleOcclusion)
        for (const chunk of visible) {
          const gpu = chunk.mesh.kind === "foliage" && this.cache.get(chunk);
          if (gpu) foliage.add(gpu);
        }
      this.occlusionReview.begin(
        camera,
        this.occlusionRevision + this.shadowRevision,
        canSampleOcclusion,
        foliage,
      );
    }
    preview = !this.occlusionReview && !rendererReview.opaque ? this.webgpuPreview : undefined;
    const priorFocusProof = this.focusCutoutProof;
    const captureCutoutDepth =
      nativeRenderer &&
      (!moving || focusViewUnchanged) &&
      redraw &&
      preview?.canSampleOpaqueDepth(moving) &&
      !preview.filtersInspectedScene &&
      !(
        priorFocusProof?.plan === visibility &&
        priorFocusProof.materials === occlusionMaterials &&
        priorFocusProof.stable
      );
    const cutoutDraws = captureCutoutDepth ? new Map<Chunk, StreetFocusCutoutDraw[]>() : undefined;
    preview?.captureFocusCutouts(
      cutoutDraws &&
        ((mesh, draw) => {
          const chunk = this.chunks.get(mesh.id);
          if (chunk?.mesh !== mesh) return;
          const draws = cutoutDraws.get(chunk);
          if (draws) draws.push(draw);
          else cutoutDraws.set(chunk, [draw]);
        }),
    );
    const drawLegacyOpaque = Boolean(legacyGl);
    const collectSolidOcclusion =
      canUseOpaqueProof &&
      !moving &&
      Boolean(
        this.solidStreamPlan ||
        (validStockOcclusion && priorOcclusion.solidProof) ||
        (redraw && (!validOcclusion || needsSpanProof || needsStreamingProof)),
      );
    if (
      rendererReview.garageShadowReceivers &&
      validGarageDepth &&
      validGarageDepth.nearShadows?.receiverRevision !== this.garageReceiverRevision
    ) {
      this.queueGarageShadowProof(validGarageDepth);
    }
    if (preview && this.streamingDebug?.tint) {
      const tints = new Map<StreetChunk, { mesh?: GPUColor; spans?: Map<number, GPUColor> }>();
      for (const [index, item] of this.streamingDebug.items.entries()) {
        const { chunk, span } = item;
        const rank = index + 1;
        const tint = streetStreamingTint(this.streamingDebugRow(item, rank).status, rank);
        let meshTints = tints.get(chunk.mesh);
        if (!meshTints) tints.set(chunk.mesh, (meshTints = {}));
        if (span) (meshTints.spans ??= new Map()).set(span.first, tint);
        else meshTints.mesh = tint;
      }
      preview.setStreamingTints(tints);
    }
    preview?.begin(
      camera,
      frameWidth,
      frameHeight,
      lighting,
      this.origin,
      visible.length,
      visibility.interiorClips.values(),
      !this.loading,
      !moving,
      garageShell ?? collectSolidOcclusion,
      rendererReview.garageShadowReceivers &&
        validGarageDepth?.nearShadows?.receiverRevision === this.garageReceiverRevision
        ? validGarageDepth.nearShadows.proof
        : undefined,
    );
    if (gl && rendererReview.opaque) beginOpaque(gl);
    // Draw distances are stable within the visibility plan. Bridge residency
    // and skyline material readiness can still change its sorted draw order.
    const priorOrder = preview ? visibility.drawOrder : undefined;
    if (
      priorOrder &&
      priorOrder.selected.length === visible.length &&
      visible.every((chunk, index) => chunk === priorOrder.selected[index]) &&
      priorOrder.ready.size === readyParents.size &&
      Array.from(readyParents).every((chunk) => priorOrder.ready.has(chunk))
    ) {
      visible = priorOrder.sorted;
    } else {
      const selected = preview ? visible.slice() : undefined;
      // Upload replacements before spending the per-frame budget on other meshes.
      for (const chunk of visible) {
        const { mesh } = chunk,
          replaced = replacements.has(chunk);
        const lateSkyline = skylineChildren.has(chunk) || Boolean(skylineCoverage.get(chunk)?.read);
        const pass = mesh.overview
          ? 6
          : lateSkyline
            ? 5
            : mesh.kind === "skyline"
              ? readyParents.has(chunk)
                ? 3
                : 4
              : mesh.indexedTerrain
                ? mesh.replaces
                  ? -1
                  : 3
                : replaced
                  ? 2
                  : Number(fallbackTerrain.has(chunk));
        // Fold the terrain tie-break into the stable order key before sorting.
        chunk.drawOrder = 4 * pass + 2 * Number(!mesh.replaces) + Number(mesh.kind !== "terrain");
        chunk.drawRank =
          replaced || lateSkyline
            ? (mesh.vegetationLod?.level ?? mesh.placementLod?.level ?? chunk.lod?.rank ?? 0)
            : 0;
      }
      visible.sort(
        (a, b) =>
          a.drawOrder - b.drawOrder || a.drawRank - b.drawRank || a.drawDistance - b.drawDistance,
      );
      if (selected) visibility.drawOrder = { selected, sorted: visible, ready: readyParents };
    }
    const stencil =
      hasStencil &&
      (aggregateFallback.size > 0 ||
        fallbackTerrain.size > 0 ||
        visible.some(
          ({ mesh }) =>
            mesh.kind === "terrain" ||
            mesh.kind === "water" ||
            mesh.appearance?.spans.some((span) => span.water),
        ));
    if (legacyGl && stencil) {
      legacyGl?.stencilMask(0xff);
      legacyGl.clear(legacyGl.STENCIL_BUFFER_BIT);
    }
    let skyline = false,
      stencilSurface = -1,
      stencilFallback = false,
      stencilLod = false,
      settling = false,
      culling = false;
    let stencilRead = 0,
      stencilWrite = 0;
    let foliageLighting = false;
    const useFoliageLighting = (enabled: boolean) => {
      if (foliageLighting === enabled) return;
      foliageLighting = enabled;
      legacyGl?.uniform1i(uniform("foliageLighting"), Number(enabled));
    };
    const cullBackFaces = (enabled: boolean) => {
      if (!legacyGl || culling === enabled) return;
      culling = enabled;
      if (enabled) legacyGl?.enable(legacyGl.CULL_FACE);
      else legacyGl?.disable(legacyGl.CULL_FACE);
    };
    let uploadTime = 0,
      visibleCount = 0,
      visibleBytes = 0;
    const replacedBridges = new Set<Chunk>();
    const bridgesCoveredThisFrame = new Set<Chunk>();
    const drawableSkyline = new Set<Chunk>();
    const nativeDrawableSkyline = new Set<Chunk>();
    const nativeSkyline = preview?.acceptsStreamingSources ? preview : undefined;
    const drawableCanopy = new Map<Chunk, { missing: Set<string>; ranges: InstanceRange[] }>();
    preview?.beginTerrainCellBatch(!moving && !this.loading);
    const finishTerrainCellBatch = () => {
      const reduction = preview?.endTerrainCellBatch();
      if (!reduction) return;
      groundDraws -= reduction.ground;
      terrainDraws -= reduction.layered;
      roadDraws -= reduction.roads;
      textured -= reduction.roads;
    };
    const motionOcclusion = moving ? validGarageMotion : undefined;
    const handoffParents = new Map<Chunk, Chunk>();
    this.nativeLodHandoffInputs.clear();
    if (preview && !drawLegacyOpaque && !preview.filtersInspectedScene)
      for (const [parent, children] of replacements) {
        const [child] = children;
        const a = parent.mesh.placementLod;
        const b = child?.mesh.placementLod;
        if (
          children.length === 1 &&
          a &&
          b &&
          singleStreetLodReplacement(a, b) &&
          parent.mesh.kind === "structure" &&
          child.mesh.kind === "structure" &&
          !parent.mesh.instances &&
          !child.mesh.instances &&
          !parent.mesh.interior &&
          !child.mesh.interior &&
          !child.mesh.roller &&
          !occluded?.has(parent)
        )
          handoffParents.set(child, parent);
      }
    let collectingTerrain = Boolean(preview);
    for (const chunk of visible) {
      if (reviewCoarse?.has(chunk)) continue;
      const garageCovered = garageHidden?.has(chunk);
      const stockCovered = pendingHidden?.has(chunk);
      const reflection = (garageCovered || stockCovered) && needsReflectionPreparation?.(chunk);
      // Later depth writes can only put more opaque depth in front. Until the
      // supporting draws are recorded, keep the ordinary order and render.
      const depthHidden = stockCovered && !reflection && cameraDepthReady();
      let cameraHidden = depthHidden || (garageCovered && !reflection && garageDepthReady());
      if (!cameraHidden && motionOcclusion && garageShell) {
        const { hiddenByChunk, occludes } = motionOcclusion;
        let hidden = hiddenByChunk.get(chunk);
        if (hidden === undefined) {
          const { mesh } = chunk;
          hidden =
            !garageShell.includes(mesh) &&
            !mesh.interior &&
            streetHasStaticOcclusionBounds(mesh) &&
            !mesh.instances &&
            (mesh.kind === "structure" ||
              mesh.kind === "road" ||
              mesh.kind === "skyline" ||
              mesh.kind === "terrain") &&
            occludes(chunk.bounds);
          hiddenByChunk.set(chunk, hidden);
        }
        if (hidden && !needsReflectionPreparation?.(chunk) && garageDepthReady()) {
          this.garageMotionHiddenChunks++;
          cameraHidden = true;
        }
      }
      if (cameraHidden && !needsShadowResidency(chunk)) {
        if (depthHidden) verifiedHidden?.add(chunk);
        continue;
      }
      if (
        collectingTerrain &&
        (chunk.mesh.kind !== "terrain" ||
          fallbackTerrain.has(chunk) ||
          chunk.mesh.overview ||
          visibility.interiorClips.has(chunk))
      ) {
        finishTerrainCellBatch();
        collectingTerrain = false;
      }
      const skylineMesh = chunk.mesh.kind === "skyline";
      const lodFill = skylineMesh && readyParents.has(chunk);
      const aggregate = skylineMesh && aggregateFallback.has(chunk);
      const parents = chunk.lodParent && fallbackParents.get(chunk.lodParent);
      // Authored cloned LOD parts can cover the same surface as their parent
      // with slightly different depth. Keep one representation once the
      // complete parent atlas is ready and covers the cloned part.
      if (coveredClones.has(chunk) || coveredPrefabs.has(chunk)) continue;
      const handoffParent = handoffParents.get(chunk);
      if (
        handoffParent &&
        preview &&
        this.cache.get(handoffParent)?.opaqueCoverageFrame === this.frame - 1
      ) {
        // Keep the already-painted parent until the child's ordinary opaque
        // color inputs can be drawn together. Allow their usual upload and
        // reload paths to make progress even while the child is held back.
        let ready = true;
        for (const [index, span] of (chunk.mesh.appearance?.spans ?? []).entries()) {
          if (span.overlay || !span.count || !span.texture) continue;
          if (chunk.drawColorRoutes?.[index] !== streetDrawColorRoute.preferredRefinement) continue;
          const base = this.textures.get(span.texture);
          const refined = this.closeTextures.get(span.texture);
          const color =
            base && refined ? preview.preferRefinedColor(base, refined) : (refined ?? base);
          if (color && !preview.prepareLodHandoffColor(color)) {
            if (!preview.hasTextureInput(color))
              this.nativeLodHandoffInputs.set(color, chunk.drawDistance);
            ready = false;
          } else if (color === undefined) ready = false;
        }
        if (!ready) continue;
      }
      const fallbackBridge = bridgeFallbacks.get(chunk);
      const bridgeParent =
        fallbackBridge?.mesh.placementLod?.children === 1 ? fallbackBridge : undefined;
      if (
        bridgeParent &&
        (this.cache.get(bridgeParent)?.viewFrame === this.frame ||
          replacedBridges.has(bridgeParent))
      )
        continue;
      let parentReady = false;
      if (parents) {
        const [left, bottom, , right, top] = chunk.bounds;
        parentReady = parents.some(
          ({ bounds: b }) => left <= b[3] && right >= b[0] && bottom <= b[4] && top >= b[1],
        );
      }
      const children = replacements.get(chunk);
      let cropStart = 0,
        cropEnd = 0;
      let ranges = instanceRanges.get(chunk);
      if (ranges?.length === 0) continue;
      const attachedSkyline = skylineChildren.get(chunk);
      const webglSkylineCovered = Boolean(
        attachedSkyline?.every((child) => drawableSkyline.has(child)),
      );
      const webgpuSkylineCovered = Boolean(
        nativeSkyline && attachedSkyline?.every((child) => nativeDrawableSkyline.has(child)),
      );
      const drawNativeSkyline =
        nativeSkyline && skylineMesh && !webgpuSkylineCovered && !chunk.mesh.instances;
      if (webgpuSkylineCovered) nativeDrawableSkyline.add(chunk);
      if (webglSkylineCovered) {
        drawableSkyline.add(chunk);
        if (!drawNativeSkyline) continue;
      }
      if (bridgeParents.has(chunk)) {
        if (
          children?.every(
            (detail) =>
              this.cache.get(detail)?.viewFrame === this.frame || replacedBridges.has(detail),
          )
        ) {
          replacedBridges.add(chunk);
          continue;
        }
      } else if (chunk.mesh.vegetationLod?.fallback) {
        // A coarse preview can use the same materials as the detail mesh.
        // A missing shared texture gives the preview no additional coverage.
        const ready = (child: Chunk) => {
          const detail = drawableCanopy.get(child);
          return detail &&
            [...detail.missing].every((id) =>
              chunk.mesh.appearance?.spans.some(
                (span) => !span.overlay && !span.ground && !span.fallback && span.texture === id,
              ),
            )
            ? detail
            : undefined;
        };
        const paired = children?.length === 1 && pairedCanopyChildren.has(children[0]);
        if (
          (chunk.mesh.vegetationLod.instanceSlots || paired) &&
          ranges &&
          children?.length &&
          chunk.mesh.instances?.ordinals
        ) {
          const covered = new Set<number>();
          let allCovered = false;
          for (const child of children) {
            const placed = placedCanopyReplacements.get(chunk)?.get(child);
            if (placed) {
              const detail = drawableCanopy.get(child);
              if (detail && !detail.missing.size)
                for (const { ordinal, instance } of placed)
                  if (
                    detail.ranges.some(
                      ({ first, count }) => instance >= first && instance < first + count,
                    )
                  )
                    covered.add(ordinal);
              continue;
            }
            const detail = ready(child),
              lod = child.mesh.vegetationLod!,
              instances = child.mesh.instances;
            if (!detail || !instances?.affine || !instances.ordinals) continue;
            const indices = lod.parentIndices;
            if (indices?.length && indices.length !== lod.count) continue;
            const scale = child.mesh.vegetationLod?.fallback
              ? 1
              : (preview?.modelLodScaleAt(child.drawDistance, true) ?? 1);
            const threshold =
              (child.mesh.vegetationFadeStart ?? child.mesh.vegetation ?? 0) * scale;
            if (
              paired &&
              chunk.mesh.cropCanopy &&
              !detail.missing.size &&
              child.mesh.vegetationFadeStart !== undefined
            ) {
              cropStart = threshold;
              cropEnd = (child.mesh.vegetation ?? 0) * scale;
            }
            let fullyDrawn = 0;
            for (const { first, count } of detail.ranges)
              for (let index = first; index < first + count; index++) {
                const at = index * 16;
                if (
                  Math.hypot(
                    instances.poses[at] - x,
                    instances.poses[at + 1] - y,
                    instances.poses[at + 2] - z,
                  ) > threshold
                )
                  continue;
                fullyDrawn++;
                const ordinal = instances.ordinals[index];
                const selected = paired ? ordinal : indices?.[ordinal];
                if (selected !== undefined && selected >= 0) covered.add(selected);
              }
            if (!paired && fullyDrawn === lod.count) {
              if (indices?.length === 0) allCovered = true;
              else if (!indices && lod.parentInstance !== undefined)
                covered.add(lod.parentInstance);
            }
          }
          if (allCovered) continue;
          if (covered.size) {
            ranges = uncoveredVegetationRanges(ranges, chunk.mesh.instances.ordinals, covered);
            if (!ranges.length) continue;
          }
        } else if (
          !paired &&
          !chunk.mesh.vegetationLod.instanceSlots &&
          children?.length === 1 &&
          ready(children[0])
        )
          continue;
      } else if (
        children?.some((detail) => this.cache.get(detail)?.opaqueCoverageFrame === this.frame)
      )
        continue;
      const ground = chunk.mesh.kind === "terrain";
      const foliage = chunk.mesh.kind === "foliage";
      const fallback = fallbackTerrain.has(chunk);
      if ((fallback || chunk.mesh.overview) && !stencil) continue;
      let gpu = this.cache.get(chunk);
      if (!gpu) {
        if (
          uploads >= streetBudgets.uploadCount ||
          (uploads && uploadTime >= streetBudgets.uploadMilliseconds)
        ) {
          settling = true;
          continue;
        }
        const started = performance.now();
        gpu = this.upload(chunk, !drawLegacyOpaque);
        this.cache.set(chunk, gpu);
        uploads++;
        uploadTime += performance.now() - started;
      }
      if (bridgesCoveredThisFrame.has(chunk)) {
        // The child already drew while this fallback was uploading. Switch
        // on the next frame, when the fallback is resident at selection time.
        replacedBridges.add(chunk);
        settling = true;
        continue;
      }
      gpu.frame = this.frame;
      visibleCount++;
      visibleBytes += gpu.bytes;
      if (gpu.shared && gpu.shared.visibleFrame !== this.frame) {
        gpu.shared.visibleFrame = this.frame;
        visibleBytes += gpu.shared.bytes;
      }
      // Shadow collection starts from this resident set, even when the
      // camera draw is hidden. Keep the caster without encoding its color.
      if (cameraHidden) {
        if (depthHidden) verifiedHidden?.add(chunk);
        continue;
      }
      gpu.viewFrame = this.frame;
      gpu.shadowOnly = undefined;
      if (bridgeParent) bridgesCoveredThisFrame.add(bridgeParent);
      // Representation selection and reflection residency have already run.
      // Only omit ordinary camera spans; the other material passes still run.
      const reflectionOnlyColor =
        preview &&
        needsReflectionPreparation?.(chunk) &&
        chunk.mesh.kind === "structure" &&
        !chunk.mesh.interior &&
        !chunk.mesh.instances &&
        !chunk.mesh.roller &&
        !chunk.mesh.aggregate &&
        !chunk.mesh.overview &&
        !chunk.mesh.replaces &&
        !fallbackBridge &&
        !visibility.interiorClips.has(chunk);
      const reflectionWholeHidden =
        reflectionOnlyColor &&
        ((garageHidden?.has(chunk) && garageDepthReady()) ||
          (rendererReview.solidDepthOcclusion && pendingHidden?.has(chunk) && cameraDepthReady()));
      const garageReflectionProof =
        reflectionOnlyColor &&
        !reflectionWholeHidden &&
        !garageShell?.includes(chunk.mesh) &&
        garageDepthReady()
          ? validGarageDepth
          : undefined;
      if (chunk.mesh.overview) {
        fills.push({ gpu, chunk, first: 0, count: gpu.count, texture: null });
        continue;
      }
      if (
        chunk.mesh.kind === "water" &&
        !chunk.mesh.appearance?.spans.some((span) => span.overlay)
      ) {
        queueWater(chunk, gpu, 0, gpu.count, ranges);
        draws++;
        continue;
      }
      // Foliage occludes by depth. Building receivers keep priority over district proxies.
      const interiorClip = visibility.interiorClips.get(chunk);
      useInteriorClip(interiorClip);
      const surface =
        foliage || chunk.mesh.kind === "navigation"
          ? 0
          : lodFill
            ? objectReceiver
            : aggregate
              ? aggregateReceiver
              : ground || fallback
                ? terrainReceiver
                : chunk.mesh.kind === "road"
                  ? groundReceiver
                  : objectReceiver;
      const coverage = skylineCoverage.get(chunk),
        read = coverage?.read ?? 0,
        write = coverage?.write ?? 0;
      const skylineState = skylineMesh
        ? streetSkylineStencil(surface, lodFill, fallback, read, write, stencil)
        : undefined;
      if (
        stencil &&
        (surface !== stencilSurface ||
          fallback !== stencilFallback ||
          lodFill !== stencilLod ||
          read !== stencilRead ||
          write !== stencilWrite)
      ) {
        stencilSurface = surface;
        stencilFallback = fallback;
        stencilLod = lodFill;
        stencilRead = read;
        stencilWrite = write;
        if (surface) {
          legacyGl?.enable(legacyGl.STENCIL_TEST);
          if (skylineState) {
            legacyGl?.stencilMask(skylineState.writeMask);
            legacyGl?.stencilFunc(
              skylineState.compare === "equal"
                ? legacyGl.EQUAL
                : skylineState.compare === "not-equal"
                  ? legacyGl.NOTEQUAL
                  : skylineState.compare === "greater"
                    ? legacyGl.GREATER
                    : legacyGl.ALWAYS,
              skylineState.reference,
              skylineState.readMask,
            );
          } else {
            legacyGl?.stencilMask(
              (surface & terrainCoverage ? surfaceStencil : surfaceReceiver) | write,
            );
            legacyGl?.stencilFunc(
              fallback ? legacyGl.NOTEQUAL : legacyGl.ALWAYS,
              surface | write,
              terrainCoverage,
            );
          }
          legacyGl?.stencilOp(legacyGl.KEEP, legacyGl.KEEP, legacyGl.REPLACE);
        } else legacyGl?.disable(legacyGl.STENCIL_TEST);
      }
      const offsetSkyline = chunk.mesh.kind === "skyline" && !lodFill;
      if (offsetSkyline !== skyline) {
        skyline = offsetSkyline;
        if (skyline) {
          legacyGl?.enable(legacyGl.POLYGON_OFFSET_FILL);
          legacyGl?.polygonOffset(streetSkylineDepthBias.slope, streetSkylineDepthBias.constant);
        } else legacyGl?.disable(legacyGl.POLYGON_OFFSET_FILL);
      }
      legacyGl?.bindVertexArray(gpu.vao);
      useFoliageLighting(foliage && this.lightingMaterials);
      if (packedSlodCenter !== chunk.mesh.packedSlodCenter) {
        packedSlodCenter = chunk.mesh.packedSlodCenter;
        if (packedSlodCenter) legacyGl?.uniform4f(packedSlodUniform, ...packedSlodCenter, 1);
        else legacyGl?.uniform4f(packedSlodUniform, 0, 0, 0, 0);
      }
      const scale = chunk.mesh.vegetationLod?.fallback
        ? 1
        : (preview?.modelLodScaleAt(chunk.drawDistance, true) ?? 1);
      const from = (chunk.mesh.vegetationFadeStart ?? 0) * scale;
      const to =
        chunk.mesh.vegetationFadeStart === undefined ? 0 : (chunk.mesh.vegetation ?? 0) * scale;
      const linear = Number(Boolean(chunk.mesh.vegetationLinearFade));
      if (from !== fadeStart || to !== fadeEnd || linear !== linearFade) {
        legacyGl?.uniform3f(vegetationRange, from, to, linear);
        fadeStart = from;
        fadeEnd = to;
        linearFade = linear;
      }
      if (cropStart !== cropFadeStart || cropEnd !== cropFadeEnd) {
        legacyGl?.uniform2f(cropChildRange, cropStart, cropEnd);
        cropFadeStart = cropStart;
        cropFadeEnd = cropEnd;
      }
      if (drawBatch !== gpu.instanceMode) {
        drawBatch = gpu.instanceMode;
        legacyGl?.uniform1i(instanced, drawBatch);
      }
      if (chunk.mesh.kind === "navigation") {
        if (preview) {
          if (preview.draw(chunk.mesh, 0, gpu.count, null, false, false, "navigation"))
            navigationDraws++;
        } else if (gl && gpu.indexType !== undefined) {
          useDetailNormal();
          if (rendererReview.opaque && gpu.vao) chooseOpaque(gl, gpu.vao);
          gl.drawElements(gl.LINES, gpu.count, gpu.indexType, 0);
          navigationDraws++;
        }
        continue;
      }
      let colorRanges =
        hiddenFoliage &&
        foliage &&
        gpu.instances &&
        !chunk.mesh.interior &&
        !chunk.mesh.packedSlodCenter &&
        !chunk.mesh.vegetationLod?.fallback &&
        !chunk.mesh.appearance?.spans.some((span) =>
          span.texture?.startsWith(nativeCanopyAtlasPrefix),
        )
          ? visibleIndoorFoliage(ranges, chunk.tiles, chunk.bounds, gpu.instances, hiddenFoliage)
          : ranges;
      if (
        (validGarageDepth?.spanOccludes || pendingSolidProof) &&
        !this.loading &&
        gpu.instances &&
        chunk.tiles &&
        nativeMeshFoliage(chunk.mesh) &&
        !chunk.mesh.interior &&
        !chunk.mesh.vegetationLod &&
        !placedCanopyChildren.has(chunk) &&
        !placedCanopyReplacements.has(chunk) &&
        streetHasStaticOcclusionBounds(chunk.mesh)
      ) {
        const occludes =
          (validGarageDepth?.spanOccludes && garageDepthReady()
            ? validGarageDepth.spanOccludes
            : undefined) ??
          (pendingSolidProof && cameraDepthReady() ? pendingSolidProof.occludes : undefined);
        if (occludes) {
          let covered = this.foliageTileCoverage.get(occludes);
          if (!covered) {
            const coverage = new WeakMap<Bounds, boolean>();
            covered = (bounds) => {
              const known = coverage.get(bounds);
              if (known !== undefined) return known;
              const hidden = occludes(bounds);
              coverage.set(bounds, hidden);
              return hidden;
            };
            this.foliageTileCoverage.set(occludes, covered);
          }
          // Limit only the camera ranges. Cascades still visit the ordinary
          // resident tiles, and canopy replacement decisions keep their input.
          colorRanges = visibleIndoorFoliage(
            colorRanges,
            chunk.tiles,
            chunk.bounds,
            gpu.instances,
            covered,
          );
          if (colorRanges?.length === 0) continue;
        }
      }
      const priorVegetationDraws = vegetationDraws;
      const placedCanopy = placedCanopyChildren.has(chunk);
      const missingCanopyMaterials =
        chunk.mesh.vegetationLod?.parent || placedCanopy ? new Set<string>() : undefined;
      const coverSamples =
        canopySampleCoverage &&
        foliage &&
        chunk.mesh.appearance?.spans[0]?.texture?.startsWith(nativeCanopyAtlasPrefix);
      // A nearby coarse exterior shell is a fallback for views from
      // outside. Its reverse faces must not enclose a camera inside it.
      const insideProxy =
        aggregate &&
        !gpu.instances &&
        eye.every((value, axis) => value >= chunk.bounds[axis] && value <= chunk.bounds[axis + 3]);
      const road = chunk.mesh.kind === "road";
      const nativeSurface: StreetWebgpuSurface =
        ground || fallback ? (fallback ? "terrainFallback" : "terrain") : road ? "road" : "object";
      const previewOpaque =
        preview && !insideProxy && !lodFill && !aggregate && !read && !write ? preview : undefined;
      const previewChunk =
        previewOpaque &&
        !foliage &&
        !gpu.instanceMode &&
        (ground || road || chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop")
          ? previewOpaque
          : undefined;
      const meshFoliage = previewOpaque && nativeMeshFoliage(chunk.mesh);
      const nativeCanopy =
        previewOpaque &&
        foliage &&
        chunk.mesh.instances?.affine &&
        chunk.mesh.appearance?.spans.length === 1 &&
        chunk.mesh.appearance.spans[0].texture?.startsWith(nativeCanopyAtlasPrefix)
          ? previewOpaque
          : undefined;
      let detailedCanopy: boolean | undefined;
      const previewProp =
        previewOpaque &&
        nativeSurface === "object" &&
        (chunk.mesh.kind === "prop" ||
          meshFoliage ||
          (chunk.mesh.kind === "structure" && !gpu.instanceMode))
          ? previewOpaque
          : undefined;
      const vegetationFade =
        (previewProp || nativeCanopy) && to > 0 ? ([from, to, linear] as const) : undefined;
      const detailedCell = chunk.mesh.replaces && chunk.mesh.id === `${chunk.mesh.replaces}:detail`;
      const trackNativeDetail = Boolean(preview && detailedCell);
      let nativeDetailIndices = 0;
      let deferredOpaque = false;
      let drawnOpaque = false,
        drawnPlacedCanopy = false,
        missingCoverage = false,
        nativeSkylineDrawn = false,
        nativeSkylineIncomplete = false;
      const draw = (
        first: number,
        count: number,
        texture: StreetTextureHandle | null,
        projected = false,
        masked = false,
        singleSided = false,
        bump?: StreetTextureHandle | false,
        vertexPalette = false,
        bumpStrength?: number,
        previewEligible = false,
        fullPalette = false,
        diffuseCutout?: StreetDiffuseCutout,
        grassCoverageGain?: number,
        vehiclePaintNormal = false,
      ) => {
        const alphaMasked = masked || (foliage && !vertexPalette);
        if (!count) return;
        if (alphaMasked && !texture) {
          missingCoverage = true;
          return;
        }
        // Ordinary vegetation meshes also contain opaque bark and branch materials.
        if (
          masked &&
          foliage &&
          texture &&
          chunk.mesh.vegetation === undefined &&
          !this.alphaTextures.has(texture)
        )
          return;
        const detailNormal =
          bump === false
            ? undefined
            : (bump ??
              (texture && chunk.mesh.terrainTangents
                ? this.detailNormals.get(texture)
                : undefined));
        const propDraw =
          previewEligible &&
          !projected &&
          (gpu.instanceMode ||
            detailNormal ||
            (texture && (fullPalette || foliage || diffuseCutout)));
        const nativeKey =
          drawNativeSkyline && texture ? this.nativeTextureRecipes.get(texture)?.id : undefined;
        const coarseSkyline = nativeKey?.startsWith(closeMaterialPrefix)
          ? (this.textures.get(nativeKey.slice(closeMaterialPrefix.length)) ?? undefined)
          : undefined;
        let native =
          drawNativeSkyline && skylineState
            ? nativeSkyline.drawSkyline(
                chunk.mesh,
                first,
                count,
                texture,
                insideProxy || singleSided,
                alphaMasked,
                projected,
                skylineState,
                coarseSkyline,
              )
            : nativeCanopy && texture && !projected
              ? nativeCanopy.drawCanopy(
                  chunk.mesh,
                  first,
                  count,
                  texture,
                  colorRanges,
                  vegetationFade,
                  cropStart,
                  cropEnd,
                  Boolean(
                    chunk.mesh.canopyExtents &&
                    (rendererReview.canopyCrop || rendererReview.canopyBands) &&
                    streetDistance(chunk.bounds, eye) <
                      Math.max(
                        streetImposterBandGeometry.distanceFloorMeters,
                        (chunk.bounds[5] - chunk.bounds[2]) *
                          streetImposterBandGeometry.heightMultiplier,
                      ) **
                        2,
                  ),
                  nativeCanopy.hasDetailedCanopyInput(texture) &&
                    (detailedCanopy ??= hasVisibleCanopyDetail(chunk, colorRanges)),
                )
              : propDraw
                ? previewProp?.drawProp(
                    chunk.mesh,
                    first,
                    count,
                    texture,
                    singleSided && !gpu.instanceMode,
                    alphaMasked,
                    {
                      ranges: colorRanges,
                      normal: detailNormal || undefined,
                      strength: bumpStrength,
                      fullPalette,
                      vegetationFade,
                      foliageLighting,
                      diffuseCutout,
                      grassCoverageGain,
                      vehiclePaintNormal,
                    },
                  )
                : previewEligible &&
                  !detailNormal &&
                  (!(ground || road) || texture) &&
                  previewChunk?.draw(
                    chunk.mesh,
                    first,
                    count,
                    texture,
                    singleSided,
                    alphaMasked,
                    nativeSurface,
                    projected,
                  );
        if (!native && propDraw && ground && detailNormal && texture) {
          // A generated normal or its tangents can arrive after the diffuse page.
          native = previewChunk?.draw(
            chunk.mesh,
            first,
            count,
            texture,
            singleSided,
            alphaMasked,
            nativeSurface,
          );
        }
        if (trackNativeDetail && native) nativeDetailIndices += count;
        if (placedCanopy && texture && native) drawnPlacedCanopy = true;
        if (drawNativeSkyline) {
          nativeSkylineDrawn ||= Boolean(native);
          nativeSkylineIncomplete ||= !native;
        }
        if (drawLegacyOpaque && !webglSkylineCovered && (!native || skylineMesh)) {
          if (cutout !== alphaMasked) {
            cutout = alphaMasked;
            legacyGl?.uniform1i(alphaLayer, cutout ? 2 : 0);
          }
          const next = projected ? chunk : null;
          if (projection !== next) {
            const [ox, oy] = chunk.mesh.origin;
            legacyGl?.uniform3f(
              groundAtlas,
              ox - this.origin[0],
              oy - this.origin[1],
              Number(projected),
            );
            projection = next;
          }
          if (last !== texture) {
            if (Boolean(last) !== Boolean(texture))
              legacyGl?.uniform1i(useMaterial, Number(Boolean(texture)));
            if (texture) legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture.webgl);
            last = texture;
          }
          useDetailNormal(detailNormal, bumpStrength);
          cullBackFaces(insideProxy || (singleSided && !gpu.instanceMode));
          if (coverSamples) legacyGl?.enable(legacyGl.SAMPLE_ALPHA_TO_COVERAGE);
          this.drawTriangles(gpu, first, count, colorRanges);
          if (placedCanopy && texture) drawnPlacedCanopy = true;
          if (coverSamples) legacyGl?.disable(legacyGl.SAMPLE_ALPHA_TO_COVERAGE);
        }
        if (native || drawLegacyOpaque) drawnOpaque = true;
        else {
          deferredOpaque = true;
          if (handoffParent && texture && preview?.wantsVisibleColorTexture(texture))
            this.nativeLodHandoffInputs.set(texture, chunk.drawDistance);
        }
        if (chunk.mesh.vegetation !== undefined) vegetationDraws += colorRanges?.length ?? 1;
        if (texture) {
          if (ground) groundDraws++;
          else textured++;
        }
      };
      const spans = chunk.mesh.appearance?.spans;
      if (!spans) {
        const untexturedInstance = Boolean(previewProp && gpu.instanceMode);
        draw(
          0,
          gpu.count,
          null,
          false,
          false,
          false,
          undefined,
          false,
          undefined,
          untexturedInstance,
        );
      } else {
        let first = 0,
          count = 0,
          current: StreetTextureHandle | null = null,
          projected = false,
          masked = false,
          singleSided = false;
        let currentBump: StreetTextureHandle | undefined;
        let currentBumpStrength: number | undefined;
        let currentDiffuseCutout: StreetDiffuseCutout | undefined;
        let currentGrassCoverageGain: number | undefined;
        let currentVehiclePaintNormal = false;
        const compactGround =
          ground && !fallback && !drawLegacyOpaque && chunk.mesh.kind === "terrain"
            ? previewChunk
            : undefined;
        const spanPreview =
          rendererReview.staticSpanCache &&
          !moving &&
          !this.loading &&
          !drawLegacyOpaque &&
          !reflectionOnlyColor &&
          !occludedSpans?.has(chunk) &&
          !insideProxy &&
          !interiorClip &&
          !fallback &&
          !drawNativeSkyline &&
          !meshFoliage &&
          !foliage &&
          !chunk.mesh.instances &&
          !chunk.mesh.interior &&
          !chunk.mesh.roller &&
          !chunk.mesh.vegetationLod &&
          !chunk.mesh.packedSlodCenter &&
          chunk.mesh.vegetation === undefined &&
          !placedCanopy &&
          (chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop")
            ? previewChunk
            : undefined;
        let spanRuns = spanPreview && this.staticSpanRuns.get(chunk);
        let firstCachedSpan = -1;
        let lastCachedSpan = -1;
        let cachedSources: StaticSpanTexture[] | undefined;
        let indexRanges: { first: number; count: number }[] | undefined;
        const drawRange = (first: number, count: number) => {
          draw(
            first,
            count,
            current,
            projected,
            masked,
            singleSided,
            currentBump,
            false,
            currentBumpStrength,
            true,
            false,
            currentDiffuseCutout,
            currentGrassCoverageGain,
            currentVehiclePaintNormal,
          );
        };
        const flush = () => {
          if (!indexRanges) {
            const capture =
              count &&
              firstCachedSpan >= 0 &&
              cachedSources &&
              spanPreview?.beginResolvedOpaqueDrawCapture(chunk.mesh);
            drawRange(first, count);
            if (capture) {
              const draw = spanPreview!.finishResolvedOpaqueDrawCapture();
              if (draw && draw.first === first && draw.count === count) {
                if (!spanRuns) this.staticSpanRuns.set(chunk, (spanRuns = new Map()));
                spanRuns.set(firstCachedSpan, {
                  draw,
                  lastSpan: lastCachedSpan,
                  sources: cachedSources!,
                  generatedNormal:
                    draw.texture && chunk.mesh.terrainTangents
                      ? this.detailNormals.get(draw.texture)
                      : undefined,
                  lightingMaterials: this.lightingMaterials,
                });
              } else spanRuns?.delete(firstCachedSpan);
            }
          } else if (
            current &&
            compactGround?.drawTerrainRanges(
              chunk.mesh,
              indexRanges,
              current,
              singleSided,
              projected,
            )
          ) {
            if (trackNativeDetail) nativeDetailIndices += count;
            drawnOpaque = true;
            groundDraws++;
          } else {
            for (const range of indexRanges) drawRange(range.first, range.count);
          }
          count = 0;
          indexRanges = undefined;
          firstCachedSpan = -1;
          lastCachedSpan = -1;
          cachedSources = undefined;
        };
        // A contained cell encloses its member chunks, so its plane test
        // also proves containment for the individual chunk.
        const cullSpans =
          chunk.spanBounds &&
          (spans.length < 4 ||
            (!chunk.visibilityCell?.contained && !inView.contains(chunk.bounds)));
        const pendingSpans = previewChunk && occludedSpans?.get(chunk);
        const hiddenSpans = pendingSpans && cameraDepthReady() ? pendingSpans : undefined;
        let hiddenReflectionSpans = garageReflectionProof?.hiddenBySpan.get(chunk);
        const spanOccludes = garageReflectionProof?.spanOccludes;
        if (garageReflectionProof && spanOccludes && hiddenReflectionSpans === undefined) {
          hiddenReflectionSpans = hiddenOpaqueSpans(chunk, spanOccludes) ?? null;
          garageReflectionProof.hiddenBySpan.set(chunk, hiddenReflectionSpans);
        }
        for (let spanIndex = 0; spanIndex < spans.length; spanIndex++) {
          const span = spans[spanIndex];
          const spanBounds = cullSpans && chunk.spanBounds?.[spanIndex];
          if (spanBounds && !inView(spanBounds, Infinity)) {
            if (!compactGround) flush();
            continue;
          }
          if (
            hiddenSpans?.[spanIndex] ||
            hiddenReflectionSpans?.[spanIndex] ||
            (reflectionWholeHidden && ordinaryObjectSpan(span))
          ) {
            flush();
            continue;
          }
          const cached = spanRuns?.get(spanIndex);
          if (
            cached &&
            cached.lightingMaterials === this.lightingMaterials &&
            cached.sources.every(
              ({ key, base, refined, bumpKey, authoredBump }) =>
                (!key ||
                  (this.textures.get(key) === base && this.closeTextures.get(key) === refined)) &&
                (!bumpKey || this.terrainTextures.get(bumpKey) === authoredBump),
            ) &&
            (!cached.draw.texture ||
              !chunk.mesh.terrainTangents ||
              this.detailNormals.get(cached.draw.texture) === cached.generatedNormal) &&
            spanPreview!.canReplayResolvedOpaqueDraw(cached.draw)
          ) {
            // Preserve the material run preceding this cached draw.
            const pending = count !== 0;
            if (pending) flush();
            if (!pending || spanPreview!.canReplayResolvedOpaqueDraw(cached.draw)) {
              spanPreview!.submitResolvedOpaqueDraw(cached.draw);
              spanIndex = cached.lastSpan;
              if (trackNativeDetail) nativeDetailIndices += cached.draw.count;
              drawnOpaque = true;
              if (cached.draw.texture) textured++;
              continue;
            }
          }
          if (span.vertexPalette) {
            flush();
            draw(span.first, span.count, null, false, false, false, undefined, true);
            continue;
          }
          if (span.water) {
            flush();
            queueWater(chunk, gpu, span.first, span.count, ranges);
            continue;
          }
          if (span.terrain) {
            const material = span.terrain;
            const sectorBounds = this.sectorTerrainDetail && span.textureBounds;
            const sectorPage =
              sectorBounds && material.sectorPage && this.textures.get(material.sectorPage);
            const sectorNormal = sectorPage && this.detailNormals.get(sectorPage);
            if (sectorPage && sectorNormal && previewChunk) {
              const relief = this.sectorReliefs.get(sectorPage);
              const atlas = relief?.atlasIds.map((key) => this.terrainTextures.get(key));
              flush();
              if (
                previewChunk.drawTerrainSectorPage(
                  chunk.mesh,
                  span.first,
                  span.count,
                  Boolean(span.singleSided),
                  nativeSurface,
                  sectorPage,
                  sectorBounds,
                  sectorNormal,
                  relief && atlas?.every((texture) => texture !== undefined)
                    ? { image: relief.image, packed: relief.packed, atlas }
                    : undefined,
                )
              ) {
                if (trackNativeDetail) nativeDetailIndices += span.count;
                drawnOpaque = true;
                terrainDraws++;
                groundDraws++;
                continue;
              }
            }
            const layers = material.textures.map((id) => this.terrainTextures.get(id));
            const blendPage =
              material.sectorBlendPage && this.textures.get(material.sectorBlendPage);
            const sectorBlend =
              previewChunk && blendPage && span.textureBounds
                ? { texture: blendPage, bounds: span.textureBounds }
                : undefined;
            const tint = material.tint,
              tintTexture = tint && this.terrainTextures.get(tint.texture);
            const parallaxControl =
              material.parallax && this.terrainTextures.get(material.parallax.control);
            const atlas =
              material.projectedDetail && span.fallback && this.groundTextures.get(span.fallback);
            if (
              (!material.sectorBlendPage || sectorBlend) &&
              (!material.parallax || (parallaxControl && tintTexture)) &&
              (!material.projectedDetail || atlas) &&
              layers.every((layer) => layer) &&
              (!(material.vertexWeightUV || material.nativeLocalBlend) || !tint || tintTexture)
            ) {
              flush();
              const vertexWeightUV = material.vertexWeightUV;
              const firstLayer = vertexWeightUV ? 0 : 1;
              const hasHeights = layers.length === firstLayer + 8;
              const nativeBlend = Boolean(material.nativeLocalBlend);
              const wrapMask = (nativeBlend || material.parallax) && material.maskUV === 3;
              const detail = material.detail;
              const maps = this.terrainDetailSupported
                ? detail?.textures.map((id) => this.terrainTextures.get(id))
                : undefined;
              const readyDetails = maps?.every(Boolean)
                ? (maps as StreetTextureHandle[])
                : undefined;
              const normal = material.normals;
              const normalMaps =
                chunk.mesh.terrainTangents &&
                normal?.textures.map((id, i) =>
                  normal.strength[i] > 0 ? this.terrainTextures.get(id) : undefined,
                );
              const hasNormalMaps = Boolean(normalMaps && normalMaps.some(Boolean));
              const vertexTint = material.vertexTint;
              if (
                previewChunk?.drawLayeredTerrain(
                  chunk.mesh,
                  span.first,
                  span.count,
                  Boolean(span.singleSided),
                  nativeSurface,
                  {
                    material,
                    colors: layers.slice(firstLayer, firstLayer + 4) as StreetTextureHandle[],
                    heights: hasHeights
                      ? (layers.slice(firstLayer + 4) as StreetTextureHandle[])
                      : undefined,
                    mask: vertexWeightUV ? undefined : layers[0],
                    maskClamp: !wrapMask && material.textures[0]?.startsWith(terrainWeightPrefix),
                    atlas: atlas || undefined,
                    sectorBlend,
                    parallaxControl: parallaxControl || undefined,
                    details: readyDetails,
                    normals: hasNormalMaps ? normalMaps || undefined : undefined,
                    tint: tintTexture,
                    vertexTint: Boolean(vertexTint && chunk.mesh.terrainColors),
                  },
                )
              ) {
                if (trackNativeDetail) nativeDetailIndices += span.count;
                drawnOpaque = true;
                terrainDraws++;
                if (atlas) {
                  if (ground) groundDraws++;
                  else textured++;
                }
                continue;
              }
              if (!drawLegacyOpaque) continue;
              useDetailNormal();
              for (const [i, layer] of layers.entries()) {
                legacyGl?.activeTexture(legacyGl.TEXTURE2 + i + Number(Boolean(vertexWeightUV)));
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, layer?.webgl ?? null);
              }
              legacyGl?.activeTexture(legacyGl.TEXTURE1);
              legacyGl?.uniform1i(uniform("terrainEnabled"), 1);
              legacyGl?.uniform1i(uniform("terrainProjectedDetail"), Number(Boolean(atlas)));
              legacyGl?.uniform1i(uniform("terrainHasHeightLayers"), Number(hasHeights));
              legacyGl?.uniform1i(
                uniform("terrainSectorHeightBlend"),
                Number(Boolean(material.sectorHeightBlend)),
              );
              legacyGl?.uniform1i(uniform("terrainNativeLocalBlend"), Number(nativeBlend));
              if (this.terrainDetailSupported) {
                legacyGl?.uniform1i(uniform("terrainLocalDetail"), Number(Boolean(readyDetails)));
                if (detail && readyDetails) {
                  for (const [lane, map] of readyDetails.entries()) {
                    legacyGl?.activeTexture(legacyGl.TEXTURE0 + terrainDetailUnits[lane]);
                    legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
                  }
                  legacyGl?.activeTexture(legacyGl.TEXTURE1);
                  legacyGl?.uniform4f(uniform("terrainDetailU"), ...detail.u);
                  legacyGl?.uniform4f(uniform("terrainDetailV"), ...detail.v);
                  legacyGl?.uniform4f(uniform("terrainDetailStrength"), ...detail.strength);
                }
              }
              if (legacyGl && wrapMask) {
                if (!this.wrappingTerrainMask) {
                  const sampler = legacyGl.createSampler();
                  if (sampler) {
                    this.wrappingTerrainMask = sampler;
                    legacyGl.samplerParameteri(
                      sampler,
                      legacyGl.TEXTURE_MIN_FILTER,
                      legacyGl.LINEAR_MIPMAP_LINEAR,
                    );
                    legacyGl.samplerParameteri(
                      sampler,
                      legacyGl.TEXTURE_MAG_FILTER,
                      legacyGl.LINEAR,
                    );
                  }
                }
                legacyGl.bindSampler(2, this.wrappingTerrainMask ?? null);
              }
              legacyGl?.uniform1i(uniform("terrainUsesVertexWeights"), vertexWeightUV ? 1 : 0);
              legacyGl?.uniform1i(
                uniform("terrainBlendsVertexWeights"),
                span.terrain.vertexBlend ? 1 : 0,
              );
              legacyGl?.uniform1i(uniform("terrainMaskUV3"), span.terrain.maskUV === 3 ? 1 : 0);
              legacyGl?.uniform4f(
                uniform("terrainSecondaryLayers"),
                ...(vertexWeightUV ?? span.terrain.layerUV ?? [0, 0, 0, 0]),
              );
              legacyGl?.uniform4f(uniform("roadPrimary"), ...span.terrain.primary);
              legacyGl?.uniform4f(uniform("roadPowers"), ...span.terrain.powers);
              legacyGl?.uniform4f(uniform("terrainHeightGain"), ...span.terrain.heightGain);
              legacyGl?.uniform4f(uniform("terrainHeightBias"), ...span.terrain.heightBias);
              legacyGl?.uniform1i(uniform("terrainHasNormals"), hasNormalMaps ? 1 : 0);
              if (hasNormalMaps && normal && normalMaps) {
                for (const [i, map] of normalMaps.entries()) {
                  if (!map) continue;
                  legacyGl?.activeTexture(legacyGl.TEXTURE12 + i);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
                }
                legacyGl?.activeTexture(legacyGl.TEXTURE1);
                legacyGl?.uniform4iv(
                  uniform("terrainNormalAvailable"),
                  normalMaps.map((map) => (map ? 1 : 0)),
                );
                legacyGl?.uniform4f(uniform("terrainNormalStrength"), ...normal.strength);
              }
              legacyGl?.uniform1i(
                uniform("terrainHasVertexTint"),
                vertexTint && chunk.mesh.terrainColors ? 1 : 0,
              );
              if (vertexTint && chunk.mesh.terrainColors) {
                legacyGl?.uniform1i(
                  uniform("terrainVertexTintBeforeSector"),
                  vertexTint.beforeSector ? 1 : 0,
                );
                legacyGl?.uniform1i(
                  uniform("terrainVertexTintUsesAlpha"),
                  vertexTint.maskAlpha ? 1 : 0,
                );
                legacyGl?.uniform4f(
                  uniform("terrainVertexTintInvertAlpha"),
                  ...vertexTint.invertAlpha,
                );
                legacyGl?.uniform4f(uniform("terrainVertexTintMode"), ...vertexTint.mode);
                legacyGl?.uniform4f(uniform("terrainVertexTintScale"), ...vertexTint.scale);
                legacyGl?.uniform4f(uniform("terrainVertexTintAmount"), ...vertexTint.amount);
              }
              legacyGl?.uniform1i(uniform("terrainHasTint"), tintTexture ? 1 : 0);
              if (tint && tintTexture) {
                legacyGl?.activeTexture(legacyGl.TEXTURE11);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, tintTexture?.webgl ?? null);
                if (tint.repeat) legacyGl?.bindSampler(11, this.wrappingTerrainMask ?? null);
                legacyGl?.activeTexture(legacyGl.TEXTURE1);
                legacyGl?.uniform1i(uniform("terrainTintUVMode"), tint.uv ?? 1);
                legacyGl?.uniform1i(uniform("terrainTintInset"), tint.inset ? 1 : 0);
                legacyGl?.uniform1i(uniform("terrainTintUsesAlpha"), tint.maskAlpha ? 1 : 0);
                legacyGl?.uniform4f(uniform("terrainTintMode"), ...tint.mode);
                legacyGl?.uniform4f(uniform("terrainTintScale"), ...tint.scale);
                legacyGl?.uniform4f(uniform("terrainTintAmount"), ...tint.amount);
              }
              if (atlas)
                draw(span.first, span.count, atlas, true, false, Boolean(span.singleSided), false);
              else {
                cullBackFaces(Boolean(span.singleSided) && !gpu.instanceMode);
                this.drawTriangles(gpu, span.first, span.count, ranges);
              }
              if (wrapMask) legacyGl?.bindSampler(2, null);
              if (tint?.repeat) legacyGl?.bindSampler(11, null);
              legacyGl?.uniform1i(uniform("terrainEnabled"), 0);
              terrainDraws++;
              continue;
            }
          }
          if (span.road && chunk.mesh.road && !span.overlay) {
            const road = span.road;
            const layers = road.textures
              .slice(road.vertexOnly ? 0 : 1)
              .map((id) => this.closeTextures.get(id) ?? this.textures.get(id));
            const mask = road.vertexOnly ? undefined : this.textures.get(road.textures[0]);
            const heights = road.height?.textures.map((id) => (id ? this.textures.get(id) : null));
            const authoredInputs = Boolean(
              chunk.mesh.terrainColors && (road.vertexOnly || mask) && heights?.every(Boolean),
            );
            const authoredLocal = Boolean(road.localVertexColor && authoredInputs);
            const tint = road.tint,
              tintTexture = tint && this.textures.get(tint.texture);
            const authoredTint = Boolean(tint?.vertexScale && tintTexture && authoredInputs);
            const projected = road.useProjectedColor && !authoredLocal && !authoredTint;
            const atlas =
              projected && span.fallback ? this.groundTextures.get(span.fallback) : undefined;
            const height =
              (road.localVertexColor && !authoredLocal) ||
              (road.height?.optional && !heights?.every(Boolean))
                ? undefined
                : road.height;
            if (
              layers.every((layer) => layer) &&
              (road.vertexOnly || mask || atlas) &&
              (!projected || atlas) &&
              (!tint || tint.surfaceAlpha || tintTexture) &&
              (!height || height.textures.every((id, i) => !id || heights?.[i]))
            ) {
              flush();
              const references = [
                this.roadColorLuminance.get(layers[0]!) ?? -1,
                this.roadColorLuminance.get(layers[1]!) ?? -1,
                this.roadColorLuminance.get(layers[2]!) ?? -1,
                this.roadColorLuminance.get(layers[3]!) ?? -1,
              ] as const;
              const packedHeight = [0, 1, 2, 3].map((i) =>
                Number(Boolean(heights?.[i] && this.compressedRoadHeights.has(heights[i]!))),
              );
              const detail = road.detail;
              const detailMaps = detail?.textures.map((id) => this.terrainTextures.get(id));
              const hasDetail = Boolean(
                (!road.localVertexColor || authoredLocal) &&
                detailMaps?.every((map) => map !== undefined),
              );
              const normals = height && road.normals;
              const normalMaps =
                normals && normals.textures.map((id) => this.terrainTextures.get(id));
              const hasNormals = Boolean(
                this.terrainDetailSupported &&
                normalMaps &&
                normalMaps.every(Boolean) &&
                chunk.mesh.terrainTangents,
              );
              const parallax = authoredLocal && road.parallax;
              const control =
                parallax &&
                chunk.mesh.normals &&
                chunk.mesh.terrainSecondaryTangents &&
                chunk.mesh.decalOpacity &&
                this.textures.get(parallax.texture);
              const tintMode =
                tintTexture && tint?.vertexAmount && (!tint.vertexScale || authoredTint)
                  ? authoredTint
                    ? 3
                    : 2
                  : tintTexture && !tint?.surfaceAlpha
                    ? 1
                    : undefined;
              if (
                previewChunk?.drawLayeredRoad(
                  chunk.mesh,
                  span.first,
                  span.count,
                  Boolean(span.singleSided),
                  nativeSurface,
                  {
                    material: road,
                    colors: layers as StreetTextureHandle[],
                    mask: mask || undefined,
                    atlas: atlas || undefined,
                    heights: height ? heights : undefined,
                    references,
                    packedHeight: [
                      packedHeight[0],
                      packedHeight[1],
                      packedHeight[2],
                      packedHeight[3],
                    ],
                    heightMode: height ? (height.authored ? 2 : 1) : 0,
                    localColor: authoredLocal,
                    details: hasDetail ? (detailMaps as StreetTextureHandle[]) : undefined,
                    normals: hasNormals ? (normalMaps as StreetTextureHandle[]) : undefined,
                    tint: tintMode ? tintTexture || undefined : undefined,
                    tintMode,
                    tintClamp: tint?.texture.startsWith(roadTintPrefix),
                    control: control || undefined,
                  },
                )
              ) {
                if (trackNativeDetail) nativeDetailIndices += span.count;
                drawnOpaque = true;
                textured++;
                roadDraws++;
                continue;
              }
              if (!drawLegacyOpaque) continue;
              useDetailNormal();
              if (mask) {
                legacyGl?.activeTexture(legacyGl.TEXTURE2);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, mask?.webgl ?? null);
              }
              for (const [i, layer] of layers.entries()) {
                legacyGl?.activeTexture(legacyGl.TEXTURE3 + i);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, layer?.webgl ?? null);
              }
              legacyGl?.uniform4f(uniform("roadColorReference"), ...references);
              if (height && heights) {
                for (const [i, map] of heights.entries()) {
                  legacyGl?.activeTexture(legacyGl.TEXTURE7 + i);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, (map ?? layers.at(-1))?.webgl ?? null);
                }
                legacyGl?.uniform4f(uniform("terrainHeightGain"), ...height.gain);
                legacyGl?.uniform4f(uniform("terrainHeightBias"), ...height.cutoff);
                legacyGl?.uniform4fv(uniform("roadHeightChannels"), packedHeight);
              }
              if (tint && tintTexture) {
                legacyGl?.activeTexture(legacyGl.TEXTURE11);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, tintTexture?.webgl ?? null);
                legacyGl?.uniform4f(uniform("terrainTintScale"), ...tint.scale);
                legacyGl?.uniform4f(uniform("terrainTintAmount"), ...tint.amount);
                if (tint.vertexAmount) {
                  legacyGl?.uniform4f(uniform("roadVertexTintAmount"), ...tint.vertexAmount);
                  legacyGl?.uniform4f(
                    uniform("roadVertexTintScale"),
                    ...(tint.vertexScale ?? ([1, 1, 1, 1] as const)),
                  );
                }
              }
              if (parallax && control) {
                // This road variant does not use the sector tint sampler.
                legacyGl?.activeTexture(legacyGl.TEXTURE11);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, control?.webgl ?? null);
                legacyGl?.uniform2f(
                  uniform("roadControlOrigin"),
                  parallax.origin[0] - this.origin[0],
                  parallax.origin[1] - this.origin[1],
                );
                legacyGl?.uniform4f(uniform("roadParallaxStrength"), ...parallax.strength);
                legacyGl?.uniform4f(uniform("roadParallaxCenter"), ...parallax.center);
                legacyGl?.uniform4f(uniform("roadParallaxRefine"), ...parallax.refine);
                legacyGl?.uniform1i(uniform("roadHasParallax"), 1);
              }
              if (detail && detailMaps && hasDetail) {
                // The road pass borrows the terrain-normal units for its color detail.
                for (const [i, map] of detailMaps.entries()) {
                  legacyGl?.activeTexture(legacyGl.TEXTURE12 + i);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
                }
                legacyGl?.uniform4f(uniform("roadDetailU"), ...detail.u);
                legacyGl?.uniform4f(uniform("roadDetailV"), ...detail.v);
                legacyGl?.uniform4f(uniform("roadDetailStrength"), ...detail.strength);
                const normal = detail.normalStrength;
                legacyGl?.uniform4f(
                  uniform("roadDetailNormalStrength"),
                  normal?.[0] ?? 0,
                  normal?.[1] ?? 0,
                  normal?.[2] ?? 0,
                  normal?.[3] ?? 0,
                );
              }
              if (this.terrainDetailSupported) {
                if (hasNormals && normals && normalMaps) {
                  // The road can reuse the secondary terrain material samplers.
                  for (const [lane, map] of normalMaps.entries()) {
                    legacyGl?.activeTexture(legacyGl.TEXTURE0 + terrainDetailUnits[lane]);
                    legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
                  }
                  legacyGl?.uniform4f(uniform("roadBaseNormalStrength"), ...normals.strength);
                }
                legacyGl?.uniform1i(uniform("roadHasBaseNormals"), Number(hasNormals));
              }
              legacyGl?.activeTexture(legacyGl.TEXTURE1);
              if (atlas) {
                const [ox, oy] = chunk.mesh.origin;
                legacyGl?.uniform3f(groundAtlas, ox - this.origin[0], oy - this.origin[1], 1);
                projection = chunk;
                if (last !== atlas)
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, atlas?.webgl ?? null);
                if (!last) legacyGl?.uniform1i(useMaterial, 1);
                last = atlas;
              }
              legacyGl?.uniform1i(uniform("roadEnabled"), 1);
              legacyGl?.uniform1i(uniform("roadVertexOnly"), mask ? 0 : 1);
              legacyGl?.uniform1i(uniform("roadMaskUV"), road.maskUV ?? 0);
              legacyGl?.uniform1f(
                uniform("roadProjectedDetail"),
                atlas ? (road.vertexOnly || mask ? 1 : -1) : 0,
              );
              legacyGl?.uniform1i(uniform("roadUsesHeight"), height ? 1 : 0);
              legacyGl?.uniform1i(uniform("roadAuthoredHeight"), height?.authored ? 1 : 0);
              legacyGl?.uniform1i(
                uniform("terrainHasTint"),
                tintTexture && !tint?.surfaceAlpha ? 1 : 0,
              );
              legacyGl?.uniform1i(
                uniform("roadSurfaceTint"),
                tintTexture && tint?.vertexAmount && (!tint.vertexScale || authoredTint) ? 1 : 0,
              );
              legacyGl?.uniform1i(uniform("roadInverseVertexAlpha"), Number(authoredTint));
              legacyGl?.uniform1i(uniform("roadLocalVertexColor"), authoredLocal ? 1 : 0);
              legacyGl?.uniform1i(uniform("roadHasDetail"), hasDetail ? 1 : 0);
              legacyGl?.uniform4f(uniform("roadPrimary"), ...span.road.primary);
              legacyGl?.uniform4f(uniform("roadSecondary"), ...span.road.secondary);
              legacyGl?.uniform4f(
                uniform("roadPrimaryLayers"),
                ...(span.road.primaryLayers ?? [1, 0, 0, 0]),
              );
              legacyGl?.uniform4f(uniform("roadPowers"), ...span.road.powers);
              cullBackFaces(Boolean(span.singleSided) && !gpu.instanceMode);
              this.drawTriangles(gpu, span.first, span.count, ranges);
              if (control) legacyGl?.uniform1i(uniform("roadHasParallax"), 0);
              legacyGl?.uniform1i(uniform("roadEnabled"), 0);
              textured++;
              roadDraws++;
              continue;
            }
          }
          const colorRoute = chunk.drawColorRoutes![spanIndex];
          const baseColor = span.texture
            ? (colorRoute === streetDrawColorRoute.canopy
                ? this.canopyTextures
                : colorRoute === streetDrawColorRoute.ground
                  ? this.groundTextures
                  : this.textures
              ).get(span.texture)
            : undefined;
          const refinedColor =
            span.texture &&
            (colorRoute === streetDrawColorRoute.refined ||
              colorRoute === streetDrawColorRoute.preferredRefinement)
              ? this.closeTextures.get(span.texture)
              : undefined;
          const primary =
            baseColor &&
            refinedColor &&
            previewProp &&
            colorRoute === streetDrawColorRoute.preferredRefinement
              ? previewProp.preferRefinedColor(baseColor, refinedColor)
              : (refinedColor ?? baseColor ?? null);
          if (roomState && span.room && !span.overlay) {
            const cube = this.terrainTextures.get(streetInteriorCubePrefix + span.room.colorCube);
            const projection = this.terrainTextures.get(
              terrainTexturePrefix + "diffuse:" + span.room.projected,
            );
            // The authored room cube can stand on its own while the
            // projected layer is loading or unavailable.
            if (cube) {
              flush();
              const glass = span.room.glass;
              const layers =
                glass && roomGlassTextures(glass).map((id) => this.terrainTextures.get(id));
              const glassLayers = layers?.every((layer) => layer !== undefined)
                ? (layers as StreetTextureHandle[])
                : undefined;
              if (
                previewChunk?.drawRoom(
                  chunk.mesh,
                  span.first,
                  span.count,
                  Boolean(span.singleSided),
                  nativeSurface,
                  primary,
                  span.room,
                  cube,
                  projection,
                  glassLayers,
                )
              ) {
                drawnOpaque = true;
                if (primary) {
                  if (ground) groundDraws++;
                  else textured++;
                }
                continue;
              }
              legacyGl?.activeTexture(legacyGl.TEXTURE0 + streetRoomCubeUnit);
              legacyGl?.bindTexture(legacyGl.TEXTURE_CUBE_MAP, cube?.webgl ?? null);
              legacyGl?.uniform1i(roomHasProjection, Number(Boolean(projection)));
              if (projection) {
                legacyGl?.activeTexture(legacyGl.TEXTURE2);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, projection?.webgl ?? null);
              }
              if (glass && glassLayers) {
                for (const [index, map] of glassLayers.entries()) {
                  legacyGl?.activeTexture(legacyGl.TEXTURE3 + index);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, map?.webgl ?? null);
                }
                legacyGl?.uniform3f(roomDensity, ...glass.density);
                legacyGl?.uniform4f(roomAbsorption, ...glass.absorption);
              }
              legacyGl?.activeTexture(legacyGl.TEXTURE1);
              legacyGl?.uniform4f(roomState, ...span.room.parameters);
              draw(span.first, span.count, primary, false, false, Boolean(span.singleSided));
              legacyGl?.uniform4f(roomState, 0, 0, 0, 0);
              legacyGl?.uniform4f(roomAbsorption, 0, 0, 0, 0);
              continue;
            }
          }
          staticMaterial: if (
            span.staticLayers &&
            !span.overlay &&
            (!span.staticLayers.bridgePalette || previewChunk?.authoredBridgeMaterials) &&
            (!span.staticLayers.authoredProp ||
              (!chunk.mesh.instances && previewChunk?.authoredPropMaterials))
          ) {
            const authored = span.staticLayers,
              ids = staticLayerTextures(authored);
            const layers = ids.map((id) => this.terrainTextures.get(id));
            if (layers.every((layer) => layer !== undefined)) {
              flush();
              const noise = authored.detail?.some((detail) => detail?.[3])
                ? this.terrainTextures.get(streetBlueNoiseId)
                : undefined;
              const details = staticDetailUniforms.map((_, index) => {
                const detail = authored.detail?.[index];
                const slice = staticDetailSlice(
                  detail,
                  this.materialMaskSlices.get(ids[index + 2]),
                  this.webgpuPreview?.authoredPavementDetail === true,
                );
                const texture =
                  slice != null
                    ? this.terrainTextures.get(detailAtlasSlicePrefix + slice)
                    : undefined;
                if (detail && texture && (!detail[3] || noise))
                  return {
                    texture,
                    settings: [detail[0], detail[1], detail[2], detail[3]] as const,
                  };
              });
              const dirt =
                authored.dirt &&
                (!authored.dirtOverlayUv1 ||
                  authored.authoredProp ||
                  previewChunk?.authoredPavementDetail) &&
                chunk.mesh.decalOpacity &&
                this.terrainTextures.get(authoredDiffusePrefix + authored.dirt);
              const surfaceNormals =
                chunk.mesh.terrainTangents &&
                this.staticLayerNormalKeys(authored)?.map((key) =>
                  this.terrainTextures.get(terrainNormalPrefix + key),
                );
              const readyNormals = Boolean(surfaceNormals && surfaceNormals.every(Boolean));
              const parallax =
                authored.parallax && chunk.mesh.terrainTangents ? authored.parallax : undefined;
              const fallbackNormal =
                !readyNormals &&
                primary &&
                chunk.mesh.terrainTangents &&
                this.detailNormals.get(primary);
              if (
                (!span.cutout || primary) &&
                (!authored.authoredProp || dirt) &&
                !fallbackNormal &&
                previewChunk?.drawStaticLayers(
                  chunk.mesh,
                  span.first,
                  span.count,
                  Boolean(span.singleSided),
                  nativeSurface,
                  {
                    material: authored,
                    layers: layers as StreetTextureHandle[],
                    details,
                    dirt: dirt || undefined,
                    noise: details.some((detail) => detail?.settings[3]) ? noise : undefined,
                    normals: readyNormals ? (surfaceNormals as StreetTextureHandle[]) : undefined,
                    parallax: Boolean(parallax),
                  },
                )
              ) {
                this.rememberNativeStaticTextures(chunk, [
                  ...layers,
                  ...details.map((detail) => detail?.texture),
                  dirt || undefined,
                  details.some((detail) => detail?.settings[3]) ? noise : undefined,
                  ...(readyNormals ? surfaceNormals || [] : []),
                ]);
                if (trackNativeDetail) nativeDetailIndices += span.count;
                drawnOpaque = true;
                if (primary) {
                  if (ground) groundDraws++;
                  else textured++;
                }
                continue;
              }
              if (authored.authoredProp) break staticMaterial;
              for (const [index, texture] of layers.entries()) {
                legacyGl?.activeTexture(legacyGl.TEXTURE2 + index);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture?.webgl ?? null);
              }
              for (const [index, location] of staticDetailUniforms.entries()) {
                const detail = details[index];
                if (detail) {
                  legacyGl?.activeTexture(legacyGl.TEXTURE7 + index);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, detail.texture?.webgl ?? null);
                  if (detail.settings[3] && noise) {
                    legacyGl?.activeTexture(legacyGl.TEXTURE11);
                    legacyGl?.bindTexture(legacyGl.TEXTURE_2D, noise?.webgl ?? null);
                  }
                  legacyGl?.uniform4f(location, ...detail.settings);
                } else legacyGl?.uniform4f(location, 0, 0, 0, 0);
              }
              const legacyDirt = authored.pavementDirtGain === undefined ? dirt : undefined;
              if (legacyDirt) {
                legacyGl?.activeTexture(legacyGl.TEXTURE9);
                legacyGl?.bindTexture(legacyGl.TEXTURE_2D, legacyDirt.webgl ?? null);
              }
              if (readyNormals && surfaceNormals) {
                useDetailNormal();
                for (const [index, normal] of surfaceNormals.entries()) {
                  legacyGl?.activeTexture(legacyGl.TEXTURE12 + index);
                  legacyGl?.bindTexture(legacyGl.TEXTURE_2D, normal?.webgl ?? null);
                }
              }
              legacyGl?.uniform1i(staticLayerDirt, legacyDirt ? (authored.dirtDirect ? 2 : 1) : 0);
              legacyGl?.uniform1i(staticLayerDirtUV1, Number(Boolean(authored.dirtDirect)));
              if (parallax) legacyGl?.uniform4f(staticLayerMarch, ...parallax);
              else legacyGl?.uniform4f(staticLayerMarch, 0, 0, 0, 0);
              legacyGl?.uniform1i(staticLayerNormals, Number(readyNormals));
              legacyGl?.uniform4f(
                staticLayerControlChannels,
                ...(authored.controlChannels ?? ([0, 0, 1, 0] as const)),
              );
              legacyGl?.uniform2f(
                staticLayerPaletteStrength,
                ...(authored.paletteStrength ?? ([1, 1] as const)),
              );
              legacyGl?.uniform2f(
                staticLayerSecondaryScale,
                ...(authored.secondaryScale ?? ([1, 1] as const)),
              );
              legacyGl?.uniform1i(staticLayerControlUV0, Number(Boolean(authored.controlUV0)));
              legacyGl?.activeTexture(legacyGl.TEXTURE1);
              legacyGl?.uniform2f(
                staticLayerState,
                1 / Math.max(streetStaticLayerPowerFloor, authored.weightPower ** 2),
                authored.layerControl,
              );
              draw(
                span.first,
                span.count,
                primary,
                false,
                Boolean(span.cutout),
                Boolean(span.singleSided),
                readyNormals ? false : undefined,
              );
              legacyGl?.uniform2f(staticLayerState, 0, 0);
              continue;
            }
          }
          if (span.propLayers && gpu.propPalettes && !span.overlay) {
            const propMaterial = readyPropMaterial(gpu, span.propLayers);
            if (propMaterial) {
              flush();
              bindPropMaterial(propMaterial);
              draw(
                span.first,
                span.count,
                primary,
                false,
                Boolean(span.cutout),
                Boolean(span.singleSided),
                propMaterial.parallax ? false : undefined,
              );
              if (propMaterial.parallax) legacyGl?.uniform4f(parallaxMarch, 0, 0, 0, 0);
              legacyGl?.uniform2f(propState, 0, 0);
              continue;
            }
          }
          if (span.overlay) {
            if (span.noDecalColor) continue;
            if (!compactGround) flush();
            if (stencil && span.groundBlend)
              fills.push({
                gpu,
                chunk,
                first: span.first,
                count: span.count,
                texture: span.fallback ? (this.groundTextures.get(span.fallback) ?? null) : null,
              });
            if (preview && !preview.decalsEnabled) continue;
            if (primary && (span.vertexOpacity || this.alphaTextures.has(primary))) {
              const [secondId, controlId] = span.decalLayers ?? [];
              const secondary = secondId && this.textures.get(secondId),
                control = controlId && this.textures.get(controlId);
              const layers: [StreetTextureHandle, StreetTextureHandle?] | undefined =
                secondary && (!controlId || control)
                  ? [secondary, control || undefined]
                  : undefined;
              if (span.retroBlend && !layers) continue;
              const masks = span.decalTintMasks?.map((id) => this.terrainTextures.get(id));
              const tintMasks: [StreetTextureHandle, StreetTextureHandle] | undefined =
                masks?.[0] && masks[1] ? [masks[0], masks[1]] : undefined;
              const blend = span.surfaceDecalBlend;
              const blendControl = blend && this.terrainTextures.get(blend.control),
                dirt = blend && this.terrainTextures.get(blend.dirt);
              const nativeLayerKey =
                layers &&
                span.decalLayers &&
                !span.surfacePalette &&
                !span.surfacePaletteAlternate &&
                (!span.decalTintMasks || (tintMasks && !span.frontOnlyDecal))
                  ? span.decalLayers
                  : undefined;
              const signGlyph =
                span.texture?.startsWith(signGlyphPrefix) &&
                span.surfacePalette === true &&
                !chunk.mesh.instances?.affine &&
                !span.decalLayers &&
                !span.decalTintMask &&
                !span.decalTintMasks &&
                !span.surfacePaletteAlternate &&
                !span.surfacePaletteBackBlend &&
                !blend &&
                !span.propLayers
                  ? true
                  : undefined;
              const exteriorDecal = Boolean(
                signGlyph ||
                (!ground &&
                  !road &&
                  !chunk.mesh.interior &&
                  !chunk.mesh.instances?.affine &&
                  supportsNativeSimpleDecal(span) &&
                  (chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop")),
              );
              const layeredExteriorDecal =
                nativeLayerKey && supportsNativeLayeredExteriorDecal(chunk.mesh, span);
              const nativeMesh =
                preview &&
                (exteriorDecal ||
                  layeredExteriorDecal ||
                  (!gpu.instanceMode &&
                    (ground || road || chunk.mesh.interior) &&
                    (nativeLayerKey || (!span.frontOnlyDecal && !span.decalLayers)) &&
                    (!span.decalTintMasks || nativeLayerKey) &&
                    !span.decalTintMask &&
                    (span.surfacePalette === undefined || span.surfacePalette === true) &&
                    !span.surfacePaletteBackBlend &&
                    !blend &&
                    !span.propLayers))
                  ? chunk.mesh
                  : undefined;
              (chunk.mesh.kind === "water" ? waterOverlays : overlays).push({
                gpu,
                first: span.first,
                count: span.count,
                texture: primary,
                clip: interiorClip,
                nativeMesh,
                exteriorDecal,
                road: chunk.mesh.kind === "road" || Boolean(span.decalLayers),
                groundOnly: ground,
                frontOnly: span.frontOnlyDecal,
                singleSided: span.singleSided,
                layers,
                nativeLayerKey,
                retroBlend: span.retroBlend,
                retroPrimaryUV0: span.retroPrimaryUV0,
                ranges,
                tintMasks,
                tintMask: span.decalTintMask
                  ? (this.terrainTextures.get(span.decalTintMask) ?? undefined)
                  : undefined,
                fullTint: span.surfacePalette === true ? true : undefined,
                alternateTint: span.surfacePaletteAlternate,
                surfaceBlend:
                  blend && blendControl && dirt
                    ? { control: blendControl, dirt, reciprocal: blend.reciprocal }
                    : undefined,
                propMaterial: span.propLayers?.dirt
                  ? readyPropMaterial(gpu, span.propLayers)
                  : undefined,
              });
            }
            continue;
          }
          const atlasFallback = span.fallback
            ? (this.groundTextures.get(span.fallback) ?? null)
            : null;
          // Decoded terrain pages still need GPU admission. Keep the atlas
          // drawn on the same triangles until their page can be sampled.
          const texture =
            primary &&
            atlasFallback &&
            previewChunk &&
            span.texture?.startsWith(dynamicTerrainPrefix)
              ? previewChunk.preferRefinedColor(atlasFallback, primary)
              : (primary ?? atlasFallback);
          const replacement = texture === atlasFallback ? atlasFallback : null;
          if ((foliage || placedCanopy) && span.count && span.texture && !texture)
            missingCanopyMaterials?.add(span.texture);
          if (parentReady && span.texture && !texture) {
            flush();
            missingCoverage = true;
            continue;
          }
          if (chunk.mesh.indexedTerrain === "replacement" && !texture) {
            flush();
            continue;
          }
          const alphaMasked = Boolean(span.cutout) && !replacement;
          const diffuseCutout = previewProp && alphaMasked ? span.diffuseCutout : undefined;
          const grassCoverageGain =
            previewProp?.stableGrassCoverage && alphaMasked ? span.grassCoverageGain : undefined;
          const vehiclePaintNormal = span.unsupportedEffect === vehiclePropPaintEffect;
          const bump =
            this.lightingMaterials &&
            (!foliage || previewProp?.authoredTreeNormals) &&
            (primary || vehiclePaintNormal) &&
            chunk.mesh.terrainTangents &&
            span.bump
              ? this.terrainTextures.get(span.bump)
              : undefined;
          const strength = bump ? span.bumpStrength : undefined;
          const paletteMask =
            typeof span.surfacePalette === "string"
              ? this.terrainTextures.get(span.surfacePalette)
              : undefined;
          const instancePalette = span.instancePalette;
          if (
            previewProp &&
            instancePalette &&
            primary &&
            chunk.mesh.terrainColors &&
            !span.pairedSignBacking &&
            (span.surfacePalette === true || paletteMask)
          ) {
            flush();
            if (
              previewProp.drawProp(
                chunk.mesh,
                span.first,
                span.count,
                primary,
                Boolean(span.singleSided) && !gpu.instanceMode,
                alphaMasked,
                {
                  ranges: colorRanges,
                  normal:
                    bump ??
                    (chunk.mesh.terrainTangents ? this.detailNormals.get(primary) : undefined),
                  strength,
                  vegetationFade,
                  foliageLighting,
                  instancePalette: {
                    source: instancePalette,
                    mask: paletteMask,
                    maskScale: paletteMask ? (span.surfacePaletteMaskScale ?? 1) : 0,
                    backBlend: span.surfacePaletteBackBlend ?? 0,
                  },
                },
              )
            ) {
              if (trackNativeDetail) nativeDetailIndices += span.count;
              if (placedCanopy) drawnPlacedCanopy = true;
              drawnOpaque = true;
              textured++;
              continue;
            }
          }
          const nativeMaskedPalette =
            previewChunk &&
            paletteMask &&
            primary &&
            chunk.mesh.terrainColors &&
            !instancePalette &&
            !span.pairedSignBacking &&
            !span.surfacePaletteAlternate;
          if (nativeMaskedPalette) {
            flush();
            if (
              previewChunk.drawProp(
                chunk.mesh,
                span.first,
                span.count,
                primary,
                Boolean(span.singleSided),
                alphaMasked,
                {
                  normal:
                    bump ??
                    (chunk.mesh.terrainTangents ? this.detailNormals.get(primary) : undefined),
                  strength,
                  maskedPalette: {
                    mask: paletteMask,
                    maskScale: span.surfacePaletteMaskScale ?? 1,
                    backBlend: span.surfacePaletteBackBlend ?? 0,
                  },
                },
              )
            ) {
              drawnOpaque = true;
              textured++;
              continue;
            }
          }
          const palette =
            instancePalette &&
            gpu.propDirtControls &&
            gpu.propPalettes?.get(instancePalette.paletteKey);
          // A pending GPU mask can use ordinary diffuse coverage for this frame.
          if (
            !nativeMaskedPalette &&
            primary &&
            chunk.mesh.terrainColors &&
            (span.surfacePalette === true || paletteMask) &&
            (!instancePalette || palette)
          ) {
            flush();
            const paletteMaskScale = span.surfacePaletteMaskScale;
            const backBlend = span.surfacePaletteBackBlend;
            const alternate = span.surfacePaletteAlternate;
            if (backBlend) legacyGl?.uniform1f(uniform("surfacePaletteBackBlend"), backBlend);
            if (alternate) legacyGl?.uniform4f(uniform("surfacePaletteAlternate"), ...alternate);
            if (palette && instancePalette) {
              legacyGl?.activeTexture(legacyGl.TEXTURE7);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, palette);
              legacyGl?.activeTexture(legacyGl.TEXTURE1);
              legacyGl?.uniform2f(
                propState,
                -instancePalette.palette.length / 4,
                Number(Boolean(instancePalette.zeroDirtOnly)),
              );
            }
            if (paletteMask) {
              legacyGl?.activeTexture(legacyGl.TEXTURE2);
              legacyGl?.bindTexture(legacyGl.TEXTURE_2D, paletteMask?.webgl ?? null);
              legacyGl?.activeTexture(legacyGl.TEXTURE1);
              if (paletteMaskScale !== undefined)
                legacyGl?.uniform1f(uniform("surfacePaletteMaskScale"), paletteMaskScale);
            }
            legacyGl?.uniform1i(uniform("decalPaletteEnabled"), 1);
            legacyGl?.uniform1i(
              uniform("surfacePaletteMode"),
              paletteMask ? surfacePaletteMode.mask : surfacePaletteMode.full,
            );
            // The inset and carrier can quantize to the same window depth.
            // Preserve their authored order without moving either surface.
            const bias = span.pairedSignBacking && !skyline;
            if (bias) {
              legacyGl?.enable(legacyGl.POLYGON_OFFSET_FILL);
              legacyGl?.polygonOffset(0, -2);
            }
            const nativePalette =
              span.surfacePalette === true && !palette && !backBlend && !alternate && !bias;
            draw(
              span.first,
              span.count,
              primary,
              false,
              alphaMasked,
              Boolean(span.singleSided),
              bump,
              false,
              strength,
              nativePalette,
              nativePalette,
            );
            if (bias) legacyGl?.disable(legacyGl.POLYGON_OFFSET_FILL);
            if (palette) legacyGl?.uniform2f(propState, 0, 0);
            if (paletteMaskScale !== undefined)
              legacyGl?.uniform1f(uniform("surfacePaletteMaskScale"), 1);
            if (backBlend) legacyGl?.uniform1f(uniform("surfacePaletteBackBlend"), 0);
            if (alternate) legacyGl?.uniform4f(uniform("surfacePaletteAlternate"), 0, 0, 0, 0);
            legacyGl?.uniform1i(uniform("surfacePaletteMode"), surfacePaletteMode.disabled);
            legacyGl?.uniform1i(uniform("decalPaletteEnabled"), 0);
            continue;
          }
          const tail = indexRanges?.at(-1);
          const adjacent = (tail ? tail.first + tail.count : first + count) === span.first;
          const canCompact =
            compactGround &&
            texture &&
            !bump &&
            !alphaMasked &&
            !diffuseCutout &&
            !grassCoverageGain &&
            (!chunk.mesh.terrainTangents || !this.detailNormals.has(texture));
          if (
            !count ||
            (!adjacent && !canCompact) ||
            current !== texture ||
            currentBump !== bump ||
            currentBumpStrength !== strength ||
            currentDiffuseCutout !== diffuseCutout ||
            currentGrassCoverageGain !== grassCoverageGain ||
            currentVehiclePaintNormal !== vehiclePaintNormal ||
            projected !== Boolean(replacement) ||
            masked !== alphaMasked ||
            singleSided !== Boolean(span.singleSided)
          ) {
            flush();
            first = span.first;
            current = texture;
            currentBump = bump;
            currentBumpStrength = strength;
            currentDiffuseCutout = diffuseCutout;
            currentGrassCoverageGain = grassCoverageGain;
            currentVehiclePaintNormal = vehiclePaintNormal;
            projected = Boolean(replacement);
            masked = alphaMasked;
            singleSided = Boolean(span.singleSided);
          } else if (!adjacent) {
            (indexRanges ??= [{ first, count }]).push({ first: span.first, count: span.count });
          } else if (tail) {
            tail.count += span.count;
          }
          if (spanPreview) {
            const plain =
              span.count > 0 &&
              (!span.texture || primary) &&
              !span.fallback &&
              !span.staticLayers &&
              !span.propLayers &&
              !span.surfacePalette &&
              !span.surfacePaletteBackBlend &&
              !span.surfacePaletteAlternate &&
              !span.instancePalette &&
              !span.pairedSignBacking &&
              !vehiclePaintNormal &&
              grassCoverageGain === undefined &&
              (colorRoute === streetDrawColorRoute.base ||
                colorRoute === streetDrawColorRoute.refined ||
                colorRoute === streetDrawColorRoute.preferredRefinement) &&
              (!baseColor ||
                !refinedColor ||
                colorRoute !== streetDrawColorRoute.preferredRefinement ||
                primary === refinedColor);
            if (!plain || (count && (firstCachedSpan < 0 || lastCachedSpan !== spanIndex - 1)))
              firstCachedSpan = -1;
            else {
              if (!count) firstCachedSpan = spanIndex;
              lastCachedSpan = spanIndex;
              const key = span.texture ?? undefined;
              const bumpKey = span.bump;
              const sources = (cachedSources ??= []);
              if (!sources.some((source) => source.key === key && source.bumpKey === bumpKey)) {
                sources.push({
                  key,
                  base: key ? this.textures.get(key) : undefined,
                  refined: key ? this.closeTextures.get(key) : undefined,
                  bumpKey,
                  authoredBump: bumpKey ? this.terrainTextures.get(bumpKey) : undefined,
                });
              }
            }
          }
          count += span.count;
        }
        flush();
      }
      // A selected mesh can have resident geometry while its color draws
      // still wait for WebGPU resources. Keep its coarse LOD for that frame.
      if (drawnOpaque && !deferredOpaque && !missingCoverage) gpu.opaqueCoverageFrame = this.frame;
      if (skylineMesh && drawnOpaque && !missingCoverage) drawableSkyline.add(chunk);
      if (nativeSkylineDrawn && !nativeSkylineIncomplete && !missingCoverage)
        nativeDrawableSkyline.add(chunk);
      if (missingCanopyMaterials && (drawnPlacedCanopy || vegetationDraws > priorVegetationDraws)) {
        const canopyDrawRanges =
          colorRanges ??
          (placedCanopy
            ? [
                {
                  first: 0,
                  count: chunk.mesh.instances
                    ? chunk.mesh.instances.poses.length / streetRigidInstanceLayout.strideFloats
                    : 1,
                },
              ]
            : undefined);
        if (canopyDrawRanges)
          drawableCanopy.set(chunk, { missing: missingCanopyMaterials, ranges: canopyDrawRanges });
      }
      draws++;
      if (chunk.mesh.replaces) {
        detailDraws++;
        // Native geometry may be selected before its materials or buffers
        // are ready. Keep the coarse fill until all detailed indices submit.
        if (detailedCell && (!trackNativeDetail || nativeDetailIndices === gpu.count)) {
          const [x, y] = chunk.mesh.origin;
          const tileX = Math.floor(x / overviewTerrainTileSize),
            tileY = Math.floor(y / overviewTerrainTileSize);
          const col = x / chunkSize - tileX * overviewCellsPerSide,
            row = y / chunkSize - tileY * overviewCellsPerSide;
          const tile = `overview:${tileX},${tileY}`,
            bit = 1 << (row * overviewCellsPerSide + col);
          coveredOverviewCells.set(tile, (coveredOverviewCells.get(tile) ?? 0) | bit);
        }
      }
    }
    finishTerrainCellBatch();
    preview?.flushOrderedMeshBatch();
    useInteriorClip();
    cullBackFaces(false);
    useFoliageLighting(false);
    if (packedSlodCenter) legacyGl?.uniform4f(packedSlodUniform, 0, 0, 0, 0);
    if (stencil) legacyGl?.disable(legacyGl.STENCIL_TEST);
    if (skyline) legacyGl?.disable(legacyGl.POLYGON_OFFSET_FILL);
    if (fills.length) {
      useDetailNormal();
      legacyGl?.uniform1i(alphaLayer, 0);
      legacyGl?.uniform1i(instanced, 0);
      legacyGl?.enable(legacyGl.STENCIL_TEST);
      legacyGl?.stencilMask(terrainReceiver);
      legacyGl?.stencilFunc(legacyGl.EQUAL, 0, surfaceStencil);
      legacyGl?.stencilOp(legacyGl.KEEP, legacyGl.KEEP, legacyGl.INVERT);
      const fillOrder = (chunk: Chunk) =>
        chunk.mesh.overview
          ? chunk.mesh.id.startsWith("seabed:")
            ? 3
            : 2
          : Number(Boolean(chunk.mesh.visualOnly));
      fills.sort((a, b) => fillOrder(a.chunk) - fillOrder(b.chunk));
      const coveredCellsUniform = uniform("overviewCoveredCells");
      let coveredCells = 0,
        seabedRunEnd = 0,
        overviewRunEnd = 0;
      const canBatchSeabed = ({ gpu, chunk, first, count, texture }: (typeof fills)[number]) =>
        !texture &&
        !gpu.instanceMode &&
        !first &&
        count === chunk.mesh.indices.length &&
        chunk.mesh.overview &&
        chunk.mesh.id.startsWith("seabed:") &&
        !visibility.interiorClips.has(chunk) &&
        !coveredOverviewCells.get(chunk.mesh.id);
      const canBatchOverview = ({ gpu, chunk, first, count, texture }: (typeof fills)[number]) =>
        !texture &&
        !gpu.instanceMode &&
        !first &&
        count === chunk.mesh.indices.length &&
        chunk.mesh.overview &&
        chunk.mesh.id.startsWith("overview:") &&
        !visibility.interiorClips.has(chunk);
      for (let i = 0; i < fills.length; i++) {
        const { gpu, chunk, first, count, texture } = fills[i];
        useInteriorClip(visibility.interiorClips.get(chunk));
        if (
          rendererReview.terrainFillBatch &&
          preview &&
          i >= seabedRunEnd &&
          canBatchSeabed(fills[i])
        ) {
          let end = i + 1;
          while (end < fills.length && canBatchSeabed(fills[end])) end++;
          seabedRunEnd = end;
          if (
            end > i + 1 &&
            preview.drawSeabedBatch(fills.slice(i, end).map(({ chunk }) => chunk.mesh))
          ) {
            i = end - 1;
            continue;
          }
        }
        if (
          rendererReview.terrainFillBatch &&
          preview &&
          i >= overviewRunEnd &&
          canBatchOverview(fills[i])
        ) {
          let end = i + 1;
          while (end < fills.length && canBatchOverview(fills[end])) end++;
          overviewRunEnd = end;
          if (end > i + 1) {
            const meshes = fills.slice(i, end).map(({ chunk }) => chunk.mesh);
            const masks = meshes.map((mesh) => coveredOverviewCells.get(mesh.id) ?? 0);
            if (preview.drawOverviewBatch(meshes, masks)) {
              i = end - 1;
              continue;
            }
          }
        }
        if (
          rendererReview.terrainFillBatch &&
          preview &&
          texture &&
          !chunk.mesh.overview &&
          !gpu.instanceMode &&
          count % 3 === 0 &&
          fills[i + 1]?.chunk === chunk &&
          fills[i + 1].texture === texture
        ) {
          const ranges = [{ first, count }];
          let end = i + 1;
          for (; end < fills.length; end++) {
            const next = fills[end];
            if (next.chunk !== chunk || next.texture !== texture || next.count % 3) break;
            const tail = ranges[ranges.length - 1];
            if (tail.first + tail.count === next.first) tail.count += next.count;
            else ranges.push({ first: next.first, count: next.count });
          }
          if (
            ranges.length > 1 &&
            preview.drawTerrainRanges(chunk.mesh, ranges, texture, false, true, "fill")
          ) {
            groundDraws++;
            i = end - 1;
            continue;
          }
          // Keep native index ranges when a packed buffer isn't available.
          // Adjacent ranges can still share one draw without an upload.
          let submitted = 0;
          for (const range of ranges) {
            if (
              preview.draw(
                chunk.mesh,
                range.first,
                range.count,
                texture,
                false,
                false,
                "fill",
                true,
              )
            )
              submitted++;
          }
          if (submitted) {
            groundDraws += submitted;
            i = end - 1;
            continue;
          }
        }
        if (
          chunk.mesh.overview &&
          preview?.drawOverview(chunk.mesh, coveredOverviewCells.get(chunk.mesh.id) ?? 0)
        )
          continue;
        if (
          texture &&
          !chunk.mesh.overview &&
          !gpu.instanceMode &&
          preview?.draw(chunk.mesh, first, count, texture, false, false, "fill", true)
        ) {
          groundDraws++;
          continue;
        }
        if (!drawLegacyOpaque) continue;
        // Coarse land fills distant gaps from above. Detailed terrain owns its
        // cells in world space, even where its silhouette leaves sky visible.
        cullBackFaces(chunk.mesh.id.startsWith("overview:"));
        const covered = coveredOverviewCells.get(chunk.mesh.id) ?? 0;
        if (covered !== coveredCells) {
          legacyGl?.uniform1ui(coveredCellsUniform, covered);
          coveredCells = covered;
        }
        const [ox, oy] = chunk.mesh.origin;
        legacyGl?.bindVertexArray(gpu.vao);
        legacyGl?.uniform1i(useMaterial, Number(Boolean(texture)));
        legacyGl?.uniform3f(
          groundAtlas,
          ox - this.origin[0],
          oy - this.origin[1],
          Number(Boolean(texture)),
        );
        if (texture) legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture.webgl);
        this.drawTriangles(gpu, first, count);
        if (texture) groundDraws++;
      }
      if (coveredCells) legacyGl?.uniform1ui(coveredCellsUniform, 0);
      cullBackFaces(false);
      useInteriorClip();
      legacyGl?.disable(legacyGl.STENCIL_TEST);
    }
    const drawOverlays = (overlays: Overlay[], countDraws = true, native = false) => {
      if (!overlays.length) return;
      useDetailNormal();
      legacyGl?.uniform1i(useMaterial, 1);
      legacyGl?.uniform1i(alphaLayer, 1);
      legacyGl?.uniform3f(groundAtlas, 0, 0, 0);
      legacyGl?.uniform1i(instanced, 0);
      legacyGl?.enable(legacyGl.BLEND);
      legacyGl?.blendFunc(legacyGl.SRC_ALPHA, legacyGl.ONE_MINUS_SRC_ALPHA);
      legacyGl?.depthMask(false);
      legacyGl?.enable(legacyGl.POLYGON_OFFSET_FILL);
      legacyGl?.polygonOffset(streetDecalDepthBias.slope, streetDecalDepthBias.constant);
      let groundStencil = false;
      if (stencil) {
        legacyGl?.stencilMask(0);
        legacyGl?.stencilFunc(legacyGl.EQUAL, groundReceiver, groundReceiver);
      }
      for (const {
        gpu,
        first,
        count,
        texture,
        road,
        groundOnly,
        frontOnly,
        singleSided,
        layers,
        nativeLayerKey,
        retroBlend,
        retroPrimaryUV0,
        tintMasks,
        tintMask,
        fullTint,
        alternateTint,
        ranges,
        surfaceBlend,
        propMaterial,
        clip,
        nativeMesh,
        exteriorDecal,
      } of overlays) {
        const receiver = stencil && groundOnly;
        useInteriorClip(clip);
        const nativeDraw =
          native &&
          nativeMesh &&
          (exteriorDecal
            ? preview?.drawExteriorDecal(
                nativeMesh,
                first,
                count,
                texture,
                Boolean(singleSided),
                Boolean(frontOnly),
                Boolean(fullTint),
                alternateTint,
                ranges,
              )
            : layers && nativeLayerKey
              ? preview?.drawLayeredDecal(
                  nativeMesh,
                  first,
                  count,
                  Boolean(singleSided || (!nativeMesh.instances && frontOnly)),
                  receiver ? "groundDecal" : frontOnly ? "frontDecal" : "decal",
                  texture,
                  layers,
                  nativeLayerKey,
                  retroBlend ?? 0,
                  Boolean(retroPrimaryUV0),
                  tintMasks,
                  ranges,
                )
              : preview?.draw(
                  nativeMesh,
                  first,
                  count,
                  texture,
                  Boolean(singleSided),
                  false,
                  receiver
                    ? fullTint
                      ? "groundPaletteDecal"
                      : "groundDecal"
                    : fullTint
                      ? "paletteDecal"
                      : "decal",
                  false,
                  undefined,
                  alternateTint,
                ));
        if (nativeDraw) {
          if (road) roadDecals++;
          else groundDraws++;
          continue;
        }
        if (native && !drawLegacyOpaque) continue;
        cullBackFaces(Boolean(singleSided));
        if (stencil && groundStencil !== groundOnly) {
          groundStencil = groundOnly;
          if (groundStencil) legacyGl?.enable(legacyGl.STENCIL_TEST);
          else legacyGl?.disable(legacyGl.STENCIL_TEST);
        }
        legacyGl?.bindVertexArray(gpu.vao);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, texture?.webgl ?? null);
        if (layers || tintMask || surfaceBlend) {
          legacyGl?.activeTexture(legacyGl.TEXTURE2);
          legacyGl?.bindTexture(
            legacyGl.TEXTURE_2D,
            (layers?.[0] ?? tintMask ?? surfaceBlend?.control ?? null)?.webgl ?? null,
          );
          const secondary = layers?.[1] ?? surfaceBlend?.dirt;
          if (secondary) {
            legacyGl?.activeTexture(legacyGl.TEXTURE3);
            legacyGl?.bindTexture(legacyGl.TEXTURE_2D, secondary?.webgl ?? null);
          }
          legacyGl?.activeTexture(legacyGl.TEXTURE1);
        }
        legacyGl?.uniform1i(uniform("twoLayerDecal"), Number(Boolean(layers)));
        legacyGl?.uniform1i(uniform("hasDecalControl"), Number(Boolean(layers?.[1])));
        legacyGl?.uniform1i(uniform("frontOnlyDecal"), Number(Boolean(frontOnly)));
        legacyGl?.uniform1f(uniform("retroBlend"), retroBlend ?? 0);
        legacyGl?.uniform1i(uniform("retroPrimaryUV0"), Number(Boolean(retroPrimaryUV0)));
        if (tintMasks) {
          legacyGl?.activeTexture(legacyGl.TEXTURE4);
          legacyGl?.bindTexture(legacyGl.TEXTURE_2D, tintMasks[0]?.webgl ?? null);
          legacyGl?.activeTexture(legacyGl.TEXTURE5);
          legacyGl?.bindTexture(legacyGl.TEXTURE_2D, tintMasks[1]?.webgl ?? null);
          legacyGl?.activeTexture(legacyGl.TEXTURE1);
        }
        legacyGl?.uniform1i(
          uniform("decalPaletteEnabled"),
          Number(Boolean(tintMasks || tintMask || fullTint)),
        );
        if (alternateTint)
          legacyGl?.uniform4f(uniform("surfacePaletteAlternate"), ...alternateTint);
        if (tintMask || fullTint || alternateTint)
          legacyGl?.uniform1i(
            uniform("surfacePaletteMode"),
            alternateTint
              ? surfacePaletteMode.constant
              : fullTint
                ? surfacePaletteMode.full
                : surfacePaletteMode.mask,
          );
        if (surfaceBlend)
          legacyGl?.uniform1f(uniform("surfaceDecalReciprocal"), surfaceBlend.reciprocal);
        legacyGl?.uniform1i(instanced, gpu.instanceMode);
        if (propMaterial) bindPropMaterial(propMaterial);
        this.drawTriangles(gpu, first, count, ranges);
        if (propMaterial) legacyGl?.uniform2f(propState, 0, 0);
        if (tintMasks || tintMask || fullTint)
          legacyGl?.uniform1i(uniform("decalPaletteEnabled"), 0);
        if (tintMask || fullTint || alternateTint)
          legacyGl?.uniform1i(uniform("surfacePaletteMode"), surfacePaletteMode.disabled);
        if (alternateTint) legacyGl?.uniform4f(uniform("surfacePaletteAlternate"), 0, 0, 0, 0);
        if (surfaceBlend) legacyGl?.uniform1f(uniform("surfaceDecalReciprocal"), 0);
        if (countDraws) {
          if (road) roadDecals++;
          else groundDraws++;
        }
      }
      cullBackFaces(false);
      useInteriorClip();
      if (groundStencil) legacyGl?.disable(legacyGl.STENCIL_TEST);
      legacyGl?.disable(legacyGl.POLYGON_OFFSET_FILL);
      legacyGl?.depthMask(true);
      legacyGl?.disable(legacyGl.BLEND);
    };
    // Shade only sky samples left uncovered by the opaque pass, before
    // decals and water can blend against or sample the background.
    if (gl && rendererReview.opaque) endOpaque(gl);
    this.occlusionReview?.end(
      camera,
      visible,
      this.cache,
      canSampleOcclusion && !settling && !uploads,
      redraw,
    );
    if (validGarageDepth && !garageDepthReady()) {
      this.clearGarageDepthProof();
      redraw?.();
    } else if (
      validGarageDepth &&
      rendererReview.garageStreaming &&
      !this.garageDeparture.departed &&
      !this.solidStreamPlan
    ) {
      this.reportOccludingDepth(camera, validGarageDepth.tiles, validGarageDepth.draws, true);
    }
    if (
      validGarageMotion &&
      !(activeGarageProof === validGarageMotion
        ? garageDepthReady()
        : retainsStreetSolidDepth(
            validGarageMotion.draws,
            preview?.submittedSolidOccluders() ?? [],
          ))
    ) {
      this.garageMotionProof = undefined;
      redraw?.();
    }
    if (
      solidStream &&
      this.solidStreamPlan === solidStream &&
      !(solidStream.draws === pendingSolidProof?.draws
        ? cameraDepthReady()
        : retainsStreetSolidDepth(solidStream.draws, preview?.submittedSolidOccluders() ?? []))
    )
      this.invalidateStreamingDepth();
    if (
      validStockOcclusion &&
      priorOcclusion.solidProof &&
      this.opaqueOcclusion === priorOcclusion &&
      !cameraDepthReady()
    ) {
      this.opaqueOcclusion = undefined;
      redraw?.();
    }
    preview?.captureFocusCutouts();
    const sampleOcclusion =
      !moving &&
      (!validOcclusion || ((needsSpanProof || needsStreamingProof) && !settling && !uploads));
    if (preview && (sampleOcclusion || cutoutDraws?.size) && redraw) {
      const solidFrame = this.solidOcclusionFrame;
      const leaseRenderer = preview;
      preview.sampleOpaqueOcclusion((tiles, draws) => {
        if (this.reflectionMaterials !== occlusionMaterials) return;
        if (
          cutoutDraws &&
          this.visibilityPlan === visibility &&
          sameStreetOcclusionView(camera, this.focusView) &&
          this.webgpuPreview === leaseRenderer
        ) {
          const hits = this.matchFocusCutouts(camera, visible, cutoutDraws, tiles, occluded);
          const previous =
            this.focusCutoutProof?.plan === visibility ? this.focusCutoutProof.hits : [];
          this.focusCutoutProof = {
            plan: visibility,
            camera,
            materials: occlusionMaterials,
            stable: !moving && !settling && !uploads && !this.loading,
            hits,
          };
          if (
            hits.some((hit, index) => hit?.span !== previous[index]?.span) ||
            previous.some((hit, index) => hit?.span !== hits[index]?.span)
          ) {
            this.textureSelectionDirty = true;
            redraw();
          }
        }
        if (!sampleOcclusion) return;
        if (tiles.solid || rendererReview.solidDepthStreaming || garageShell) {
          const current = this.solidOcclusionFrame;
          if (
            !current ||
            !solidFrame ||
            current.width !== tiles.width ||
            current.height !== tiles.height ||
            !sameStreetOcclusionView(solidFrame.camera, current.camera)
          )
            return;
        }
        if (garageShell) {
          // Unrelated textures and geometry invalidate the visibility plan
          // without changing which opaque surfaces protect the garage.
          const occludes = streetGarageOccluder(camera, tiles);
          if (
            this.garageDepthProof ||
            !draws?.length ||
            !occludes ||
            !garageShell.every((mesh) => this.chunks.get(mesh.id)?.mesh === mesh) ||
            !leaseRenderer.retainsGarageShell(garageShell, draws) ||
            !retainsStreetSolidDepth(draws, leaseRenderer.submittedSolidOccluders())
          )
            return;
          const confirmedSolid = streetConfirmedSolidDepth(tiles);
          this.garageDepthProof = {
            camera,
            width: tiles.width,
            height: tiles.height,
            tiles,
            draws,
            covered: isGarageViewCovered(tiles),
            occludes,
            spanOccludes: confirmedSolid
              ? streetOpaqueOccluder(camera, { ...tiles, solid: confirmedSolid }, true)
              : undefined,
            hiddenByChunk: new WeakMap(),
            hiddenBySpan: new WeakMap(),
          };
          if (rendererReview.garageMotionOcclusion && !this.garageMotionProof) {
            const proxy = garageShell.find((mesh) => mesh.id === streetGarageDepthOwners[1]);
            const motion = proxy && prepareGarageMotionOcclusion(proxy, draws, camera);
            this.garageMotionProof = motion && { ...motion, hiddenByChunk: new WeakMap() };
          }
          if (rendererReview.garageStreaming && !this.garageDeparture.departed) {
            if (rendererReview.garageStreamingHandoff) this.garageDeparture.noteProof();
            this.reportOccludingDepth(camera, tiles, draws, true);
          }
          this.textureSelectionDirty = true;
          redraw();
          return;
        }
        if (this.visibilityPlan !== visibility) return;
        const lease =
          tiles.solid &&
          draws?.length &&
          retainsStreetSolidDepth(draws, leaseRenderer.submittedSolidOccluders())
            ? draws
            : undefined;
        const solid = lease ? streetConfirmedSolidDepth(tiles) : undefined;
        const streamSolid =
          rendererReview.solidDepthStreaming &&
          (!rendererReview.occlusionStreamPriority || this.streamShadowAxes !== undefined)
            ? solid
            : undefined;
        this.reportOccludingDepth(
          camera,
          { ...tiles, solid: streamSolid },
          streamSolid ? lease : undefined,
        );
        if (validStockOcclusion && needsStreamingProof && !needsSpanProof) {
          // A streaming-only readback should not replace an existing camera
          // proof, including when the solid sampler was temporarily busy.
          if (!streamSolid && this.streamShadowAxes !== undefined) redraw();
          return;
        }
        const solidProof =
          cameraSolidOcclusion && solid && lease
            ? {
                draws: lease,
                owners: new Set(lease.map(({ owner }) => owner)),
                occludes: streetOpaqueOccluder(camera, { ...tiles, solid }, true),
              }
            : undefined;
        const solidOwners = solidProof?.owners;
        const hidden = new Set<Chunk>();
        const occludes = rendererReview.solidDepthOcclusion
          ? streetConfirmedObjectOccluder(camera, tiles, solid)
          : streetOpaqueOccluder(camera, { ...tiles, solid: undefined });
        const lodParticipants = rendererReview.solidDepthOcclusion
          ? streetOcclusionLodParticipants(visibility)
          : undefined;
        for (const chunk of visibility.visible) {
          const { kind } = chunk.mesh;
          if (
            (kind === "structure" || kind === "prop" || kind === "foliage" || kind === "skyline") &&
            (!rendererReview.solidDepthOcclusion || streetHasStaticOcclusionBounds(chunk.mesh)) &&
            !lodParticipants?.has(chunk) &&
            !solidOwners?.has(chunk.mesh.id) &&
            occludes?.(chunk.bounds)
          )
            hidden.add(chunk);
        }
        if (hidden.size < streetWebgpuOcclusion.minimumHiddenChunks) {
          if (settling || uploads) return;
          hidden.clear();
        }
        const hiddenSpans =
          rendererReview.spanDepthOcclusion &&
          needsSpanProof &&
          !settling &&
          !uploads &&
          !this.loading
            ? new Map<Chunk, Uint8Array>()
            : undefined;
        if (hiddenSpans && solidProof) {
          for (const chunk of visibility.visible) {
            if (hidden.has(chunk) || solidOwners?.has(chunk.mesh.id)) continue;
            const mask = hiddenOpaqueSpans(chunk, solidProof.occludes);
            if (mask) hiddenSpans.set(chunk, mask);
          }
        }
        // An empty result can cache the camera without tracking every support
        // draw again. Streaming has its own proof and validates it separately.
        const retainSolidProof =
          solidProof &&
          (hidden.size ||
            hiddenSpans?.size ||
            (rendererReview.solidDepthOcclusion &&
              water.some(({ mesh }) => {
                const chunk = this.chunks.get(mesh.id);
                return chunk?.mesh === mesh && solidProof.occludes(chunk.bounds);
              })));
        this.opaqueOcclusion = {
          plan: visibility,
          camera,
          materials: occlusionMaterials,
          width: tiles.width,
          height: tiles.height,
          hidden,
          hiddenSpans,
          solidProof: retainSolidProof ? solidProof : undefined,
        };
        if (hidden.size || hiddenSpans?.size || this.textureView?.cameraOcclusion) {
          redraw();
        }
      }, !sampleOcclusion);
    }
    if (drawLegacyOpaque) drawSky?.();
    preview?.drawSky();
    drawOverlays(overlays, true, true);
    preview?.drawFoliageEdges();
    const ocean = aboveOcean && water.some((entry) => entry.ocean);
    const aerialBackdrop = ocean && !animateWater && this.flightTerrain;
    const waveWind = lighting?.oceanBeaufort;
    const nativeOcean = aerialBackdrop && waveWind !== undefined && this.oceanWaves?.available;
    const oceanPhase = nativeOcean
      ? this.oceanWaves?.update(time, waveWind!, allowWaterReplay)
      : undefined;
    const useWaterDepthProof =
      waterDepthProof !== undefined &&
      (this.garageDepthProof === waterDepthProof ||
        this.opaqueOcclusion?.solidProof === waterDepthProof);
    // Only occlusion-proved receivers may be dropped from the camera water passes.
    const reflectionReceiversHidden =
      useWaterDepthProof && water.length > 0 && water.every((entry) => entry.coveredByOpaqueDepth);
    if (reflectionReceiversHidden) preview?.invalidateWaterReflection();
    const reflectionRequest =
      ocean &&
      animateWater &&
      lighting &&
      !reflectionReceiversHidden &&
      !this.loading &&
      z - seaLevel < reflectionSettings.maximumHeightMeters
        ? {
            plane: seaLevel,
            now: time,
            moving,
            revision: `${this.shadowRevision}:${this.reflectionMaterials}`,
            packets: () => this.waterReflectionPackets(camera, seaLevel, visibility.visible),
          }
        : undefined;
    preview?.drawContactShadows(this.shadowRevision, moving, this.loading, settling || uploads > 0);
    if (preview?.usesFoliageRayShadows && !this.loading)
      preview.drawFoliageRayShadows(this.shadowRevision, moving, () => this.chunks.values());

    if (preview && water.length) {
      const packets = water
        .filter((entry) => !useWaterDepthProof || !entry.coveredByOpaqueDepth)
        .sort((a, b) => Number(a.ocean) - Number(b.ocean))
        .flatMap(({ mesh, first, count, ranges, ocean, clip }) => {
          const packet = { mesh, first, count, ranges, ocean, clip };
          if (
            !rendererReview.waterHeightCoverage ||
            ocean ||
            !mesh.inlandWater?.uv ||
            first !== 0 ||
            count !== mesh.indices.length
          )
            return [packet];
          const parts = mesh.inlandWater.parts.map((part) => {
            const key = waterHeightCoverageKey(part);
            return {
              ...packet,
              first: part.first,
              count: part.count,
              coverage: key ? this.terrainTextures.get(key) : undefined,
            };
          });
          return parts.some((part) => part.coverage) ? parts : [packet];
        });
      preview.drawWater(
        packets,
        Boolean(ocean && (animateWater || aerialBackdrop) && lighting),
        aerialBackdrop,
        oceanPhase,
        reflectionRequest,
      );
    }
    const nativeUploadPending = preview?.present();
    if (this.meshDebugEnabled)
      this.meshDebugFrame = { plan: visibility, occluded: verifiedHidden ?? occluded };
    const nativeColor = Boolean(preview);
    if (preview?.takeShadowRetry()) this.shadowRevision++;
    const nativeReloadDelay = this.requestNativeTextureReloads();
    let depthTexture: WebGLTexture | undefined;
    const readSceneDepth = (rows?: number) => (depthTexture ??= this.sceneDepth?.capture(rows));
    if (!nativeColor && program && lighting && !this.loading)
      this.contactShadows?.paint(
        camera,
        lighting,
        this.shadowRevision,
        moving,
        program,
        readSceneDepth,
      );
    const waterView =
      !nativeColor && (animateWater || nativeOcean) && !moving
        ? [...eye, yaw, pitch, aspect, fov, this.shadowRevision].join(",")
        : "";
    const cacheWater =
      allowWaterReplay &&
      waterView &&
      !this.loading &&
      !settling &&
      !this.pendingBoxes.size &&
      !waterOverlays.some((overlay) => overlay.groundOnly) &&
      this.waterVisibility?.key === waterView &&
      this.waterVisibility.visible;
    const opaqueFrame =
      gl && cacheWater && program
        ? (this.frameSnapshot ??= new StreetFrameSnapshot(gl)).capture(program)
        : undefined;
    if (opaqueFrame) readSceneDepth();
    const drawWaterPass = (replaying = false) => {
      const backdrop = uniform("hasWaterBackdrop");
      const phase =
        replaying && nativeOcean
          ? this.oceanWaves?.update(performance.now(), waveWind!, allowWaterReplay)
          : oceanPhase;
      const hasOceanWaves = Boolean(this.oceanWaves?.bind(phase, uniform));
      legacyGl?.uniform1i(uniform("hasOceanWaves"), Number(hasOceanWaves));
      const reflection = uniform("hasWaterReflection");
      legacyGl?.uniform1f(uniform("waterReflectionPlane"), seaLevel);
      legacyGl?.uniform1i(
        reflection,
        Number(
          Boolean(
            reflectionRequest &&
            lighting &&
            this.waterReflection?.update(
              camera,
              reflectionRequest.revision,
              lighting,
              time,
              moving,
              uniform,
              () => this.paintWaterReflection(reflectionRequest.packets(), uniform),
            ),
          ),
        ),
      );
      let captured = 0;
      // Aerial shallows still need the wet-seabed composite when their water
      // is outside the near animation range.
      if (ocean && (animateWater || aerialBackdrop) && this.lightingMaterials) {
        if (opaqueFrame && this.waterBackdropSupported) {
          legacyGl?.activeTexture(legacyGl.TEXTURE0 + streetWaterBackdropUnit);
          legacyGl?.bindTexture(legacyGl.TEXTURE_2D, opaqueFrame.texture);
          legacyGl?.uniform1i(uniform("waterBackdrop"), streetWaterBackdropUnit);
          legacyGl?.uniform2f(uniform("waterViewport"), opaqueFrame.width, opaqueFrame.height);
          legacyGl?.activeTexture(legacyGl.TEXTURE1);
          captured = opaqueFrame.height;
        } else if (!replaying) captured = this.captureWaterBackdrop(pitch, fov, uniform);
      }
      const depth = captured ? readSceneDepth(captured) : undefined;
      legacyGl?.uniform1i(backdrop, Number(captured > 0 && (!aerialBackdrop || Boolean(depth))));
      legacyGl?.uniform1i(uniform("waterBackdropNeedsBottom"), Number(aerialBackdrop));
      legacyGl?.uniform1i(uniform("hasWaterSceneDepth"), Number(Boolean(depth)));
      if (depth) {
        legacyGl?.activeTexture(legacyGl.TEXTURE5);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, depth);
        legacyGl?.activeTexture(legacyGl.TEXTURE1);
      }
      useDetailNormal();
      const waveTexture = uniform("hasWaveTexture");
      const waveMaterials = this.lightingMaterials ? this.waterMaterials : undefined;
      if (this.lightingMaterials) {
        legacyGl?.activeTexture(legacyGl.TEXTURE11);
        if (!waveMaterials?.bump) this.waveTexture ??= gl ? createStreetWaveTexture(gl) : undefined;
        const bump = waveMaterials?.bump ?? this.waveTexture;
        if (bump) legacyGl?.bindTexture(legacyGl.TEXTURE_2D, bump);
        if (waveMaterials?.foam) {
          legacyGl?.activeTexture(legacyGl.TEXTURE4);
          legacyGl?.bindTexture(legacyGl.TEXTURE_2D, waveMaterials.foam);
        }
        legacyGl?.activeTexture(legacyGl.TEXTURE1);
      }
      legacyGl?.uniform1i(
        waveTexture,
        Number(this.lightingMaterials && Boolean(waveMaterials?.bump || this.waveTexture)),
      );
      legacyGl?.uniform1i(uniform("hasAuthoredWaterBump"), Number(Boolean(waveMaterials?.bump)));
      legacyGl?.uniform1i(uniform("hasWaterFoam"), Number(Boolean(waveMaterials?.foam)));
      const optics = this.lightingMaterials ? this.waterOptics : undefined;
      legacyGl?.uniform1i(
        uniform("hasWaterOptics"),
        Number(Boolean(optics?.scattering && optics?.extinction)),
      );
      if (optics?.scattering && optics.extinction) {
        legacyGl?.uniform4fv(uniform("waterOpticsBounds"), optics.source.bounds);
        legacyGl?.activeTexture(legacyGl.TEXTURE2);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, optics.scattering);
        legacyGl?.activeTexture(legacyGl.TEXTURE3);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, optics.extinction);
        legacyGl?.activeTexture(legacyGl.TEXTURE1);
      }
      const region = optics ? this.waterTileRegion : undefined;
      legacyGl?.uniform1i(
        uniform("hasWaterTileRegion"),
        Number(Boolean(region?.scattering && region?.extinction)),
      );
      if (region?.scattering && region.extinction) {
        legacyGl?.uniform4fv(uniform("waterTileBounds"), region.source.bounds);
        legacyGl?.activeTexture(legacyGl.TEXTURE6);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, region.scattering);
        legacyGl?.activeTexture(legacyGl.TEXTURE7);
        legacyGl?.bindTexture(legacyGl.TEXTURE_2D, region.extinction);
        legacyGl?.activeTexture(legacyGl.TEXTURE1);
      }
      legacyGl?.uniform1i(useMaterial, 0);
      legacyGl?.uniform1i(alphaLayer, 0);
      legacyGl?.uniform1i(uniform("frontOnlyDecal"), 0);
      const drawWater = ({ gpu, first, count, ranges, clip }: (typeof water)[number]) => {
        useInteriorClip(clip);
        legacyGl?.bindVertexArray(gpu.vao);
        legacyGl?.uniform1i(instanced, gpu.instanceMode);
        this.drawTriangles(gpu, first, count, ranges);
      };
      // Resolve the closest surface first so overlapping ocean and authored
      // water do not each tint the same background.
      const depthOnly = uniform("waterDepthOnly");
      legacyGl?.uniform1i(depthOnly, 1);
      legacyGl?.colorMask(false, false, false, false);
      for (const entry of water) drawWater(entry);
      legacyGl?.colorMask(true, true, true, true);
      legacyGl?.uniform1i(depthOnly, 0);
      legacyGl?.depthFunc(legacyGl.EQUAL);
      legacyGl?.depthMask(false);
      if (stencil) {
        legacyGl?.enable(legacyGl.STENCIL_TEST);
        legacyGl?.stencilMask(waterStencil);
        legacyGl?.stencilFunc(legacyGl.EQUAL, 0, waterStencil);
        legacyGl?.stencilOp(legacyGl.KEEP, legacyGl.KEEP, legacyGl.INVERT);
      }
      legacyGl?.enable(legacyGl.BLEND);
      legacyGl?.blendFunc(legacyGl.SRC_ALPHA, legacyGl.ONE_MINUS_SRC_ALPHA);
      const checking = this.beginWaterVisibility(waterView);
      for (const entry of water) if (!entry.ocean) drawWater(entry);
      for (const entry of water) if (entry.ocean) drawWater(entry);
      useInteriorClip();
      if (legacyGl && checking) legacyGl.endQuery(legacyGl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      legacyGl?.disable(legacyGl.BLEND);
      if (stencil) legacyGl?.disable(legacyGl.STENCIL_TEST);
      legacyGl?.depthMask(true);
      legacyGl?.depthFunc(legacyGl.LESS);
      legacyGl?.uniform1i(backdrop, 0);
      legacyGl?.uniform1i(reflection, 0);
      legacyGl?.uniform1i(uniform("hasOceanWaves"), 0);
    };
    if (fadeEnd) legacyGl?.uniform3f(vegetationRange, 0, 0, 0);
    if (cropFadeEnd) legacyGl?.uniform2f(cropChildRange, 0, 0);
    if (nativeColor) {
      if (this.waterQuery) legacyGl?.deleteQuery(this.waterQuery.query);
      this.waterQuery = undefined;
      this.waterVisibility = undefined;
    } else {
      if (water.length) drawWaterPass();
      drawOverlays(waterOverlays);
    }
    if (opaqueFrame && depthTexture) {
      this.waterFrame = {
        depth: depthTexture,
        draw: () => {
          drawWaterPass(true);
          drawOverlays(waterOverlays, false);
          return this.waterVisibility?.key !== waterView || this.waterVisibility.visible;
        },
      };
    }
    if (!nativeColor) this.paintPending(inView, eye, uniform);
    this.trimMeshCache(visibleCount, visibleBytes);
    // A water chunk can intersect the camera bounds while a building covers
    // every water pixel. Skip the idle animation cost until the view changes.
    const animated = Boolean(
      (animateWater || (nativeOcean && this.oceanWaves?.available)) &&
      (nativeColor
        ? preview?.hasNativeWaterFrame
        : !(waterView && this.waterVisibility?.key === waterView && !this.waterVisibility.visible)),
    );
    const planDelay = this.textureSelectionDirty
      ? Math.max(1, planInterval - (time - (this.textureView?.time ?? time)))
      : Infinity;
    const nextTextureDelay = Math.min(
      nativeUploadPending ? 1 : Infinity,
      planDelay,
      nativeReloadDelay ?? Infinity,
    );
    const textureDelay = Number.isFinite(nextTextureDelay) ? nextTextureDelay : undefined;
    this.collectingLegacyTerrainDraws = false;
    return {
      draws,
      textured,
      groundDraws,
      detailDraws,
      navigationDraws,
      roadDraws,
      roadDecals,
      terrainDraws,
      vegetationDraws,
      settling: settling || Boolean(preview?.needsDirectionalAmbientFrame),
      textureDelay,
      animateWater: animated,
    };
  }

  private trimMeshCache(visibleCount: number, visibleBytes: number) {
    // Visible meshes already occupy the buffer budget. Give recent offscreen
    // meshes a separate allowance so small turns reuse their buffers.
    const count = visibleCount + streetBudgets.residentMeshes;
    const bytes = visibleBytes + streetBudgets.residentMeshBytes;
    if (this.cache.size <= count && this.meshBytes <= bytes) return;
    const offscreen = [...this.cache]
      .filter(([, gpu]) => gpu.frame !== this.frame)
      .sort(([, a], [, b]) => a.frame - b.frame);
    for (const [chunk, gpu] of offscreen) {
      this.release(gpu);
      this.cache.delete(chunk);
      if (this.cache.size <= count && this.meshBytes <= bytes) break;
    }
  }

  private paintPending(
    inView: ReturnType<typeof streetFrustum>,
    eye: StreetStreamView["eye"],
    uniform: (name: string) => WebGLUniformLocation | null,
  ) {
    const bounds = [...this.pendingBoxes.values()]
      .map(({ bounds }) => bounds)
      .filter((box) => inView(box))
      .sort((a, b) => streetDistance(a, eye) - streetDistance(b, eye))
      .slice(0, 16);
    if (!bounds.length) return;
    const { gl } = this,
      vertices: number[] = [];
    if (!gl) return;
    for (const box of bounds)
      for (let axis = 0; axis < 3; axis++)
        for (let corner = 0; corner < 8; corner++) {
          if (corner & (1 << axis)) continue;
          for (const c of [corner, corner | (1 << axis)])
            vertices.push(box[c & 1 ? 3 : 0], box[c & 2 ? 4 : 1], box[c & 4 ? 5 : 2], 72);
        }
    if (!this.boxBuffers) {
      const vao = gl.createVertexArray(),
        buffer = gl.createBuffer();
      this.boxBuffers = { vao, vertices: buffer };
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    }
    gl.bindVertexArray(this.boxBuffers.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.boxBuffers.vertices);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STREAM_DRAW);
    gl.uniform1i(uniform("instanced"), 0);
    gl.uniform1i(uniform("alphaLayer"), 0);
    gl.uniform1i(uniform("frontOnlyDecal"), 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.drawArrays(gl.LINES, 0, vertices.length / 4);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  private faces(chunk: Chunk): CollisionIndex {
    const cached = this.collision.get(chunk);
    if (cached) return cached;
    const collision = chunk.mesh.collision;
    const indices = collision?.indices ?? chunk.mesh.indices,
      buckets = new Map<string, Face[]>(),
      wide: Face[] = [];
    const side = chunk.mesh.interior && chunk.mesh.kind === "collision" ? 1 : collisionSide;
    const spans = collision ? [] : (chunk.mesh.appearance?.spans ?? []);
    let spanIndex = 0;
    for (let i = 0; i < indices.length; i += 3) {
      while (spanIndex < spans.length && i >= spans[spanIndex].first + spans[spanIndex].count)
        spanIndex++;
      const span = spans[spanIndex];
      if (span?.water || (span?.overlay && !span.groundBlend)) continue;
      const a = indices[i],
        b = indices[i + 1],
        c = indices[i + 2];
      const av = this.vertex(chunk, a),
        bv = this.vertex(chunk, b),
        cv = this.vertex(chunk, c);
      const bounds = [
        Math.min(av[0], bv[0], cv[0]),
        Math.min(av[1], bv[1], cv[1]),
        Math.min(av[2], bv[2], cv[2]),
        Math.max(av[0], bv[0], cv[0]),
        Math.max(av[1], bv[1], cv[1]),
        Math.max(av[2], bv[2], cv[2]),
      ] as Bounds;
      const face = { a, b, c, bounds, groundBlend: span?.groundBlend };
      const [left, top, , right, bottom] = bounds.map((value) => Math.floor(value / side));
      if ((right - left + 1) * (bottom - top + 1) > 64) {
        wide.push(face);
        continue;
      }
      for (let y = top; y <= bottom; y++)
        for (let x = left; x <= right; x++) {
          const key = `${x},${y}`,
            bucket = buckets.get(key);
          if (bucket) bucket.push(face);
          else buckets.set(key, [face]);
        }
    }
    if (this.collision.size === 24) this.collision.delete(this.collision.keys().next().value!);
    const index = { buckets, wide, side };
    this.collision.set(chunk, index);
    return index;
  }

  private *collisionFaces(chunk: Chunk, minX: number, minY: number, maxX = minX, maxY = minY) {
    const { buckets, wide, side } = this.faces(chunk);
    const left = Math.floor(minX / side),
      right = Math.floor(maxX / side);
    const top = Math.floor(minY / side),
      bottom = Math.floor(maxY / side);
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) yield* buckets.get(`${x},${y}`) ?? [];
    yield* wide;
  }

  floor(x: number, y: number, previous?: number, karstOnly = false) {
    return this.findFloor(x, y, previous, karstOnly, false);
  }

  floorBelow(x: number, y: number, height: number) {
    return this.findFloor(x, y, height, false, true);
  }

  stepFloor(fromX: number, fromY: number, x: number, y: number, height: number) {
    const floor = this.floor(x, y, height);
    if (floor !== null || this.karstWalk) return floor;
    const distance = Math.hypot(x - fromX, y - fromY);
    if (!distance) return null;
    const dx = (x - fromX) / distance,
      dy = (y - fromY) / distance;
    const edge = (direction: number) => {
      for (let probe = 1; probe <= 6; probe++) {
        const offset = direction * probe * 0.1;
        const surface = this.floor(x + dx * offset, y + dy * offset, height);
        if (surface !== null) return { probe, surface };
      }
    };
    // The player's footprint can straddle two same-level surfaces at a seam.
    const behind = edge(-1),
      ahead = edge(1);
    if (
      !behind ||
      !ahead ||
      behind.probe + ahead.probe > 7 ||
      Math.abs(ahead.surface - behind.surface) > 0.15 ||
      Math.abs(ahead.surface - height) > 0.18 ||
      Math.abs(behind.surface - height) > 0.18
    )
      return null;
    return (
      (behind.surface * ahead.probe + ahead.surface * behind.probe) / (behind.probe + ahead.probe)
    );
  }

  private findFloor(
    x: number,
    y: number,
    previous: number | undefined,
    karstOnly: boolean,
    descending: boolean,
  ) {
    const ceiling = previous === undefined ? Infinity : previous + (descending ? 0 : 0.64);
    let best = -Infinity,
      original = -Infinity,
      road = -Infinity,
      coarse = -Infinity,
      blend = -Infinity;
    for (const chunk of this.chunks.values()) {
      const { mesh } = chunk;
      if (mesh.visualOnly) continue;
      const native = mesh.kind === "collision";
      const roadMesh = mesh.kind === "road";
      const lowerDetail = this.superseded(mesh);
      let highest = native ? original : roadMesh ? road : lowerDetail ? coarse : best;
      const karstFloor =
        this.karstWalk &&
        !mesh.collision &&
        mesh.normals &&
        mesh.id.startsWith("lo_slv_01_karst_tunnel_");
      if (karstOnly && !karstFloor && !native) continue;
      if (mesh.kind !== "terrain" && mesh.kind !== "road" && !mesh.collision && !karstFloor)
        continue;
      if (lowerDetail && this.karstWalk) continue;
      const [x0, y0, z0, x1, y1] = chunk.bounds;
      if (x < x0 || x > x1 || y < y0 || y > y1 || z0 > ceiling) continue;
      for (const face of this.collisionFaces(chunk, x, y)) {
        if (
          karstFloor &&
          Math.min(
            mesh.normals![face.a * 3 + 2],
            mesh.normals![face.b * 3 + 2],
            mesh.normals![face.c * 3 + 2],
          ) <
            0.6 * 32767
        )
          continue;
        const [x0, y0, z0, x1, y1, z1] = face.bounds;
        if (
          (face.groundBlend && this.karstWalk) ||
          x < x0 ||
          x > x1 ||
          y < y0 ||
          y > y1 ||
          z0 > ceiling ||
          z1 <= (face.groundBlend ? blend : highest)
        )
          continue;
        const height = this.faceHeight(chunk, face, x, y, true);
        if (height === null || height > ceiling) continue;
        if (face.groundBlend) blend = Math.max(blend, height);
        else highest = Math.max(highest, height);
      }
      if (native) original = highest;
      else if (roadMesh) road = highest;
      else if (lowerDetail) coarse = highest;
      else best = highest;
    }
    const underlay = Number.isFinite(coarse) ? coarse : Number.isFinite(blend) ? blend : null;
    if (descending) {
      const landing = Math.max(original, road, best);
      return Number.isFinite(landing) ? landing : underlay;
    }
    if (Number.isFinite(original) && (previous === undefined || original >= previous - 0.8)) {
      // A lower collision surface can be exposed through a gap at a deck edge.
      // Keep the nearby authored deck when it continues the current road level.
      if (
        !this.karstWalk &&
        previous !== undefined &&
        road - original > 0.15 &&
        Math.abs(road - previous) < Math.abs(original - previous)
      )
        return road;
      return original;
    }
    const fallback = Math.max(best, road);
    return Number.isFinite(fallback) ? fallback : underlay;
  }

  private faceHeight(chunk: Chunk, face: Face, x: number, y: number, walkable = false) {
    const [ax, ay, az] = this.vertex(chunk, face.a),
      [bx, by, bz] = this.vertex(chunk, face.b),
      [cx, cy, cz] = this.vertex(chunk, face.c);
    const ux = bx - ax,
      uy = by - ay,
      vx = cx - ax,
      vy = cy - ay,
      det = ux * vy - uy * vx;
    if (Math.abs(det) < 1e-6) return null;
    const u = ((x - ax) * vy - (y - ay) * vx) / det,
      v = (ux * (y - ay) - uy * (x - ax)) / det;
    if (u < -0.001 || v < -0.001 || u + v > 1.001) return null;
    const dz1 = bz - az,
      dz2 = cz - az;
    if (
      walkable &&
      Math.hypot(dz1 * vy - dz2 * uy, ux * dz2 - vx * dz1) > Math.abs(det) * maximumWalkSlope
    )
      return null;
    return az + u * dz1 + v * dz2;
  }

  ceiling(x: number, y: number, from: number, to: number) {
    let lowest = Infinity;
    for (const chunk of this.chunks.values()) {
      const {
        mesh,
        bounds: [x0, y0, z0, x1, y1, z1],
      } = chunk;
      if (mesh.visualOnly) continue;
      if (
        !mesh.collision &&
        mesh.kind !== "structure" &&
        mesh.kind !== "road" &&
        mesh.kind !== "terrain"
      )
        continue;
      if (x < x0 || x > x1 || y < y0 || y > y1 || z0 > to || z1 < from || this.superseded(mesh))
        continue;
      for (const face of this.collisionFaces(chunk, x, y)) {
        if (face.groundBlend) continue;
        const [fx0, fy0, fz0, fx1, fy1, fz1] = face.bounds;
        if (x < fx0 || x > fx1 || y < fy0 || y > fy1 || fz0 > to || fz1 < from || fz0 >= lowest)
          continue;
        const height = this.faceHeight(chunk, face, x, y);
        if (height !== null && height >= from && height <= to && height < lowest) lowest = height;
      }
    }
    return Number.isFinite(lowest) ? lowest : null;
  }

  spawn(minimumHeight = -Infinity) {
    const directions = Array.from({ length: 8 }, (_, i) => (Math.PI / 4) * i);
    let fallback: { x: number; y: number; z: number; yaw: number } | null = null;
    for (const radius of [0, 6, 16, 30]) {
      for (const heading of radius ? directions : [0]) {
        const x = Math.cos(heading) * radius,
          y = Math.sin(heading) * radius;
        const z = this.floor(x, y);
        if (z === null || z < minimumHeight) continue;
        for (const yaw of directions) {
          const dx = Math.cos(yaw),
            dy = Math.sin(yaw);
          const next = this.floor(x + dx * 2, y + dy * 2, z);
          if (
            next === null ||
            Math.abs(next - z) > 0.8 ||
            this.blocked(x, y, x + dx * 2, y + dy * 2, z)
          )
            continue;
          fallback ??= { x, y, z, yaw };
          const far = this.floor(x + dx * 8, y + dy * 8);
          if (
            far !== null &&
            Math.abs(far - z) < 3 &&
            !this.blocked(x, y, x + dx * 14, y + dy * 14, z)
          )
            return { x, y, z, yaw };
        }
      }
    }
    return fallback;
  }

  blocked(x: number, y: number, nx: number, ny: number, z: number) {
    const dx = nx - x,
      dy = ny - y;
    const authored =
      this.karstWalk &&
      [...this.chunks.values()].some(
        ({ mesh, bounds: [x0, y0, z0, x1, y1, z1] }) =>
          mesh.kind === "collision" &&
          Math.min(x, nx) >= x0 &&
          Math.max(x, nx) <= x1 &&
          Math.min(y, ny) >= y0 &&
          Math.max(y, ny) <= y1 &&
          z + 0.64 >= z0 &&
          z - 0.8 <= z1,
      );
    for (const chunk of this.chunks.values()) {
      if (chunk.mesh.kind !== "structure" && chunk.mesh.kind !== "collision") continue;
      if (authored && chunk.mesh.id.startsWith("lo_slv_01_karst_tunnel_")) continue;
      const [x0, y0, z0, x1, y1, z1] = chunk.bounds;
      if (
        Math.max(x, nx) < x0 ||
        Math.min(x, nx) > x1 ||
        Math.max(y, ny) < y0 ||
        Math.min(y, ny) > y1 ||
        z + 1.4 < z0 ||
        z + 0.35 > z1
      )
        continue;
      for (const face of this.collisionFaces(
        chunk,
        Math.min(x, nx),
        Math.min(y, ny),
        Math.max(x, nx),
        Math.max(y, ny),
      )) {
        const [x0, y0, z0, x1, y1, z1] = face.bounds;
        if (
          Math.max(x, nx) < x0 ||
          Math.min(x, nx) > x1 ||
          Math.max(y, ny) < y0 ||
          Math.min(y, ny) > y1 ||
          z + 1.4 < z0 ||
          z + 0.35 > z1
        )
          continue;
        const [ax, ay, az] = this.vertex(chunk, face.a),
          [bx, by, bz] = this.vertex(chunk, face.b),
          [cx, cy, cz] = this.vertex(chunk, face.c);
        const edges = [
          [bx - ax, by - ay, bz - az],
          [cx - ax, cy - ay, cz - az],
        ];
        const [u, v] = edges;
        const cross = [dy * v[2], -dx * v[2], dx * v[1] - dy * v[0]];
        const det = u[0] * cross[0] + u[1] * cross[1] + u[2] * cross[2];
        if (Math.abs(det) < 1e-7) continue;
        const s = x - ax,
          t = y - ay;
        for (const base of [0.45, 1.35]) {
          const w = z + base - az;
          const a = (s * cross[0] + t * cross[1] + w * cross[2]) / det;
          if (a < 0 || a > 1) continue;
          const q = [t * u[2] - w * u[1], w * u[0] - s * u[2], s * u[1] - t * u[0]];
          const b = (dx * q[0] + dy * q[1]) / det;
          const at = (v[0] * q[0] + v[1] * q[1] + v[2] * q[2]) / det;
          if (b >= 0 && a + b <= 1 && at >= 0 && at <= 1) return true;
        }
      }
    }
    return false;
  }

  private release(gpu: Resident) {
    this.meshBytes -= gpu.bytes;
    if (gpu.shadowMaterials) {
      this.shadowRevision++;
      for (const id of gpu.shadowMaterials) {
        const count = this.shadowMaterials?.get(id) ?? 0;
        if (count > 1) this.shadowMaterials?.set(id, count - 1);
        else this.shadowMaterials?.delete(id);
      }
    }
    this.webgpuPreview?.deleteGeometry(gpu.mesh);
    this.gl?.deleteVertexArray(gpu.vao);
    if (!gpu.shared || !--gpu.shared.references) {
      this.gl?.deleteBuffer(gpu.vertices);
      this.gl?.deleteBuffer(gpu.indices);
      if (gpu.uv) this.gl?.deleteBuffer(gpu.uv);
      if (gpu.normals) this.gl?.deleteBuffer(gpu.normals);
      if (gpu.shared) {
        this.sharedGeometry.delete(gpu.shared.key);
        this.meshBytes -= gpu.shared.bytes;
      }
    }
    if (gpu.terrainColors) this.gl?.deleteBuffer(gpu.terrainColors);
    if (gpu.terrainTintUV) this.gl?.deleteBuffer(gpu.terrainTintUV);
    if (gpu.terrainTangents) this.gl?.deleteBuffer(gpu.terrainTangents);
    if (gpu.terrainSecondaryTangents) this.gl?.deleteBuffer(gpu.terrainSecondaryTangents);
    if (gpu.roadUV) this.gl?.deleteBuffer(gpu.roadUV);
    if (gpu.roadWeights) this.gl?.deleteBuffer(gpu.roadWeights);
    if (gpu.decalFactors) this.gl?.deleteBuffer(gpu.decalFactors);
    if (gpu.poses) this.gl?.deleteBuffer(gpu.poses);
    if (gpu.propInstances) this.gl?.deleteBuffer(gpu.propInstances);
    for (const texture of gpu.propPalettes?.values() ?? []) this.gl?.deleteTexture(texture);
  }

  dispose() {
    for (const end of this.terrainPageSubmissionWaits?.values() ?? []) end();
    this.terrainPageSubmissionWaits?.clear();
    if (this.lastTerrainPageOrder?.length) this.reportTerrainPageOrder?.([]);
    this.garageReceiverWorker?.terminate();
    this.webgpuPreview?.setGeometryEvictionListener(undefined);
    this.terrainLipShadows.stop();
    if (this.wrappingTerrainMask) this.gl?.deleteSampler(this.wrappingTerrainMask);
    this.occlusionReview?.dispose();
    if (this.boxBuffers) {
      this.gl?.deleteVertexArray(this.boxBuffers.vao);
      this.gl?.deleteBuffer(this.boxBuffers.vertices);
    }
    if (this.waterBackdrop) this.gl?.deleteTexture(this.waterBackdrop.texture);
    if (this.waveTexture) this.gl?.deleteTexture(this.waveTexture);
    this.deleteWaterOptics(this.waterOptics);
    this.deleteWaterOptics(this.waterTileRegion);
    if (this.waterMaterials?.bump) this.gl?.deleteTexture(this.waterMaterials.bump);
    if (this.waterMaterials?.foam) this.gl?.deleteTexture(this.waterMaterials.foam);
    if (this.waterQuery) this.gl?.deleteQuery(this.waterQuery.query);
    this.waterReflection?.dispose();
    this.oceanWaves?.dispose();
    this.sceneDepth?.dispose();
    this.contactShadows?.dispose();
    this.frameSnapshot?.dispose();
    for (const gpu of this.cache.values()) this.release(gpu);
    for (const texture of this.textures.values()) if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.closeTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.canopyTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.groundTextures.values())
      if (texture) this.deleteMaterialTexture(texture);
    for (const texture of this.terrainTextures.values())
      if (texture.webgl) this.gl?.deleteTexture(texture.webgl);
    this.webgpuPreview?.dispose();
  }
}

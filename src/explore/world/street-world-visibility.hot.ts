import { streetPipelineClock, streetRendererTrace } from "../inspection/street-pipeline-trace";
import { streetRigidInstanceLayout, streetTileVisibilityLayout } from "./street-instance-layout";
import { skylineCoverageBits } from "./street-stencil-constants";
import { streetSkylineMasts, streetSkylineSlope } from "../streaming/street-streaming-constants";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import {
  streetWebgpuAerialDetail,
  streetWebgpuInteractiveRanges,
  streetWebgpuSelectionBudget,
  streetWebgpuOverloadRange,
} from "../webgpu/street-webgpu-constants";
import type { StreetInteractiveRange } from "../webgpu/street-webgpu-selection-budget.hot";
import { streetProjection } from "../view/street-destination";
import { streetSelectionView } from "./street-world-preparation.hot";
import { interiorOpenings, StreetInteriorProjection } from "./street-interior-projection.hot";
import type { InstanceTile, StreetChunk } from "../assets/street-mesh";
import {
  aerialSkylineRadius,
  flightTerrainAltitude,
  flightTerrainRadius,
  overviewTerrainRadius,
  streetTerrainTileSize,
} from "./street-grid";
import type { Bounds } from "../../map/native-spatial";
import {
  matchPlacedCanopyOrdinals,
  palmCanopy,
  sameVegetationAffinesByOrdinal,
  uncoveredVegetationRanges,
} from "../foliage/street-vegetation";
import {
  streetDistance,
  streetFacadeHorizon,
  streetFrustum,
  streetHorizon,
  streetRegionSize,
  streetScreenBounds,
  streetTerrainFrustum,
  type StreetStreamView,
} from "../streaming/street-priority";
import {
  interiorApertureIntersects,
  isInsideAuthoredInterior,
  packInteriorClip,
  trackInteriorCamera,
  visibleInteriorRooms,
  type InteriorCamera,
} from "./street-interior";
import {
  streetLodInRange,
  districtAggregate,
  roadBridgeDrawable,
  sameStreetLodPlacement,
  singleStreetLodReplacement,
  sameStreetPropBatch,
  terrainSectorLod,
} from "./street-lod";
import { indoorFoliageRoom, type IndoorFoliageRoom } from "../foliage/street-indoor-foliage";
import type {
  Chunk,
  PackedTileCell,
  VisibilityPlan,
  VisibilityCell,
  InstanceRange,
} from "./street-world-types";

// A full-screen room still uses indoor lighting. WebGPU shares one
// unrestricted portal binding among those rooms.
const fullRoomClip = new Float32Array(0);

export const compareKeys = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
export const comparePriority = (a: number, b: number) => Math.fround(a) - Math.fround(b);

export function buildAttachedLodFamilies(chunks: Iterable<Chunk>) {
  const attached = new Map<string, Chunk | null>(),
    bridgeIds = new Map<string, Chunk | null>();
  for (const chunk of chunks) {
    const { mesh } = chunk,
      lod = mesh.placementLod;
    if (!lod) continue;
    const key = chunk.visibilityPlacement?.key ?? `${lod.map}:${lod.ordinal}`;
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
      const parentKey = child.visibilityPlacement?.parentKey ?? link.parent.join(":");
      const parent = ids.get(parentKey),
        parentLink = parent?.mesh.placementLod;
      if (!parent || !parentLink?.children || link.level >= parentLink.level) continue;
      if (
        families === bridges &&
        child.mesh.kind === "road" &&
        attached.get(child.visibilityPlacement?.key ?? `${link.map}:${link.ordinal}`) === child &&
        attached.get(parentKey) === parent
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

type StreetVisibilityInputs = {
  detail: StreetWebgpuPreview | undefined;
  interactiveRange?: StreetInteractiveRange;
  terrainBaseReady: (chunk: Chunk) => boolean;
  terrainOverviewReady: (chunk: Chunk) => boolean;
  origin: readonly [number, number, number];
  flightTerrain: boolean;
  pass: number;
  cells: Map<string, VisibilityCell> | undefined;
  packedTileCells: ReadonlyMap<string, PackedTileCell>;
  cullCanopies?: boolean;
  fallbackCount: number;
  allChunks: Iterable<Chunk>;
  navigation: ReadonlyMap<string, Chunk>;
  candidates: () => Iterable<Chunk>;
  superseded: (mesh: StreetChunk) => boolean;
  priorInteriorCamera: ReadonlyMap<string, InteriorCamera>;
  canopyTransformMatches: WeakMap<Chunk, WeakMap<Chunk, boolean>>;
  attachedFamilies: () => ReturnType<typeof buildAttachedLodFamilies>;
};

type CanopyView = {
  frustum: ReturnType<typeof streetFrustum>;
  regular?: ReturnType<typeof streetFrustum>;
  x: number;
  y: number;
};

function hasUncoveredPose(
  chunk: Chunk,
  first: number,
  count: number,
  covered: ReadonlySet<number>,
) {
  const ordinals = chunk.mesh.instances!.ordinals!;
  for (let i = first; i < first + count; i++) if (!covered.has(ordinals[i])) return true;
  return false;
}

// Texture planning and streaming only need to know whether a batch contributes.
// Try the previous visible tile first. Its visibility is always tested anew.
// Radius is horizontal and inclusive. Most tiles in a moving tree group
// are out of range, so reject them before testing the frustum planes.
function withinTileRadius(
  bounds: ArrayLike<number>,
  offset: number,
  x: number,
  y: number,
  radius: number,
) {
  const dx = Math.max(bounds[offset] - x, 0, x - bounds[offset + 3]);
  const dy = Math.max(bounds[offset + 1] - y, 0, y - bounds[offset + 4]);
  return dx * dx + dy * dy <= radius * radius;
}

function hasVisibleTile(
  chunk: Chunk,
  view: CanopyView,
  horizon: number,
  radius: number,
  covered?: ReadonlySet<number>,
) {
  const card = chunk.packedCanopy ?? chunk.parentCanopy!;
  const data = chunk.visibilityTiles!;
  const { stride } = streetTileVisibilityLayout;
  const { x, y } = view;
  const frustum = chunk.parentCanopy ? view.regular! : view.frustum;
  let at = card.witness;
  for (let i = 0; i < data.length; i += stride) {
    if (withinTileRadius(data, at, x, y, radius) && frustum.visibleTile(data, horizon, at)) {
      const { first, count } = streetTileVisibilityLayout;
      if (!covered || hasUncoveredPose(chunk, data[at + first], data[at + count], covered)) {
        card.witness = at;
        return true;
      }
    }
    at += stride;
    if (at === data.length) at = 0;
  }
  return false;
}

export class StreetCanopyTiles {
  private selected?: InstanceRange[];
  readonly data: Float64Array;
  readonly instances: number;
  readonly parent: boolean;
  readonly poseByOrdinal?: Uint32Array;

  constructor(
    private readonly chunk: Chunk,
    readonly view: CanopyView,
    readonly horizon: number,
    readonly radius: number,
    readonly covered?: ReadonlySet<number>,
  ) {
    this.data = chunk.visibilityTiles!;
    this.instances = (chunk.packedCanopy ?? chunk.parentCanopy!).instances;
    this.parent = Boolean(chunk.parentCanopy);
    this.poseByOrdinal = chunk.parentCanopy?.poseByOrdinal;
  }

  // Readiness can change without a camera change. Never modify a cached
  // visibility plan with the current frame's detailed child coverage.
  excluding(covered: ReadonlySet<number>) {
    if (hasVisibleTile(this.chunk, this.view, this.horizon, this.radius, covered))
      return new StreetCanopyTiles(this.chunk, this.view, this.horizon, this.radius, covered);
  }

  // Only nearby tiles can request a detailed atlas. Apply the same view
  // and child exclusions as ranges() without scanning the rest of the map.
  includesTile({ bounds, first, count }: InstanceTile) {
    const { frustum, regular, x, y } = this.view;
    return (
      withinTileRadius(bounds, 0, x, y, this.radius) &&
      (this.parent ? regular! : frustum)(bounds, this.horizon) &&
      (!this.covered || hasUncoveredPose(this.chunk, first, count, this.covered))
    );
  }

  // A focus sample or exhausted pool may still need the CPU ranges for
  // this exact camera. No GPU readback is necessary.
  ranges() {
    if (this.selected) return this.selected;
    const { x, y } = this.view;
    const ranges = selectTileRanges(
      this.chunk,
      this.parent ? this.view.regular! : this.view.frustum,
      x,
      y,
      this.horizon,
      this.radius,
      false,
    );
    return (this.selected = this.covered
      ? uncoveredVegetationRanges(ranges, this.chunk.mesh.instances!.ordinals!, this.covered)
      : ranges);
  }
}

function selectTileRanges(
  chunk: Chunk,
  view: ReturnType<typeof streetFrustum>,
  x: number,
  y: number,
  horizon: number,
  radius: number | undefined,
  useCells: boolean,
) {
  const full = chunk.fullTileRange;
  if (full) {
    const bounds = full.bounds;
    const farX = Math.max(Math.abs(bounds[0] - x), Math.abs(bounds[3] - x));
    const farY = Math.max(Math.abs(bounds[1] - y), Math.abs(bounds[4] - y));
    // A batch cut by a frustum plane can still be entirely in range.
    if (radius !== undefined && farX * farX + farY * farY <= radius * radius) radius = undefined;
    if (farX <= horizon && farY <= horizon && radius === undefined && view.contains(bounds))
      return full.ranges;
  }
  const ranges: InstanceRange[] = [];
  let prior: InstanceRange | undefined;
  const cutoff = Math.min(horizon, radius ?? Infinity);
  const tileCells = useCells ? chunk.packedTileCells : undefined;
  const data = chunk.visibilityTiles!;
  const { stride, first: tileFirst, count: tileCount } = streetTileVisibilityLayout;
  for (let i = 0, offset = 0; offset < data.length; i++, offset += stride) {
    const cell = tileCells?.[i];
    if (cell && !cell.visible) continue;
    if (!cell || cell.coveredRadius >= cutoff) {
      if (
        (radius !== undefined && !withinTileRadius(data, offset, x, y, radius)) ||
        !view.visibleTile(data, horizon, offset)
      )
        continue;
    }
    const first = data[offset + tileFirst],
      count = data[offset + tileCount];
    if (prior && prior.first + prior.count === first) prior.count += count;
    else {
      prior = { first, count };
      ranges.push(prior);
    }
  }
  return ranges;
}

const rangeLevels = [...streetWebgpuInteractiveRanges, streetWebgpuOverloadRange];
const waterRanges = rangeLevels.map((level) => level.water);
const roadRanges = rangeLevels.map((level) => level.road);
const treeRanges = rangeLevels.map((level) => level.canopy);
const foliageRanges = rangeLevels.map((level) => level.foliage);
const navigationRanges = rangeLevels.map(() => Infinity);

// The mesh and its local bounds are stable for the lifetime of a chunk.
// Compute its distance limits once, even when the frame budget changes.
function interactiveRanges(chunk: Chunk, foliage: boolean) {
  const { visibilityKind: kind, mesh, bounds } = chunk;
  if (kind === "water") return waterRanges;
  if (kind === "navigation") return navigationRanges;
  if (kind === "road") return roadRanges;
  if (mesh.vegetationLod?.fallback || mesh.packedSlodCenter) return treeRanges;
  if (foliage) {
    const maximum = streetWebgpuInteractiveRanges[0].foliage;
    if (
      !mesh.vegetationLod?.parent ||
      !mesh.vegetationFadeStart ||
      mesh.vegetationFadeStart <= maximum
    )
      return foliageRanges;
    // A coarse card has only a small patch of its atlas per view. Delay
    // that handoff for large trees, leaving the emergency limit alone.
    const handoff =
      mesh.modelName && palmCanopy(mesh.modelName)
        ? Math.min(
            maximum * streetWebgpuSelectionBudget.palmHandoffLimitScale,
            mesh.vegetationFadeStart,
          )
        : Math.min(
            maximum * streetWebgpuSelectionBudget.foliageHandoffLimitScale,
            mesh.vegetationFadeStart * streetWebgpuSelectionBudget.foliageHandoffFraction,
          );
    return rangeLevels.map((level) =>
      level === streetWebgpuOverloadRange ? level.foliage : Math.max(level.foliage, handoff),
    );
  }
  const extent = Math.max(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]);
  // A tall facade can still fill the view at the normal object cutoff.
  // Give its lit rooms up to one building height, within the regular cap.
  const height = bounds[5] - bounds[2];
  const facade =
    kind === "structure" &&
    chunk.staticObject &&
    height >= streetRegionSize &&
    mesh.placementLod?.parent &&
    mesh.placementLod.level === 0 &&
    mesh.placementLod.distance === undefined &&
    mesh.appearance?.spans.some((span) => span.room)
      ? Math.min(height, streetWebgpuInteractiveRanges[0].object.far)
      : 0;
  // A tower is several stacked props. The long arm can be inside the
  // moving range while the narrow joints below it are culled. Keep the
  // supports and coarse arm together without extending the detailed arm.
  const mast =
    chunk.rigidProp &&
    mesh.modelName &&
    (streetSkylineMasts.support.test(mesh.modelName) ||
      streetSkylineMasts.coarseArm.test(mesh.modelName));
  return rangeLevels.map((level) => {
    if (mast && level !== streetWebgpuOverloadRange)
      return Math.min(mesh.drawDistance ?? Infinity, level.skyline.far);
    const range = kind === "skyline" ? level.skyline : level.object;
    const regular = Math.min(range.far, Math.max(range.near, extent * range.extents));
    return level === streetWebgpuOverloadRange ? regular : Math.max(regular, facade);
  });
}

export function selectStreetVisibility(
  camera: StreetStreamView,
  inView: ReturnType<typeof streetFrustum>,
  hasStencil: boolean,
  preciseBridgeCoverage: boolean,
  {
    detail,
    interactiveRange,
    terrainBaseReady,
    terrainOverviewReady,
    origin,
    flightTerrain,
    pass,
    cells,
    packedTileCells,
    cullCanopies,
    fallbackCount,
    allChunks,
    navigation,
    candidates,
    superseded,
    priorInteriorCamera,
    canopyTransformMatches,
    attachedFamilies,
  }: StreetVisibilityInputs,
) {
  const {
    eye: [x, y, z],
  } = camera;
  const bands = detail?.distanceQuality;
  const fixedMeshScale = detail?.meshLodScale ?? 1;
  const fixedFoliageScale = detail?.foliageLodScale ?? 1;
  const projection = streetProjection(camera.fov);
  const zoom = interactiveRange
    ? Math.max(1, projection / streetProjection(streetWebgpuSelectionBudget.zoomFov))
    : 1;
  // High quality extends the interactive range using the existing LOD
  // multiplier. Removing the limit entirely can leave the GPU vertex-bound
  // even at minimum resolution. All presets share the emergency limits.
  const emergency = interactiveRange === streetWebgpuOverloadRange;
  const meshZoom = emergency ? zoom : zoom * Math.max(1, fixedMeshScale);
  const foliageZoom = emergency ? zoom : zoom * Math.max(1, fixedFoliageScale);
  const rangeIndex = interactiveRange ? rangeLevels.indexOf(interactiveRange) : -1;
  // A street-level sphere eventually misses the ground altogether in flight.
  // Only expand cheap proxies, and keep the authored range and frustum tests.
  const altitude = z + origin[2];
  const underfoot =
    flightTerrain && interactiveRange
      ? (altitude - streetTerrainTileSize) * interactiveRange.aerialRadiusPerMeter
      : 0;
  // On the way up, the horizon can already be visible well before the
  // eye is a terrain cell above sea level. Grow the cheap skyline and
  // canopy ranges towards the flight query radius without a step at takeoff.
  const roll = camera.roll ?? 0;
  const halfHeight = Math.abs(Math.cos(roll)) + camera.aspect * Math.abs(Math.sin(roll));
  const horizon = Math.max(0, Math.min(1, 1 + (Math.tan(camera.pitch) * projection) / halfHeight));
  // Keep the distant backdrop independent of short changes in selection cost.
  // Cutting the horizon for every LOD at once can remove an entire district.
  // Trees and individual buildings still follow the current detail budget.
  const skylineAhead =
    interactiveRange && !emergency
      ? Math.min(
          streetWebgpuInteractiveRanges[0].skyline.far,
          (horizon * altitude * flightTerrainRadius) / flightTerrainAltitude,
        )
      : 0;
  const ahead = interactiveRange ? Math.min(interactiveRange.skyline.far, skylineAhead) : 0;
  const footprint = Math.max(underfoot, ahead);
  const aerialRadius =
    interactiveRange && footprint > interactiveRange.canopy
      ? Math.min(overviewTerrainRadius, footprint) * zoom
      : 0;
  const backdropRadius = Math.max(aerialRadius, skylineAhead * zoom);
  const canopyRadius = interactiveRange
    ? Math.max(
        interactiveRange.canopy * foliageZoom,
        Math.min(aerialRadius, streetWebgpuAerialDetail.canopyMeters * zoom),
      )
    : Infinity;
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
  // Retained draws can rotate into the margin before the next selection.
  // Apply it to the separate terrain and tree planes as well as the meshes.
  const margin = interactiveRange ? inView.margin : 1;
  const selection = streetSelectionView(camera);
  const terrainInView = streetTerrainFrustum({ ...selection, flightTerrain }, margin);
  const instanceRanges = new Map<Chunk, InstanceRange[]>();
  const packedInView = streetFrustum(selection, margin, camera.farPlane);
  const canopyTiles = cullCanopies ? new Map<Chunk, StreetCanopyTiles>() : undefined;
  const canopyView = { frustum: packedInView, regular: inView, x, y };
  // Only the CPU range builder uses the packed-cell shortcuts.
  if (!canopyTiles)
    for (const cell of packedTileCells.values()) {
      cell.visible = packedInView(cell.bounds, Infinity);
      if (!cell.visible) continue;
      const b = cell.bounds;
      // A completely enclosed cell can bypass per-tile frustum tests
      // when the batch also reaches its farthest corner in the XY plane.
      cell.coveredRadius = packedInView.contains(b)
        ? Math.hypot(
            Math.max(Math.abs(b[0] - x), Math.abs(b[3] - x)),
            Math.max(Math.abs(b[1] - y), Math.abs(b[4] - y)),
          )
        : Infinity;
    }
  const interiorRooms = new Map<string, ReturnType<typeof visibleInteriorRooms>>();
  const interiorCamera = new Map<string, InteriorCamera>();
  let interiorLodRooms:
    | Map<string, { room: number; key: string; exteriorClip?: Float32Array; children: Chunk[] }>
    | undefined;
  const indoorRooms: (IndoorFoliageRoom | undefined)[] = [];
  let clipsByMembership:
    | Map<string, { openings: Parameters<typeof packInteriorClip>[0]; clip?: Float32Array | null }>
    | undefined;
  const interiorClips = new Map<Chunk, Float32Array>();
  let interiorClipEdges: Float32Array[] | undefined;
  let interiorProjection: StreetInteriorProjection | undefined;
  const worldCamera = {
    ...camera,
    eye: [x + origin[0], y + origin[1], z + origin[2]] as const,
  };
  const trace = streetRendererTrace;
  const visibilityStarted = trace && streetPipelineClock();
  const overRoofs = flightTerrain && !emergency && aerialRadius > streetHorizon;
  const maxHorizonScale = Math.max(1, fixedMeshScale, fixedFoliageScale);
  let skipped = 0;
  let cellMembers = 0;
  for (const cell of cells?.values() ?? []) {
    cell.visible = inView(cell.bounds, cell.horizon);
    cell.contained = cell.visible && inView.contains(cell.bounds);
    // A changed LOD horizon bypasses the existing cell test. Use a
    // conservative upper bound for candidate selection only.
    cell.candidate =
      cell.visible || (maxHorizonScale > 1 && inView(cell.bounds, cell.horizon * maxHorizonScale));
    if (!cell.candidate) skipped += cell.drawCandidateCount;
    cellMembers += cell.drawCandidateCount;
  }
  const chunks = skipped ? candidates() : allChunks;
  for (const collection of [chunks, navigation.values()])
    for (const chunk of collection) {
      const { visibilityKind: kind, bounds, interior, mesh } = chunk;
      if (kind === "collision") continue;
      const { rangeScale } = chunk;
      const foliage = rangeScale === "vegetation" || rangeScale === "foliage";
      const scaled = foliage || (rangeScale === "mesh" && fixedMeshScale > 1);
      let distance: number | undefined;
      let foliageRadius: number | undefined;
      let facadeHorizon = streetHorizon;
      // Moving views reject many small objects well inside the streaming
      // horizon. Check their range before evaluating LOD bands and planes.
      // Interiors still need camera tracking even outside the frustum.
      if (interactiveRange && !interior && kind !== "terrain") {
        const limits = (chunk.visibilityRanges ??= interactiveRanges(chunk, foliage));
        const range =
          limits[rangeIndex] * (foliage || mesh.vegetationLod?.fallback ? foliageZoom : meshZoom);
        if (foliage) foliageRadius = range;
        if (kind === "water") {
          // In flight the ocean completes the gaps cut in the overview
          // terrain. Keep it out to the same horizon as that terrain.
          const surface = flightTerrain && (mesh.id.startsWith("ocean:") || mesh.pauseMapWater);
          const radius = surface
            ? interactiveRange === streetWebgpuOverloadRange
              ? interactiveRange.overview * zoom
              : Infinity
            : range;
          if (!withinTileRadius(bounds, 0, x, y, radius)) continue;
        } else {
          distance = streetDistance(bounds, camera.eye);
          if (distance > range * range) {
            if (!aerialRadius) continue;
            let radius: number;
            if (mesh.packedSlodCenter || mesh.vegetationLod?.fallback) radius = canopyRadius;
            else if (kind === "skyline") radius = backdropRadius;
            else if (
              kind === "structure" &&
              mesh.placementLod?.children &&
              Math.max(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]) >=
                streetWebgpuAerialDetail.minimumBuildingExtentMeters
            ) {
              if (overRoofs && chunk.staticObject && mesh.drawDistance === undefined)
                facadeHorizon = streetFacadeHorizon(bounds, mesh.placementLod);
              radius = Math.min(aerialRadius, facadeHorizon);
            } else continue;
            if (!withinTileRadius(bounds, 0, x, y, radius)) continue;
          }
        }
      }
      if (bands && scaled) distance ??= streetDistance(bounds, camera.eye);
      const scale = !scaled
        ? 1
        : bands && distance !== undefined
          ? detail!.modelLodScaleAt(distance, foliage)
          : foliage
            ? fixedFoliageScale
            : fixedMeshScale;
      const ordinary = chunk.horizon * (rangeScale === "vegetation" ? scale : Math.max(1, scale));
      const horizon = facadeHorizon > streetHorizon ? Math.max(ordinary, facadeHorizon) : ordinary;
      const scene = interior?.scene;
      if (scene && !interiorCamera.has(scene.id))
        interiorCamera.set(
          scene.id,
          trackInteriorCamera(scene, worldCamera.eye, priorInteriorCamera.get(scene.id)),
        );
      const cell = horizon === chunk.horizon ? chunk.visibilityCell : undefined;
      if (kind === "terrain") {
        if (!terrainInView(bounds, chunk.mesh.overview)) continue;
      } else if (cell && !cell.visible) continue;
      else if (cell?.contained) {
        if (
          bounds[0] > x + horizon ||
          bounds[3] < x - horizon ||
          bounds[1] > y + horizon ||
          bounds[4] < y - horizon
        )
          continue;
      } else if (!inView(bounds, horizon)) continue;
      if (interactiveRange && !interior && kind === "terrain") {
        // Ground coverage below a high flight must not depend on eye height.
        if (interactiveRange === streetWebgpuOverloadRange) {
          const range = mesh.overview ? interactiveRange.overview : interactiveRange.terrainBase;
          if (
            !withinTileRadius(bounds, 0, x, y, range * zoom) &&
            (mesh.overview || terrainOverviewReady(chunk))
          )
            continue;
        }
        if (mesh.replaces && !mesh.overview) {
          distance ??= streetDistance(bounds, camera.eye);
          if (
            distance > (interactiveRange.terrainDetail * meshZoom) ** 2 &&
            terrainBaseReady(chunk)
          )
            continue;
        }
      }
      let aggregate = false;
      if (kind === "skyline") {
        const [left, bottom, , right, top] = bounds;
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
      if (interior) {
        const { scene, rooms } = interior;
        let selected = interiorRooms.get(scene.id);
        if (!selected) {
          const tracked = interiorCamera.get(scene.id);
          selected = visibleInteriorRooms(scene, worldCamera, tracked?.rooms);
          interiorRooms.set(scene.id, selected);
          if (tracked?.rooms.length && !tracked.rooms.includes(0)) {
            const inside = isInsideAuthoredInterior(scene, worldCamera.eye, tracked.rooms);
            indoorRooms.push(
              inside ? indoorFoliageRoom(scene, selected.get(0) ?? [], origin) : undefined,
            );
            if (inside && scene.lodParent) {
              const exterior = selected.get(0);
              const exteriorClip = exterior && packInteriorClip(exterior);
              if (interactiveRange && exteriorClip)
                (interiorProjection ??= new StreetInteriorProjection()).add(
                  scene,
                  tracked,
                  selected,
                  [0],
                  exteriorClip,
                );
              if (!exterior || exteriorClip)
                (interiorLodRooms ??= new Map()).set(scene.id, {
                  room: tracked.rooms[0],
                  key: scene.lodParent.join(":"),
                  exteriorClip,
                  children: [],
                });
            }
          }
        }
        const key = `${scene.id}:${rooms.join(",")}`;
        let membership = clipsByMembership?.get(key);
        if (!membership) {
          const openings = interiorOpenings(selected, rooms);
          (clipsByMembership ??= new Map()).set(key, (membership = { openings }));
        }
        const { openings } = membership;
        if (!openings.length) continue;
        const screen = streetScreenBounds(chunk.bounds, camera);
        if (screen && !openings.some((opening) => interiorApertureIntersects(opening, screen)))
          continue;
        // Meshes sharing rooms also share one packed clip. Preserve the order
        // of first visible use for the camera's dynamic uniform offsets.
        if (membership.clip === undefined) {
          membership.clip =
            packInteriorClip(openings) ?? (detail && !rooms.includes(0) ? fullRoomClip : null);
          if (membership.clip) {
            (interiorClipEdges ??= []).push(membership.clip);
            if (interactiveRange)
              (interiorProjection ??= new StreetInteriorProjection()).add(
                scene,
                interiorCamera.get(scene.id)!,
                selected,
                rooms,
                membership.clip,
              );
          }
        }
        const clip = membership.clip;
        if (clip) interiorClips.set(chunk, clip);
      }
      const { rigidProp } = chunk;
      let radius = chunk.tiles
        ? mesh.vegetation === undefined
          ? mesh.drawDistance
          : mesh.vegetation * scale
        : undefined;
      if (interactiveRange && !interior && radius !== undefined) {
        if (mesh.packedSlodCenter || mesh.vegetationLod?.fallback)
          radius = Math.min(radius, canopyRadius);
        else if (foliageRadius !== undefined) radius = Math.min(radius, foliageRadius);
      }
      if (
        canopyTiles &&
        (chunk.packedCanopy || chunk.parentCanopy) &&
        !mesh.placementLod &&
        radius !== undefined
      ) {
        if (!hasVisibleTile(chunk, canopyView, horizon, radius)) continue;
        canopyTiles.set(chunk, new StreetCanopyTiles(chunk, canopyView, horizon, radius));
      } else if (
        chunk.tiles &&
        (!rigidProp || (!cell?.contained && !inView.contains(chunk.bounds)))
      ) {
        const tileInView = mesh.packedSlodCenter ? packedInView : inView;
        // Rigid props only use tile bounds to discard offscreen instances.
        const ranges = selectTileRanges(
          chunk,
          tileInView,
          x,
          y,
          rigidProp ? Infinity : horizon,
          rigidProp ? undefined : radius,
          !canopyTiles,
        );
        if (!ranges.length && !rigidProp) continue;
        instanceRanges.set(chunk, ranges);
      }
      if (mesh.indexedTerrain && mesh.replaces) indexedDetailCells.add(mesh.replaces);
      else if (mesh.indexedTerrain || superseded(mesh)) fallbackTerrain.add(chunk);
      if (kind === "terrain" && !mesh.indexedTerrain) terrainFallbackCandidates.push(chunk);
      if (hasStencil && kind === "skyline" && terrainSectorLod.test(mesh.modelName ?? ""))
        fallbackTerrain.add(chunk);
      if (aggregate) aggregateFallback.add(chunk);
      chunk.drawDistance = distance ?? streetDistance(bounds, camera.eye);
      chunk.visibilityPass = pass;
      visible.push(chunk);

      if (interiorLodRooms && interior && kind === "structure") {
        const { scene, rooms } = interior;
        const detail = interiorLodRooms.get(scene.id);
        if (detail && rooms.includes(detail.room)) detail.children.push(chunk);
      }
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
      if (chunk.placedFoliageName) {
        const group = placedFoliage.get(chunk.placedFoliageName);
        if (group) group.push(chunk);
        else placedFoliage.set(chunk.placedFoliageName, [chunk]);
      }
    }
  trace?.(
    "Select visible chunks",
    `${cellMembers + fallbackCount + navigation.size - skipped} candidates · ${skipped} skipped by ${cells?.size ?? 0} cells`,
    visibilityStarted,
  )();
  if (indexedDetailCells.size)
    for (const chunk of terrainFallbackCandidates)
      if (indexedDetailCells.has(chunk.mesh.replaces ?? chunk.mesh.id)) fallbackTerrain.add(chunk);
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
        const [px, py, pz] = clone.mesh.origin.map((value, axis) => value - origin[axis]);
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
  let skylineBuildings: Chunk[] | undefined;
  for (const child of placementIds.values()) {
    const link = child?.mesh.placementLod;
    const parentKey = child?.visibilityPlacement?.parentKey;
    if (!link || !parentKey) continue;
    if (
      detail &&
      aggregateFallback.size &&
      child?.staticObject &&
      child.mesh.kind === "structure" &&
      !child.nativeFoliage &&
      link.level <= streetSkylineSlope.lastBuildingLevel &&
      child.drawDistance <= streetWebgpuInteractiveRanges[0].object.far ** 2
    )
      (skylineBuildings ??= []).push(child);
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
  // An interior instance can be one of many children of a coarse map draw.
  // Inside that room, the opaque detail draw takes over the linked proxy.
  let interiorLodExteriorClips: VisibilityPlan["interiorLodExteriorClips"];
  if (interiorLodRooms)
    for (const { key, children, exteriorClip } of interiorLodRooms.values()) {
      if (!children.length) continue;
      const parent = placementIds.get(key);
      if (parent?.mesh.kind === "structure" && !parent.mesh.interior && !parent.mesh.instances) {
        replacements.set(parent, children);
        if (exteriorClip) (interiorLodExteriorClips ??= new Map()).set(parent, exteriorClip);
      }
    }
  const skylineChildren = new Map<Chunk, Chunk[]>();
  let skylineParents: VisibilityPlan["skylineParents"];
  const skylineCoverage: VisibilityPlan["skylineCoverage"] = new Map();
  let bridgeCoverage: Map<StreetChunk, number> | undefined;
  const families = attachedFamilies();
  if (aggregateFallback.size) {
    // Off-screen siblings may be attached. Include their identities when
    // proving completeness, but require a draw only for selected children.
    const incomplete: Chunk[] = [];
    const parents = new Map<Chunk, Chunk>();
    skylineParents = parents;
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
      const writers = bridgeWriters.length ? [...parents.keys(), ...bridgeWriters] : parents.keys();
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
  let terrainFillParents: Set<Chunk> | undefined;
  if (hasStencil && detail) {
    for (const [parent, children] of families.skyline) {
      if (
        !fallbackTerrain.has(parent) ||
        parent.visibilityPass !== pass ||
        aggregateFallback.has(parent) ||
        !terrainSectorLod.test(parent.mesh.modelName ?? "") ||
        children.length !== parent.mesh.placementLod!.children
      )
        continue;
      // Draw a complete terrain family from fine to coarse so the parent
      // fills any pixels left open by the child coverage stencil.
      if (
        children.some((child) => child.visibilityPass === pass) &&
        children.every((child) => {
          if (child.visibilityPass !== pass) return !inView(child.bounds, Infinity);
          const distance = child.mesh.placementLod?.distance;
          return (
            fallbackTerrain.has(child) &&
            distance !== undefined &&
            streetLodInRange(child.bounds, camera.eye, distance)
          );
        })
      )
        (terrainFillParents ??= new Set()).add(parent);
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
    let matches = canopyTransformMatches.get(child);
    if (!matches) {
      matches = new WeakMap();
      canopyTransformMatches.set(child, matches);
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
    if (!parent || replacements.has(parent) || !parent.mesh.vegetationLod?.instanceSlots) continue;
    const name = parent.mesh.modelName,
      instances = parent.mesh.instances;
    if (!name || !instances) continue;
    const candidates = placedFoliage.get(name);
    if (!candidates) continue;
    const ranges = instanceRanges.get(parent) ?? canopyTiles?.get(parent)?.ranges();
    if (!ranges) continue;
    // A vegetation impostor can back a rigid batch or a standalone drawable.
    // Join only matching model pivots in the current world coordinates.
    const matches = new Map<Chunk, ReturnType<typeof matchPlacedCanopyOrdinals>>();
    for (const child of candidates) {
      const pivots =
        child.mesh.instances?.poses ?? child.mesh.origin.map((value, axis) => value - origin[axis]);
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
        streetLodInRange(child.bounds, camera.eye, child.mesh.placementLod!.distance! * detailScale)
      )
        selected.push(child);
      else if (streetLodInRange(parent.bounds, camera.eye, lod.distance!))
        bridgeFallbacks.set(child, parent);
    }
    if (children.length === lod.children && selected.length) replacements.set(parent, selected);
  }
  const indoorFoliage = indoorRooms.length === 1 ? indoorRooms[0] : undefined;
  const plan: VisibilityPlan = {
    frustum: inView,
    camera,
    interactiveRange,
    indoorFoliage,
    flightTerrain,
    visible,
    fallbackTerrain,
    aggregateFallback,
    skylineBuildings,
    instanceRanges,
    canopyTiles,
    replacements,
    bridgeFallbacks,
    bridgeParents,
    skylineChildren,
    skylineParents,
    terrainFillParents,
    skylineCoverage,
    preciseBridgeCoverage,
    bridgeCoverage,
    pairedCanopyChildren,
    placedCanopyChildren,
    placedCanopyReplacements,
    interiorClips,
    interiorLodExteriorClips,
    interiorProjection,
    interiorClipEdges: interiorLodExteriorClips
      ? [...(interiorClipEdges ?? []), ...interiorLodExteriorClips.values()]
      : interiorClipEdges,
  };
  return { plan, interiorCamera };
}

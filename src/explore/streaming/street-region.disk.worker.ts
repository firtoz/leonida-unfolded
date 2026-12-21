import {
  propDrawDistance,
  loadPlacedBatch,
  placementTable,
  loadPlacedShape,
  sharedShapeTint,
  sharedPlacementLayer,
  loadStreetAsset,
  matchedGroundAtlas,
  chunk,
  loadPropBatch,
} from "../assets/street-mesh-placements";
import {
  planReadyGeometry,
  type GeometryInputState,
  type GeometryOrderBlock,
  type GeometryQueueHead,
} from "./street-geometry-queue";
import { streetWebgpuOcclusion } from "../webgpu/street-webgpu-constants";
import { streetGeometryStreaming } from "./street-streaming-constants";
import {
  streetPipelineClock,
  streetWorkerActivityTrace,
} from "../inspection/street-pipeline-trace";
import {
  allowsStreetGeometry,
  isDistantStreetGeometryOccluded,
  reorderStreetReadPriority,
  streetGeometryDepthAdmission,
  streetGeometryApproach,
  streetGeometryFrustum,
  streetDistance,
  type StreetDeferredGeometry,
  type StreetGeometryGate,
  type StreetGeometryStreamingPriority,
  streetFocusPriority,
  streetFrustum,
  streetHorizon,
  streetFacadeHorizon,
  streetLoadPriority,
  streetRegionSize,
  streetTerrainFrustum,
  type StreetPendingBox,
  type StreetStreamView,
} from "./street-priority";
import { streetMeshCacheVersions } from "../assets/street-cache-versions";
import type { StreetAssetCache } from "../assets/street-asset-cache.idb";
import type { Archive } from "../../archives/archive.disk";
import { emptyBounds, type Bounds } from "../../map/native-spatial";
import type { DetailProfile } from "../assets/street-detail";
import {
  bridgeDeckProxy,
  bridgeHorizon,
  districtAggregate,
  roadBridgeDrawable,
  sameStreetLodPlacement,
  singleStreetLodReplacement,
  streetLodInRange,
  streetLodVariant,
} from "../world/street-lod";
import type { Placement } from "../assets/street-placement";
import { streetSignFontId, type StreetSignFont } from "../materials/street-sign-font";
import { rollerDrawable } from "../world/street-roller";
import { readIndexedBounds } from "../index/street-index-scan";
import { indexedTerrainTile } from "../index/street-index-placement";
import {
  flightTerrainRadius,
  skylineRadius,
  streetTerrainTileSize,
  type DetailCell,
} from "../world/street-grid";
import { streetBudgets } from "./street-capacity";
import { nativeTerrainCells, type NativeTerrainCell } from "../terrain/street-native-terrain";
import type {
  StreetAsset,
  Vec3,
  StreetChunk,
  AppearanceBuilder,
} from "../assets/street-mesh-types";
import {
  indexedDrawableBlocks,
  drawableBlocks,
  indexedMetadata,
} from "../assets/street-drawable-resource.disk";
import { indexedDescriptor, indexedRootShape } from "../assets/street-drawable-format";
import { appendDrawable } from "../assets/street-drawable-mesh";
import {
  type StreetGeometryPhase,
  waitWithStreetGeometryFlush,
  cachedMeshBytes,
  structureBounds,
  structureRadius,
  structureBatches,
  nearbyStructures,
  signVariant,
  recordStreetGeometryReady,
} from "./street-region-assets";
import { decodeStreetTerrainCell } from "./street-region-terrain-cell.disk.worker";

export { streetForegroundBatches } from "./street-region-assets";
export { loadStreetForeground } from "./street-region-assets";
export type { StreetGeometryPhase } from "./street-region-assets";
export { structureBounds } from "./street-region-assets";
export { cachedMeshBytes } from "./street-region-assets";
export { traceStreetGeometryPublication } from "./street-region-assets";
export { waitWithStreetGeometryFlush } from "./street-region-assets";

export async function loadStreetRegion(
  archive: Archive,
  [x, y]: readonly [number, number],
  known: string[],
  withMaterials = false,
  progress?: (meshes: StreetChunk[]) => void,
  active = () => true,
  readStructures?: (
    point: readonly [number, number],
    radius: number,
    remember: (offset: number, table: DataView) => void,
  ) => Promise<StreetAsset[]>,
  surfaceOnly = false,
  reportWork?: (phase: StreetGeometryPhase, done?: number, total?: number) => void,
  getCamera?: () => StreetStreamView | undefined,
  showPending?: (boxes: StreetPendingBox[]) => void,
  assetCache?: StreetAssetCache,
  nearReady?: () => void,
  readForeground?: (point: readonly [number, number], radius: number) => Promise<StreetAsset[]>,
  readTerrain?: (
    point: readonly [number, number],
    reach: number,
    detailReach: number,
    cells?: readonly DetailCell[],
  ) => Promise<StreetAsset[]>,
  onStructurePlan?: (planned: ReadonlySet<string>, conditional: ReadonlySet<string>) => void,
  readSignFont?: () => Promise<StreetSignFont | undefined>,
  terrainObserver?: {
    plan: (tiles: StreetPendingBox[]) => void;
    watch: (refresh: () => void) => () => void;
    flightDetail?: {
      discover: (
        cell: DetailCell,
        parents: readonly StreetAsset[],
        current: () => boolean,
      ) => Promise<StreetAsset[]>;
      defer: (refresh: (current: () => boolean) => void) => void;
      publish: (mesh: StreetChunk) => void;
    };
    reportRead?: (
      tiles: ReadonlyMap<string, StreetPendingBox>,
      failures: ReadonlySet<string>,
    ) => void;
  },
  geometryStreaming?: {
    occluder: () => StreetGeometryGate["occludes"];
    priority?: () => StreetGeometryStreamingPriority | undefined;
    admit?: StreetGeometryGate["admits"];
    admissionScope?: () => object | undefined;
    watchAdmission?: (changed: () => void) => () => void;
    reportRead?: (id: string | undefined, archives: ReadonlySet<number>) => void;
    waitForDepth: () => Promise<void>;
    foreground?: {
      supportIds: readonly string[];
      installed?: () => Promise<readonly string[]>;
      waitForProof: () => Promise<void>;
    };
    deferred: (jobs: StreetDeferredGeometry[]) => void;
  },
  preferReadyGeometry = false,
) {
  const cached = new Set(known),
    wanted: string[] = [],
    meshes: StreetChunk[] = [];
  const tables = new Map<number, Promise<DataView>>();
  const streamKey = (streams: number[][]) => streams.map((range) => range.join(",")).join(":");
  function instanceTable(range: number[], indexed = false) {
    const offset = range[0];
    let table = tables.get(offset);
    if (!table) {
      table = placementTable(archive, range, indexed);
      tables.set(offset, table);
    }
    return table;
  }
  const cx = Math.floor(x / streetTerrainTileSize),
    cy = Math.floor(y / streetTerrainTileSize);
  const cells: DetailCell[] = [];
  let lastBatch = performance.now();
  let publicationFailure: { error: unknown } | undefined;
  function flush(size: number) {
    if (!progress || !meshes.length) return;
    const now = performance.now();
    if (meshes.length >= size || now - lastBatch >= streetGeometryStreaming.meshBatchMilliseconds) {
      progress(meshes.splice(0));
      lastBatch = now;
    }
  }
  const batchDeadline = () =>
    active() && meshes.length
      ? lastBatch + streetGeometryStreaming.meshBatchMilliseconds
      : undefined;
  const flushWhileWaiting = () => {
    try {
      flush(1);
    } catch (error) {
      publicationFailure = { error };
      throw error;
    }
  };
  const waitForGeometry = <T>(work: Promise<T>) =>
    progress && meshes.length
      ? waitWithStreetGeometryFlush(work, batchDeadline, flushWhileWaiting)
      : work;
  const cellId = ([col, row]: DetailCell) => `${col},${row}`;
  function startWork(phase: StreetGeometryPhase, total: number) {
    let done = 0,
      last = performance.now();
    if (total) reportWork?.(phase, 0, total);
    return () => {
      done++;
      const now = performance.now();
      if (done === total || now - last >= 80) {
        reportWork?.(phase, done, total);
        last = now;
      }
    };
  }
  const reach = surfaceOnly ? 0 : 3;
  for (let dy = -reach; dy <= reach; dy++)
    for (let dx = -reach; dx <= reach; dx++) cells.push([cx + dx, cy + dy]);
  const distanceToCell = ([col, row]: DetailCell) => {
    const left = col * 128,
      bottom = row * 128;
    return (
      Math.max(0, left - x, x - left - streetTerrainTileSize) ** 2 +
      Math.max(0, bottom - y, y - bottom - streetTerrainTileSize) ** 2
    );
  };
  cells.sort((a, b) => distanceToCell(a) - distanceToCell(b));
  const near = cells.filter(([col, row]) => Math.max(Math.abs(col - cx), Math.abs(row - cy)) <= 1);
  let terrainError: unknown;
  function terrainFallback<T>(fallback: T) {
    return (error: unknown) => {
      terrainError ??= error;
      return fallback;
    };
  }
  type RegionCell = NativeTerrainCell;
  const emptyTerrain = new Map<string, RegionCell>();
  let indexedTerrain: StreetAsset[] = [];
  let outerTerrain = emptyTerrain;
  let skipped = 0;
  let detailProfile: DetailProfile | undefined;
  const terrainReads = new Map<string, StreetPendingBox>();
  const terrainFailures = new Set<string>();
  async function baseDrawable(entry: StreetAsset) {
    return [entry.placement!, await indexedDrawableBlocks(archive, entry)] as const;
  }
  async function loadTerrainCell(col: number, row: number, source: RegionCell, detail: boolean) {
    const report = terrainObserver?.reportRead;
    const bounds = report && terrainBounds(source);
    if (!report || !bounds) return decodeTerrainCell(col, row, source, detail);
    const id = detail ? `${col},${row}:detail` : `${col},${row}`;
    terrainReads.set(id, { id, bounds });
    terrainFailures.delete(id);
    report(terrainReads, terrainFailures);
    try {
      const mesh = await decodeTerrainCell(col, row, source, detail);
      if (!mesh) terrainFailures.add(id);
      return mesh;
    } catch (error) {
      terrainFailures.add(id);
      throw error;
    } finally {
      terrainReads.delete(id);
      report(terrainReads, terrainFailures);
    }
  }
  function decodeTerrainCell(
    col: number,
    row: number,
    source: RegionCell,
    detail: boolean,
    profile = detailProfile,
    current?: () => boolean,
  ) {
    return decodeStreetTerrainCell(col, row, source, detail, {
      archive,
      detailProfile: profile,
      active: current,
      withMaterials,
      baseDrawable,
      instanceTable,
      localCache: Math.abs(col - cx) <= 1 && Math.abs(row - cy) <= 1 ? assetCache : undefined,
      noteSkipped: () => {
        skipped++;
      },
    });
  }
  const pendingBase = (cell: DetailCell, sources: Map<string, RegionCell>) => {
    const id = cellId(cell);
    return sources.has(id) && !cached.has(id);
  };
  async function loadBaseCell(
    [col, row]: DetailCell,
    sources: Map<string, RegionCell>,
    complete: () => void,
    prefetch = false,
  ) {
    const id = cellId([col, row]),
      source = sources.get(id);
    if (!source) return;
    if (!prefetch) wanted.push(id);
    if (!cached.has(id)) {
      const mesh = await loadTerrainCell(col, row, source, false);
      if (mesh && active()) {
        meshes.push(mesh);
        if (prefetch) cached.add(id);
      }
      complete();
    }
  }
  function terrainBounds(source: RegionCell) {
    const result = emptyBounds();
    // A tile with incomplete bounds stays eligible, so metadata gaps cannot starve terrain.
    for (const entry of source.assets) {
      const bounds = structureBounds(entry);
      if (!bounds) return;
      for (let axis = 0; axis < 3; axis++) {
        result[axis] = Math.min(result[axis], bounds[axis]);
        result[axis + 3] = Math.max(result[axis + 3], bounds[axis + 3]);
      }
    }
    if (source.assets.length) return result;
  }
  const reportGeometryQueue = (
    state: GeometryQueueHead,
    queued = 0,
    ready = 0,
    eligible = 0,
    bypassed = 0,
    head?: string,
    orderBlock?: GeometryOrderBlock,
  ) => {
    const trace = streetWorkerActivityTrace;
    if (progress && active() && trace?.enabled)
      trace.snapshot?.({
        queue: "geometry",
        state,
        queued,
        ready,
        eligible,
        bypassed,
        head,
        orderBlock,
      });
  };
  if (readStructures) reportGeometryQueue("catalog");
  // Placement discovery and the first terrain reads use independent catalogs.
  const additional = readStructures?.([x, y], structureRadius, (offset, table) => {
    if (!tables.has(offset)) tables.set(offset, Promise.resolve(table));
  });
  void additional?.catch(() => {});
  const cameraCell = cellId([cx, cy]);
  // Discover detail while the first coarse cell is being loaded and published.
  const native = readTerrain?.([x, y], reach, 1)
    .then((assets) => {
      if (!active()) return;
      const source = nativeTerrainCells(assets);
      return source.cells.size ? source : undefined;
    })
    .catch(() => undefined);
  if (progress && readTerrain && !surfaceOnly && !cached.has(cameraCell)) {
    const assets = await readTerrain([x, y], 0, -1).catch(() => []);
    if (!active()) return { wanted, meshes, skipped };
    const source = nativeTerrainCells(assets).cells.get(cameraCell);
    const view = getCamera?.(),
      bounds = source && terrainBounds(source);
    if (source && (!view || !bounds || streetTerrainFrustum(view)(bounds))) {
      const priorSkips = skipped;
      const mesh = await loadTerrainCell(cx, cy, source, false);
      if (!active()) return { wanted, meshes, skipped };
      if (mesh && skipped === priorSkips) {
        cached.add(cameraCell);
        meshes.push(mesh);
        flush(1);
      }
    }
  }
  const readBaseCells = async (requested: DetailCell[]): Promise<Map<string, RegionCell>> => {
    const terrain = await native;
    if (!active() || !terrain) return emptyTerrain;
    const selected = new Map<string, RegionCell>();
    for (const cell of requested) {
      const id = cellId(cell),
        source = terrain.cells.get(id);
      if (source) selected.set(id, source);
    }
    return selected;
  };
  const detailSources = (async () => {
    const terrain = await native;
    if (active()) return terrain?.detail;
  })().catch(terrainFallback(undefined));
  const sources = await readBaseCells(cells).catch(terrainFallback(emptyTerrain));
  if (!active()) return { wanted, meshes, skipped };
  const nearSources = new Map(
    near.flatMap((cell) => {
      const id = cellId(cell),
        source = sources.get(id);
      return source ? [[id, source] as const] : [];
    }),
  );
  const tileBounds = new Map<string, Bounds>();
  for (const [id, source] of sources) {
    const bounds = terrainBounds(source);
    if (bounds) tileBounds.set(id, bounds);
    if (cached.has(id)) wanted.push(id);
  }
  const plannedTerrain = new Map(
    [...tileBounds].map(([id, bounds]) => [id, { id, bounds }] as const),
  );
  const publishTerrainPlan = () => terrainObserver?.plan([...plannedTerrain.values()]);
  publishTerrainPlan();
  const queuedBase = new Set(cells.filter((cell) => pendingBase(cell, sources)));
  const baseDone = startWork("base", queuedBase.size);
  let baseView: StreetStreamView | undefined,
    baseFrustum: ReturnType<typeof streetTerrainFrustum> | undefined,
    rankTerrainBounds: ReturnType<typeof streetFocusPriority> | undefined;
  function baseVisible(cell: DetailCell) {
    const bounds = tileBounds.get(cellId(cell));
    return !bounds || !baseFrustum || baseFrustum(bounds);
  }
  function terrainCellPriority(cell: DetailCell) {
    const bounds = tileBounds.get(cellId(cell));
    return bounds && rankTerrainBounds ? rankTerrainBounds(bounds) : distanceToCell(cell);
  }
  function refreshTerrainView() {
    const view = getCamera?.();
    if (view === baseView) return;
    baseView = view;
    baseFrustum = view && streetTerrainFrustum(view);
    rankTerrainBounds = view && streetFocusPriority(view);
  }
  async function loadQueuedBase(visibleOnly: boolean, firstBatchOnly = false) {
    while (queuedBase.size && active()) {
      refreshTerrainView();
      const batch = [...queuedBase]
        .filter(baseVisible)
        .map((cell) => ({ cell, priority: terrainCellPriority(cell) }))
        .sort((a, b) => a.priority - b.priority)
        .slice(0, streetBudgets.terrainReads)
        .map(({ cell }) => cell);
      if (!batch.length && !visibleOnly) {
        for (const cell of queuedBase) {
          batch.push(cell);
          if (batch.length === streetBudgets.terrainReads) break;
        }
      }
      if (!batch.length) return;
      for (const cell of batch) queuedBase.delete(cell);
      await Promise.all(
        batch.map(async (cell) => {
          await loadBaseCell(cell, sources, baseDone);
          if (active()) flush(1);
        }),
      );
      if (firstBatchOnly) return;
    }
  }
  let visibleBase: Promise<void> | undefined;
  function loadVisibleBase() {
    return (visibleBase ??= loadQueuedBase(true).finally(() => {
      visibleBase = undefined;
    }));
  }
  const earlyDetail = Boolean(progress && readTerrain && !surfaceOnly && getCamera?.());
  const publishedDetail = new Set<string>();
  // If the foreground already has a coarse cell, give the first visible
  // detail cell the next admission. Its geometry identifies the material at
  // the center and lets its bake overlap the rest of the base cells.
  const foregroundDetailFirst = earlyDetail && cached.has(cameraCell);
  if (foregroundDetailFirst) await loadNearbyDetail(true);
  else if (earlyDetail) await loadQueuedBase(true, true);
  else await loadVisibleBase();
  if (!active()) return { wanted, meshes, skipped };
  const floorCell = near.find((cell) => cellId(cell) === cameraCell);
  if (floorCell && queuedBase.delete(floorCell)) {
    await loadBaseCell(floorCell, sources, baseDone);
    if (!active()) return { wanted, meshes, skipped };
    flush(1);
  }
  nearReady?.();
  if (earlyDetail) {
    if (!foregroundDetailFirst) await loadNearbyDetail(true);
    if (!active()) return { wanted, meshes, skipped };
    await loadVisibleBase();
    if (!active()) return { wanted, meshes, skipped };
  }
  // Native detail shares the terrain directory already used for nearby base cells.
  // Its geometry can arrive while the separate structure catalog is still resolving.
  const nearbyDetail = readTerrain && !surfaceOnly ? loadNearbyDetail() : undefined;
  void nearbyDetail?.catch(() => {});
  async function loadNearbyDetail(visibleFirstOnly = false) {
    if (!detailSources || !active()) return;
    detailProfile = await detailSources;
    const available = detailProfile;
    if (!available) return;
    refreshTerrainView();
    const detailedCells = near
      .filter((cell) => {
        const source = nearSources.get(cellId(cell));
        return source && source.assets.some((entry) => Object.hasOwn(available, entry.name));
      })
      .sort(
        (a, b) =>
          Number(baseVisible(b)) - Number(baseVisible(a)) ||
          terrainCellPriority(a) - terrainCellPriority(b),
      )
      .slice(0, streetBudgets.detailCells);
    if (!visibleFirstOnly) for (const cell of detailedCells) wanted.push(`${cellId(cell)}:detail`);
    const missing = detailedCells.filter((cell) => {
      const id = `${cellId(cell)}:detail`;
      return (
        (!visibleFirstOnly || baseVisible(cell)) && !cached.has(id) && !publishedDetail.has(id)
      );
    });
    if (visibleFirstOnly) missing.splice(1);
    if (terrainObserver && missing.length) {
      for (const cell of missing) {
        const tile = plannedTerrain.get(cellId(cell));
        if (tile) {
          const id = `${tile.id}:detail`;
          plannedTerrain.set(id, { id, bounds: tile.bounds });
        }
      }
      publishTerrainPlan();
    }
    for (let start = 0; start < missing.length && active(); start += streetBudgets.terrainReads) {
      await Promise.all(
        missing.slice(start, start + streetBudgets.terrainReads).map(async ([col, row]) => {
          const mesh = await loadTerrainCell(col, row, nearSources.get(`${col},${row}`)!, true);
          if (mesh && active()) {
            publishedDetail.add(mesh.id);
            if (visibleFirstOnly) wanted.push(mesh.id);
            meshes.push(mesh);
            flush(1);
          }
        }),
      );
    }
  }
  async function loadDetail() {
    await (nearbyDetail ?? loadNearbyDetail());
    if (detailProfile && indexedTerrain.length && active()) await loadIndexedTerrain(detailProfile);
  }
  async function loadIndexedTerrain(profile: DetailProfile) {
    const base = new Map<string, StreetAsset>();
    for (const source of [...nearSources.values(), ...outerTerrain.values()])
      for (const entry of source.assets) base.set(entry.name, entry);
    const detail = new Set(
      Object.values(profile).flatMap((value) =>
        Array.isArray(value) ? value.map((part) => part.name) : [value.name],
      ),
    );
    const atlases = new Map<string, Promise<string | undefined>>();
    function atlasFor(name: string, origin: Vec3) {
      const entry = base.get(name);
      if (!entry) return;
      const key = `${name}:${origin[0]}:${origin[1]}`;
      let image = atlases.get(key);
      if (!image) {
        image = (async () => {
          const [placement, blocks] = await baseDrawable(entry);
          const vertices: number[] = [],
            appearance: AppearanceBuilder = { uv: [], spans: [] };
          appendDrawable(
            blocks,
            entry,
            0,
            0,
            placement,
            origin,
            65,
            vertices,
            [],
            true,
            appearance,
            undefined,
            entry.geometryDescriptor,
            true,
          );
          return matchedGroundAtlas(vertices, appearance);
        })().catch(() => undefined);
        atlases.set(key, image);
      }
      return image;
    }
    const seen = new Set<string>();
    const parents = new Map<string, StreetAsset | null>();
    for (const terrainAsset of indexedTerrain) {
      const link = terrainAsset.terrainLink;
      if (!link || indexedTerrainTile.exec(terrainAsset.name)?.[2].toLowerCase() !== "lod")
        continue;
      const key = `${link.map}:${link.ordinal}`;
      parents.set(key, parents.has(key) ? null : terrainAsset);
    }
    const jobs = indexedTerrain
      .flatMap((asset) => {
        const tile = indexedTerrainTile.exec(asset.name);
        if (!tile || !asset.placement) return [];
        const high = tile[2].toLowerCase() === "hd";
        const [px, py, pz] = asset.placement.position;
        const col = Math.floor(px / 128),
          row = Math.floor(py / 128);
        if (
          Math.max(Math.abs(col - cx), Math.abs(row - cy)) > (high ? 1 : 3) ||
          (high ? detail : base).has(asset.name)
        )
          return [];
        const signature = `${asset.name}:${px}:${py}:${pz}`;
        if (seen.has(signature)) return [];
        seen.add(signature);
        const parent = asset.terrainLink?.parent;
        const authored = parent ? parents.get(parent.join(":")) : undefined;
        const baseName = authored && base.has(authored.name) ? authored.name : `${tile[1]}_lod`;
        return [
          {
            asset,
            id: `terrain:${asset.id}`,
            high,
            col,
            row,
            baseName,
            distance: Math.hypot(x - px, y - py),
          },
        ];
      })
      .sort((a, b) => a.distance - b.distance);
    const complete = startWork("detail", jobs.filter(({ id }) => !cached.has(id)).length);
    for (let start = 0; start < jobs.length && active(); start += streetBudgets.terrainReads) {
      await Promise.all(
        jobs
          .slice(start, start + streetBudgets.terrainReads)
          .map(async ({ asset, id, high, col, row, baseName }) => {
            if (cached.has(id)) {
              wanted.push(id);
              return;
            }
            try {
              const placement = asset.placement!;
              const blocks = await indexedDrawableBlocks(archive, asset);
              if (!active()) return;
              const origin: Vec3 = [col * 128, row * 128, 0],
                vertices: number[] = [],
                indices: number[] = [];
              const appearance: AppearanceBuilder = {
                uv: [],
                spans: [],
                normals: withMaterials ? [] : undefined,
              };
              const replacesBase = high && base.has(baseName);
              const fallback =
                replacesBase && withMaterials ? await atlasFor(baseName, origin) : undefined;
              if (!active()) return;
              appendDrawable(
                blocks,
                asset,
                0,
                0,
                placement,
                origin,
                65,
                vertices,
                indices,
                true,
                appearance,
                asset.parts,
                asset.geometryDescriptor ?? indexedDescriptor(blocks.metadata, asset),
                !high,
                withMaterials,
                fallback,
              );
              if (
                !indices.length ||
                (replacesBase &&
                  withMaterials &&
                  !appearance.spans.some(
                    (span) =>
                      !span.overlay && (span.texture || span.terrain || span.road || span.fallback),
                  ))
              )
                return;
              const mesh = chunk(id, "terrain", origin, vertices, indices, appearance);
              mesh.modelName = asset.name;
              mesh.indexedTerrain = replacesBase && withMaterials ? "replacement" : "supplement";
              mesh.visualOnly = true;
              if (high) mesh.replaces = `${col},${row}`;
              wanted.push(id);
              meshes.push(mesh);
              flush(1);
            } catch {
              /* Keep the available terrain whenever a supplemental piece cannot be decoded. */
            } finally {
              complete();
            }
          }),
      );
    }
  }
  if (surfaceOnly) {
    await loadNearbyDetail();
    return { wanted, meshes, skipped };
  }
  let earlyFlight:
    | { view: StreetStreamView; plan: ReturnType<typeof planFlightTerrain> }
    | undefined;
  async function planFlightTerrain(view: StreetStreamView) {
    const visible = streetTerrainFrustum(view),
      farReach = Math.ceil(flightTerrainRadius / streetTerrainTileSize);
    const flightCells: DetailCell[] = [];
    for (let row = cy - farReach; row <= cy + farReach; row++)
      for (let col = cx - farReach; col <= cx + farReach; col++) {
        if (Math.max(Math.abs(row - cy), Math.abs(col - cx)) <= reach) continue;
        const left = col * streetTerrainTileSize,
          bottom = row * streetTerrainTileSize;
        if (
          visible([
            left,
            bottom,
            -20,
            left + streetTerrainTileSize,
            bottom + streetTerrainTileSize,
            80,
          ]) &&
          distanceToCell([col, row]) <= flightTerrainRadius ** 2
        )
          flightCells.push([col, row]);
      }
    flightCells.sort((a, b) => distanceToCell(a) - distanceToCell(b));
    const assets =
      flightCells.length && readTerrain
        ? await readTerrain([x, y], farReach, -1, flightCells).catch(() => [])
        : [];
    if (!active()) return;
    const sources = nativeTerrainCells(assets).cells;
    if (!sources.size) return;
    // Limit new work without retiring a visible tile when a nearer one
    // moves ahead of it. Both the view and the flight radius still apply.
    const available = flightCells.filter((cell) => sources.has(cellId(cell)));
    return {
      sources,
      cells: available.filter(
        (cell, index) =>
          index < streetGeometryStreaming.flightTerrainCells || cached.has(cellId(cell)),
      ),
    };
  }
  function startEarlyFlightTerrain() {
    const view = getCamera?.();
    if (!progress || !readTerrain || !view?.flightTerrain) return;
    const plan = planFlightTerrain(view).then(async (result) => {
      if (!active() || !result) return;
      const cells = result.cells.filter((cell) => pendingBase(cell, result.sources));
      publishFlightTerrain(result.cells, result.sources);
      for (let start = 0; start < cells.length && active(); start += streetBudgets.terrainReads) {
        await Promise.all(
          cells.slice(start, start + streetBudgets.terrainReads).map(async (cell) => {
            await loadBaseCell(cell, result.sources, () => {}, true);
            if (active()) flush(1);
          }),
        );
      }
      return result;
    });
    earlyFlight = { view, plan };
    return plan;
  }
  function publishFlightTerrain(cells: DetailCell[], sources: Map<string, RegionCell>) {
    if (!terrainObserver) return;
    for (const cell of cells) {
      const id = cellId(cell);
      const bounds = terrainBounds(sources.get(id)!);
      if (bounds) plannedTerrain.set(id, { id, bounds });
    }
    publishTerrainPlan();
  }
  reportWork?.("planning");
  // Far base terrain can fill in while the nearby structure catalog resolves.
  // It should never hold the first object reads behind the whole flight batch.
  void startEarlyFlightTerrain()?.catch(() => {});
  if (!surfaceOnly && !geometryStreaming && readForeground && !known.length) {
    void Promise.all([readForeground([x, y], 48), assetCache?.hasCachedMeshes()])
      .then(([assets, hasMeshes]) => {
        if (!active() || hasMeshes) return;
        const camera = getCamera?.();
        const rank = camera && streetLoadPriority(camera);
        const inView = camera && streetFrustum(camera);
        const nearby = assets
          .flatMap((asset) => {
            if (
              !asset.indexed ||
              asset.kind === "skyline" ||
              asset.kind === "foliage" ||
              asset.batchStreams
            )
              return [];
            const [px, py, pz] = asset.placement?.position ?? [
              asset.center[0],
              asset.center[1],
              camera?.eye[2] ?? 0,
            ];
            const bounds = structureBounds(asset);
            if (inView && bounds && !inView(bounds, Infinity)) return [];
            const distance = rank?.(bounds ?? [px, py, pz, px, py, pz]);
            return [
              {
                asset,
                distance: distance ?? (asset.center[0] - x) ** 2 + (asset.center[1] - y) ** 2,
              },
            ];
          })
          .sort((a, b) => a.distance - b.distance);
        const resources = new Set<number>();
        for (const { asset } of nearby) {
          if (resources.size >= streetBudgets.geometryReads) break;
          const offset = asset.streams[0][0];
          if (resources.has(offset)) continue;
          resources.add(offset);
          void indexedDrawableBlocks(archive, asset).catch(() => {});
        }
      })
      .catch(() => {});
  }
  const stopTerrainWatch = terrainObserver?.watch(() => {
    void loadVisibleBase().catch((error) => {
      terrainError ??= error;
    });
  });
  let extras: StreetAsset[];
  try {
    extras = await (additional ?? []);
  } finally {
    stopTerrainWatch?.();
  }
  await loadVisibleBase();
  const foreground = geometryStreaming?.foreground;
  if (foreground?.installed) for (const id of await foreground.installed()) cached.add(id);
  if (!active()) return { wanted, meshes, skipped };
  indexedTerrain = extras.filter((asset) => asset.kind === "terrain");
  outerTerrain = sources;
  const [regionX, regionY] = [x, y].map(
    (value) => Math.floor(value / streetRegionSize) * streetRegionSize,
  );
  const structureView = getCamera?.();
  const structures = structureBatches(
    nearbyStructures(
      x,
      y,
      extras.filter((asset) => asset.kind !== "terrain"),
      withMaterials,
      structureView?.flying && structureView.flightTerrain,
    ),
    x,
    y,
    cached,
    geometryStreaming ? structureView : undefined,
  ).filter(([id, batch]) => {
    if (cached.has(id)) return true;
    return batch.some((asset) => {
      const bounds = structureBounds(asset);
      if (!bounds) return true;
      const [left, bottom, , right, top] = bounds;
      const bridge = bridgeDeckProxy(asset.name);
      if (
        asset.kind === "skyline" &&
        !(bridge && asset.placementLod?.distance) &&
        !asset.aggregate &&
        !districtAggregate.test(asset.name)
      ) {
        // The entire proxy is within the near exclusion for every camera position in this region.
        return (
          left <= regionX + streetRegionSize - streetHorizon ||
          right >= regionX + streetHorizon ||
          bottom <= regionY + streetRegionSize - streetHorizon ||
          top >= regionY + streetHorizon
        );
      }
      const radius = bridge
        ? bridgeHorizon
        : asset.kind === "skyline"
          ? skylineRadius
          : structureView?.flying &&
              structureView.flightTerrain &&
              !asset.interior &&
              (!asset.kind || asset.kind === "structure")
            ? streetFacadeHorizon(bounds, asset.placementLod)
            : streetHorizon;
      return (
        right >= regionX - radius &&
        left <= regionX + streetRegionSize + radius &&
        top >= regionY - radius &&
        bottom <= regionY + streetRegionSize + radius
      );
    });
  });
  const variants = new Map<
    string,
    {
      job: (typeof structures)[number];
      rank: number;
      position: Placement["position"];
      bounds?: Bounds;
    }[]
  >();
  for (const job of structures) {
    const [, batch] = job,
      asset = batch[0];
    if (
      !asset.placement ||
      asset.kind === "skyline" ||
      asset.kind === "foliage" ||
      asset.kind === "prop" ||
      asset.batchStreams
    )
      continue;
    const { name, rank } = streetLodVariant(asset.name);
    const variant = {
      job,
      rank,
      position: asset.placement.position,
      bounds: structureBounds(asset),
    };
    const entries = variants.get(name);
    if (entries) entries.push(variant);
    else variants.set(name, [variant]);
  }
  const preferred = new Map<string, typeof structures>();
  for (const group of variants.values())
    for (const variant of group) {
      if (!variant.rank) continue;
      const finer = group.filter(
        (row) =>
          row.rank < variant.rank &&
          sameStreetLodPlacement(row.position, variant.position, row.bounds, variant.bounds),
      );
      if (finer.length)
        preferred.set(
          variant.job[0],
          finer.map((row) => row.job),
        );
    }
  const linked = new Map<string, (typeof structures)[number] | null>();
  for (const job of structures) {
    const [, [asset]] = job;
    const link = asset.placementLod;
    if (!link) continue;
    const key = `${link.map}:${link.ordinal}`;
    const regular =
      job[1].length === 1 &&
      (!asset.kind || asset.kind === "structure") &&
      !asset.interior &&
      !asset.aggregate &&
      !asset.batchStreams &&
      !roadBridgeDrawable(asset.name);
    linked.set(key, linked.has(key) || !regular ? null : job);
  }
  const authoredPreferred = new Map<
    string,
    { job: (typeof structures)[number]; bounds: Bounds; distance: number } | null
  >();
  for (const job of linked.values()) {
    if (!job) continue;
    const [, [asset]] = job;
    const child = asset.placementLod!;
    if (!child.parent || !child.distance || child.distance <= 0) continue;
    const parent = linked.get(child.parent.join(":"));
    if (!parent || !singleStreetLodReplacement(parent[1][0].placementLod!, child)) continue;
    const bounds = structureBounds(asset),
      coverage = structureBounds(parent[1][0]);
    // A shared reference alone does not prove that the fine mesh covers the
    // fallback at a frustum edge. Leave differing extents to the renderer.
    if (!bounds || !coverage || !bounds.every((value, i) => value === coverage[i])) continue;
    authoredPreferred.set(
      parent[0],
      authoredPreferred.has(parent[0]) ? null : { job, bounds, distance: child.distance },
    );
  }
  const coarse = new Set([...preferred.keys(), ...authoredPreferred.keys()]);
  const fine = new Map<string, Bounds>();
  if (geometryStreaming) {
    for (const detail of authoredPreferred.values())
      if (detail) fine.set(detail.job[0], detail.bounds);
    for (const replacements of preferred.values())
      for (const [id, [asset]] of replacements) {
        const bounds = structureBounds(asset);
        if (bounds) fine.set(id, bounds);
      }
  }
  const wantedAuthoredDetail = (id: string, view: StreetStreamView | undefined) => {
    const detail = authoredPreferred.get(id);
    return detail && view && streetLodInRange(detail.bounds, view.eye, detail.distance)
      ? detail.job
      : undefined;
  };
  if (onStructurePlan) {
    const conditional = new Set(preferred.keys());
    for (const [id, detail] of authoredPreferred) if (detail) conditional.add(id);
    onStructurePlan(new Set([...wanted, ...structures.map(([id]) => id)]), conditional);
  }
  const signFont =
    withMaterials &&
    readSignFont &&
    structures.some(([, batch]) => batch[0].placement?.signLabel?.font === streetSignFontId)
      ? await readSignFont()
      : undefined;
  if (!active()) return { wanted, meshes, skipped };
  const resolved = new Set(cached);
  const hasPreferred = (id: string) => {
    const authored = wantedAuthoredDetail(id, priorityCamera);
    return (
      (authored && resolved.has(authored[0])) ||
      preferred.get(id)?.some(([better]) => resolved.has(better))
    );
  };
  const remainingDone = startWork("remaining", structures.filter(([id]) => !cached.has(id)).length);
  type StructureResource = {
    remaining: number;
    debugId: number;
    blocks?: ReturnType<typeof drawableBlocks>;
    readyAt?: number;
    input?: "archive" | "ready" | "unavailable";
  };
  const structuresByResource = new Map<string, StructureResource>();
  let resourceSequence = 0;
  let geometryInputChanged: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  function notifyGeometryInput() {
    geometryInputChanged?.resolve();
    geometryInputChanged = undefined;
  }
  const archiveReads = new Set<number>();
  let decoding: string | undefined;
  const reportRead = () => geometryStreaming?.reportRead?.(decoding, archiveReads);
  const placementBatches = new Map<string, ReturnType<typeof drawableBlocks>>();
  const resourceKey = (asset: StreetAsset) => `${asset.system}:${streamKey(asset.streams)}`;
  const batchShapes = new Map<string, string>(),
    shapeUses = new Map<string, number>();
  const placedShapes = new Map<string, { mesh: StreetChunk; bytes: number }>();
  let shapeBytes = 0;
  function takeShape(key: string) {
    const shape = placedShapes.get(key);
    if (shape) {
      placedShapes.delete(key);
      shapeBytes -= shape.bytes;
    }
    return shape?.mesh;
  }
  function keepShape(key: string, mesh: StreetChunk) {
    const bytes = cachedMeshBytes(mesh),
      limit = streetBudgets.drawableBytes / 4;
    if (bytes > limit) return false;
    placedShapes.set(key, { mesh, bytes });
    shapeBytes += bytes;
    while (shapeBytes > limit || placedShapes.size > 192)
      takeShape(placedShapes.keys().next().value!);
    return true;
  }
  function loadResource(asset: StreetAsset, entry: StructureResource) {
    if (entry.blocks) return entry.blocks;
    const blocks = (entry.blocks = asset.indexed
      ? indexedDrawableBlocks(archive, asset)
      : drawableBlocks(archive, asset.streams, asset.system));
    entry.input = "archive";
    void blocks.then(
      () => {
        entry.input = "ready";
        if (streetWorkerActivityTrace?.enabled) entry.readyAt = streetPipelineClock();
        notifyGeometryInput();
      },
      () => {
        entry.input = "unavailable";
        notifyGeometryInput();
      },
    );
    if (geometryStreaming?.reportRead) {
      archiveReads.add(entry.debugId);
      reportRead();
      const complete = () => {
        archiveReads.delete(entry.debugId);
        reportRead();
      };
      void blocks.then(complete, complete);
    }
    return blocks;
  }
  for (const [id, batch] of structures) {
    const asset = batch[0];
    if (cached.has(id)) continue;
    const key = resourceKey(asset),
      entry = structuresByResource.get(key);
    if (entry) entry.remaining++;
    else structuresByResource.set(key, { remaining: 1, debugId: ++resourceSequence });
    if (!asset.batchStreams && (asset.kind === "prop" || asset.kind === "foliage")) {
      const selector = sharedShapeTint(batch);
      const layer = sharedPlacementLayer(batch);
      const shapeKey = `${key}:${asset.kind}:${asset.name}:${asset.drawable ?? ""}:${asset.geometryDescriptor ?? ""}:${asset.parts?.join(",") ?? ""}:${selector === null ? "mixed" : (selector ?? "")}${signVariant(asset)}${layer ? ":" + layer + "-layer" : ""}`;
      batchShapes.set(id, shapeKey);
      shapeUses.set(shapeKey, (shapeUses.get(shapeKey) ?? 0) + 1);
    }
  }
  const boxes = new Map<string, Bounds>();
  for (const [id, batch] of structures) {
    if (cached.has(id)) continue;
    const bounds = structureBounds(batch[0]);
    if (bounds) boxes.set(id, bounds);
  }
  let priorityCamera: StreetStreamView | undefined;
  let priority: (bounds: Bounds, skyline?: boolean) => number;
  function notifyPending(current?: StreetPendingBox) {
    if (!showPending) return;
    const pending = current ? [current] : [];
    for (let index = 0; index < structures.length; index++) {
      const [id, batch] = structures[index];
      const bounds = boxes.get(id);
      if (!bounds) continue;
      if (applyReadPriorityAt(index)) {
        // Earlier jobs without boxes can also move, so read the preview again.
        pending.length = current ? 1 : 0;
        index = -1;
        continue;
      }
      const archive = structuresByResource.get(resourceKey(batch[0]))?.debugId;
      pending.push({ id, bounds, kind: batch[0].kind, archive });
      if (pending.length === 40) break;
    }
    showPending(pending);
  }
  const objectPriority = ([id, batch]: (typeof structures)[number]) => {
    const asset = batch[0];
    if (asset.kind === "prop" && batch.length > 1) {
      let nearest = Infinity;
      for (const item of batch) {
        const [px, py] = item.center,
          pz = item.centerZ ?? priorityCamera?.eye[2] ?? 0;
        nearest = Math.min(nearest, priority([px, py, pz, px, py, pz]));
      }
      return nearest;
    }
    const [ax, ay] = asset.center,
      az = asset.centerZ ?? priorityCamera?.eye[2] ?? 0;
    return priority(boxes.get(id) ?? [ax, ay, az, ax, ay, az], asset.kind === "skyline");
  };
  const offscreenStructures = new Set<string>();
  const readPriorityRanks = new Map<string, boolean>();
  const occluderSeeds = new Set<string>();
  const garageExterior = new Set<string>();
  const deferred = new Map<string, { job: (typeof structures)[number]; bounds?: Bounds }>();
  let geometryGate: StreetGeometryGate | undefined;
  let readPriority: StreetGeometryStreamingPriority | undefined;
  let readOccluder: StreetGeometryGate["occludes"];
  let readAdmissionScope: object | undefined;
  let stockOrder: { job: (typeof structures)[number]; group: number }[] | undefined;
  let rankedOrderApplied = false;
  const jobs = new Map<string, StreetDeferredGeometry>();
  if (geometryStreaming)
    for (const [id, batch] of structures) {
      const bounds = batch.map(structureBounds).filter((bounds) => bounds !== undefined);
      if (
        bounds.length !== batch.length ||
        batch.some(
          (asset) => asset.interior || asset.kind === "water" || roadBridgeDrawable(asset.name),
        )
      )
        continue;
      jobs.set(id, {
        bounds,
        detail: fine.get(id),
        // Both decode paths always produce instances, which planar reflection skips.
        reflectionIneligible: batch[0].batchStreams || batchShapes.has(id) ? true : undefined,
        minimumPixels: cached.has(id)
          ? streetGeometryStreaming.residentDetailPixels
          : streetGeometryStreaming.detailPixels,
      });
    }
  const streamBounds = new WeakMap<StreetAsset, Bounds | null>();
  function isRankedRead([id, batch]: (typeof structures)[number]) {
    if (!priorityCamera || !readPriority) return false;
    const known = readPriorityRanks.get(id);
    if (known !== undefined) return known;
    const job = jobs.get(id);
    const ranked =
      !cached.has(id) &&
      job !== undefined &&
      !batch.some(({ name }) => rollerDrawable.test(name)) &&
      isDistantStreetGeometryOccluded(
        job,
        priorityCamera.eye,
        streetWebgpuOcclusion.minimumObjectDepthMeters,
        readPriority.occludes,
      );
    readPriorityRanks.set(id, ranked);
    return ranked;
  }
  function applyReadPriorityAt(index: number) {
    if (!stockOrder || rankedOrderApplied || !readPriority) return false;
    // The prefix before the first hidden job keeps its stock order.
    rankedOrderApplied = reorderStreetReadPriority(stockOrder, structures, isRankedRead, index);
    return rankedOrderApplied;
  }
  function restoreReadPriorityOrder() {
    if (stockOrder && rankedOrderApplied) {
      reorderStreetReadPriority(stockOrder, structures, () => false);
      rankedOrderApplied = false;
    }
  }
  function refreshReadPriority() {
    restoreReadPriorityOrder();
    readPriority = geometryStreaming?.priority?.();
    readOccluder = geometryStreaming?.occluder();
    if (geometryGate)
      Object.assign(geometryGate, streetGeometryDepthAdmission(readOccluder, readPriority));
    readPriorityRanks.clear();
    readAdmissionScope = geometryStreaming?.admissionScope?.();
  }
  function geometryPriorityTier(id: string) {
    return [
      foreground && !foreground.supportIds.includes(id),
      offscreenStructures.has(id),
      foreground && garageExterior.has(id),
      geometryStreaming && !occluderSeeds.has(id),
      geometryStreaming && fine.has(id),
      geometryStreaming && !coarse.has(id),
    ].reduce((key, flag) => key * 2 + Number(Boolean(flag)), 0);
  }
  function orderWork() {
    // Keep stock tie order if the previous camera had an active ranking.
    restoreReadPriorityOrder();
    priorityCamera = getCamera?.();
    geometryGate =
      priorityCamera && geometryStreaming
        ? {
            view: priorityCamera,
            visible: streetGeometryFrustum(priorityCamera),
            approach: streetGeometryApproach(priorityCamera),
            ...streetGeometryDepthAdmission(geometryStreaming.occluder()),
            admits: geometryStreaming.admit,
          }
        : undefined;
    resumeDeferred();
    priority = priorityCamera
      ? streetLoadPriority(priorityCamera)
      : (bounds) =>
          Math.max(0, bounds[0] - x, x - bounds[3]) ** 2 +
          Math.max(0, bounds[1] - y, y - bounds[4]) ** 2;
    offscreenStructures.clear();
    if (priorityCamera) {
      const inView = streetFrustum(priorityCamera);
      for (const [id, batch] of structures) {
        if (
          batch.every((asset) => {
            let bounds = streamBounds.get(asset);
            if (bounds === undefined) {
              bounds = structureBounds(asset) ?? null;
              streamBounds.set(asset, bounds);
            }
            // Keep ordinary offscreen work behind the camera's candidate reads.
            return bounds !== null && !inView(bounds, Infinity);
          })
        )
          offscreenStructures.add(id);
      }
    }
    occluderSeeds.clear();
    garageExterior.clear();
    if (geometryGate && foreground)
      for (const [id, { bounds }] of jobs) {
        if (
          !foreground.supportIds.includes(id) &&
          bounds.every(
            (box) =>
              streetDistance(box, geometryGate!.view.eye) >=
              streetWebgpuOcclusion.minimumObjectDepthMeters ** 2,
          )
        )
          garageExterior.add(id);
      }
    if (geometryGate)
      for (const [id] of structures) {
        const job = jobs.get(id);
        if (
          job &&
          !fine.has(id) &&
          job.bounds.some(
            (bounds) =>
              streetDistance(bounds, geometryGate!.view.eye) <
                streetWebgpuOcclusion.minimumObjectDepthMeters ** 2 &&
              geometryGate!.visible(bounds, Infinity),
          )
        )
          occluderSeeds.add(id);
      }
    // Only the legacy LOD order looks up other jobs' distance scores.
    const priorities = geometryStreaming
      ? undefined
      : new Map(structures.map((job) => [job[0], objectPriority(job)]));
    const rank = (job: (typeof structures)[number]) => {
      if (!priorities) return objectPriority(job);
      const [id] = job;
      const base = priorities.get(id)!;
      const finer = preferred.get(id);
      const authored = wantedAuthoredDetail(id, priorityCamera);
      const authoredPriority = authored ? priorities.get(authored[0]) : undefined;
      const initial = authoredPriority === undefined ? base : Math.max(base, authoredPriority + 1);
      return finer
        ? Math.max(
            initial,
            ...finer.map((job) => (priorities.has(job[0]) ? priorities.get(job[0])! + 1 : base)),
          )
        : initial;
    };
    const ordered = structures.map((job) => {
      const [id] = job;
      // Preserve the ordinary fallback and foreground tiers. A hidden
      // proof only lowers priority within its tier.
      const group = geometryPriorityTier(id);
      return { job, group, distance: rank(job) };
    });
    ordered.sort((a, b) => a.group - b.group || a.distance - b.distance);
    for (const [index, { job }] of ordered.entries()) structures[index] = job;
    stockOrder = geometryStreaming?.priority ? ordered : undefined;
    refreshReadPriority();
    notifyPending();
  }
  orderWork();
  const prefetching = new Set<string>();
  type MeshLookup = {
    key: string;
    result: Promise<StreetChunk | undefined>;
    input: "cache" | "ready" | "unavailable";
    readyAt?: number;
  };
  const meshLookups = new Map<string, MeshLookup>();
  let cacheSlots = streetBudgets.cachedStructures;
  function lookupMesh(id: string, batch: StreetAsset[], resource: string) {
    let lookup = meshLookups.get(id);
    const asset = batch[0];
    if (!lookup && assetCache && cacheSlots > 0 && asset.indexed && asset.kind !== "foliage") {
      cacheSlots--;
      // A spatial batch can contain different placements at the streaming boundary.
      const members =
        asset.kind === "prop"
          ? batch
              .map((row) => `${row.instance[0].toString(16)}-${row.at}`)
              .sort()
              .join(",")
          : "";
      const aggregate =
        asset.kind === "skyline" && (asset.aggregate || districtAggregate.test(asset.name));
      const deckSchema = roadBridgeDrawable(asset.name)
        ? withMaterials
          ? `:bridge-material-v${streetMeshCacheVersions.bridgeMaterial}`
          : ":bridge-material"
        : "";
      const groupSchema = indexedRootShape(asset) && !asset.parts ? ":root-group" : "";
      const tintSchema =
        asset.kind === "prop" &&
        !asset.batchStreams &&
        (withMaterials || batch.some((row) => row.placement?.tintSelector !== undefined))
          ? `:instance-tint-v${streetMeshCacheVersions.instanceTint}`
          : "";
      const boundsSchema =
        asset.kind === "prop" && !asset.batchStreams
          ? `:instance-bounds-v${streetMeshCacheVersions.instanceBounds}`
          : "";
      const normalSchema =
        withMaterials && asset.kind === "skyline"
          ? `:skyline-normals-v${streetMeshCacheVersions.skylineNormals}`
          : withMaterials && asset.kind === "prop" && batchShapes.has(id)
            ? `:placed-normals-v${streetMeshCacheVersions.placedNormals}`
            : "";
      const kind = asset.kind ?? "structure";
      const version =
        withMaterials && (kind === "structure" || kind === "prop" || aggregate)
          ? streetMeshCacheVersions.materialObject
          : streetMeshCacheVersions.object;
      const rollerSchema = rollerDrawable.test(asset.name)
        ? `:roller-v${streetMeshCacheVersions.roller}`
        : "";
      const fontSchema =
        signFont && signVariant(asset) ? `:sign-font-v${streetMeshCacheVersions.signFont}` : "";
      const affineSchema = asset.affineProps
        ? `:affine-canopy-v${streetMeshCacheVersions.affineCanopy}`
        : "";
      const waterSchema =
        kind === "water" ? `:inland-water-v${streetMeshCacheVersions.inlandWater}` : "";
      // Road drawables can take the parallax material path, so rebuild them once.
      const roadSchema =
        kind === "road" && withMaterials
          ? `:road-material-v${streetMeshCacheVersions.roadMaterial}`
          : "";
      const key = `object-v${version}:${Number(withMaterials)}:${id}:${resource}:${asset.geometryDescriptor ?? ""}:${kind}:${members}${asset.drawable === undefined ? "" : `:${asset.drawable}`}${aggregate ? ":aggregate" : ""}${deckSchema}${groupSchema}${tintSchema}${boundsSchema}${rollerSchema}${fontSchema}${affineSchema}${waterSchema}${roadSchema}${normalSchema}`;
      const pending: MeshLookup = { key, result: assetCache.get("mesh", key), input: "cache" };
      lookup = pending;
      meshLookups.set(id, pending);
      void pending.result.then(
        (mesh) => {
          pending.input = mesh ? "ready" : "unavailable";
          if (mesh && streetWorkerActivityTrace?.enabled) pending.readyAt = streetPipelineClock();
          notifyGeometryInput();
        },
        () => {
          pending.input = "unavailable";
          notifyGeometryInput();
        },
      );
    }
    return lookup;
  }
  const detailDeadline = performance.now() + 300;
  let detailWork: Promise<void> | undefined;
  let foregroundObjects = 0;
  let primeDepth = Boolean(geometryStreaming && !known.length && occluderSeeds.size);
  let primeGarage = Boolean(foreground?.supportIds.every((id) => cached.has(id)));
  function mayRead(id: string) {
    const job = jobs.get(id);
    if (cached.has(id) || foreground?.supportIds.includes(id) || !job || !geometryGate) return true;
    Object.assign(
      geometryGate,
      streetGeometryDepthAdmission(geometryStreaming?.occluder(), geometryStreaming?.priority?.()),
    );
    return allowsStreetGeometry(job, geometryGate);
  }
  function resumeDeferred() {
    if (!deferred.size) return false;
    if (geometryGate)
      Object.assign(
        geometryGate,
        streetGeometryDepthAdmission(
          geometryStreaming?.occluder(),
          geometryStreaming?.priority?.(),
        ),
      );
    let resumed = false;
    for (const [id, { job, bounds }] of deferred) {
      if (geometryGate && !allowsStreetGeometry(jobs.get(id)!, geometryGate)) continue;
      const key = resourceKey(job[1][0]);
      const entry = structuresByResource.get(key);
      if (entry) entry.remaining++;
      else structuresByResource.set(key, { remaining: 1, debugId: ++resourceSequence });
      if (bounds) boxes.set(id, bounds);
      structures.push(job);
      deferred.delete(id);
      resumed = true;
    }
    return resumed;
  }
  function hold(job: (typeof structures)[number], key: string) {
    const [id] = job;
    deferred.set(id, { job, bounds: boxes.get(id) });
    const entry = structuresByResource.get(key)!;
    if (!--entry.remaining) structuresByResource.delete(key);
    boxes.delete(id);
  }
  function structureOrderChanged() {
    return (
      getCamera?.() !== priorityCamera ||
      geometryStreaming?.priority?.() !== readPriority ||
      geometryStreaming?.occluder() !== readOccluder ||
      geometryStreaming?.admissionScope?.() !== readAdmissionScope
    );
  }
  function updateStructureOrder() {
    if (getCamera?.() !== priorityCamera) {
      orderWork();
      return;
    }
    const rankedChanged = geometryStreaming?.priority?.() !== readPriority;
    if (rankedChanged) refreshReadPriority();
    else readOccluder = geometryStreaming?.occluder();
    if (resumeDeferred()) orderWork();
    else if (rankedChanged) notifyPending();
    readAdmissionScope = geometryStreaming?.admissionScope?.();
  }
  const protectedLodChildren = new Set<string>();
  for (const replacements of preferred.values())
    for (const [id] of replacements) protectedLodChildren.add(id);
  for (const replacement of authoredPreferred.values())
    if (replacement) protectedLodChildren.add(replacement.job[0]);
  type StructureJob = (typeof structures)[number];
  function independentlyDecodable([id, batch]: StructureJob) {
    const asset = batch[0];
    return (
      batch.length === 1 &&
      asset.placement &&
      (!asset.kind || asset.kind === "structure") &&
      !asset.interior &&
      !asset.aggregate &&
      !asset.batchStreams &&
      !asset.affineProps &&
      !coarse.has(id) &&
      !protectedLodChildren.has(id) &&
      !rollerDrawable.test(asset.name) &&
      !roadBridgeDrawable(asset.name) &&
      (!showPending || boxes.has(id))
    );
  }
  function geometryInput([id, [asset]]: StructureJob): GeometryInputState {
    const lookup = meshLookups.get(id)?.input;
    if (lookup === "cache" || lookup === "ready") return lookup;
    return structuresByResource.get(resourceKey(asset))?.input ?? "unrequested";
  }
  let bypassedHead: string | undefined;
  let headBypasses = 0;
  let bypasses = 0;
  let waitedForHead: string | undefined;
  let terrainTail: Promise<void> | undefined;
  let terrainTailDone = false;
  let admissionChanged = false;
  while (true) {
    if (!active()) return { wanted, meshes, skipped };
    if (
      !detailWork &&
      (foregroundObjects >= streetGeometryStreaming.foregroundImmediateMeshes ||
        performance.now() > detailDeadline)
    ) {
      detailWork = loadDetail();
      void detailWork.catch(() => {});
    }
    if (!terrainTail && getCamera?.() !== priorityCamera) {
      await waitForGeometry(loadVisibleBase());
      if (!active()) return { wanted, meshes, skipped };
    }
    if (structureOrderChanged()) updateStructureOrder();
    else if (admissionChanged && resumeDeferred()) orderWork();
    admissionChanged = false;
    if (!structures.length) {
      if (terrainTailDone) break;
      if (!terrainTail) {
        detailWork ??= loadDetail();
        void detailWork.catch(() => {});
        terrainTail = loadQueuedBase(false)
          .then(() => detailWork)
          .then(() => {
            terrainTailDone = true;
          });
      }
      const watchAdmission = geometryStreaming?.watchAdmission;
      if (deferred.size && watchAdmission) {
        // Terrain can keep this region busy after its geometry queue drains.
        let unwatch: (() => void) | undefined;
        try {
          await waitForGeometry(
            Promise.race([
              terrainTail,
              new Promise<void>((resolve) => {
                unwatch = watchAdmission(() => {
                  admissionChanged = true;
                  resolve();
                });
              }),
            ]),
          );
        } finally {
          unwatch?.();
        }
      } else await waitForGeometry(terrainTail);
      continue;
    }
    applyReadPriorityAt(0);
    const headJob = structures[0];
    const [headId, [head]] = headJob;
    if (primeGarage && foreground && garageExterior.has(headId)) {
      primeGarage = false;
      primeDepth = false;
      flush(1);
      reportGeometryQueue("foreground", structures.length, 0, 0, bypasses, headId);
      const end = streetWorkerActivityTrace?.("Wait for geometry foreground", headId);
      await foreground.waitForProof().finally(end);
      continue;
    }
    if (
      primeDepth &&
      !primeGarage &&
      !occluderSeeds.has(headId) &&
      !foreground?.supportIds.includes(headId)
    ) {
      primeDepth = false;
      if (foregroundObjects && !readPriority && !geometryStreaming!.occluder()) {
        // Publish the foreground before spending archive slots on distant objects.
        flush(1);
        reportGeometryQueue("depth", structures.length, 0, 0, bypasses, headId);
        const end = streetWorkerActivityTrace?.("Wait for geometry depth", headId);
        await geometryStreaming!.waitForDepth().finally(end);
        continue;
      }
    }
    if (!mayRead(headId)) {
      reportGeometryQueue("admission", structures.length, 0, 0, bypasses, headId);
      hold(structures.shift()!, resourceKey(head));
      continue;
    }
    const visibleQueued = !offscreenStructures.has(headId);
    const preferUnoccluded = !isRankedRead(headJob);
    const prefetchCamera = priorityCamera;
    const prefetchPriority = readPriority;
    for (let index = 0; index < structures.length; index++) {
      if (prefetching.size >= streetBudgets.geometryReads) break;
      applyReadPriorityAt(index);
      const job = structures[index];
      const [id, batch] = job;
      if (visibleQueued && offscreenStructures.has(id)) break;
      if (!mayRead(id) || cached.has(id)) continue;
      if (geometryStreaming) {
        if (
          (primeGarage && garageExterior.has(id)) ||
          (primeDepth &&
            !primeGarage &&
            !occluderSeeds.has(id) &&
            !foreground?.supportIds.includes(id))
        )
          break;
        if (fine.has(id) && !fine.has(headId)) break;
      } else if (preferred.has(id) || wantedAuthoredDetail(id, priorityCamera)) continue;
      if (preferUnoccluded && isRankedRead(job)) continue;
      const shapeKey = batchShapes.get(id);
      if (shapeKey && placedShapes.has(shapeKey)) continue;
      const asset = batch[0];
      const key = resourceKey(asset),
        entry = structuresByResource.get(key)!;
      if (entry.blocks || prefetching.has(key)) continue;
      prefetching.add(key);
      const lookup = lookupMesh(id, batch, key);
      void (async () => {
        try {
          if (
            lookup &&
            ((await lookup.result) ||
              !active() ||
              getCamera?.() !== prefetchCamera ||
              geometryStreaming?.priority?.() !== prefetchPriority ||
              !mayRead(id))
          )
            return;
          await loadResource(asset, entry);
        } finally {
          // Release cache hits before the waiting queue checks its read budget again.
          prefetching.delete(key);
        }
      })().catch(() => {});
    }
    let selected = 0;
    const headInput = cached.has(headId) ? "ready" : geometryInput(headJob);
    const headWaiting = headInput === "cache" || headInput === "archive";
    if (progress && ((preferReadyGeometry && headWaiting) || streetWorkerActivityTrace?.enabled)) {
      if (bypassedHead !== headId) {
        bypassedHead = headId;
        headBypasses = 0;
      }
      const headTier = geometryPriorityTier(headId);
      const afterForeground =
        foregroundObjects >= streetGeometryStreaming.foregroundImmediateMeshes &&
        !primeDepth &&
        !primeGarage;
      const mayBypass = afterForeground && independentlyDecodable(headJob);
      let sameTier = true;
      let pendingAlternative = false;
      const lookahead = structures
        .slice(1, streetGeometryStreaming.geometryLookaheadJobs + 1)
        .map((job, index) => {
          const [id] = job;
          sameTier &&=
            geometryPriorityTier(id) === headTier && isRankedRead(job) === isRankedRead(headJob);
          const input = geometryInput(job);
          const independent = Boolean(
            mayBypass && sameTier && independentlyDecodable(job) && !cached.has(id) && mayRead(id),
          );
          pendingAlternative ||= independent && (input === "cache" || input === "archive");
          return { job: index + 1, input, sameTier, independent };
        });
      const remaining =
        preferReadyGeometry && mayBypass
          ? streetGeometryStreaming.geometryBypassesPerHead - headBypasses
          : 0;
      const plan = planReadyGeometry(headInput, lookahead, remaining);
      const orderBlock = headWaiting
        ? !afterForeground
          ? "foreground"
          : !mayBypass
            ? "protected"
            : !preferReadyGeometry
              ? "strict-order"
              : !remaining
                ? "bypass-limit"
                : undefined
        : undefined;
      reportGeometryQueue(
        headInput,
        structures.length,
        plan.ready,
        plan.eligible,
        bypasses,
        headId,
        orderBlock,
      );
      if (plan.next !== undefined) {
        selected = plan.next;
        headBypasses++;
        bypasses++;
        if (streetWorkerActivityTrace?.enabled)
          streetWorkerActivityTrace("Dispatch ready geometry", structures[selected][0])();
      } else if (
        remaining > 0 &&
        waitedForHead !== headId &&
        pendingAlternative &&
        (headInput === "cache" || headInput === "archive")
      ) {
        waitedForHead = headId;
        const changed = (geometryInputChanged ??= Promise.withResolvers<void>());
        let timeout: ReturnType<typeof setTimeout> | undefined;
        const end = streetWorkerActivityTrace?.("Compare ready geometry", headId);
        try {
          await waitForGeometry(
            Promise.race([
              changed.promise,
              new Promise<void>((resolve) => {
                timeout = setTimeout(
                  resolve,
                  streetGeometryStreaming.geometryBypassMaximumWaitMilliseconds,
                );
              }),
            ]),
          );
        } finally {
          clearTimeout(timeout);
          end?.();
        }
        continue;
      }
    }
    const [job] = structures.splice(selected, 1);
    const [id, batch] = job;
    const asset = batch[0];
    const key = resourceKey(asset);
    if (!geometryStreaming && !cached.has(id) && hasPreferred(id)) {
      const entry = structuresByResource.get(key)!;
      if (!--entry.remaining) structuresByResource.delete(key);
      boxes.delete(id);
      remainingDone();
      continue;
    }
    const wantedIndex = wanted.length;
    wanted.push(id);
    if (!cached.has(id)) {
      const entry = structuresByResource.get(key)!;
      if (!active()) return { wanted, meshes, skipped };
      const shapeKey = batchShapes.get(id);
      const later = shapeKey ? (shapeUses.get(shapeKey) ?? 1) - 1 : 0;
      if (shapeKey) shapeUses.set(shapeKey, later);
      const lookup = lookupMesh(id, batch, key);
      function reconsiderBypassed() {
        if (!selected) return false;
        if (structureOrderChanged()) {
          wanted.splice(wantedIndex, 1);
          structures.splice(selected, 0, job);
          return true;
        }
        if (mayRead(id)) return false;
        wanted.splice(wantedIndex, 1);
        hold(job, key);
        return true;
      }
      if (lookup) {
        if (lookup.readyAt !== undefined)
          streetWorkerActivityTrace?.("Wait for geometry selection", id, lookup.readyAt)();
        const endCache =
          lookup.input === "cache"
            ? streetWorkerActivityTrace?.("Wait for geometry cache", id)
            : undefined;
        const saved = await waitForGeometry(
          endCache ? lookup.result.finally(endCache) : lookup.result,
        );
        if (!active()) return { wanted, meshes, skipped };
        if (saved && reconsiderBypassed()) continue;
        if (saved) {
          meshLookups.delete(id);
          if (shapeKey && !later) takeShape(shapeKey);
          if (shapeKey && saved.instances)
            saved.geometryKey = `placed:${Number(withMaterials)}:${shapeKey}`;
          saved.modelName ??= asset.name;
          saved.placementLod = asset.placementLod;
          if (asset.kind === "prop" && !asset.batchStreams)
            saved.drawDistance = Math.max(...batch.map(propDrawDistance));
          if (bridgeDeckProxy(asset.name) && saved.kind !== "skyline")
            saved.drawDistance = bridgeHorizon;
          recordStreetGeometryReady(saved);
          meshes.push(saved);
          resolved.add(id);
          boxes.delete(id);
          if (!--entry.remaining) structuresByResource.delete(key);
          remainingDone();
          flush(foregroundObjects++ < streetGeometryStreaming.foregroundImmediateMeshes ? 1 : 6);
          continue;
        }
      }
      if (showPending && asset.indexed && !boxes.has(id) && asset.placement) {
        const metadata = await waitForGeometry(
          indexedMetadata(archive, asset).catch(() => undefined),
        );
        if (!active()) return { wanted, meshes, skipped };
        const localBounds = metadata && readIndexedBounds(metadata, asset.name);
        const bounds = localBounds && structureBounds({ ...asset, localBounds });
        if (bounds) {
          boxes.set(id, bounds);
          notifyPending({ id, bounds, kind: asset.kind, archive: entry.debugId });
        }
      }
      // Cache and metadata lookups can yield to a new camera or depth sample.
      if (geometryStreaming) {
        if (structureOrderChanged()) {
          // Reconsider this job with the waiting queue before starting its
          // archive read. The cache result can be reused if it moves back.
          structures.unshift(job);
          updateStructureOrder();
          applyReadPriorityAt(0);
          if (structures[0] !== job) {
            wanted.splice(wantedIndex, 1);
            if (shapeKey) shapeUses.set(shapeKey, later + 1);
            continue;
          }
          structures.shift();
        }
        if (!mayRead(id)) {
          meshLookups.delete(id);
          wanted.splice(wantedIndex, 1);
          hold(job, key);
          if (shapeKey) shapeUses.set(shapeKey, later + 1);
          continue;
        }
      }
      meshLookups.delete(id);
      let decoded: StreetChunk | undefined;
      decoding = id;
      reportRead();
      try {
        if (entry.readyAt !== undefined && (!shapeKey || !placedShapes.has(shapeKey)))
          streetWorkerActivityTrace?.("Wait for geometry selection", id, entry.readyAt)();
        if (asset.batchStreams) {
          const key = streamKey(asset.batchStreams);
          let placement = placementBatches.get(key);
          if (!placement && !asset.affineProps) {
            placement = drawableBlocks(archive, asset.batchStreams);
            placementBatches.set(key, placement);
          }
          decoded = await waitForGeometry(
            loadPropBatch(archive, asset, loadResource(asset, entry), placement, withMaterials),
          );
        } else if (shapeKey) {
          let mesh = takeShape(shapeKey);
          if (!mesh) {
            const resource = loadResource(asset, entry);
            const trace = streetWorkerActivityTrace;
            const endInputs = trace?.enabled ? trace("Wait for drawable inputs", id) : undefined;
            const blocks = await waitForGeometry(
              endInputs ? resource.finally(endInputs) : resource,
            );
            const endDecode = trace?.enabled ? trace("Decode drawable geometry", id) : undefined;
            try {
              mesh = loadPlacedShape(
                asset,
                blocks,
                withMaterials,
                sharedShapeTint(batch),
                signFont,
                sharedPlacementLayer(batch),
              );
            } finally {
              endDecode?.();
            }
          }
          mesh.geometryKey = `placed:${Number(withMaterials)}:${shapeKey}`;
          if (later && keepShape(shapeKey, mesh)) mesh = structuredClone(mesh);
          decoded = await waitForGeometry(
            loadPlacedBatch(id, batch, (range) => instanceTable(range, asset.indexed), mesh),
          );
        } else {
          decoded = await waitForGeometry(
            loadStreetAsset(
              archive,
              asset,
              withMaterials,
              asset.placement ? undefined : instanceTable(asset.instance, asset.indexed),
              loadResource(asset, entry),
            ),
          );
        }
      } catch {
        if (publicationFailure) throw publicationFailure.error;
        skipped++;
      } finally {
        decoding = undefined;
        reportRead();
      }
      if (!active()) return { wanted, meshes, skipped };
      if (selected && !mayRead(id)) {
        wanted.splice(wantedIndex, 1);
        if (decoded && lookup)
          assetCache?.put("mesh", lookup.key, decoded, cachedMeshBytes(decoded));
        hold(job, key);
        continue;
      }
      if (decoded) {
        recordStreetGeometryReady(decoded);
        if (bridgeDeckProxy(asset.name) && decoded.kind !== "skyline")
          decoded.drawDistance = bridgeHorizon;
        if (lookup) assetCache?.put("mesh", lookup.key, decoded, cachedMeshBytes(decoded));
        meshes.push(decoded);
        resolved.add(id);
      }
      if (boxes.delete(id) && !decoded) notifyPending();
      if (!--entry.remaining) structuresByResource.delete(key);
      remainingDone();
      flush(
        decoded && foregroundObjects++ < streetGeometryStreaming.foregroundImmediateMeshes ? 1 : 6,
      );
    }
  }
  reportGeometryQueue("idle", 0, 0, 0, bypasses);
  for (const id of deferred.keys()) {
    remainingDone();
    const shape = batchShapes.get(id);
    if (!shape) continue;
    const later = (shapeUses.get(shape) ?? 1) - 1;
    shapeUses.set(shape, later);
    if (!later) takeShape(shape);
  }
  geometryStreaming?.deferred([...deferred.keys()].map((id) => jobs.get(id)!));
  if (deferred.size) notifyPending();
  const prepared = await (earlyFlight && waitForGeometry(earlyFlight.plan));
  if (!active()) return { wanted, meshes, skipped };
  if (terrainError) {
    flush(1);
    // The caller keeps resident chunks when metadata could not be fetched.
    throw terrainError;
  }
  const view = getCamera?.();
  if (view?.flightTerrain) {
    const plan = prepared && view === earlyFlight?.view ? prepared : await planFlightTerrain(view);
    if (!active()) return { wanted, meshes, skipped };
    const sources = plan?.sources ?? emptyTerrain;
    const selected = plan?.cells ?? [];
    if (plan && plan !== prepared) publishFlightTerrain(selected, sources);
    const complete = startWork(
      "remaining",
      selected.filter((cell) => pendingBase(cell, sources)).length,
    );
    for (let start = 0; start < selected.length && active(); start += streetBudgets.terrainReads) {
      await Promise.all(
        selected.slice(start, start + streetBudgets.terrainReads).map(async (cell) => {
          await loadBaseCell(cell, sources, complete);
          if (active()) flush(3);
        }),
      );
    }
  }
  const flightDetail = terrainObserver?.flightDetail;
  if (flightDetail && !surfaceOnly) {
    // The near path has already published. Keep admitted extra cells while
    // their coarse owners survive, and discover additional detail off the tail.
    const nearIds = new Set(near.map(cellId));
    const coarseWanted = new Set(wanted);
    const candidates = cells.filter((cell) => {
      const id = cellId(cell);
      return !nearIds.has(id) && coarseWanted.has(id) && tileBounds.has(id);
    });
    const details = new Set<string>();
    for (const cell of candidates) {
      const id = `${cellId(cell)}:detail`;
      if (!view?.flightTerrain || !cached.has(id)) continue;
      wanted.push(id);
      details.add(id);
    }
    let running: Promise<void> | undefined;
    let previousView: StreetStreamView | undefined;
    flightDetail.defer((current) => {
      const view = getCamera?.();
      if (!view?.flightTerrain || view === previousView || running || !current()) return;
      previousView = view;
      running = (async () => {
        while (current()) {
          refreshTerrainView();
          if (!baseView?.flightTerrain) break;
          const cell = candidates
            .filter((cell) => !details.has(`${cellId(cell)}:detail`) && baseVisible(cell))
            .sort((a, b) => terrainCellPriority(a) - terrainCellPriority(b))[0];
          if (!cell) break;
          const id = `${cellId(cell)}:detail`;
          const source = sources.get(cellId(cell))!;
          let mesh: StreetChunk | undefined;
          try {
            const high = await flightDetail.discover(cell, source.assets, current);
            if (!current()) break;
            refreshTerrainView();
            if (!baseView?.flightTerrain || !baseVisible(cell)) continue;
            const { detail } = nativeTerrainCells([...source.assets, ...high]);
            if (Object.keys(detail).length)
              mesh = await decodeTerrainCell(...cell, source, true, detail, current);
          } catch {
            // Keep the complete coarse cell if the optional detail read fails.
          }
          if (!current()) break;
          refreshTerrainView();
          if (!baseView?.flightTerrain || !baseVisible(cell)) continue;
          details.add(id);
          if (mesh) flightDetail.publish(mesh);
          // Let a newly requested foreground region cancel this worker tail.
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      })().finally(() => {
        previousView = baseView;
        running = undefined;
      });
      void running.catch(() => {});
    });
  }
  return { wanted, meshes, skipped };
}

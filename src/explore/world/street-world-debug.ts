import type { StreetMeshDebugDraw } from "../webgpu/street-webgpu-preview";
import { vehiclePropPaintEffects } from "../materials/street-material-constants";
import { streetCameraClipDepths } from "../view/street-camera-projection.hot";
import {
  streetMeshDebugRange,
  type TerrainStreamingPage,
} from "../inspection/street-terrain-debug";
import { streetTerrainStreamingViewportPages } from "../inspection/street-culling-debug-constants";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetChunk } from "../assets/street-mesh";
import { streetInteriorCubePrefix } from "../environment/street-cube-texture";
import type { Bounds } from "../../map/native-spatial";
import {
  authoredDiffusePrefix,
  detailAtlasSlicePrefix,
  dynamicTerrainPrefix,
  terrainTexturePrefix,
  terrainNormalPrefix,
} from "../terrain/street-terrain-material";
import {
  streetDistance,
  streetFrustum,
  streetFocusPriority,
  streetTerrainFrustum,
  type StreetPendingBox,
  type StreetStreamView,
} from "../streaming/street-priority";
import { streetWaterHeightCoveragePrefix } from "../water/street-water-constants";
import { waterHeightCoverageKey } from "../water/street-inland-water";
import { canopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type { StreamingDebugItem } from "./street-world-types";
import {
  staticLayerTextures,
  roomGlassTextures,
  roomSurfaceTextures,
} from "./street-world-material-inputs";
import { comparePriority, compareKeys } from "./street-world-visibility.hot";
import { type StreetWorld } from "./street-world";
import { propLayerTextures } from "./street-world-render-inputs.hot";

export interface StreetWorldDebugMethods {
  installTerrainPlan(tiles: StreetPendingBox[]): void;
  setCullingDebug(terrain: boolean, meshes: boolean): void;
  meshDebugView(
    closeup: boolean,
    zoom?: number,
  ):
    | {
        camera: {
          flightTerrain: boolean;
          eye: readonly [number, number, number];
          yaw: number;
          pitch: number;
          aspect: number;
          pixelHeight?: number;
          fov?: number;
          nearPlane?: number;
          farPlane?: number;
          distantCanopy?: boolean;
        };
        meshes: { mesh: StreetChunk; draws: StreetMeshDebugDraw[] }[];
        localEye: readonly [number, number, number];
        depth: readonly [number, number];
        range: number;
        occlusion: boolean;
        native: boolean;
      }
    | undefined;
  paintMeshMap(
    canvas: HTMLCanvasElement,
    view: NonNullable<ReturnType<StreetWorld["meshDebugView"]>>,
  ): void;
  terrainDebugView():
    | {
        camera: {
          eye: readonly [number, number, number];
          flightTerrain: boolean;
          yaw: number;
          pitch: number;
          aspect: number;
          pixelHeight?: number;
          fov?: number;
          nearPlane?: number;
          farPlane?: number;
          distantCanopy?: boolean;
        };
        pendingImagery: boolean;
        tiles: {
          id: string;
          bounds: Bounds;
          visible: boolean;
          resident: boolean;
          rendered: boolean;
          detail: boolean;
        }[];
      }
    | undefined;
  setTerrainStreamingDebug(enabled: boolean, tint: boolean): void;
  terrainStreamingDebugView():
    | { camera: StreetStreamView; pages: TerrainStreamingPage[] }
    | undefined;
  streamingDebugRow(item: StreamingDebugItem, rank: number): TerrainStreamingPage;
  installPending(boxes: StreetPendingBox[]): boolean;
  installGeometryRead(
    id: string | undefined,
    archives: number[],
    terrain?: StreetPendingBox[],
    terrainFailures?: string[],
  ): boolean;
}

export const streetWorldDebug: StreetWorldDebugMethods & ThisType<StreetWorld> = {
  installTerrainPlan(tiles: StreetPendingBox[]) {
    this.terrainPlan = tiles;
  },

  setCullingDebug(terrain: boolean, meshes: boolean) {
    this.webgpuPreview?.setTerrainDebug(terrain);
    this.legacyTerrainDraws = terrain && !this.webgpuPreview ? new Set() : undefined;
    this.terrainThumbnails.setEnabled(terrain);
    this.webgpuPreview?.setMeshDebug(meshes);
    this.meshDebugEnabled = meshes;
    if (!meshes) this.meshDebugFrame = undefined;
  },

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
  },

  paintMeshMap(
    canvas: HTMLCanvasElement,
    view: NonNullable<ReturnType<StreetWorld["meshDebugView"]>>,
  ) {
    this.webgpuPreview?.paintMeshMap(
      canvas,
      view.localEye,
      view.range,
      view.depth,
      view.meshes,
      view.camera.nearPlane,
    );
  },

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
  },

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
  },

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
  },

  streamingDebugRow(item: StreamingDebugItem, rank: number): TerrainStreamingPage {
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
        check(authoredDiffusePrefix + span.room.projected);
        const optics = this.webgpuPreview && span.room.optics;
        if (optics) {
          check(streetInteriorCubePrefix + optics.lightCube);
          if (optics.normal) check(terrainNormalPrefix + optics.normal);
          for (const id of new Set(roomSurfaceTextures(optics))) check(id);
        } else if (span.room.glass) for (const id of roomGlassTextures(span.room.glass)) check(id);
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
  },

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
  },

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
  },
};

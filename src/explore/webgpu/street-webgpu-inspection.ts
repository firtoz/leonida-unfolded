import type { StreetInspectionRegionResult } from "../inspection/street-frame-inspector";
import type { StreetSceneDraws } from "../inspection/street-draw-chart";
import {
  StreetFrameInspector,
  type StreetInspectionRegion,
  type StreetInspectionView,
  type StreetStreamingTints,
} from "../inspection/street-frame-inspector";
import { StreetFrameInspectorTextureReader } from "../inspection/street-frame-inspector-texture";
import { StreetWebgpuMeshMap, type StreetMeshMapItem } from "./street-webgpu-mesh-map";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { StreetChunk } from "../assets/street-mesh";
import { decalBlend } from "./street-webgpu-pipeline-types";
import type { StreetMeshDebugDraw } from "./street-webgpu-resources";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";

export interface StreetWebgpuInspectionMethods {
  frameInspection(): StreetFrameInspector;
  captureFrameInspection(listener: Parameters<StreetFrameInspector["capture"]>[0]): void;
  setFrameInspectionView(view: StreetInspectionView, onUnavailable?: () => void): void;
  setStreamingTints(tints?: StreetStreamingTints): void;
  frameInspectionBounds(): DOMRect;
  captureFrameInspectionImage(): Promise<Blob | null>;
  captureNextFrameInspectionImage(redraw: () => void): Promise<Blob | null>;
  pickFrameInspectionRegion(
    region: StreetInspectionRegion,
    redraw: () => void,
  ): Promise<StreetInspectionRegionResult | undefined>;
  cancelFrameInspectionPick(): void;
  clearFrameInspection(): void;
  previewFrameTexture(
    id: string,
    layer: number,
    mip: number,
    aspect?: "color" | "alpha",
  ): Promise<ImageBitmap>;
  readonly acceptsStreamingSources: boolean;
  setWorkerFrameListener(listener?: (time: number) => void): void;
  readonly isPresenting: boolean;
  setSceneDrawListener(listener?: (counts: Readonly<StreetSceneDraws>) => void): void;
  setTerrainDebug(enabled: boolean): void;
  readonly submittedTerrain: Set<StreetChunk> | undefined;
  setMeshDebug(enabled: boolean): void;
  paintMeshMap(
    canvas: HTMLCanvasElement,
    eye: readonly [number, number, number],
    range: number,
    depth: readonly [number, number],
    meshes: readonly StreetMeshMapItem[],
    nearPlane?: number,
  ): void;
  recordMeshDebugDraw(mesh: StreetChunk, draw: StreetMeshDebugDraw): void;
  readonly submittedMeshes: Map<StreetChunk, StreetMeshDebugDraw[]> | undefined;
  readonly requestedTextureInputs: ReadonlySet<StreetTextureHandle>;
  wantsVisibleColorTexture(handle: StreetTextureHandle): boolean;
  setTextureAdmissionWake(wake: () => void): void;
  setInstancePreparationWake(wake: () => void): void;
  readonly instancePreparationStats: {
    batches?: number | undefined;
    jobs?: number | undefined;
    inputBytes?: number | undefined;
    reusedSourceBytes?: number | undefined;
    motionInputBytes?: number | undefined;
    motionUnstableSelections?: number | undefined;
    motionBudgetRejectedSelections?: number | undefined;
    outputBytes?: number | undefined;
    workerMilliseconds?: number | undefined;
    roundTripMilliseconds?: number | undefined;
    uploadedBytes: number;
    uploads: number;
    hits: number;
    savedDraws: number;
  };
  setTextureReloadRecipe(find: (handle: StreetTextureHandle) => object | undefined): void;
  setGeometryEvictionListener(listener?: (owner: string) => void): void;
}

export const streetWebgpuInspection: StreetWebgpuInspectionMethods & ThisType<StreetWebgpuPreview> =
  {
    frameInspection() {
      return (this.inspection ??= new StreetFrameInspector(
        this.device,
        (pipeline) =>
          this.inspectionDescriptors?.get(pipeline) ?? this.water.inspectionDescriptor(pipeline),
        (pipeline) => {
          const waterTint = this.water.tintDescriptor(pipeline);
          if (waterTint) return waterTint;
          const original = this.inspectionDescriptors?.get(pipeline);
          const fragment = original?.fragment;
          if (!original || !fragment) return;
          const targets = Array.from(fragment.targets);
          const target = targets[0];
          if (target?.blend !== decalBlend) return;
          return {
            ...original,
            label: "Explore blended priority tint",
            fragment: {
              ...fragment,
              constants: { ...fragment.constants, inspectionPremultiply: 1 },
              targets: [
                {
                  ...target,
                  blend: {
                    color: { ...decalBlend.color, srcFactor: "constant" },
                    alpha: decalBlend.alpha,
                  },
                },
                ...targets.slice(1),
              ],
            },
          };
        },
      ));
    },

    captureFrameInspection(listener: Parameters<StreetFrameInspector["capture"]>[0]) {
      this.frameInspection().capture(listener);
    },

    setFrameInspectionView(view: StreetInspectionView, onUnavailable?: () => void) {
      this.frameInspection().setView(view, onUnavailable);
    },

    setStreamingTints(tints?: StreetStreamingTints) {
      if (tints) this.frameInspection().setStreamingTints(tints);
      else this.inspection?.setStreamingTints();
    },

    frameInspectionBounds() {
      return "getBoundingClientRect" in this.canvas
        ? this.canvas.getBoundingClientRect()
        : new DOMRect(0, 0, this.canvas.width, this.canvas.height);
    },

    captureFrameInspectionImage() {
      const canvas = this.canvas;
      return "toBlob" in canvas
        ? new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
        : canvas.convertToBlob({ type: "image/png" });
    },

    captureNextFrameInspectionImage(redraw: () => void) {
      if (this.disposed) return Promise.resolve(null);
      return new Promise<Blob | null>((resolve) => {
        (this.inspectionImageReaders ??= []).push(resolve);
        redraw();
      });
    },

    pickFrameInspectionRegion(region: StreetInspectionRegion, redraw: () => void) {
      return this.frameInspection().pick(region, redraw);
    },

    cancelFrameInspectionPick() {
      this.inspection?.cancelProbe();
    },

    clearFrameInspection() {
      this.inspection?.clear();
    },

    async previewFrameTexture(
      id: string,
      layer: number,
      mip: number,
      aspect: "color" | "alpha" = "color",
    ) {
      const texture = this.inspection?.source(id);
      if (!texture || this.disposed)
        throw Error("Texture is no longer resident. Capture the frame again.");
      this.inspectionReader ??= new StreetFrameInspectorTextureReader(this.device);
      return this.inspectionReader.read(texture, { layer, mip, aspect });
    },

    get acceptsStreamingSources() {
      return !this.disposed;
    },

    setWorkerFrameListener(listener?: (time: number) => void) {
      this.workerFrameListener = listener;
    },
    get isPresenting() {
      return !this.disposed && ("hidden" in this.canvas ? !this.canvas.hidden : this.ready);
    },

    setSceneDrawListener(listener?: (counts: Readonly<StreetSceneDraws>) => void) {
      this.onSceneDraws = listener;
      if (!listener) this.sceneDraws = undefined;
    },

    setTerrainDebug(enabled: boolean) {
      if (enabled) this.terrainDebugDraws ??= { encoding: new Set(), submitted: new Set() };
      else this.terrainDebugDraws = undefined;
    },
    get submittedTerrain() {
      return this.terrainDebugDraws?.submitted;
    },

    setMeshDebug(enabled: boolean) {
      if (enabled) this.meshDebugDraws ??= { encoding: new Map(), submitted: new Map() };
      else {
        this.meshDebugDraws = undefined;
        this.meshMap?.dispose();
        this.meshMap = undefined;
      }
    },
    paintMeshMap(
      canvas: HTMLCanvasElement,
      eye: readonly [number, number, number],
      range: number,
      depth: readonly [number, number],
      meshes: readonly StreetMeshMapItem[],
      nearPlane?: number,
    ) {
      if (this.disposed || !this.meshDebugDraws || !this.depth) return;
      if (this.meshMap?.canvas !== canvas) {
        this.meshMap?.dispose();
        this.meshMap = new StreetWebgpuMeshMap(this.device, canvas, this.camera, this.sampler);
      }
      this.meshMap.paint(
        eye,
        range,
        depth,
        this.depth,
        meshes,
        (mesh) => this.geometry.get(mesh),
        nearPlane,
      );
    },

    recordMeshDebugDraw(mesh: StreetChunk, draw: StreetMeshDebugDraw) {
      const pending = this.meshDebugDraws!.encoding;
      const draws = pending.get(mesh);
      if (draws) draws.push(draw);
      else pending.set(mesh, [draw]);
    },
    get submittedMeshes() {
      return this.meshDebugDraws?.submitted;
    },

    get requestedTextureInputs(): ReadonlySet<StreetTextureHandle> {
      return this.missingTextureInputs;
    },
    wantsVisibleColorTexture(handle: StreetTextureHandle) {
      return this.missingVisibleColorInputs.has(handle);
    },

    setTextureAdmissionWake(wake: () => void) {
      this.textureAdmissionWake = wake;
    },

    setInstancePreparationWake(wake: () => void) {
      if (rendererReview.asyncInstanceRanges || rendererReview.garageInstanceRanges)
        this.instancePreparationWake = wake;
    },

    get instancePreparationStats() {
      return { ...this.instanceDrawStats, ...this.instancePreparation?.stats };
    },

    setTextureReloadRecipe(find: (handle: StreetTextureHandle) => object | undefined) {
      this.textureReloadRecipe = find;
    },

    setGeometryEvictionListener(listener?: (owner: string) => void) {
      this.geometryEvictionListener = listener;
    },
  };

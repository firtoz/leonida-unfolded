import type { StreetInstanceRange } from "./street-visible-instances";
import { traceExploreWorker } from "../inspection/street-worker-tracing";
import { streetShadowReceiverWorkerInputBytes } from "../lighting/street-shadow-constants";
import { streetAffineInstanceLayout } from "./street-instance-layout";
import type {
  StreetNearShadowOmission,
  StreetWebgpuShadowCaster,
} from "../webgpu/street-webgpu-shadows";
import {
  streetDecalReceiverInView,
  streetShadowReceiverFootprints,
  validStreetShadowReceiverBounds,
  type collectStreetShadowReceivers,
  type StreetShadowReceiverJob,
} from "../lighting/street-shadow-receivers";
import {
  sameStreetOcclusionView,
  streetConfirmedSolidDepth,
  type StreetDepthTiles,
  type StreetSolidDepthDraw,
} from "../webgpu/street-webgpu-occlusion";
import { streetNearPlane } from "./street-grid";
import type { Bounds } from "../../map/native-spatial";
import { collisionFaces, collisionVertex } from "./street-world-collision.hot";
import { streetFrustum, type StreetStreamView } from "../streaming/street-priority";
import { poseRoller } from "./street-roller";
import { streetCameraClipOffset } from "../view/street-camera-projection.hot";
import { streetProjection } from "../view/street-destination";
import { canopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type { Chunk } from "./street-world-types";
import type { StreetWorld } from "./street-world";

export interface StreetWorldOcclusionHotMethods {
  resetInteriorCamera(): void;
  rollerButton(
    view: StreetStreamView,
  ): { id: string; x: number; y: number; open: boolean } | undefined;
  toggleRoller(id: string, now: number, duration: number): boolean;
  applyRoller({ mesh }: Chunk, closed: Float32Array, fraction: number): void;
  updateRollers(now: number): boolean;
  revokeSolidStreamingDepth(): void;
  clearGarageDepthProof(): void;
  invalidateOcclusionSupport(owner: string): void;
  invalidateRenderingDepth(): void;
  invalidateViewDepth(): void;
  reportOccludingDepth(
    camera: StreetStreamView,
    { width, height, columns, values, solid }: StreetDepthTiles,
    draws?: readonly StreetSolidDepthDraw[],
    garageShell?: true,
  ): void;
  invalidateStreamingDepth(): void;
  rollerOutsideView(camera: StreetStreamView): boolean;
  rollerOccluded(
    id: string,
    [x, y, z]: readonly [number, number, number],
    [dx, dy, dz]: readonly [number, number, number],
  ): boolean;
  takeGarageShadowFallback(): boolean;
  queueGarageShadowProof(depth: NonNullable<StreetWorld["garageDepthProof"]>): void;
  makeGarageShadowProof(
    depth: NonNullable<StreetWorld["garageDepthProof"]>,
    confirmed: Float32Array,
    exceptional: readonly Bounds[],
  ):
    | {
        camera: StreetStreamView;
        width: number;
        height: number;
        origin: readonly [number, number, number];
        excludedRanges: (
          caster: StreetWebgpuShadowCaster,
          axes: number[][],
          size: number,
        ) => readonly StreetInstanceRange[] | undefined;
        unavailable: () => void;
      }
    | undefined;
}

export const streetWorldOcclusionHot: StreetWorldOcclusionHotMethods & ThisType<StreetWorld> = {
  resetInteriorCamera() {
    this.invalidateViewDepth();
    if (!this.interiorCamera.size) return;
    this.interiorCamera.clear();
    this.visibilityPlan = undefined;
  },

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
    const rolled = view.roll ? streetCameraClipOffset(view) : undefined;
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
      const clip = rolled?.(dx, dy, dz);
      const sx = clip ? clip[0] / depth : ((dx * sin - dy * cos) * scale) / (depth * aspect),
        sy = clip ? clip[1] / depth : ((dz * ct - ahead * st) * scale) / depth;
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
  },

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
  },

  applyRoller({ mesh }: Chunk, closed: Float32Array, fraction: number) {
    const roller = mesh.roller!;
    const anchor = roller.anchor.map((n, i) => n - this.origin[i]) as [number, number, number];
    poseRoller(roller, anchor, closed, mesh.vertices, fraction);
  },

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
  },

  revokeSolidStreamingDepth() {
    if (!this.solidStreamPlan) return;
    this.solidStreamPlan = undefined;
    this.reportDepth?.(undefined, true);
  },

  clearGarageDepthProof() {
    if (!this.garageDepthProof) return;
    this.garageDepthProof = undefined;
    if (this.opaqueOcclusion?.garageSupport) this.opaqueOcclusion = undefined;
    this.textureSelectionDirty = true;
    this.invalidateStreamingDepth();
  },

  invalidateOcclusionSupport(owner: string) {
    if (
      this.solidStreamPlan?.owners.has(owner) ||
      this.opaqueOcclusion?.solidProof?.owners.has(owner) ||
      this.garageDepthProof?.draws.some((draw) => draw.owner === owner) ||
      this.garageMotionProof?.draws.some((draw) => draw.owner === owner)
    )
      this.invalidateRenderingDepth();
  },

  invalidateRenderingDepth() {
    this.reflectionMaterials++;
    this.focusCutoutProof = undefined;
    this.solidOcclusionFrame = undefined;
    this.opaqueOcclusion = undefined;
    this.garageMotionProof = undefined;
    this.invalidateStreamingDepth();
    this.clearGarageDepthProof();
    this.textureSelectionDirty = true;
  },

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
  },

  reportOccludingDepth(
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
  },

  invalidateStreamingDepth() {
    if (!this.streamDepthCamera) return;
    this.streamDepthCamera = undefined;
    this.solidStreamPlan = undefined;
    this.reportDepth?.();
  },

  rollerOutsideView(camera: StreetStreamView) {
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
  },

  rollerOccluded(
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
      for (const face of collisionFaces(this.collision, chunk, left, bottom, right, top)) {
        if (face.groundBlend || face.bounds[2] > high || face.bounds[5] < low) continue;
        const p = collisionVertex(chunk, face.a),
          q = collisionVertex(chunk, face.b),
          r = collisionVertex(chunk, face.c);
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
  },
  takeGarageShadowFallback() {
    const fallback = this.garageShadowFallback;
    this.garageShadowFallback = false;
    return fallback;
  },

  queueGarageShadowProof(depth: NonNullable<StreetWorld["garageDepthProof"]>) {
    if (this.garageReceiverBusy || this.garageReceiverUnavailable) return;
    const receiverRevision = this.chunkRevision;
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
        ? "../lighting/street-shadow-receivers.worker.ts"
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
        this.garageDepthProof === depth && this.chunkRevision === receiverRevision;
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
  },

  makeGarageShadowProof(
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
  },
};

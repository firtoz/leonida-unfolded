import { streetTerrainLipShadow } from "../lighting/street-shadow-constants";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { StreetWebgpuCanopyEnvironment } from "../webgpu/street-webgpu-canopy";
import type { StreetWebgpuShadowCaster } from "../webgpu/street-webgpu-shadows";
import {
  sameStreetShadowContributionVolumes,
  streetShadowContributionVolumes,
  type StreetShadowSample,
  type StreetShadowTarget,
} from "../lighting/street-shadows";
import type { StreetWebgpuSkyMotion } from "../webgpu/street-webgpu-sky";
import type { StreetCloudAssets } from "../environment/street-cloud-assets";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetChunk } from "../assets/street-mesh";
import type { Bounds } from "../../map/native-spatial";
import { streetDistance, type StreetStreamView } from "../streaming/street-priority";
import {
  waterReflectionCandidates,
  waterReflectionInputs,
} from "../water/street-water-reflection-inputs.hot";
import { streetWaterReflection as reflectionSettings } from "../water/street-water-constants";
import { canopyAtlasPrefix, nativeCanopyMaterial } from "../foliage/street-canopy-atlas";
import { streetCanopyShadowPriority } from "../foliage/street-canopy-shadow-priority";
import type { Chunk, Resident, InstanceRange } from "./street-world-types";
import { type StreetWorld } from "./street-world";
import { StreetShadowCasters } from "./street-world-shadow-casters.hot";
import { residentPlantDraws, type ResidentPlantLevels } from "./street-world-plant-selection.hot";
import {
  shadowCaster,
  distantShadowCaster,
  canopyShadowCaster,
} from "./street-world-render-inputs.hot";

import {
  plantProjectionScale,
  residentPlantLevels,
  selectPlantLevels,
} from "./street-plant-levels.hot";

// The curb extractor retains narrow horizontal tops only. A sloping
// terrain face can also hide the sun from a second, front-lit face.
// Use the resident, opaque relief surfaces in the same small depth map.
// Stored bounds are already relative to the renderer's current origin.
export function appendTerrainReliefCasters(
  casters: StreetWebgpuShadowCaster[],
  chunk: Chunk,
  eye: StreetStreamView["eye"],
) {
  const { mesh, spanBounds } = chunk;
  const spans = mesh.appearance?.spans;
  if (!spans) return;
  let last: StreetWebgpuShadowCaster | undefined;
  for (let i = 0; i < spans.length; i++) {
    const { first, count, terrain, overlay, cutout, water, noDecalColor } = spans[i];
    if (
      !count ||
      overlay ||
      cutout ||
      water ||
      noDecalColor ||
      !(terrain?.parallax || terrain?.projectedDetail)
    )
      continue;
    const bounds = spanBounds?.[i];
    if (bounds && streetDistance(bounds, eye) > streetTerrainLipShadow.radiusMeters ** 2) continue;
    if (last && last.first + last.count === first) last.count += count;
    else {
      last = { mesh, first, count, mask: null, range: 0 };
      casters.push(last);
    }
  }
}

export interface StreetWorldShadowsHotMethods {
  setShadowSampling(
    near: StreetShadowSample | undefined,
    distant: StreetShadowSample | undefined,
    detail?: StreetShadowSample,
    overhead?: StreetShadowSample,
    samplesComplete?: boolean,
  ): void;
  readonly presentsNativeShadows: boolean;
  readonly usesNativeRenderer: boolean;
  readonly supportsNativeSky: boolean;
  deferNativeFrame(wake: () => void): boolean | undefined;
  setTerrainNoise(source: Uint8Array<ArrayBuffer>): boolean | undefined;
  setPlantMotion(source: Uint8Array<ArrayBuffer>): boolean;
  setNativeClouds(assets: StreetCloudAssets): boolean | undefined;
  setCloudNoise(noise: Uint8Array<ArrayBuffer>): boolean | undefined;
  setNativeWaterTime(time: number): void;
  setCanopyEnvironment(environment: StreetWebgpuCanopyEnvironment | undefined): void;
  setSkyMotion(motion: StreetWebgpuSkyMotion): void;
  paintShadows(
    center: StreetStreamView["eye"],
    inside: (bounds: Bounds) => boolean,
    settled: boolean,
    uniform: (name: string) => WebGLUniformLocation | null,
    distant?: boolean,
    bindFixed?: () => typeof uniform,
    native?: {
      target: StreetShadowTarget;
      axes: number[][];
      eye: StreetStreamView["eye"];
      camera: StreetStreamView;
      receiverZ?: number;
    },
  ): void;
  waterReflectionPackets(
    camera: StreetStreamView,
    plane: number,
    visible: Chunk[],
  ): Generator<
    {
      gpu: Resident;
      mesh: StreetChunk;
      first: number;
      count: number;
      texture: StreetTextureHandle | null;
      cutout: boolean;
      bounds?: Bounds;
    },
    void,
    unknown
  >;
}

export const streetWorldShadowsHot: StreetWorldShadowsHotMethods & ThisType<StreetWorld> = {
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
  },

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
  },

  get usesNativeRenderer() {
    return Boolean(this.webgpuPreview && !this.occlusionReview && !rendererReview.opaque);
  },

  get supportsNativeSky() {
    return Boolean(this.webgpuPreview?.acceptsStreamingSources);
  },
  deferNativeFrame(wake: () => void) {
    return !this.occlusionReview && !rendererReview.opaque && this.webgpuPreview?.deferFrame(wake);
  },
  setTerrainNoise(source: Uint8Array<ArrayBuffer>) {
    return this.webgpuPreview?.setTerrainNoise(source);
  },
  setPlantMotion(source: Uint8Array<ArrayBuffer>) {
    if (!this.webgpuPreview?.setPlantMotion(source)) return false;
    if (this.shadowWindPhase !== undefined) {
      this.shadowRevision++;
      this.streamShadowAxes = undefined;
      this.invalidateRenderingDepth();
    }
    return true;
  },
  setNativeClouds(assets: StreetCloudAssets) {
    return this.webgpuPreview?.setNativeClouds(assets);
  },
  setCloudNoise(noise: Uint8Array<ArrayBuffer>) {
    return this.webgpuPreview?.setCloudNoise(noise);
  },
  setNativeWaterTime(time: number) {
    this.webgpuPreview?.setWaterTime(time);
  },
  setCanopyEnvironment(environment: StreetWebgpuCanopyEnvironment | undefined) {
    this.webgpuPreview?.setCanopyEnvironment(environment);
  },
  setSkyMotion(motion: StreetWebgpuSkyMotion) {
    this.webgpuPreview?.setSkyMotion(motion);
  },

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
    const plantProjection = native ? plantProjectionScale(native.camera.fov) : 1;
    if (native?.target.detail && preview?.usesTerrainLipShadows) {
      const casters: StreetWebgpuShadowCaster[] = [];
      for (const chunk of this.cache.keys()) {
        const { mesh, bounds } = chunk;
        if (mesh.kind !== "terrain" || !mesh.id.endsWith(":detail")) continue;
        const [x, y] = native.eye;
        const dx = Math.max(bounds[0] - x, x - bounds[3], 0);
        const dy = Math.max(bounds[1] - y, y - bounds[4], 0);
        if (dx * dx + dy * dy > streetTerrainLipShadow.radiusMeters ** 2) continue;
        if (!mesh.instances && !mesh.overview && !mesh.visualOnly && preview.geometry.has(mesh)) {
          appendTerrainReliefCasters(casters, chunk, native.eye);
        }
        let pairs =
          !mesh.instances &&
          !preview.inspection?.active &&
          preview.shadows?.selection &&
          preview.geometry.has(mesh)
            ? this.terrainLipShadows.candidates(mesh)
            : undefined;
        // The first accepted top is an exact witness for empty-map readiness.
        // Dense cells compact the remaining candidates on the device.
        for (const first of this.terrainLipShadows.ranges(mesh, native.eye)) {
          const lipCommand = pairs && preview.shadows!.terrainLipDraw(pairs, native.eye, first);
          casters.push({ mesh, first, count: 3, mask: null, range: 0, lipCommand });
          if (lipCommand) break;
          pairs = undefined;
        }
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
    const retained =
      native &&
      nativeCasters &&
      preview?.shadows?.selection &&
      !drawLegacyShadow &&
      !bindFixed &&
      !preview.inspection?.active &&
      !rendererReview.garageShadowReceivers
        ? new StreetShadowCasters(this, preview, native.eye, inside, nativeCasters)
        : undefined;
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
    let residentLevels: ResidentPlantLevels | undefined;
    let plantIndex = 0;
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
          plantCommand: residentLevels?.command?.(plantIndex, first, count),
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
      if (!(distant ? distantShadowCaster(mesh) : shadowCaster(mesh))) continue;
      if (
        mesh.kind === "prop" &&
        this.visibilityPlan?.replacements.get(chunk)?.some((candidate) => this.cache.has(candidate))
      )
        continue;
      if (retained?.append(chunk) || !inside(bounds)) continue;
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
      residentLevels = undefined;
      if (!spans) {
        if (mesh.kind !== "foliage") draw(gpu, 0, gpu.count, null, ranges);
        continue;
      }
      let first = 0,
        count = 0;
      const levels = mesh.plantLevels;
      let plantDraws;
      if (levels && native && mesh.instances?.affine) {
        const scale = foliageScale * plantProjection;
        const ready = residentPlantLevels(mesh, this.textures);
        if (retained && nativeMesh && !nativeCanopy)
          residentLevels = residentPlantDraws(
            this,
            preview!,
            mesh,
            native.eye,
            scale,
            ranges,
            ready,
            true,
          );
        if (!residentLevels)
          plantDraws = selectPlantLevels(mesh, native.eye, scale, ranges, ready, true);
      }
      let nextLevel = 0;
      for (let index = 0; index < spans.length; index++) {
        if (levels && index === levels[nextLevel]?.firstSpan) {
          // A legacy pass has no camera selector and uses the original near level.
          if (!plantDraws && !residentLevels && nextLevel > 0) break;
          plantIndex = nextLevel;
          if (plantDraws) ranges = plantDraws[nextLevel].ranges;
          nextLevel++;
          if (
            residentLevels
              ? plantIndex < residentLevels.first || plantIndex > residentLevels.last
              : !ranges?.length && plantDraws
          ) {
            index = (levels[nextLevel]?.firstSpan ?? spans.length) - 1;
            continue;
          }
        }
        const span = spans[index];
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
  },

  *waterReflectionPackets(camera: StreetStreamView, plane: number, visible: Chunk[]) {
    const settings = reflectionSettings;
    const candidates = waterReflectionCandidates(camera, plane, visible);
    let remainingIndices: number = settings.maximumIndices,
      remainingDraws: number = settings.maximumDraws;
    for (const chunk of candidates) {
      const gpu = this.cache.get(chunk);
      if (!gpu || gpu.viewFrame !== this.frame || gpu.instances) continue;
      for (const { span, bounds } of waterReflectionInputs(chunk)) {
        if (span.count > remainingIndices) continue;
        const texture = span.texture ? (this.textures.get(span.texture) ?? null) : null;
        if (span.cutout && !texture) continue;
        yield {
          gpu,
          mesh: chunk.mesh,
          first: span.first,
          count: span.count,
          texture,
          cutout: Boolean(span.cutout),
          bounds,
        };
        remainingIndices -= span.count;
        // A smaller span may still fit a partial budget. No span can fit an empty one.
        if (--remainingDraws <= 0 || remainingIndices === 0) return;
      }
    }
  },
};

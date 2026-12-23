import { editingShaders, liveValueBuffer, liveValueBinding } from "./street-webgpu-live-values";
import type { StreetScenePass } from "./street-webgpu-scene-bundles.hot";
import { geometryForReclaim } from "./street-webgpu-pressure";
import type { MeshRequest } from "./street-webgpu-geometry-admission.hot";
import { streetRendererTrace } from "../inspection/street-pipeline-trace";
import { isBatchSurface } from "../terrain/street-terrain-material";
import { rendererReview } from "../inspection/street-renderer-review";
import { terrainIndexStorageUsage } from "./street-webgpu-terrain-scatter";
import { withinGarageSideOfExit } from "../streaming/street-garage-streaming";
import { sameStreetInstanceRanges } from "../world/street-visible-instances";
import type { StreetStreamView } from "../streaming/street-priority";
import { streetFoliageCoverage } from "../foliage/street-foliage-coverage-constants";
import { streetWebgpuFoliageRays as foliageRayConstants } from "./street-webgpu-foliage-ray-constants";
import { streetRigidInstanceLayout } from "../world/street-instance-layout";
import { streetDirectionalAmbient } from "../lighting/street-shadow-constants";
import {
  terrainSurfaceNormal,
  treeWindCoverageViewGain,
} from "../materials/street-material-constants";
import type { StreetChunk } from "../assets/street-mesh";
import { expandPlacedNormals } from "../assets/street-packed-normal";
import {
  streetWebgpuDecalVertexLayout,
  streetWebgpuGeometryUploadBytesPerFrame,
  streetWebgpuFramePacing,
  streetWebgpuInstancePreparation as preparationLimits,
  streetWebgpuPlacedDecalGeometryHeadroomBytes,
  streetWebgpuAtlasOriginFloats,
  streetWebgpuOpacityByteScale,
  streetWebgpuInstancePaletteLayout,
  streetWebgpuMaskedPaletteUniform,
  streetWebgpuRoadVertexLayout,
  streetWebgpuSurfaceMaterialBytes,
  streetWebgpuPropMaterial as propLayout,
  streetWebgpuSurfaceCutout,
  streetWebgpuPropNormalMode,
  streetWebgpuPlantSurface,
  streetWebgpuVertexLayout,
  streetEnvironmentBrdf,
  streetTerrainNoise,
} from "./street-webgpu-constants";
import type { SurfacePipeline } from "./street-webgpu-pipeline-types";
import type {
  GpuGeometry,
  StreetWebgpuPropInputs,
  GpuDiffuse,
  GpuPropGroups,
} from "./street-webgpu-resources";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";

// Compare the bytes consumed by the shader, including rounded floats.
// Do not retain the scratch array or the per-frame prop inputs on a hit.
const propWords = new Uint32Array(streetWebgpuSurfaceMaterialBytes / Uint32Array.BYTES_PER_ELEMENT);
const propValues = new Float32Array(propWords.buffer);
function samePropWords(previous: Uint32Array) {
  for (let i = 0; i < propWords.length; i++) if (previous[i] !== propWords[i]) return false;
  return true;
}

export interface StreetWebgpuGeometryHotMethods {
  reserveAtlasOrigins(requested: number): void;
  cameraBindings(index: number): GPUBindGroup;
  createCameraBindings(index: number, origins: GPUBuffer): GPUBindGroup;
  setInteriorClip(edges?: Float32Array): void;
  bindInteriorClip(pass: StreetScenePass, index: number): void;
  atlasIndex(mesh: StreetChunk): number;
  setPlacedDecalSources(sources: ReadonlySet<string>): void;
  geometryRoom(
    bytes: number,
    placedDecal?: boolean,
    pendingMesh?: StreetChunk | GpuGeometry,
  ): boolean;
  accountGeometryUpload(geometry: GpuGeometry, bytes: number, placedDecal?: boolean): void;
  mesh(mesh: StreetChunk, allowMissingUv: boolean, placedDecal?: boolean): GpuGeometry | undefined;
  uploadMeshGeometry(
    mesh: StreetChunk,
    allowMissingUv: boolean,
    placedDecal: boolean,
  ): GpuGeometry | undefined;
  uploadBaseVertices(
    mesh: StreetChunk,
    uv: Float32Array<ArrayBuffer> | undefined,
    vertexCount: number,
    vertexBytes: number,
  ): { vertices: GPUBuffer; mutableVertices: Float32Array<ArrayBuffer> | undefined };
  updateRollerGeometry(mesh: StreetChunk): void;
  readonly usesBindlessTextures: boolean;
  packCanopyRemap(
    geometry: GpuGeometry,
    parameters: GPUBuffer,
    ranges: StreetWebgpuPropInputs["ranges"],
  ):
    | {
        buffer: GPUBuffer;
        group: GPUBindGroup;
        ranges: NonNullable<StreetWebgpuPropInputs["ranges"]>;
        count: number;
        frame: number;
      }
    | undefined;
  readonly usesAsyncInstancePreparation: boolean;
  updateInstancePreparationScope(
    camera: StreetStreamView,
    origin: readonly [number, number, number],
    drawable: boolean,
  ): void;
  packVisiblePoses(
    geometry: GpuGeometry,
    poses: Float32Array<ArrayBuffer>,
    stride: number,
    ranges: StreetWebgpuPropInputs["ranges"],
  ):
    | {
        buffer: GPUBuffer;
        source: Float32Array<ArrayBuffer>;
        stride: number;
        ranges: NonNullable<StreetWebgpuPropInputs["ranges"]>;
        count: number;
        frame: number;
        revision: number;
      }
    | undefined;
  ensurePropGeometry(
    geometry: GpuGeometry,
    poses: Float32Array<ArrayBuffer> | undefined,
    tangents: Int16Array<ArrayBuffer> | undefined,
    placedDecal?: boolean,
    packedTint?: Float32Array<ArrayBuffer>,
  ): boolean;
  maskedPaletteGroup(view: GPUTextureView): GPUBindGroup;
  instancePaletteGroup(
    geometry: GpuGeometry,
    mesh: StreetChunk,
    { source, mask, maskScale, backBlend }: NonNullable<StreetWebgpuPropInputs["instancePalette"]>,
  ): any;
  propGroup(
    material: GpuDiffuse,
    normal: GpuDiffuse | undefined,
    inputs: StreetWebgpuPropInputs,
    filterVegetation?: boolean,
    authoredTree?: boolean,
  ): GPUBindGroup;
  surfacePipeline(
    variants: SurfacePipeline[] | undefined,
    singleSided: boolean,
    cutout?: boolean,
  ): GPURenderPipeline | undefined;
  ensureDecalGeometry(geometry: GpuGeometry, mesh: StreetChunk, placedDecal?: boolean): boolean;
  ensureRoadGeometry(geometry: GpuGeometry, mesh: StreetChunk): boolean;
  reclaimGeometrySpace(): boolean;
  deleteGeometry(mesh: StreetChunk): void;
}

export const streetWebgpuGeometryHot: StreetWebgpuGeometryHotMethods &
  ThisType<StreetWebgpuPreview> = {
  reserveAtlasOrigins(requested: number) {
    const bytesPerOrigin = streetWebgpuAtlasOriginFloats * Float32Array.BYTES_PER_ELEMENT;
    const limit = Math.floor(this.device.limits.maxStorageBufferBindingSize / bytesPerOrigin);
    const count = Math.min(limit, 2 ** Math.ceil(Math.log2(Math.max(1, requested))));
    if (this.atlasData.length >= count * streetWebgpuAtlasOriginFloats) return;
    this.atlasOrigins?.destroy();
    this.atlasData = new Float32Array(count * streetWebgpuAtlasOriginFloats);
    const buffer = this.device.createBuffer({
      size: this.atlasData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.atlasOrigins = buffer;
    this.cameraGroups.length = 0;
  },

  cameraBindings(index: number) {
    return (this.cameraGroups[index] ??= this.createCameraBindings(index, this.atlasOrigins!));
  },

  createCameraBindings(index: number, origins: GPUBuffer) {
    return this.device.createBindGroup({
      layout: this.cameraLayout,
      entries: [
        ...this.motionField.entries,
        ...(import.meta.hot && editingShaders
          ? [{ binding: liveValueBinding, resource: { buffer: liveValueBuffer(this.device) } }]
          : []),
        { binding: streetTerrainNoise.frameBinding, resource: { buffer: this.terrainNoise } },
        { binding: 0, resource: { buffer: this.camera } },
        { binding: 1, resource: { buffer: origins } },
        { binding: 2, resource: { buffer: this.sky.cloudShadowBuffer } },
        {
          binding: streetEnvironmentBrdf.frameBinding,
          resource: { buffer: this.sky.environmentBrdf },
        },
        ...(this.supportsDirectFoliageRays
          ? [
              {
                binding: foliageRayConstants.materialMaskBinding,
                resource: this.foliageRayMaskView ?? this.fallback.view,
              },
            ]
          : []),
        this.interiorClips.binding(index),
        ...(this.foliageCoverage
          ? [
              {
                binding: streetFoliageCoverage.frameBinding,
                resource: { buffer: this.foliageCoverage.field },
              },
            ]
          : []),
        ...(this.directionalAmbient
          ? [
              {
                binding: streetDirectionalAmbient.fieldBinding,
                resource: { buffer: this.directionalAmbient.field },
              },
              {
                binding: streetDirectionalAmbient.controlBinding,
                resource: { buffer: this.directionalAmbient.control },
              },
            ]
          : []),
      ],
    });
  },

  setInteriorClip(edges?: Float32Array) {
    this.portalIndex = this.interiorClips.index(edges);
  },

  bindInteriorClip(pass: StreetScenePass, index: number) {
    if (this.pendingOrderedMeshes?.length) this.flushOrderedMeshBatch();
    if (this.boundPortalIndex === index) return;
    pass.setBindGroup(0, this.cameraBindings(index));
    this.boundPortalIndex = index;
  },

  atlasIndex(mesh: StreetChunk) {
    const cached = this.atlasIndices.get(mesh);
    if (cached !== undefined) return cached;
    const offset = this.atlasIndices.size * streetWebgpuAtlasOriginFloats;
    if (offset >= this.atlasData.length) return 0;
    const index = this.atlasIndices.size + 1;
    this.atlasData[offset] = mesh.origin[0] - this.worldOrigin[0];
    this.atlasData[offset + 1] = mesh.origin[1] - this.worldOrigin[1];
    this.atlasIndices.set(mesh, index);
    return index;
  },

  setPlacedDecalSources(sources: ReadonlySet<string>) {
    this.placedDecalSources = sources;
  },

  geometryRoom(bytes: number, placedDecal = false, pendingMesh?: StreetChunk | GpuGeometry) {
    const reserved =
      !placedDecal && this.placedDecalSources.size
        ? Math.max(0, streetWebgpuPlacedDecalGeometryHeadroomBytes - this.placedDecalGeometryBytes)
        : 0;
    if (this.pressure?.recovery) return false;
    // A scoped mesh allocation already occupies its place in the shared target.
    const pending = pendingMesh ? (this.geometryAdmission?.reservedBytes(pendingMesh) ?? 0) : 0;
    const adopting = this.residency.sharedBytes !== undefined ? pending : 0;
    const allowed = this.residency.geometryBytes + Math.min(bytes, adopting);
    const limit =
      this.pressure && Number.isFinite(this.pressure.limit)
        ? Math.min(allowed, this.pressure.limit - this.textureBytes)
        : allowed;
    const needed = this.geometryBytes + bytes + reserved - limit;
    if (needed > 0) {
      this.reclaimGeometryBytes = Math.max(this.reclaimGeometryBytes, needed);
      if (this.drawingShadowGeometry) this.shadowGeometryReclaimPending = true;
      return false;
    }
    if (
      this.geometryUploadBytes &&
      // Don't expire an in-progress copy when a smaller mesh drew first.
      !(
        pending &&
        this.interactiveWorker &&
        bytes > streetWebgpuFramePacing.meshTransferSliceBytes
      ) &&
      this.geometryUploadBytes + bytes >
        (this.pacedWorker && this.skyMotion?.moving
          ? streetWebgpuFramePacing.movingGeometryUploadBytes
          : streetWebgpuGeometryUploadBytesPerFrame)
    ) {
      this.deferredUpload = true;
      if (this.drawingShadowGeometry) this.shadowGeometryUploadDeferred = true;
      return false;
    }
    return true;
  },

  accountGeometryUpload(geometry: GpuGeometry, bytes: number, placedDecal = false) {
    geometry.bytes += bytes;
    this.geometryBytes += bytes;
    this.geometryUploadBytes += bytes;
    if (placedDecal) {
      geometry.placedDecalBytes = (geometry.placedDecalBytes ?? 0) + bytes;
      this.placedDecalGeometryBytes += bytes;
    }
  },

  mesh(mesh: StreetChunk, allowMissingUv: boolean, placedDecal = false) {
    const resident = this.geometry.get(mesh);
    if (resident) {
      if (resident.frame !== this.frame) {
        resident.frame = this.frame;
        if (this.geometrySequence !== undefined) resident.useOrder = ++this.geometrySequence;
        else {
          this.geometry.delete(mesh);
          this.geometry.set(mesh, resident);
        }
      }
      return resident;
    }
    return this.uploadMeshGeometry(mesh, allowMissingUv, placedDecal);
  },

  uploadMeshGeometry(mesh: StreetChunk, allowMissingUv: boolean, placedDecal: boolean) {
    const uv =
      (rendererReview.waterHeightCoverage ? mesh.inlandWater?.uv : undefined) ??
      mesh.appearance?.uv;
    if (!uv && !allowMissingUv) return;
    const vertexCount = mesh.vertices.length / 4;
    const vertexBytes = vertexCount * streetWebgpuVertexLayout.strideBytes;
    const bytes = vertexBytes + Math.ceil(mesh.indices.byteLength / 4) * 4;
    if (bytes > (this.residency.sharedBytes ?? this.residency.geometryBytes)) return;
    if (!this.geometryRoom(bytes, placedDecal, mesh)) return;
    const endMesh = streetRendererTrace?.("Pack and upload mesh", mesh.id);
    const { device } = this;
    const request: MeshRequest | undefined = this.geometryAdmission
      ? {
          admission: this.geometryAdmission,
          mesh,
          frame: this.frame,
          staged: this.interactiveWorker && bytes > streetWebgpuFramePacing.meshTransferSliceBytes,
        }
      : undefined;
    const computeVertices = this.vertexPacker.encodeBase(
      () => (this.mipEncoder ??= device.createCommandEncoder({ label: "Explore uploads" })),
      mesh,
      vertexCount,
      uv,
      request,
    );
    if (computeVertices === null) {
      if (this.drawingShadowGeometry && this.geometryAdmission.pending)
        this.shadowGeometryUploadDeferred = true;
      endMesh?.();
      return;
    }
    const { vertices, mutableVertices } = computeVertices
      ? { vertices: computeVertices, mutableVertices: undefined }
      : this.uploadBaseVertices(mesh, uv, vertexCount, vertexBytes);
    const indexData = new Uint8Array(
      mesh.indices.buffer,
      mesh.indices.byteOffset,
      mesh.indices.byteLength,
    );
    const indexBytes = bytes - vertexBytes;
    // Keep the cold-load path and map odd Uint16 counts, which cannot be queue-written.
    const writeIndices = this.initialSceneReady && indexData.byteLength === indexBytes;
    const indices =
      request?.indices ??
      device.createBuffer({
        size: indexBytes,
        usage:
          GPUBufferUsage.INDEX |
          (writeIndices ? GPUBufferUsage.COPY_DST : 0) |
          (mesh.kind === "terrain" ? GPUBufferUsage.COPY_SRC | terrainIndexStorageUsage() : 0),
        mappedAtCreation: !writeIndices,
      });
    // A staged ticket includes a completed, aligned index upload.
    if (!request?.indices || !request.staged) {
      if (request?.indices && indexData.byteLength !== indexBytes) {
        const padded = new Uint8Array(indexBytes);
        padded.set(indexData);
        device.queue.writeBuffer(indices, 0, padded);
      } else if (request?.indices || writeIndices) device.queue.writeBuffer(indices, 0, indexData);
      else {
        new Uint8Array(indices.getMappedRange()).set(indexData);
        indices.unmap();
      }
    }
    const geometry: GpuGeometry = {
      vertices,
      indices,
      indexFormat: mesh.indices instanceof Uint16Array ? "uint16" : "uint32",
      poseStorage: Boolean(
        ((mesh.packedSlodCenter || mesh.vegetationLod?.fallback) && this.canopyRemap) ||
        (this.shadows?.selection && mesh.instances?.tiles?.length),
      ),
      bytes: 0,
      frame: this.frame,
      useOrder: this.geometrySequence === undefined ? undefined : ++this.geometrySequence,
      mutableVertices,
    };
    this.geometry.set(mesh, geometry);
    if (this.inspection?.active) this.inspection.registerMesh(indices, mesh);
    this.accountGeometryUpload(geometry, bytes, placedDecal);
    endMesh?.();
    return geometry;
  },

  uploadBaseVertices(
    mesh: StreetChunk,
    uv: Float32Array<ArrayBuffer> | undefined,
    vertexCount: number,
    vertexBytes: number,
  ) {
    const { strideBytes, uvOffsetBytes, normalOffsetBytes, tintOffsetBytes } =
      streetWebgpuVertexLayout;
    const values = mesh.normals ?? (mesh.packedNormals && expandPlacedNormals(mesh.packedNormals));
    const packed = new ArrayBuffer(vertexBytes);
    const floats = new Float32Array(packed),
      normals = new Int16Array(packed),
      tint = new Uint8Array(packed);
    for (let i = 0; i < vertexCount; i++) {
      const offset = i * strideBytes,
        floatOffset = offset / 4,
        point = i * 4,
        tex = i * 2;
      floats[floatOffset] = mesh.vertices[point];
      floats[floatOffset + 1] = mesh.vertices[point + 1];
      floats[floatOffset + 2] = mesh.vertices[point + 2];
      floats[floatOffset + 3] = mesh.vertices[point + 3];
      if (uv) {
        floats[floatOffset + uvOffsetBytes / 4] = uv[tex];
        floats[floatOffset + uvOffsetBytes / 4 + 1] = uv[tex + 1];
      }
      const normal = (offset + normalOffsetBytes) / 2;
      if (values) {
        normals[normal] = values[i * 3];
        normals[normal + 1] = values[i * 3 + 1];
        normals[normal + 2] = values[i * 3 + 2];
      }
      normals[normal + 3] = (mesh.decalOpacity?.[i] ?? 255) * streetWebgpuOpacityByteScale;
      if (mesh.terrainColors) {
        const color = offset + tintOffsetBytes;
        tint[color] = mesh.terrainColors[point];
        tint[color + 1] = mesh.terrainColors[point + 1];
        tint[color + 2] = mesh.terrainColors[point + 2];
        tint[color + 3] = mesh.terrainColors[point + 3];
      } else tint[offset + tintOffsetBytes + 3] = 255;
    }
    const vertices = this.device.createBuffer({
      size: vertexBytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.device.queue.writeBuffer(vertices, 0, packed);
    return { vertices, mutableVertices: mesh.roller ? floats : undefined };
  },

  updateRollerGeometry(mesh: StreetChunk) {
    const geometry = this.geometry.get(mesh),
      packed = geometry?.mutableVertices;
    if (!geometry || !packed) return;
    const { vertices } = mesh;
    const stride = streetWebgpuVertexLayout.strideBytes / Float32Array.BYTES_PER_ELEMENT;
    for (let point = 0, offset = 0; point < vertices.length; point += 4, offset += stride) {
      packed[offset] = vertices[point];
      packed[offset + 1] = vertices[point + 1];
      packed[offset + 2] = vertices[point + 2];
    }
    this.device.queue.writeBuffer(geometry.vertices, 0, packed);
  },

  get usesBindlessTextures() {
    return this.bindless !== undefined;
  },

  packCanopyRemap(
    geometry: GpuGeometry,
    parameters: GPUBuffer,
    ranges: StreetWebgpuPropInputs["ranges"],
  ) {
    const poseBuffer = geometry.poses!;
    if (
      !ranges ||
      ranges.length < 2 ||
      poseBuffer.size > this.device.limits.maxStorageBufferBindingSize
    )
      return;
    const resident = geometry.canopyRemap;
    if (
      resident &&
      resident.ranges.length === ranges.length &&
      ranges.every(
        ({ first, count }, i) =>
          first === resident.ranges[i].first && count === resident.ranges[i].count,
      )
    ) {
      resident.frame = this.frame;
      return resident;
    }
    // A second draw may use a different selection. Never overwrite one already encoded.
    if (resident?.frame === this.frame) return;
    const count = ranges.reduce((total, range) => total + range.count, 0);
    const bytes = count * Uint32Array.BYTES_PER_ELEMENT;
    const additional = Math.max(0, bytes - (resident?.buffer.size ?? 0));
    if (
      !count ||
      this.geometryUploadBytes + bytes > streetWebgpuGeometryUploadBytesPerFrame ||
      this.geometryBytes + additional > this.residency.geometryBytes
    )
      return;
    if (this.canopyRemapScratch.length < count) this.canopyRemapScratch = new Uint32Array(count);
    let index = 0;
    for (const range of ranges) {
      const end = range.first + range.count;
      for (let pose = range.first; pose < end; pose++) this.canopyRemapScratch[index++] = pose;
    }
    let buffer = resident?.buffer;
    if (!buffer || additional) {
      buffer?.destroy();
      buffer = this.device.createBuffer({
        label: "Explore canopy pose indices",
        size: bytes,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      geometry.bytes += additional;
      this.geometryBytes += additional;
    }
    const group =
      resident?.group ??
      this.device.createBindGroup({
        layout: this.canopyRemap!.layout,
        entries: [
          { binding: 0, resource: { buffer: parameters } },
          { binding: 1, resource: { buffer: poseBuffer } },
        ],
      });
    this.device.queue.writeBuffer(buffer, 0, this.canopyRemapScratch, 0, count);
    this.geometryUploadBytes += bytes;
    return (geometry.canopyRemap = {
      buffer,
      group,
      ranges: ranges.map(({ first, count }) => ({ first, count })),
      count,
      frame: this.frame,
    });
  },

  get usesAsyncInstancePreparation() {
    return rendererReview.asyncInstanceRanges || this.garageInstancePreparation;
  },

  updateInstancePreparationScope(
    camera: StreetStreamView,
    origin: readonly [number, number, number],
    drawable: boolean,
  ) {
    const inside =
      drawable &&
      rendererReview.garageInstanceRanges &&
      !rendererReview.asyncInstanceRanges &&
      withinGarageSideOfExit(camera, origin);
    if (
      !inside &&
      !rendererReview.asyncInstanceRanges &&
      (this.garageInstancePreparation || this.previousInstanceView)
    ) {
      this.instancePreparation?.stop();
      this.prepareInstancesThisFrame = false;
      this.previousInstanceView = undefined;
      this.instanceMotionSample = undefined;
    }
    this.garageInstancePreparation = inside;
  },

  packVisiblePoses(
    geometry: GpuGeometry,
    poses: Float32Array<ArrayBuffer>,
    stride: number,
    ranges: StreetWebgpuPropInputs["ranges"],
  ) {
    if (!ranges || ranges.length < 2) return;
    const resident = geometry.visiblePoses;
    if (
      resident?.source === poses &&
      resident.stride === stride &&
      sameStreetInstanceRanges(resident.ranges, ranges)
    ) {
      resident.frame = this.frame;
      this.instanceDrawStats.hits++;
      this.instanceDrawStats.savedDraws += ranges.length - 1;
      return resident;
    }
    // A later span may use another selection. Keep the earlier draw's buffer intact.
    if (resident?.frame === this.frame) return;
    const count = ranges.reduce((total, range) => total + range.count, 0);
    const bytes = count * stride * Float32Array.BYTES_PER_ELEMENT;
    const additional = Math.max(0, bytes - (resident?.buffer.size ?? 0));
    if (!count || this.geometryBytes + additional > this.residency.geometryBytes) return;
    const canUpload = this.geometryUploadBytes + bytes <= streetWebgpuGeometryUploadBytesPerFrame;
    // Preserve the exact ordered selection, including overlapping ranges
    // and packed plant levels. A copy never alters the immutable pose input
    // shared with shadow, focus and reflection passes.
    const source =
      this.initialSceneReady &&
      (!rendererReview.active || rendererReview.onlyOpaqueSelection) &&
      !this.inspection?.active &&
      !this.meshDebugDraws &&
      geometry.poseSource === poses &&
      this.poseCopies + ranges.length <= preparationLimits.maximumPoseCopiesPerFrame &&
      this.poseCopyBytes + bytes <= preparationLimits.maximumPoseCopyBytesPerFrame
        ? geometry.poses
        : undefined;
    let data: Float32Array<ArrayBuffer> | undefined;
    if (source) {
      for (const range of ranges)
        if (
          range.first < 0 ||
          range.count < 0 ||
          (range.first + range.count) * stride > poses.length
        )
          return;
    } else if (this.usesAsyncInstancePreparation) {
      const preparation = this.instancePreparation;
      if (!this.prepareInstancesThisFrame || !preparation) return;
      const packet = preparation.get(geometry, poses, stride, ranges);
      if (!packet) {
        // CPU preparation can overlap a frame that used its upload allowance
        // on scene geometry. Keep drawing the original ranges in that frame.
        preparation.stage(geometry, poses, stride, ranges, this.instanceMotionSample);
        return;
      }
      if (packet.data.byteLength !== bytes) {
        preparation.consume(geometry);
        return;
      }
      if (!canUpload) {
        this.instancePreparationWake?.();
        return;
      }
      data = packet.data;
      preparation.consume(geometry);
    } else {
      if (!canUpload) return;
      data = new Float32Array(count * stride);
      let at = 0;
      for (const range of ranges) {
        const start = range.first * stride;
        const length = range.count * stride;
        data.set(poses.subarray(start, start + length), at);
        at += length;
      }
    }
    let buffer = resident?.buffer;
    if (!buffer || additional) {
      buffer?.destroy();
      buffer = this.device.createBuffer({
        label: "Explore visible instances",
        size: bytes,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      geometry.bytes += additional;
      this.geometryBytes += additional;
    }
    if (source) {
      const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
        label: "Explore uploads",
      }));
      const step = stride * Float32Array.BYTES_PER_ELEMENT;
      let destination = 0;
      for (const range of ranges) {
        const size = range.count * step;
        encoder.copyBufferToBuffer(source, range.first * step, buffer, destination, size);
        destination += size;
      }
      this.poseCopyBytes += bytes;
      this.poseCopies += ranges.length;
    } else {
      this.device.queue.writeBuffer(buffer, 0, data!);
      this.geometryUploadBytes += bytes;
      this.instanceDrawStats.uploads++;
      this.instanceDrawStats.uploadedBytes += bytes;
    }
    this.instanceDrawStats.savedDraws += ranges.length - 1;
    return (geometry.visiblePoses = {
      buffer,
      source: poses,
      stride,
      ranges: ranges.map(({ first, count }) => ({ first, count })),
      count,
      frame: this.frame,
      revision: ++this.visiblePoseRevision,
    });
  },

  ensurePropGeometry(
    geometry: GpuGeometry,
    poses: Float32Array<ArrayBuffer> | undefined,
    tangents: Int16Array<ArrayBuffer> | undefined,
    placedDecal = false,
    packedTint?: Float32Array<ArrayBuffer>,
  ) {
    const pendingPoses = geometry.poses ? undefined : poses;
    const pendingTangents = geometry.tangents ? undefined : tangents;
    const pendingTint = geometry.packedVegetationTint ? undefined : packedTint;
    const bytes =
      (pendingPoses?.byteLength ?? 0) +
      (pendingTangents?.byteLength ?? 0) +
      (pendingTint?.byteLength ?? 0);
    if (!bytes) return true;
    if (!this.geometryRoom(bytes, placedDecal)) return false;
    const upload = (data: Float32Array<ArrayBuffer> | Int16Array<ArrayBuffer>, extraUsage = 0) => {
      const buffer = this.device.createBuffer({
        size: data.byteLength,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | extraUsage,
      });
      this.device.queue.writeBuffer(buffer, 0, data);
      return buffer;
    };
    if (pendingPoses) {
      geometry.poses = upload(
        pendingPoses,
        GPUBufferUsage.COPY_SRC | (geometry.poseStorage ? GPUBufferUsage.STORAGE : 0),
      );
      geometry.poseSource = pendingPoses;
    }
    if (pendingTangents) geometry.tangents = upload(pendingTangents);
    if (pendingTint) geometry.packedVegetationTint = upload(pendingTint);
    this.accountGeometryUpload(geometry, bytes, placedDecal);
    return true;
  },

  maskedPaletteGroup(view: GPUTextureView) {
    let group = this.maskedPaletteGroups.get(view);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.maskedPaletteLayout,
        entries: [{ binding: streetWebgpuInstancePaletteLayout.maskBinding, resource: view }],
      });
      this.maskedPaletteGroups.set(view, group);
    }
    return group;
  },

  instancePaletteGroup(
    geometry: GpuGeometry,
    mesh: StreetChunk,
    { source, mask, maskScale, backBlend }: NonNullable<StreetWebgpuPropInputs["instancePalette"]>,
  ) {
    const { tintSelectors, propDirtControls, poses } = mesh.instances!;
    const count = poses.length / streetRigidInstanceLayout.strideFloats;
    const width = source.palette.length / 4;
    if (
      tintSelectors?.length !== count ||
      propDirtControls?.length !== count ||
      !Number.isInteger(width) ||
      width >>
        (streetWebgpuInstancePaletteLayout.variantShiftBase -
          (width & streetWebgpuInstancePaletteLayout.variantShiftMask)) ===
        0
    )
      return;
    if (!this.useTextureInput(mask)) return;
    const maskView = mask ? this.textureForDraw(mask)?.view : this.fallback.view;
    if (!maskView) return;
    const groups = (geometry.paletteGroups ??= new Map());
    const resident = groups.get(source);
    if (resident?.mask === maskView) return resident.group;
    const layout = streetWebgpuInstancePaletteLayout;
    const tableBytes =
      source.palette.byteLength + layout.headerWords * Uint32Array.BYTES_PER_ELEMENT;
    const bytes =
      (resident ? 0 : tableBytes) +
      (geometry.palettePlacements ? 0 : count * Uint32Array.BYTES_PER_ELEMENT);
    if (bytes && !this.geometryRoom(bytes)) return;
    if (!geometry.palettePlacements) {
      const placements = Uint32Array.from(
        tintSelectors,
        (selector, i) => selector | (propDirtControls[i] << 8),
      );
      geometry.palettePlacements = this.device.createBuffer({
        label: "Explore instance palette placements",
        size: placements.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(geometry.palettePlacements, 0, placements);
    }
    const table =
      resident?.table ??
      this.device.createBuffer({
        label: "Explore authored instance palette",
        size: tableBytes,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
    if (!resident) {
      const data = new ArrayBuffer(tableBytes),
        flags = new Uint32Array(data),
        values = new Float32Array(data);
      flags[layout.widthWord] = width;
      flags[layout.zeroDirtWord] = Number(Boolean(source.zeroDirtOnly));
      values[layout.maskScaleWord] = maskScale;
      values[layout.backBlendWord] = backBlend;
      new Uint8Array(data).set(source.palette, layout.headerWords * Uint32Array.BYTES_PER_ELEMENT);
      this.device.queue.writeBuffer(table, 0, data);
    }
    const group = this.device.createBindGroup({
      layout: this.propPaletteLayout,
      entries: [
        { binding: layout.paletteBinding, resource: { buffer: table } },
        { binding: layout.placementBinding, resource: { buffer: geometry.palettePlacements } },
        { binding: layout.maskBinding, resource: maskView },
      ],
    });
    groups.set(source, { table, mask: maskView, group });
    geometry.bytes += bytes;
    this.geometryBytes += bytes;
    this.geometryUploadBytes += bytes;
    return group;
  },

  propGroup(
    material: GpuDiffuse,
    normal: GpuDiffuse | undefined,
    inputs: StreetWebgpuPropInputs,
    filterVegetation = false,
    authoredTree = false,
  ) {
    const view = normal?.view ?? this.fallback.view;
    // Keep all three view identities in the cache key. A late plant map must
    // replace the fallback even if diffuse and normals are unchanged.
    const surface =
      normal && inputs.plantSpec && this.useTextureInput(inputs.plantSpec)
        ? this.textureForDraw(inputs.plantSpec)
        : undefined;
    const spec = surface && plantView(surface);
    let groups: GpuPropGroups | undefined;
    if (spec) {
      const plants = (material.plantGroups ??= new WeakMap());
      groups = plants.get(spec);
      if (!groups) {
        groups = new WeakMap();
        plants.set(spec, groups);
      }
    } else groups = material.propGroups ??= new WeakMap();
    let variants = groups.get(view);
    if (!variants) {
      variants = [];
      groups.set(view, variants);
    }
    const mode = normal
      ? inputs.vehiclePaintNormal
        ? streetWebgpuPropNormalMode.vehiclePaint
        : inputs.strength === undefined
          ? streetWebgpuPropNormalMode.generated
          : authoredTree
            ? inputs.plantSurface?.terrainNormalBlend !== undefined
              ? streetWebgpuPropNormalMode.authoredGrass
              : streetWebgpuPropNormalMode.authoredTree
            : streetWebgpuPropNormalMode.authored
      : streetWebgpuPropNormalMode.none;
    const data = propWords.buffer;
    const values = propValues;
    propWords.fill(0);
    propWords[propLayout.texturedWord] = Number(material !== this.fallback);
    propWords[propLayout.fullPaletteWord] = Number(Boolean(inputs.fullPalette));
    propWords[propLayout.normalModeWord] = mode;
    values[propLayout.strengthWord] = inputs.strength ?? 1;
    if (inputs.plantSurface?.terrainNormalBlend !== undefined) {
      values[streetWebgpuPlantSurface.terrainNormalBlendWord] =
        inputs.plantSurface.terrainNormalBlend;
    }
    if (spec && inputs.plantSurface) {
      values[streetWebgpuPlantSurface.grazingWord] = inputs.plantSurface.grazing;
      values[streetWebgpuPlantSurface.specPresentWord] = 1;
      const contacts = this.contactShadows?.ground;
      if (
        contacts &&
        contacts.receiverFrame !== this.frame &&
        isBatchSurface(inputs.plantSurface.spec)
      ) {
        contacts.receiverFrame = this.frame;
      }
      if (contacts && inputs.plantSurface.reliefScale !== undefined) {
        values[streetWebgpuPlantSurface.batchReliefScaleWord] = inputs.plantSurface.reliefScale;
        values[streetWebgpuPlantSurface.batchReliefBiasWord] = inputs.plantSurface.reliefBias ?? 0;
      }
    }
    if (inputs.maskedPalette) {
      values[streetWebgpuMaskedPaletteUniform.maskScaleWord] = inputs.maskedPalette.maskScale;
      values[streetWebgpuMaskedPaletteUniform.backBlendWord] = inputs.maskedPalette.backBlend;
    } else if (inputs.grassCoverageGain !== undefined) {
      values[streetWebgpuSurfaceCutout.parametersWord] = inputs.grassCoverageGain;
      values[streetWebgpuSurfaceCutout.modeWord] = streetWebgpuSurfaceCutout.grassCoverage;
    } else if (inputs.diffuseCutout?.[3] !== undefined) {
      values[streetWebgpuSurfaceCutout.parametersWord] =
        inputs.diffuseCutout[3] * treeWindCoverageViewGain;
      values[streetWebgpuSurfaceCutout.modeWord] = streetWebgpuSurfaceCutout.treeCoverage;
    } else if (inputs.diffuseCutout) {
      const [base, exponent, cap] = inputs.diffuseCutout;
      const offset = streetWebgpuSurfaceCutout.parametersWord;
      values[offset] = base;
      values[offset + 1] = exponent;
      values[offset + 2] = cap;
      values[streetWebgpuSurfaceCutout.modeWord] = streetWebgpuSurfaceCutout.authoredThreshold;
    }
    if (inputs.vegetationFade) {
      values[propLayout.fadeWord] = inputs.vegetationFade[0];
      values[propLayout.fadeWord + 1] = inputs.vegetationFade[1];
      values[propLayout.fadeWord + 2] = inputs.vegetationFade[2];
    }
    values[propLayout.foliageLightingWord] = Number(Boolean(inputs.foliageLighting));
    for (const variant of variants) {
      if (variant.filterVegetation === filterVegetation && samePropWords(variant.words))
        return variant.group;
    }
    const buffer = this.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, data);
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: material.view },
      { binding: 1, resource: filterVegetation ? this.vegetationColorSampler : this.sampler },
      { binding: 2, resource: { buffer } },
    ];
    if (normal)
      entries.push(
        { binding: 3, resource: plantView(normal) },
        {
          binding: streetWebgpuPlantSurface.specBinding,
          resource: spec ?? plantView(this.fallback),
        },
        {
          binding: 4,
          // Plant specular maps use trilinear repeat independently of diffuse filtering.
          resource:
            mode === streetWebgpuPropNormalMode.generated ? this.clampSampler : this.sampler,
        },
      );
    const group = this.device.createBindGroup({
      layout: normal ? this.propTextureLayout : this.textureLayout,
      entries,
    });
    variants.push({ filterVegetation, words: propWords.slice(), group });
    return group;
  },

  surfacePipeline(variants: SurfacePipeline[] | undefined, singleSided: boolean, cutout = false) {
    if (!variants) return;
    const index = Number(singleSided) + 2 * Number(cutout);
    const variant = variants[index];
    if (typeof variant !== "function") return variant;
    const pipeline = variant();
    if (pipeline) variants[index] = pipeline;
    return pipeline;
  },

  ensureDecalGeometry(geometry: GpuGeometry, mesh: StreetChunk, placedDecal = false) {
    if (geometry.decal) return true;
    const { strideBytes, uvOffsetBytes, blendOffsetBytes } = streetWebgpuDecalVertexLayout;
    const count = mesh.vertices.length / 4,
      bytes = count * strideBytes;
    if (!this.geometryRoom(bytes, placedDecal)) return false;
    const batch = this.vertexPacker.encodeDecal(mesh, count);
    if (batch) {
      geometry.decal = batch;
      this.accountGeometryUpload(geometry, bytes, placedDecal);
      return true;
    }
    const data = new ArrayBuffer(bytes),
      floats = new Float32Array(data),
      packed = new Uint8Array(data),
      uv = mesh.road?.uv;
    for (let i = 0; i < count; i++) {
      const offset = i * strideBytes,
        index = (offset + uvOffsetBytes) / Float32Array.BYTES_PER_ELEMENT;
      floats[index] = uv?.[i * 2] ?? 0;
      floats[index + 1] = uv?.[i * 2 + 1] ?? 0;
      packed[offset + blendOffsetBytes] = mesh.decalBlend?.[i] ?? 0;
    }
    const buffer = this.device.createBuffer({
      size: bytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, data);
    geometry.decal = buffer;
    this.accountGeometryUpload(geometry, bytes, placedDecal);
    return true;
  },

  ensureRoadGeometry(geometry: GpuGeometry, mesh: StreetChunk) {
    if (geometry.road) return true;
    const {
      strideBytes,
      thirdUvOffsetBytes,
      weightsOffsetBytes,
      tangentOffsetBytes,
      secondaryTangentOffsetBytes,
      decalBlendOffsetBytes,
    } = streetWebgpuRoadVertexLayout;
    const count = mesh.vertices.length / 4,
      bytes = count * strideBytes;
    if (!this.geometryRoom(bytes, false, geometry)) return false;
    const staged = this.interactiveWorker && bytes > streetWebgpuFramePacing.meshTransferSliceBytes;
    const packedBuffer = this.vertexPacker.encodeRoad(
      () => (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" })),
      mesh,
      count,
      staged
        ? { admission: this.geometryAdmission, frame: this.frame, road: geometry, staged }
        : undefined,
    );
    // Admission wakes the renderer when the transfer or recovery completes.
    // A blocked request has no work to poll on the following frame.
    if (packedBuffer === null) return false;
    if (packedBuffer) {
      geometry.road = packedBuffer;
      this.accountGeometryUpload(geometry, bytes);
      return true;
    }
    const data = new ArrayBuffer(bytes),
      floats = new Float32Array(data),
      packed = new Uint8Array(data),
      tangents = new Int16Array(data);
    const { uv, weights } = mesh.road ?? {},
      third = mesh.terrainTintUV,
      primary = mesh.terrainTangents,
      secondary = mesh.terrainSecondaryTangents;
    for (let i = 0; i < count; i++) {
      const offset = i * strideBytes,
        f = offset / 4,
        t = i * 2,
        w = i * 4;
      floats[f] = uv?.[t] ?? 0;
      floats[f + 1] = uv?.[t + 1] ?? 0;
      floats[f + thirdUvOffsetBytes / 4] = third?.[t] ?? 0;
      floats[f + thirdUvOffsetBytes / 4 + 1] = third?.[t + 1] ?? 0;
      if (weights) packed.set(weights.subarray(w, w + 4), offset + weightsOffsetBytes);
      else packed[offset + weightsOffsetBytes + 3] = 255;
      if (primary) tangents.set(primary.subarray(w, w + 4), (offset + tangentOffsetBytes) / 2);
      if (secondary)
        tangents.set(secondary.subarray(w, w + 4), (offset + secondaryTangentOffsetBytes) / 2);
      packed[offset + decalBlendOffsetBytes] = mesh.decalBlend?.[i] ?? 0;
      const controls = mesh.terrainControls?.[i] ?? 0;
      packed[offset + streetWebgpuRoadVertexLayout.terrainWetnessOffsetBytes] = controls;
      packed[offset + streetWebgpuRoadVertexLayout.terrainNormalMaskOffsetBytes] =
        controls >>> terrainSurfaceNormal.suppressionShift;
    }
    const buffer = this.device.createBuffer({
      size: bytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.device.queue.writeBuffer(buffer, 0, data);
    geometry.road = buffer;
    this.accountGeometryUpload(geometry, bytes);
    return true;
  },

  reclaimGeometrySpace() {
    if (!this.reclaimGeometryBytes) return false;
    let reclaimed = this.terrainCellBatch?.geometryBytes ?? 0;
    const before = this.geometryBytes;
    this.releaseOrderedMeshBatches(this.frame - 1);
    this.releaseSeabedBatch();
    this.releaseOverviewBatch();
    for (const batch of this.terrainTableBatches) this.releaseTerrainTable(batch);
    reclaimed += before - this.geometryBytes;
    this.releaseTerrainCellBatch();
    for (const [mesh, geometry] of geometryForReclaim(this)) {
      if (geometry.frame === this.frame || reclaimed >= this.reclaimGeometryBytes) break;
      reclaimed += geometry.bytes;
      this.deleteGeometry(mesh);
    }
    return reclaimed > 0;
  },

  deleteGeometry(mesh: StreetChunk) {
    const geometry = this.geometry.get(mesh);
    if (!geometry) return;
    this.canopyCulling?.forget(geometry);
    this.vertexPacker.cancelBaseBatch(geometry.vertices);
    if (geometry.road) this.vertexPacker.cancelBaseBatch(geometry.road);
    if (geometry.decal) this.vertexPacker.cancelBaseBatch(geometry.decal);
    geometry.vertices.destroy();
    geometry.indices.destroy();
    geometry.terrainIndices?.buffer.destroy();
    geometry.fillIndices?.buffer.destroy();
    geometry.road?.destroy();
    geometry.decal?.destroy();
    geometry.poses?.destroy();
    geometry.visiblePoses?.buffer.destroy();
    this.instancePreparation?.forget(geometry);
    geometry.canopyRemap?.buffer.destroy();
    geometry.tangents?.destroy();
    geometry.bands?.points.destroy();
    geometry.bands?.shape.destroy();
    geometry.packedVegetationTint?.destroy();
    this.canopyParameters.get(mesh)?.buffer.destroy();
    this.canopyParameters.delete(mesh);
    geometry.overview?.buffer.destroy();
    geometry.palettePlacements?.destroy();
    for (const entry of geometry.paletteGroups?.values() ?? []) entry.table.destroy();
    this.geometry.delete(mesh);
    this.geometryBytes -= geometry.bytes;
    this.placedDecalGeometryBytes -= geometry.placedDecalBytes ?? 0;
    this.geometryEvictionListener?.(mesh.id);
  },
};

// Single-plane leaf and batch maps share a slot with layered prop maps.
function plantView(map: GpuDiffuse) {
  return (map.plantView ??= map.texture.createView({ dimension: "2d-array" }));
}

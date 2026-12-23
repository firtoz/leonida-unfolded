import { livePipeline } from "./street-webgpu-live-bindings.hot";
import { streetWebgpuFixedTextureBudget } from "./street-webgpu-cache-budget";
import type { StreetCanopyTiles } from "../world/street-world-visibility.hot";
import { StreetCanopyCulling } from "./street-webgpu-canopy-culling.hot";
import type { StreetScenePass } from "./street-webgpu-scene-bundles.hot";
import {
  batchTextureFormat,
  copyTerrainArrayLayer,
  terrainArrayLayerBytes,
  planTerrainCellBatch,
  terrainBatchMatches,
  uploadTerrainCellBatch,
  type StreetTerrainIndexRange,
} from "./street-webgpu-terrain-batch.hot";
import {
  streetImposterBandGeometry as canopyBand,
  streetImposterExtentLayout as canopyExtent,
  streetImposterShapeMode,
} from "../foliage/street-imposter-constants";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetDistance } from "../streaming/street-priority";
import {
  streetCanopyExtentBytes,
  streetCanopyParameterBytes,
  streetCanopyParameterFloats,
  streetCanopyParameterLayout as canopyLayout,
  type StreetWebgpuCanopyEnvironment,
} from "./street-webgpu-canopy";
import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
} from "../world/street-instance-layout";
import { roadWearDecalTextures } from "../materials/street-road-material";
import type { StreetSkylineDraw } from "../world/street-stencil-constants";
import type { StreetChunk } from "../assets/street-mesh";
import {
  streetWebgpuOcclusion,
  streetWebgpuGeometryUploadBytesPerFrame,
  streetWebgpuOrderedMeshBatch as orderedMesh,
  streetWebgpuPropTangentStrideBytes,
  streetWebgpuTerrainCellBatch as terrainBatchLayout,
  streetWebgpuVertexLayout,
  streetWebgpuPackedTintAttributes as packedTintAttributes,
  streetWebgpuMaterialArrival,
  streetWebgpuFoliageEdgePass,
} from "./street-webgpu-constants";
import {
  type BindlessOpaque,
  surfacesByKind,
  type StreetWebgpuSurface,
  type FoliageEdgePass,
} from "./street-webgpu-pipeline-types";
import type {
  GpuGeometry,
  OrderedMeshInput,
  OrderedMeshResident,
  OrderedMeshPage,
  ResolvedOpaqueDraw,
  StreetOpaqueBlock,
  AlternateTint,
  StreetWebgpuPropInputs,
  OrderedMeshArray,
} from "./street-webgpu-resources";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";

// Staged once per draw. Each resident buffer keeps its own last upload.
// Preserve the original index buffer and material spans. Adjacent covered
// triangles naturally form a single gap, including at a span boundary.
function drawExposedSkyline(
  pass: Pick<StreetScenePass, "drawIndexed">,
  first: number,
  count: number,
  instance: number,
  covered: readonly number[],
) {
  const end = first + count;
  let start = first;
  for (const at of covered) {
    if (at >= end) break;
    if (at < start) continue;
    if (at > start) pass.drawIndexed(at - start, 1, start, 0, instance);
    start = at + 3;
  }
  if (start < end) pass.drawIndexed(end - start, 1, start, 0, instance);
}

const canopyValues = new Float32Array(streetCanopyParameterFloats);
function sameCanopyValues(previous: Float32Array) {
  for (let i = 0; i < canopyValues.length; i++) if (previous[i] !== canopyValues[i]) return false;
  return true;
}

type FoliageEdgeCapture = { paint?: (stage: FoliageEdgePass) => void; cutout?: boolean };

// The core and translucent edge use the same resolved input for this frame.
// Keep the bindings and instance selection, but fetch the current render pass
// when painting. Temporal history depth starts a new pass after the color.
function resolvedFoliageEdge(
  preview: StreetWebgpuPreview,
  pipeline: GPURenderPipeline,
  geometry: GpuGeometry,
  group: GPUBindGroup | undefined,
  first: number,
  count: number,
  inputs: StreetWebgpuPropInputs,
  poseCount: number,
  packed: ReturnType<StreetWebgpuPreview["packVisiblePoses"]>,
  tangents: GPUBuffer | undefined,
  tint: GPUBuffer | undefined,
): (stage: FoliageEdgePass) => void {
  const plant = inputs.plantCommand;
  const buffer = plant?.poses ?? packed?.buffer ?? geometry.poses!;
  const ranges = packed ? undefined : inputs.ranges;
  const firstInstance = packed ? (inputs.plantLevel?.first ?? 0) : 0;
  const instances = packed ? (inputs.plantLevel?.count ?? packed.count) : poseCount;
  return (stage) => {
    const pass = preview.pass;
    if (!pass) return;
    preview.bindInteriorClip(pass, 0);
    const variant = preview.foliageEdgePipeline(pipeline, stage);
    if (!variant) return;
    preview.bindDrawGeometry(pass, variant, geometry);
    preview.bindAuxiliaryVertexBuffer(pass, 1, buffer);
    if (tangents) preview.bindAuxiliaryVertexBuffer(pass, 2, tangents);
    if (tint) preview.bindAuxiliaryVertexBuffer(pass, tangents ? 3 : 2, tint);
    preview.bindDrawSurface(pass, group, surfacesByKind.object.reference);
    if (preview.sceneDraws) preview.sceneDraws.foliage += plant ? 1 : (ranges?.length ?? 1);
    if (plant) {
      pass.drawIndexedIndirect!(plant.commands, plant.offset);
      return;
    }
    if (ranges) {
      for (const range of ranges) pass.drawIndexed(count, range.count, first, 0, range.first);
    } else pass.drawIndexed(count, instances, first, 0, firstInstance);
  };
}

function softFoliageSpan(mesh: StreetChunk, first: number, count: number) {
  const spans = mesh.appearance?.spans;
  if (!spans) return false;
  for (const span of spans)
    if (span.softFoliageEdges && span.first === first && span.count === count) return true;
  return false;
}

export interface StreetWebgpuObjectPassHotMethods {
  readonly activeBindless: BindlessOpaque | undefined;
  bindDrawGeometry(pass: StreetScenePass, pipeline: GPURenderPipeline, geometry: GpuGeometry): void;
  bindAuxiliaryVertexBuffer(pass: StreetScenePass, slot: 1 | 2 | 3, buffer: GPUBuffer): void;
  recordSolidOccluder(
    frame: NonNullable<StreetWebgpuPreview["solidFrame"]>,
    mesh: StreetChunk,
    geometry: GpuGeometry,
    first: number,
    count: number,
    singleSided: boolean,
    pipeline: GPURenderPipeline,
    material: GPUBindGroup | undefined,
    opaqueObjectDepth?: true,
  ): void;
  bindDrawSurface(pass: StreetScenePass, group: GPUBindGroup | undefined, reference: number): void;
  queueOrderedMesh(input: OrderedMeshInput): void;
  flushOrderedMeshBatch(): void;
  recordOrderedTerrainDepth(inputs: readonly OrderedMeshInput[]): void;
  prepareOrderedMeshBatch(
    inputs: readonly OrderedMeshInput[],
    layout: GPUBindGroupLayout,
  ): OrderedMeshResident | undefined;
  prepareOrderedMeshPages(
    plan: NonNullable<ReturnType<typeof planTerrainCellBatch>>,
    uploads: () => GPUCommandEncoder,
  ): OrderedMeshPage[] | undefined;
  releaseOrderedMeshBatch(batch: OrderedMeshResident): void;
  releaseOrderedMeshBatches(through?: number): void;
  staticSpanPass(): false | StreetScenePass | undefined;
  beginResolvedOpaqueDrawCapture(mesh: StreetChunk): boolean;
  finishResolvedOpaqueDrawCapture(): ResolvedOpaqueDraw | undefined;
  touchResolvedOpaqueDraw(draw: ResolvedOpaqueDraw): boolean;
  submitOpaqueBlock(block: StreetOpaqueBlock, requireSelection?: boolean): boolean;
  submitResolvedOpaqueDraw(draw: ResolvedOpaqueDraw): boolean;
  draw(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    surface?: StreetWebgpuSurface,
    projected?: boolean,
    road?: GPUBindGroup,
    alternate?: AlternateTint,
    terrain?: boolean,
    surfaceLayer?: "static" | "decal" | "compactDecal" | "room",
    prop?: StreetWebgpuPropInputs,
    skyline?: StreetSkylineDraw,
    skylineCoarse?: StreetTextureHandle,
    foliagePass?: FoliageEdgePass,
    terrainRanges?: readonly StreetTerrainIndexRange[],
    edge?: FoliageEdgeCapture,
  ): boolean;
  drawSkyline(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    projected: boolean,
    state: StreetSkylineDraw,
    coarse?: StreetTextureHandle,
  ): boolean;
  canopyShape(mesh: StreetChunk, geometry: GpuGeometry): Int16Array<ArrayBuffer> | undefined;
  ensureCanopyBands(
    geometry: GpuGeometry,
    mesh: StreetChunk,
  ): { points: GPUBuffer; shape: GPUBuffer } | undefined;
  setCanopyEnvironment(environment: StreetWebgpuCanopyEnvironment | undefined): void;
  hasDetailedCanopyInput(texture: StreetTextureHandle): boolean;
  drawCanopy(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle,
    ranges: StreetWebgpuPropInputs["ranges"],
    fade: StreetWebgpuPropInputs["vegetationFade"],
    cropStart: number,
    cropEnd: number,
    trimEligible?: boolean,
    detailed?: boolean,
    tiles?: StreetCanopyTiles,
  ): boolean;
  drawExteriorDecal(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle,
    singleSided: boolean,
    frontOnly: boolean,
    fullTint: boolean,
    alternateTint: AlternateTint | undefined,
    ranges: StreetWebgpuPropInputs["ranges"],
  ): boolean;
  prepareLodHandoffColor(handle: StreetTextureHandle): boolean;
  preferRefinedColor(base: StreetTextureHandle, refined: StreetTextureHandle): StreetTextureHandle;
  drawFoliageEdges(): void;
  drawProp(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    inputs: StreetWebgpuPropInputs,
  ): boolean;
}

export const streetWebgpuObjectPassHot: StreetWebgpuObjectPassHotMethods &
  ThisType<StreetWebgpuPreview> = {
  get activeBindless() {
    return this.bindless;
  },

  bindDrawGeometry(pass: StreetScenePass, pipeline: GPURenderPipeline, geometry: GpuGeometry) {
    if (pipeline !== this.pipeline) {
      pass.setPipeline(import.meta.hot ? livePipeline(pipeline) : pipeline);
      this.pipeline = pipeline;
    }
    if (geometry !== this.boundGeometry) {
      pass.setVertexBuffer(0, geometry.vertices);
      pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
      this.boundGeometry = geometry;
    }
  },

  bindAuxiliaryVertexBuffer(pass: StreetScenePass, slot: 1 | 2 | 3, buffer: GPUBuffer) {
    // Material spans often share instance or tangent data. The binding can
    // carry across those draws, but each new pass starts with empty slots.
    if (this.auxiliaryVertexPass !== pass) {
      this.auxiliaryVertexPass = pass;
      this.auxiliaryVertexBuffers.length = 0;
    }
    if (this.auxiliaryVertexBuffers[slot] === buffer) return;
    pass.setVertexBuffer(slot, buffer);
    this.auxiliaryVertexBuffers[slot] = buffer;
  },

  recordSolidOccluder(
    frame: NonNullable<StreetWebgpuPreview["solidFrame"]>,
    mesh: StreetChunk,
    geometry: GpuGeometry,
    first: number,
    count: number,
    singleSided: boolean,
    pipeline: GPURenderPipeline,
    material: GPUBindGroup | undefined,
    opaqueObjectDepth?: true,
  ) {
    if (frame.shell && !frame.shell.includes(mesh)) return;
    if (frame.draws.length >= streetWebgpuOcclusion.maximumSolidDraws) return;
    let nearby = frame.nearby.get(mesh);
    if (nearby === undefined) {
      const [x, y, z] = frame.eye;
      const [ox, oy, oz] = mesh.origin;
      nearby =
        streetDistance(mesh.bounds, [x - ox, y - oy, z - oz]) <=
        streetWebgpuOcclusion.solidObjectDepthMeters ** 2;
      frame.nearby.set(mesh, nearby);
    }
    if (nearby)
      frame.draws.push({
        owner: mesh.id,
        pipeline,
        material,
        opaqueObjectDepth,
        vertices: geometry.vertices,
        indices: geometry.indices,
        format: geometry.indexFormat,
        first,
        count,
        singleSided,
      });
  },

  bindDrawSurface(pass: StreetScenePass, group: GPUBindGroup | undefined, reference: number) {
    if (group && group !== this.diffuse) {
      pass.setBindGroup(1, group);
      this.diffuse = group;
    }
    if (reference !== this.stencilReference) {
      pass.setStencilReference(reference);
      this.stencilReference = reference;
    }
  },

  queueOrderedMesh(input: OrderedMeshInput) {
    const run = this.pendingOrderedMeshes ?? [];
    if (
      run.length &&
      (run[0].pipeline !== input.pipeline ||
        run.length >= orderedMesh.spansPerDraw ||
        (!run.some((draw) => draw.textureShape === input.textureShape) &&
          new Set(run.map((draw) => draw.textureShape)).size >= orderedMesh.textureBanks))
    )
      this.flushOrderedMeshBatch();
    (this.pendingOrderedMeshes ??= []).push(input);
  },

  flushOrderedMeshBatch() {
    const inputs = this.pendingOrderedMeshes;
    if (!inputs?.length) return;
    this.pendingOrderedMeshes = undefined;
    const pass = this.pass;
    if (!pass) return;
    this.bindInteriorClip(pass, 0);
    const first = inputs[0];
    const { surface } = first;
    const setup = this.orderedSurfacePipelines?.get(surface);
    const batch =
      setup && inputs.length > 1 ? this.prepareOrderedMeshBatch(inputs, setup.layout) : undefined;
    const reference = surfacesByKind[surface].reference;
    const category = surface === "object" ? "meshes" : "terrain";
    if (!batch) {
      for (const input of inputs) {
        const range = input.ranges[0];
        this.bindDrawGeometry(pass, input.pipeline, input.geometry);
        this.bindDrawSurface(pass, input.material.group, reference);
        if (this.inspection?.active)
          this.inspection.describe(input.mesh, input.cutout ? "object / cutout" : surface, [
            input.texture,
          ]);
        pass.drawIndexed(range.count, 1, range.first);
        this.inspection?.endDraw();
      }
      if (this.sceneDraws) this.sceneDraws[category] += inputs.length;
      this.recordOrderedTerrainDepth(inputs);
      return;
    }
    const variant = setup!.variants[Number(first.singleSided) + 2 * Number(first.cutout)];
    pass.setPipeline(import.meta.hot ? livePipeline(variant) : variant);
    pass.setVertexBuffer(0, batch.vertices);
    this.bindAuxiliaryVertexBuffer(pass, 1, batch.materials);
    pass.setIndexBuffer(batch.indices, "uint32");
    this.bindDrawSurface(pass, first.material.group, reference);
    pass.setBindGroup(2, batch.group);
    if (this.inspection?.active)
      this.inspection.describe(
        {
          kind: first.mesh.kind,
          id:
            surface === "object"
              ? "ordered mesh batch"
              : surface === "terrain"
                ? "ordered terrain batch"
                : "ordered decal batch",
        },
        surface,
        batch.textures,
      );
    pass.drawIndexed(batch.count);
    this.recordOrderedTerrainDepth(inputs);
    this.inspection?.endDraw();
    if (this.sceneDraws) this.sceneDraws[category]++;
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.roadGroup = undefined;
  },

  recordOrderedTerrainDepth(inputs: readonly OrderedMeshInput[]) {
    const frame = this.solidFrame;
    if (!frame || inputs[0].surface !== "terrain") return;
    for (const { mesh, geometry, ranges, singleSided, pipeline, material } of inputs) {
      if (mesh.interior) continue;
      const { first, count } = ranges[0];
      this.recordSolidOccluder(
        frame,
        mesh,
        geometry,
        first,
        count,
        singleSided,
        pipeline,
        material.group,
      );
    }
  },

  prepareOrderedMeshBatch(inputs: readonly OrderedMeshInput[], layout: GPUBindGroupLayout) {
    const { mesh, ranges, surface } = inputs[0];
    const key = ranges[0].first;
    let cached = this.orderedMeshCache.get(mesh);
    const previous = cached?.get(key);
    if (
      previous?.inputs[0].pipeline === inputs[0].pipeline &&
      terrainBatchMatches(previous.inputs, inputs)
    ) {
      previous.frame = this.frame;
      return previous;
    }
    if (
      previous?.frame === this.frame ||
      (surface !== "object" && !this.terrainBatchesMayBuild) ||
      this.orderedMeshBuilds >= orderedMesh.buildsPerFrame ||
      this.textureUploadBytes
    )
      return;
    this.orderedMeshBuilds++;
    const plan = planTerrainCellBatch(inputs, "orderedMesh");
    if (!plan) return;
    const geometryBytes = plan.vertexBytes + plan.materialBytes + plan.indexBytes;
    if (
      geometryBytes > orderedMesh.geometryBytesPerBatch ||
      this.geometryUploadBytes + geometryBytes > streetWebgpuGeometryUploadBytesPerFrame ||
      this.geometryBytes + geometryBytes > this.residency.geometryBytes
    )
      return;
    const uploads = () =>
      (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
    const pages = this.prepareOrderedMeshPages(plan, uploads);
    if (!pages) return;
    this.vertexPacker.flushBaseBatch(uploads);
    const buffers = uploadTerrainCellBatch(
      this.device,
      uploads(),
      plan,
      { vertexBytes: 0, materialBytes: 0, indexBytes: 0, layers: [] },
      pages.map((page) => page.texture),
    );
    const group = this.device.createBindGroup({
      layout,
      entries: Array.from({ length: orderedMesh.textureBanks }, (_, binding) => ({
        binding,
        resource: (buffers.textures[binding] ?? buffers.textures[0]).createView({
          dimension: "2d-array",
        }),
      })),
    });
    if (previous) this.releaseOrderedMeshBatch(previous);
    if (!cached) this.orderedMeshCache.set(mesh, (cached = new Map()));
    const resident = {
      ...buffers,
      group,
      inputs,
      geometryBytes,
      pages,
      count: plan.indexCount,
      frame: this.frame,
    };
    cached.set(key, resident);
    this.geometryBytes += geometryBytes;
    this.geometryUploadBytes += geometryBytes;
    return resident;
  },

  prepareOrderedMeshPages(
    plan: NonNullable<ReturnType<typeof planTerrainCellBatch>>,
    uploads: () => GPUCommandEncoder,
  ) {
    const sourceIndex = (
      sources: OrderedMeshArray["sources"],
      source: OrderedMeshArray["sources"][number],
    ) => sources.findIndex(({ texture, mip }) => texture === source.texture && mip === source.mip);
    let allocationBytes = 0;
    let copyBytes = 0;
    const assignments = plan.arrays.map((array) => {
      const { width, height, mips, format } = array;
      const shape = [format, width, height, mips].join("/");
      const layerBytes = terrainArrayLayerBytes(array);
      const capacity = Math.max(
        array.sources.length,
        Math.min(
          orderedMesh.layersPerPage,
          Math.floor(orderedMesh.textureBytesPerBatch / layerBytes),
        ),
      );
      let candidate: OrderedMeshPage | undefined;
      let missing = array.sources;
      for (const page of this.orderedMeshPages) {
        if (page.shape !== shape) continue;
        const absent = array.sources.filter((source) => sourceIndex(page.sources, source) < 0);
        if (page.sources.length + absent.length > page.capacity) continue;
        if (!candidate || absent.length < missing.length) {
          candidate = page;
          missing = absent;
          if (!missing.length) break;
        }
      }
      if (!candidate) allocationBytes += capacity * layerBytes;
      copyBytes += missing.length * layerBytes;
      return { array, shape, layerBytes, capacity, candidate, missing };
    });
    if (
      copyBytes > orderedMesh.textureBytesPerBatch ||
      this.orderedMeshTextureBytes + allocationBytes > orderedMesh.textureBytesTotal ||
      this.textureBytes + allocationBytes > this.residentTextureLimit()
    )
      return;
    const pages = assignments.map(({ array, shape, candidate, capacity, layerBytes, missing }) => {
      let page = candidate;
      if (!page) {
        const texture = this.device.createTexture({
          label: "Explore opaque mesh array page",
          size: [array.width, array.height, capacity],
          mipLevelCount: array.mips,
          format: array.format,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        page = {
          texture,
          shape,
          capacity,
          bytes: capacity * layerBytes,
          sources: [],
          references: 0,
        };
        this.orderedMeshPages.add(page);
        this.textureBytes += page.bytes;
        this.orderedMeshTextureBytes += page.bytes;
      }
      for (const source of missing) {
        copyTerrainArrayLayer(uploads(), page.texture, page.sources.length, source);
        page.sources.push(source);
      }
      page.references++;
      return page;
    });
    for (const block of plan.vertexBlocks) {
      const bank = (block.material >> orderedMesh.bankShift) & orderedMesh.bankMask;
      const source = plan.arrays[bank].sources[block.material >> terrainBatchLayout.layerShift];
      const layer = sourceIndex(pages[bank].sources, source);
      block.material = (layer << terrainBatchLayout.layerShift) | (bank << orderedMesh.bankShift);
    }
    return pages;
  },

  releaseOrderedMeshBatch(batch: OrderedMeshResident) {
    batch.vertices.destroy();
    batch.indices.destroy();
    batch.materials.destroy();
    for (const page of batch.pages) {
      if (--page.references) continue;
      this.orderedMeshPages.delete(page);
      this.inspection?.removeTexture(page.texture);
      page.texture.destroy();
      this.textureBytes -= page.bytes;
      this.orderedMeshTextureBytes -= page.bytes;
    }
    this.geometryBytes -= batch.geometryBytes;
  },

  releaseOrderedMeshBatches(through = Infinity) {
    for (const [mesh, batches] of this.orderedMeshCache) {
      for (const [key, batch] of batches)
        if (batch.frame <= through) {
          this.releaseOrderedMeshBatch(batch);
          batches.delete(key);
        }
      if (!batches.size) this.orderedMeshCache.delete(mesh);
    }
  },

  staticSpanPass() {
    return (
      rendererReview.staticSpanCache &&
      !rendererReview.orderedMeshBatch &&
      (!this.activeBindless || this.waterFrame?.shadowGroup) &&
      !this.portalIndex &&
      !this.solidFrame &&
      !this.inspection?.active &&
      !this.meshDebugDraws &&
      !this.drewWater &&
      this.pass
    );
  },

  beginResolvedOpaqueDrawCapture(mesh: StreetChunk) {
    if (!this.staticSpanPass()) return false;
    this.staticSpanCapture = { mesh };
    return true;
  },

  finishResolvedOpaqueDrawCapture() {
    const draw = this.staticSpanCapture?.draw;
    this.staticSpanCapture = undefined;
    return draw;
  },

  touchResolvedOpaqueDraw(draw: ResolvedOpaqueDraw) {
    // The caller checked pass, geometry and quality once for this mesh. Keep
    // the normal residency path on the first use of each input. It can replace
    // the binding during a mip promotion, in which case resolve the draw anew.
    const { geometry, diffuse, normal, texture, normalHandle } = draw;
    if (
      diffuse.retired ||
      // Eviction retires a texture before its slot can be reassigned.
      // A different shadow binding needs a new table draw as well.
      (draw.tableSlot !== undefined && draw.group !== this.waterFrame?.shadowGroup) ||
      normal?.retired ||
      (draw.mesh.instances &&
        (!geometry.poses || geometry.poseSource !== draw.mesh.instances.poses)) ||
      (draw.tangents && geometry.tangents !== draw.tangents) ||
      (geometry.frame !== this.frame && this.mesh(draw.mesh, false) !== geometry)
    )
      return false;
    const inputsChanged = this.textureInputChangeFrame === this.frame;
    if (
      (texture &&
        (diffuse.objectFrame !== this.frame || inputsChanged) &&
        this.textureForDraw(texture) !== diffuse) ||
      (normalHandle &&
        (normal
          ? (normal.objectFrame !== this.frame || inputsChanged) &&
            this.textureForDraw(normalHandle) !== normal
          : this.useTextureInput(normalHandle)))
    )
      return false;
    diffuse.objectFrame = this.frame;
    if (normal) normal.objectFrame = this.frame;
    if (texture) this.ordinaryTextureDraws.add(texture);
    return true;
  },

  submitOpaqueBlock(block: StreetOpaqueBlock, requireSelection = false) {
    const pass = this.pass;
    if (!pass?.drawOpaqueBlock) return false;
    const draws = block.draws;
    for (let i = 0; i < draws.length; i++)
      if (!this.touchResolvedOpaqueDraw(draws[i])) return false;
    const last = draws[draws.length - 1];
    this.bindInteriorClip(pass, 0);
    this.bindDrawGeometry(pass, last.pipeline, last.geometry);
    if (block.tangents) this.bindAuxiliaryVertexBuffer(pass, 1, block.tangents);
    this.bindDrawSurface(pass, last.group, surfacesByKind.object.reference);
    if (pass.drawOpaqueBlock(block, requireSelection) === false) return false;
    if (this.sceneDraws) this.sceneDraws.meshes += draws.length;
    this.ready = true;
    return true;
  },

  submitResolvedOpaqueDraw(draw: ResolvedOpaqueDraw) {
    if (!this.touchResolvedOpaqueDraw(draw)) return false;
    const { texture } = draw;
    const pass = this.pass!;
    this.bindInteriorClip(pass, 0);
    this.bindDrawGeometry(pass, draw.pipeline, draw.geometry);
    const instances = draw.mesh.instances;
    if (instances) this.bindAuxiliaryVertexBuffer(pass, 1, draw.geometry.poses!);
    if (draw.tangents) this.bindAuxiliaryVertexBuffer(pass, instances ? 2 : 1, draw.tangents);
    this.bindDrawSurface(pass, draw.group, surfacesByKind.object.reference);
    pass.drawIndexed(
      draw.count,
      instances ? instances.poses.length / streetRigidInstanceLayout.strideFloats : 1,
      draw.first,
      0,
      draw.tableSlot,
    );
    if (this.sceneDraws) this.sceneDraws.meshes++;
    if (draw.cutout && texture)
      this.recordFocusCutout?.(draw.mesh, {
        first: draw.first,
        count: draw.count,
        ranges: undefined,
      });
    this.ready = true;
    return true;
  },

  draw(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    surface: StreetWebgpuSurface = "object",
    projected = false,
    road?: GPUBindGroup,
    alternate?: AlternateTint,
    terrain = false,
    surfaceLayer?: "static" | "decal" | "compactDecal" | "room",
    prop?: StreetWebgpuPropInputs,
    skyline?: StreetSkylineDraw,
    skylineCoarse?: StreetTextureHandle,
    foliagePass: FoliageEdgePass = streetWebgpuFoliageEdgePass.cutout,
    terrainRanges?: readonly StreetTerrainIndexRange[],
    edge?: FoliageEdgeCapture,
  ) {
    const instances = prop && mesh.instances,
      poses = instances?.poses,
      tangents = prop?.normal ? mesh.terrainTangents : undefined;
    if (prop?.normal && !tangents) return false;
    const usesPackedTint =
      surface === "object" && prop && (mesh.packedVegetationTint || mesh.instanceBaseColor);
    const packedTint = usesPackedTint ? mesh.terrainTintUV : undefined;
    if (
      usesPackedTint &&
      (!instances?.affine ||
        packedTint?.byteLength !==
          (mesh.vertices.length / 4) * packedTintAttributes.vertexStrideBytes)
    )
      return false;
    const palette = prop?.instancePalette;
    const maskedPalette = prop?.maskedPalette;
    if (palette && (!instances || instances.affine)) return false;
    if (maskedPalette && (instances?.affine || !texture)) return false;
    const propMode = packedTint
      ? tangents
        ? "packedTintNormal"
        : "packedTint"
      : palette
        ? tangents
          ? "rigidPaletteNormal"
          : "rigidPalette"
        : maskedPalette
          ? poses
            ? tangents
              ? "rigidMaskedPaletteNormal"
              : "rigidMaskedPalette"
            : tangents
              ? "maskedPaletteNormal"
              : "maskedPalette"
          : instances?.affine
            ? tangents
              ? "affineNormal"
              : "affine"
            : poses
              ? tangents
                ? "rigidNormal"
                : "rigid"
              : tangents
                ? "normal"
                : "ordinary";
    const compactDecal = surfaceLayer === "compactDecal";
    const pipelines = compactDecal
      ? this.compactDecalPipelines
      : surfaceLayer === "static"
        ? this.staticPipelines
        : surfaceLayer === "decal"
          ? this.layeredDecalPipelines
          : surfaceLayer === "room"
            ? this.roomPipelines
            : terrain
              ? this.terrainPipelines
              : road
                ? this.roadPipelines
                : this.pipelines;
    const decals =
      compactDecal && instances
        ? this.placedLayeredDecals.get(instances.affine ? "affine" : "rigid")?.get(surface)
        : propMode === "rigid"
          ? this.rigidDecalPipelines.get(surface)
          : undefined;
    const variants = decals ?? (prop ? this.propPipelines.get(propMode) : pipelines.get(surface));
    const pass = this.pass;
    if (!pass) return false;
    let base = skyline
      ? this.skylinePipeline(skyline, singleSided, cutout)
      : this.surfacePipeline(variants, singleSided, cutout);
    if (!base) return false;
    const coverageWrite = (surface === "road" && this.bridgeCoverage?.get(mesh)) || 0;
    const ordinaryColor =
      texture &&
      surface === "object" &&
      !skyline &&
      !surfaceLayer &&
      !terrain &&
      !road &&
      ((mesh.kind === "structure" && !mesh.instances) || mesh.kind === "prop")
        ? texture
        : undefined;
    const diffuseReady = this.useTextureInput(texture);
    const visibleGroundColor =
      !road &&
      !surfaceLayer &&
      (surface === "terrain" ||
        surface === "terrainFallback" ||
        surface === "road" ||
        surface === "fill");
    if (!diffuseReady && texture) {
      // A shadow copy can outlive the color source during a tree LOD handoff.
      // Re-request the visible child even if its world handle still exists.
      const canopyChild =
        mesh.kind === "foliage" &&
        mesh.instances?.affine &&
        mesh.vegetationLod?.parent &&
        !mesh.packedSlodCenter;
      if (ordinaryColor || visibleGroundColor || canopyChild)
        this.missingVisibleColorInputs.add(texture);
    }
    const normalReady = this.useTextureInput(prop?.normal);
    if (!normalReady || (!diffuseReady && !skyline)) return false;
    const atlasIndex = projected ? this.atlasIndex(mesh) : 0;
    if (projected && !atlasIndex) return false;
    const source =
      compactDecal &&
      instances &&
      texture &&
      (this.textures.get(texture)?.sourceKey ?? this.textureSources.get(texture)?.sourceKey);
    const placedDecal = Boolean(source && this.placedDecalSources.has(source));
    const untexturedInstance = Boolean(instances && !texture && !prop?.normal);
    const geometry = this.mesh(
      mesh,
      projected || Boolean(skyline) || surface === "navigation" || untexturedInstance,
      placedDecal,
    );
    if (
      !geometry ||
      (road &&
        !(compactDecal
          ? this.ensureDecalGeometry(geometry, mesh, placedDecal)
          : this.ensureRoadGeometry(geometry, mesh))) ||
      ((poses || tangents) &&
        !this.ensurePropGeometry(geometry, poses, tangents, placedDecal, packedTint))
    )
      return false;
    const primary = texture && diffuseReady ? this.textureForDraw(texture) : undefined;
    const coarse =
      !primary && skylineCoarse && this.useTextureInput(skylineCoarse)
        ? this.textureForDraw(skylineCoarse)
        : undefined;
    const atlas =
      !primary && !coarse && skyline && texture
        ? this.skylineAtlas(skylineCoarse ?? texture)
        : undefined;
    const sourceMaterial =
      primary ??
      coarse ??
      atlas ??
      (!texture || (skyline && !cutout && !skyline.preserveParent) ? this.fallback : undefined);
    if (!sourceMaterial) return false;
    const normal = prop?.normal ? this.textureForDraw(prop.normal) : undefined;
    if (prop?.normal && !normal) return false;
    const mask =
      maskedPalette && this.useTextureInput(maskedPalette.mask)
        ? this.textureForDraw(maskedPalette.mask)
        : undefined;
    if (maskedPalette && !mask) return false;
    const paletteGroup = mask
      ? this.maskedPaletteGroup(mask.view)
      : palette && this.instancePaletteGroup(geometry, mesh, palette);
    if (palette && !paletteGroup) return false;
    if (surface === "object") {
      sourceMaterial.objectFrame = this.frame;
      if (normal) normal.objectFrame = this.frame;
    } else sourceMaterial.surfaceFrame = this.frame;
    const firstMip =
      !road || surfaceLayer === "decal" || surfaceLayer === "compactDecal"
        ? this.textureFirstMip(mesh)
        : 0;
    const material = firstMip ? this.colorMipMaterial(sourceMaterial, firstMip) : sourceMaterial;
    if (
      this.pendingTerrain &&
      mesh.kind === "terrain" &&
      surface === "terrain" &&
      !this.portalIndex
    ) {
      const projectedRoad = road && this.terrainRoadRows.get(road);
      const bindings = road && !projectedRoad && this.layeredTerrainBindings.get(road);
      if (
        bindings &&
        road &&
        !cutout &&
        !surfaceLayer &&
        !prop &&
        !skyline &&
        !alternate &&
        !terrainRanges
      ) {
        const prior = this.pendingTerrain.draws.at(-1);
        // The original triangle order and all shader inputs stay the same.
        if (
          prior?.kind === "layered" &&
          !bindings.roadMaterial &&
          prior.mesh === mesh &&
          prior.geometry === geometry &&
          prior.first + prior.count === first &&
          prior.count % 3 === 0 &&
          count % 3 === 0 &&
          prior.pipeline === base &&
          prior.atlasIndex === atlasIndex &&
          prior.material.group === material.group &&
          this.sameLayeredTerrainBindings(prior.bindings, bindings)
        ) {
          prior.count += count;
          prior.spans++;
          return true;
        }
        this.pendingTerrain.draws.push({
          kind: "layered",
          mesh,
          geometry,
          first,
          count,
          spans: 1,
          singleSided,
          atlasIndex,
          pipeline: base,
          road,
          material,
          diffuse: texture ? sourceMaterial.texture : undefined,
          bindings,
        });
        this.ready = true;
        return true;
      }
      // Bind here so ordinary draws avoid capturing all the fallback arguments.
      const fallback = this.draw.bind(
        this,
        mesh,
        first,
        count,
        texture,
        singleSided,
        cutout,
        surface,
        projected,
        road,
        alternate,
        terrain,
        surfaceLayer,
        prop,
        skyline,
        skylineCoarse,
        foliagePass,
        terrainRanges,
      );
      if (
        primary &&
        texture &&
        !cutout &&
        (!road || projectedRoad) &&
        !terrain &&
        !surfaceLayer &&
        !prop &&
        !skyline &&
        !alternate &&
        !instances
      ) {
        this.pendingTerrain.draws.push({
          kind: "batch",
          mesh,
          handle: texture,
          texture: material.texture,
          vertices: geometry.vertices,
          mip: firstMip ? Math.min(firstMip, material.texture.mipLevelCount - 1) : 0,
          singleSided,
          atlasIndex,
          ranges: terrainRanges ?? [{ first, count }],
          road: projectedRoad,
          fallback: projectedRoad ? fallback : undefined,
        });
      } else {
        this.pendingTerrain.draws.push({ kind: "fallback", paint: fallback });
      }
      this.ready = true;
      return true;
    }
    const filterVegetation = Boolean(
      (usesPackedTint && mesh.packedVegetationTint) || (mesh.kind === "foliage" && cutout),
    );
    const customProp =
      prop &&
      (filterVegetation ||
        prop.fullPalette ||
        maskedPalette ||
        normal ||
        prop.vegetationFade ||
        prop.diffuseCutout ||
        prop.grassCoverageGain !== undefined ||
        prop.foliageLighting);
    const bindless = this.activeBindless;
    const slot =
      bindless &&
      ordinaryColor &&
      primary &&
      material === primary &&
      !mesh.instances &&
      !poses &&
      !tangents &&
      !packedTint &&
      !cutout &&
      !alternate &&
      !projected &&
      !this.portalIndex &&
      !customProp &&
      !palette &&
      !decals
        ? bindless.textures.slot(material.texture, this.frame)
        : undefined;
    const usesTable = slot !== undefined;
    const subtleWear =
      this.quality.subtleRoadWear === true &&
      (surface === "groundDecal" || surface === "groundPaletteDecal") &&
      !!material.sourceKey &&
      roadWearDecalTextures.has(material.sourceKey);
    const group = usesTable
      ? this.waterFrame?.shadowGroup
      : customProp
        ? this.propGroup(
            material,
            normal,
            prop!,
            filterVegetation,
            this.authoredTreeNormals && mesh.kind === "foliage" && cutout,
          )
        : alternate || subtleWear
          ? this.decalColorGroup(material, alternate, subtleWear)
          : material.group;
    if (coverageWrite) base = this.bridgeCoveragePipeline(base, coverageWrite);
    if (!base) return false;
    let pipeline = usesTable
      ? bindless!.pipelines[Number(singleSided)]
      : this.portalIndex
        ? this.portalPipeline(base)
        : foliagePass !== streetWebgpuFoliageEdgePass.cutout
          ? this.foliageEdgePipeline(base, foliagePass)
          : base;
    if (
      edge &&
      foliagePass === streetWebgpuFoliageEdgePass.core &&
      this.streamedPipelines?.onReady
    ) {
      // Keep the opaque alpha test until the matching color and depth
      // variants are resident, so a blade never loses just its edge.
      const color = this.foliageEdgePipeline(base, streetWebgpuFoliageEdgePass.edge);
      const history =
        this.quality.antialiasing === "temporal"
          ? this.foliageEdgePipeline(base, streetWebgpuFoliageEdgePass.historyDepth)
          : base;
      if (!pipeline || !color || !history) {
        pipeline = base;
        edge.cutout = true;
      }
    }
    if (!pipeline) return false;
    const packedIndices =
      terrainRanges &&
      this.packTerrainIndices(
        geometry,
        mesh,
        terrainRanges,
        count,
        surface === "fill" ? "fillIndices" : "terrainIndices",
      );
    if (terrainRanges && !packedIndices) return false;
    const orderedSurface = ordinaryColor
      ? "object"
      : mesh.kind === "terrain" &&
          !surfaceLayer &&
          !terrain &&
          (surface === "terrain" || surface === "groundDecal" || surface === "groundPaletteDecal")
        ? surface
        : undefined;
    if (
      orderedSurface &&
      this.orderedSurfacePipelines?.has(orderedSurface) &&
      !this.drewWater &&
      (orderedSurface === "object" || !cutout) &&
      primary &&
      pipeline === base &&
      material.group === group &&
      !instances &&
      !mesh.instances &&
      !mesh.roller &&
      !prop &&
      !this.portalIndex &&
      !this.meshDebugDraws &&
      !road &&
      !coverageWrite &&
      !alternate &&
      !projected &&
      !terrainRanges &&
      count > 0 &&
      count % 3 === 0 &&
      batchTextureFormat(material.texture.format, true) &&
      material.texture.usage & GPUTextureUsage.COPY_SRC &&
      geometry.vertices.usage & GPUBufferUsage.COPY_SRC
    ) {
      const texture = material.texture;
      const mip = Math.min(firstMip, texture.mipLevelCount - 1);
      this.queueOrderedMesh({
        surface: orderedSurface,
        mesh,
        geometry,
        pipeline,
        material,
        texture,
        mip,
        singleSided,
        cutout,
        vertices: geometry.vertices,
        atlasIndex: 0,
        ranges: [{ first, count }],
        textureShape: [
          texture.format,
          texture.width >> mip,
          texture.height >> mip,
          texture.mipLevelCount - mip,
        ].join("/"),
      });
      if (ordinaryColor) this.ordinaryTextureDraws.add(ordinaryColor);
      if (mesh.kind === "terrain") this.terrainDebugDraws?.encoding.add(mesh);
      this.ready = true;
      return true;
    }
    this.bindInteriorClip(pass, this.portalIndex);
    this.bindDrawGeometry(pass, pipeline, geometry);
    if (road) {
      this.bindAuxiliaryVertexBuffer(pass, 1, compactDecal ? geometry.decal! : geometry.road!);
      if (road !== this.roadGroup) {
        pass.setBindGroup(2, road);
        this.roadGroup = road;
      }
    }
    if (paletteGroup) {
      pass.setBindGroup(2, paletteGroup);
      this.roadGroup = undefined;
    }
    const plant = prop?.plantCommand;
    const packedPoses =
      poses &&
      !plant &&
      !palette &&
      (rendererReview.instanceRangeBatch || this.usesAsyncInstancePreparation)
        ? this.packVisiblePoses(
            geometry,
            poses,
            (instances.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
              .strideFloats,
            prop?.plantLevel?.packedRanges ?? prop?.ranges,
          )
        : undefined;
    if (poses)
      this.bindAuxiliaryVertexBuffer(
        pass,
        road ? 2 : 1,
        plant?.poses ?? packedPoses?.buffer ?? geometry.poses!,
      );
    if (tangents) this.bindAuxiliaryVertexBuffer(pass, poses ? 2 : 1, geometry.tangents!);
    if (packedTint)
      this.bindAuxiliaryVertexBuffer(pass, tangents ? 3 : 2, geometry.packedVegetationTint!);
    const reference = (skyline?.reference ?? surfacesByKind[surface].reference) | coverageWrite;
    this.bindDrawSurface(pass, group, reference);
    if (this.inspection?.active) {
      const layers = road && this.inspectionLayers.get(road);
      this.inspection.describe(
        mesh,
        [surfaceLayer ?? surface, prop && propMode, cutout && "cutout"].filter(Boolean).join(" / "),
        layers
          ? [...layers, texture ? sourceMaterial.texture : undefined, normal?.texture]
          : [texture ? sourceMaterial.texture : undefined, normal?.texture, mask?.texture],
        packedPoses?.revision,
        packedPoses?.ranges,
      );
    }
    if (this.sceneDraws) {
      const category =
        decals || surfaceLayer === "decal" || surfaceLayer === "compactDecal"
          ? "decals"
          : mesh.kind === "terrain"
            ? "terrain"
            : mesh.kind === "foliage"
              ? "foliage"
              : "meshes";
      this.sceneDraws[category] +=
        poses && prop?.ranges && !packedPoses && !plant ? prop.ranges.length : 1;
    }
    if (poses) {
      if (
        edge &&
        !edge.cutout &&
        instances.affine &&
        !this.meshDebugDraws &&
        !this.inspection?.active
      ) {
        edge.paint = resolvedFoliageEdge(
          this,
          base,
          geometry,
          group,
          first,
          count,
          prop!,
          poses.length / streetAffineInstanceLayout.strideFloats,
          packedPoses,
          tangents && geometry.tangents,
          packedTint && geometry.packedVegetationTint,
        );
      }
      if (packedPoses && prop?.plantLevel)
        pass.drawIndexed(count, prop.plantLevel.count, first, 0, prop.plantLevel.first);
      else if (plant) pass.drawIndexedIndirect!(plant.commands, plant.offset);
      else if (packedPoses) pass.drawIndexed(count, packedPoses.count, first);
      else if (prop?.ranges)
        for (const range of prop.ranges)
          pass.drawIndexed(count, range.count, first, 0, range.first);
      else
        pass.drawIndexed(
          count,
          poses.length /
            (instances.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
              .strideFloats,
          first,
        );
    } else if (packedIndices) {
      if (this.inspection?.active) this.inspection.registerMesh(packedIndices, mesh);
      pass.setIndexBuffer(packedIndices, geometry.indexFormat);
      pass.drawIndexed(count, 1, 0, 0, atlasIndex);
      pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
    } else {
      if (skyline?.coveredTriangles)
        drawExposedSkyline(pass, first, count, slot ?? atlasIndex, skyline.coveredTriangles);
      else pass.drawIndexed(count, 1, first, 0, slot ?? atlasIndex);
      if (
        this.solidFrame &&
        !mesh.instances &&
        !mesh.roller &&
        !mesh.interior &&
        !this.portalIndex &&
        !cutout &&
        !decals &&
        (!surfaceLayer || surfaceLayer === "static") &&
        ((surface === "object" && (mesh.kind === "structure" || mesh.kind === "prop")) ||
          (surface === "terrain" && mesh.kind === "terrain") ||
          (surface === "road" && mesh.kind === "road")) &&
        (!road || surfaceLayer === "static") &&
        !skyline &&
        !coverageWrite &&
        foliagePass === streetWebgpuFoliageEdgePass.cutout
      ) {
        // On the ordinary opaque route the bound diffuse texture changes color
        // only. This code is reached after cutout, portal and projected coverage checks.
        const plainOpaque =
          surface === "object" &&
          !road &&
          !surfaceLayer &&
          !prop &&
          !alternate &&
          !projected &&
          !terrain &&
          mesh.kind === "structure";
        // Uninstanced object shaders use the same clip position and write
        // ordinary opaque depth with or without the optional normal map.
        // The distant-material discard belongs to skyline geometry.
        const opaqueObjectDepth =
          surface === "object" &&
          !road &&
          !surfaceLayer &&
          !alternate &&
          !projected &&
          !terrain &&
          !usesTable &&
          !mesh.packedSlodCenter &&
          !prop?.vegetationFade &&
          !prop?.diffuseCutout &&
          prop?.grassCoverageGain === undefined &&
          (propMode === "ordinary" || propMode === "normal");
        // The static-layer fragment always outputs raster depth and opaque alpha.
        // Parallax moves UVs only. Blended decals and portal draws were excluded
        // by the enclosing eligibility check.
        const staticLayers =
          surfaceLayer === "static" &&
          Boolean(road) &&
          (surface === "object" || surface === "terrain" || surface === "road");
        if (!this.solidFrame.shell || plainOpaque) {
          const materialStamp = plainOpaque || staticLayers ? undefined : (road ?? material.group);
          this.recordSolidOccluder(
            this.solidFrame,
            mesh,
            geometry,
            first,
            count,
            singleSided,
            pipeline,
            materialStamp,
            opaqueObjectDepth ? true : undefined,
          );
        }
      }
    }
    this.inspection?.endDraw();
    if (mesh.kind === "terrain" && count) this.terrainDebugDraws?.encoding.add(mesh);
    if (this.meshDebugDraws && mesh.kind !== "terrain" && count)
      this.recordMeshDebugDraw(mesh, {
        first,
        count,
        color: material.view,
        cutout: cutout ? true : undefined,
        instanced: poses ? true : undefined,
        ranges: poses ? prop?.ranges : undefined,
      });
    if (
      this.recordFocusCutout &&
      cutout &&
      texture &&
      count &&
      !projected &&
      !skyline &&
      !packedIndices &&
      !decals &&
      Boolean(mesh.instances) === Boolean(poses) &&
      foliagePass !== streetWebgpuFoliageEdgePass.edge &&
      foliagePass !== streetWebgpuFoliageEdgePass.historyDepth
    )
      this.recordFocusCutout(mesh, { first, count, ranges: poses ? prop?.ranges : undefined });
    if (ordinaryColor && primary) this.ordinaryTextureDraws.add(ordinaryColor);
    if (
      this.staticSpanCapture?.mesh === mesh &&
      surface === "object" &&
      (!mesh.instances ||
        (instances &&
          !instances.affine &&
          texture &&
          !decals &&
          !packedPoses &&
          !prop?.plantLevel &&
          !plant)) &&
      !skyline &&
      !road &&
      !terrain &&
      !surfaceLayer &&
      !alternate &&
      !projected &&
      !packedIndices &&
      !coverageWrite &&
      !packedTint &&
      !palette &&
      !maskedPalette &&
      !prop?.ranges?.length &&
      !prop?.foliageLighting &&
      !prop?.vegetationFade &&
      prop?.grassCoverageGain === undefined &&
      !prop?.vehiclePaintNormal &&
      foliagePass === streetWebgpuFoliageEdgePass.cutout &&
      (!normal || (prop?.normal && geometry.tangents)) &&
      group &&
      (usesTable || pipeline === base) &&
      (texture ? sourceMaterial === primary : sourceMaterial === this.fallback)
    ) {
      this.staticSpanCapture.draw = {
        mesh,
        first,
        count,
        geometry,
        pipeline,
        group,
        texture,
        diffuse: sourceMaterial,
        tableSlot: slot,
        normalHandle: prop?.normal ?? this.staticSpanCapture.missingNormal,
        normal,
        tangents: tangents ? geometry.tangents : undefined,
        firstMip,
        cutout,
        qualityRevision: this.staticSpanQualityRevision,
      };
    }
    this.ready = true;
    return true;
  },

  drawSkyline(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    projected: boolean,
    state: StreetSkylineDraw,
    coarse?: StreetTextureHandle,
  ) {
    return this.draw(
      mesh,
      first,
      count,
      texture,
      singleSided,
      cutout,
      "object",
      projected,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      state,
      coarse,
    );
  },

  canopyShape(mesh: StreetChunk, geometry: GpuGeometry) {
    return geometry.tangents
      ? undefined
      : (mesh.terrainTangents ?? new Int16Array(mesh.vertices.length));
  },

  ensureCanopyBands(geometry: GpuGeometry, mesh: StreetChunk) {
    if (geometry.bands) return geometry.bands;
    const count = canopyExtent.bands * canopyBand.verticesPerBand;
    const stride = streetWebgpuVertexLayout.strideBytes;
    const shapeStride = streetWebgpuPropTangentStrideBytes;
    const bytes = count * (stride + shapeStride);
    if (!this.geometryRoom(bytes)) return;
    const data = new Float32Array((count * stride) / Float32Array.BYTES_PER_ELEMENT);
    const shape = new Int16Array((count * shapeStride) / Int16Array.BYTES_PER_ELEMENT);
    const point = mesh.vertices.subarray(0, 4),
      uv = mesh.appearance!.uv.subarray(0, 2),
      crop = mesh.terrainTangents?.subarray(0, 4);
    for (let i = 0; i < count; i++) {
      const offset = (i * stride) / Float32Array.BYTES_PER_ELEMENT;
      data.set(point, offset);
      data.set(
        uv,
        offset + streetWebgpuVertexLayout.uvOffsetBytes / Float32Array.BYTES_PER_ELEMENT,
      );
      if (crop) shape.set(crop, (i * shapeStride) / Int16Array.BYTES_PER_ELEMENT);
    }
    const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
    const points = this.device.createBuffer({ size: data.byteLength, usage });
    const shapeBuffer = this.device.createBuffer({ size: shape.byteLength, usage });
    this.device.queue.writeBuffer(points, 0, data);
    this.device.queue.writeBuffer(shapeBuffer, 0, shape);
    if (!this.canopyBandIndices) {
      const indices = new Uint16Array(canopyExtent.bands * canopyBand.indicesPerBand);
      for (let band = 0; band < canopyExtent.bands; band++) {
        const a = band * canopyBand.verticesPerBand;
        indices.set([a, a + 1, a + 2, a, a + 2, a + 3], band * canopyBand.indicesPerBand);
      }
      this.canopyBandIndices = this.device.createBuffer({
        size: indices.byteLength,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(this.canopyBandIndices, 0, indices);
    }
    geometry.bands = { points, shape: shapeBuffer };
    this.accountGeometryUpload(geometry, bytes);
    return geometry.bands;
  },

  setCanopyEnvironment(environment: StreetWebgpuCanopyEnvironment | undefined) {
    this.canopyEnvironment = environment;
  },

  hasDetailedCanopyInput(texture: StreetTextureHandle) {
    return this.detailedCanopyInputs.has(texture);
  },

  drawCanopy(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle,
    ranges: StreetWebgpuPropInputs["ranges"],
    fade: StreetWebgpuPropInputs["vegetationFade"],
    cropStart: number,
    cropEnd: number,
    trimEligible = false,
    detailed = false,
    tiles?: StreetCanopyTiles,
  ) {
    if (this.pendingOrderedMeshes?.length) this.flushOrderedMeshBatch();
    const pass = this.pass,
      poses = mesh.instances?.affine ? mesh.instances.poses : undefined;
    if (!pass || !poses || ranges?.length === 0) return false;
    const detailInput = detailed ? this.detailedCanopyInputs.get(texture) : undefined;
    if (detailInput && !this.hasTextureInput(detailInput))
      this.missingDetailedCanopyInputs.add(texture);
    const detail = detailInput && this.textureForDraw(detailInput);
    const available = detail || this.useTextureInput(texture);
    const material = detail ?? (available ? this.textureForDraw(texture) : undefined);
    if (!material) {
      // The packed card has a visible draw, but its atlas may be outside the
      // planned set. In uncapped mode, recover it through the existing queue.
      if (!available && mesh.packedSlodCenter && !streetWebgpuFixedTextureBudget(this.residency))
        this.missingVisibleColorInputs.add(texture);
      // Never delay a child taking over an existing parent. Only record
      // cards for which a visible draw actually had to wait for the atlas.
      if (!mesh.vegetationLod?.parent) (this.waitingCanopies ??= new WeakSet()).add(mesh);
      return false;
    }
    const geometry = this.mesh(mesh, true);
    if (!geometry || !this.ensurePropGeometry(geometry, poses, this.canopyShape(mesh, geometry)))
      return false;
    const extents =
      trimEligible &&
      !mesh.packedSlodCenter &&
      first === 0 &&
      count === canopyBand.indicesPerBand &&
      mesh.canopyExtents?.byteLength === streetCanopyExtentBytes
        ? mesh.canopyExtents
        : undefined;
    const bands =
      extents && rendererReview.canopyBands ? this.ensureCanopyBands(geometry, mesh) : undefined;
    const mode = bands
      ? streetImposterShapeMode.bands
      : extents && (rendererReview.canopyCrop || rendererReview.canopyBands)
        ? streetImposterShapeMode.crop
        : streetImposterShapeMode.full;
    const environment = this.canopyEnvironment;
    const tint = this.waterFrame?.lighting ? environment?.octaDiffuseTint : undefined;
    const coverage = mesh.cropCanopy || mesh.packedSlodCenter ? undefined : mesh.canopyCoverage;
    // The packed route does not have a regular crop handoff. The same
    // uniform lanes hold its per-tag projection spans.
    const packedProjection = mesh.packedSlodProjection;
    let parameters = this.canopyParameters.get(mesh);
    if (!parameters) {
      const buffer = this.device.createBuffer({
        size: streetCanopyParameterBytes + streetCanopyExtentBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      parameters = {
        buffer,
        fadeUntil: 0,
        group: this.device.createBindGroup({
          layout: this.canopyLayout,
          entries: [{ binding: 0, resource: { buffer } }],
        }),
        hasExtents: false,
      };
      this.canopyParameters.set(mesh, parameters);
    }
    // A streamed atlas can return while the original card buffer is still resident.
    if (this.waitingCanopies?.delete(mesh)) {
      parameters.fadeUntil =
        this.frameUniform[streetWebgpuMaterialArrival.clockWord] +
        streetWebgpuMaterialArrival.durationMs;
      this.materialFadeUntil = Math.max(this.materialFadeUntil, parameters.fadeUntil);
    }
    if (extents && !parameters.hasExtents) {
      this.device.queue.writeBuffer(parameters.buffer, streetCanopyParameterBytes, extents);
      parameters.hasExtents = true;
    }
    const center = mesh.packedSlodCenter;
    const weights = environment?.octaViewWeights;
    const values = canopyValues;
    values[canopyLayout.center] = center?.[0] ?? 0;
    values[canopyLayout.center + 1] = center?.[1] ?? 0;
    values[canopyLayout.center + 2] = center?.[2] ?? 0;
    values[canopyLayout.center + 3] = Number(Boolean(center));
    values[canopyLayout.fade] = fade?.[0] ?? 0;
    values[canopyLayout.fade + 1] = fade?.[1] ?? 0;
    values[canopyLayout.fade + 2] = fade?.[2] ?? 0;
    values[canopyLayout.fade + 3] = parameters.fadeUntil;
    values[canopyLayout.cropRange] = center ? (packedProjection?.[0] ?? 1) : cropStart;
    values[canopyLayout.cropRange + 1] = center ? (packedProjection?.[1] ?? 1) : cropEnd;
    values[canopyLayout.cropRange + 2] = mode;
    values[canopyLayout.cropRange + 3] = Number(Boolean(detail));
    values[canopyLayout.viewWeights] = weights?.[0] ?? 0;
    values[canopyLayout.viewWeights + 1] = weights?.[1] ?? 0;
    values[canopyLayout.viewWeights + 2] = weights?.[2] ?? 0;
    values[canopyLayout.viewWeights + 3] = weights?.[3] ?? 0;
    values[canopyLayout.diffuseTint] = tint?.rgb[0] ?? 1;
    values[canopyLayout.diffuseTint + 1] = tint?.rgb[1] ?? 1;
    values[canopyLayout.diffuseTint + 2] = tint?.rgb[2] ?? 1;
    values[canopyLayout.tintRampAndCoverage] = tint?.start ?? 0;
    values[canopyLayout.tintRampAndCoverage + 1] = tint ? 1 / tint.range : 0;
    values[canopyLayout.tintRampAndCoverage + 2] = coverage?.[0] ?? 0;
    values[canopyLayout.tintRampAndCoverage + 3] = coverage?.[1] ?? 0;
    if (!parameters.values || !sameCanopyValues(parameters.values)) {
      this.device.queue.writeBuffer(parameters.buffer, 0, values);
      if (parameters.values) parameters.values.set(values);
      else parameters.values = values.slice();
    }
    const indexCount = bands ? canopyExtent.bands * canopyBand.indicesPerBand : count;
    const indirect =
      tiles &&
      this.canopyRemap?.cull &&
      pass.drawIndexedIndirect &&
      !this.portalIndex &&
      !this.inspection?.active &&
      !this.meshDebugDraws
        ? (this.canopyCulling ??= new StreetCanopyCulling(this.device, this.canopyRemap.cull)).add(
            tiles,
            geometry,
            parameters.buffer,
            this.canopyRemap.layout,
            first,
            indexCount,
          )
        : undefined;
    if (tiles && (!indirect || this.recordFocusCutout)) ranges = tiles.ranges();
    const remap =
      mesh.packedSlodCenter && rendererReview.canopyInstanceRemap && this.canopyRemap
        ? this.packCanopyRemap(geometry, parameters.buffer, ranges)
        : undefined;
    const basePipeline = indirect || remap ? this.canopyRemap!.pipeline : this.canopyPipeline;
    const pipeline = this.portalIndex ? this.portalPipeline(basePipeline) : basePipeline;
    if (!pipeline) return false;
    if (this.pipeline !== pipeline) {
      pass.setPipeline(import.meta.hot ? livePipeline(pipeline) : pipeline);
      this.pipeline = pipeline;
    }
    this.bindInteriorClip(pass, this.portalIndex);
    if (bands) {
      pass.setVertexBuffer(0, bands.points);
      pass.setIndexBuffer(this.canopyBandIndices!, "uint16");
      this.boundGeometry = undefined;
    } else if (this.boundGeometry !== geometry) {
      pass.setVertexBuffer(0, geometry.vertices);
      pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
      this.boundGeometry = geometry;
    }
    const packedPoses =
      !indirect &&
      !remap &&
      (rendererReview.instanceRangeBatch || this.usesAsyncInstancePreparation)
        ? this.packVisiblePoses(geometry, poses, streetAffineInstanceLayout.strideFloats, ranges)
        : undefined;
    this.bindAuxiliaryVertexBuffer(
      pass,
      1,
      indirect
        ? this.canopyCulling!.visible
        : (remap?.buffer ?? packedPoses?.buffer ?? geometry.poses!),
    );
    this.bindAuxiliaryVertexBuffer(pass, 2, bands?.shape ?? geometry.tangents!);
    const color = this.colorMipMaterial(material, this.textureFirstMip(mesh), true);
    if (this.diffuse !== color.group) {
      pass.setBindGroup(1, color.group);
      this.diffuse = color.group;
    }
    pass.setBindGroup(2, indirect?.group ?? remap?.group ?? parameters.group);
    this.roadGroup = undefined;
    material.objectFrame = this.frame;
    if (this.inspection?.active)
      this.inspection.describe(
        mesh,
        "Canopy atlas",
        [material.texture],
        packedPoses?.revision,
        packedPoses?.ranges,
      );
    const compact = remap ?? packedPoses;
    if (this.sceneDraws) this.sceneDraws.foliage += indirect || compact ? 1 : (ranges?.length ?? 1);
    if (indirect) pass.drawIndexedIndirect!(this.canopyCulling!.commands, indirect.offset);
    else if (compact) pass.drawIndexed(indexCount, compact.count, first);
    else if (ranges)
      for (const range of ranges) pass.drawIndexed(indexCount, range.count, first, 0, range.first);
    else
      pass.drawIndexed(indexCount, poses.length / streetAffineInstanceLayout.strideFloats, first);
    this.inspection?.endDraw();
    if (indexCount && (!compact || compact.count))
      this.recordFocusCutout?.(mesh, { first, count, ranges, canopy: { mode, fade } });
    if (this.meshDebugDraws && indexCount)
      this.recordMeshDebugDraw(mesh, {
        first,
        count,
        color: material.view,
        cutout: true,
        instanced: true,
        ranges,
      });
    this.ready = true;
    return true;
  },

  drawExteriorDecal(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle,
    singleSided: boolean,
    frontOnly: boolean,
    fullTint: boolean,
    alternateTint: AlternateTint | undefined,
    ranges: StreetWebgpuPropInputs["ranges"],
  ) {
    if (mesh.instances?.affine || ranges?.length === 0) return false;
    if (!this.hasTextureInput(texture)) this.missingVisibleColorInputs.add(texture);
    const surface = frontOnly
      ? fullTint
        ? "frontPaletteDecal"
        : "frontDecal"
      : fullTint
        ? "paletteDecal"
        : "decal";
    return this.draw(
      mesh,
      first,
      count,
      texture,
      singleSided || frontOnly,
      false,
      surface,
      false,
      undefined,
      alternateTint,
      false,
      undefined,
      mesh.instances ? { ranges } : undefined,
    );
  },

  prepareLodHandoffColor(handle: StreetTextureHandle) {
    if (this.useTextureInput(handle)) return Boolean(this.textureForDraw(handle));
    this.missingVisibleColorInputs.add(handle);
    return false;
  },

  preferRefinedColor(base: StreetTextureHandle, refined: StreetTextureHandle) {
    if (!this.textures.has(base)) return refined;
    if (this.useTextureInput(refined)) {
      if (this.textureForDraw(refined)) return refined;
    } else this.missingVisibleColorInputs.add(refined);
    return base;
  },

  drawFoliageEdges() {
    if (!this.foliageEdgeDraws.length) return;
    this.foliageEdgeDraws.sort((a, b) => b.distance - a.distance);
    for (const { paint } of this.foliageEdgeDraws) paint(streetWebgpuFoliageEdgePass.edge);
    if (this.antialiasingFrame?.mode === "temporal") return;
    this.foliageEdgeDraws.length = 0;
  },

  drawProp(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    inputs: StreetWebgpuPropInputs,
  ) {
    if (mesh.packedSlodCenter || inputs.ranges?.length === 0 || (cutout && !texture)) return false;
    // Request both plant maps together. A missing normal should not make
    // the specular map wait for a second trip through the upload queue.
    if (inputs.plantSpec && inputs.normal) this.useTextureInput(inputs.plantSpec);
    // Keep the opaque fallback or authored diffuse while the optional normal streams.
    if (
      (mesh.kind === "prop" ||
        mesh.kind === "foliage" ||
        (mesh.kind === "structure" && !mesh.instances)) &&
      mesh.terrainTangents &&
      inputs.normal &&
      (!texture || this.hasTextureInput(texture)) &&
      !this.useTextureInput(inputs.normal)
    ) {
      // Replay the diffuse fallback only while the same requested normal
      // is absent. Each replay renews demand and checks for arrival.
      if (this.staticSpanCapture?.mesh === mesh)
        this.staticSpanCapture.missingNormal = inputs.normal;
      inputs = { ...inputs, normal: undefined };
    }
    const frame = this.waterFrame;
    const soften =
      this.quality.softFoliageEdges &&
      !(inputs.grassCoverageGain !== undefined && this.quality.stableGrassCoverage) &&
      frame &&
      cutout &&
      mesh.kind === "foliage" &&
      !this.portalIndex &&
      !inputs.instancePalette &&
      (inputs.diffuseCutout?.[3] !== undefined ||
        inputs.grassCoverageGain !== undefined ||
        softFoliageSpan(mesh, first, count));
    if (!soften) {
      return this.draw(
        mesh,
        first,
        count,
        texture,
        singleSided,
        cutout,
        "object",
        false,
        undefined,
        undefined,
        false,
        undefined,
        inputs,
      );
    }

    const edge: FoliageEdgeCapture = {};
    if (
      !this.draw(
        mesh,
        first,
        count,
        texture,
        singleSided,
        cutout,
        "object",
        false,
        undefined,
        undefined,
        false,
        undefined,
        inputs,
        undefined,
        undefined,
        streetWebgpuFoliageEdgePass.core,
        undefined,
        edge,
      )
    )
      return false;
    if (edge.cutout) return true;

    const { bounds, origin } = mesh;
    const eye = frame.camera.eye;
    const distance = Math.hypot(
      origin[0] - this.worldOrigin[0] + (bounds[0] + bounds[3]) * 0.5 - eye[0],
      origin[1] - this.worldOrigin[1] + (bounds[1] + bounds[4]) * 0.5 - eye[1],
      origin[2] - this.worldOrigin[2] + (bounds[2] + bounds[5]) * 0.5 - eye[2],
    );
    // Blended edges use the opaque depth buffer and compose after the background.
    const paint =
      edge.paint ??
      this.draw.bind(
        this,
        mesh,
        first,
        count,
        texture,
        singleSided,
        cutout,
        "object",
        false,
        undefined,
        undefined,
        false,
        undefined,
        inputs,
        undefined,
        undefined,
      );
    this.foliageEdgeDraws.push({ distance, paint });
    return true;
  },
};

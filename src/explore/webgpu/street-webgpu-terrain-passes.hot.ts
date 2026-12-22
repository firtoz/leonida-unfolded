import { livePipeline } from "./street-webgpu-live-bindings.hot";
import {
  planTerrainTable,
  residentTerrainTableBlock,
  reuseTerrainTableBanks,
  sameTerrainTableInput,
  terrainTableMatches,
  uploadTerrainTable,
  updateTerrainTableIndices,
  type TerrainTableInput,
} from "./street-webgpu-terrain-table.hot";
import {
  copyTerrainArrayLayer,
  packTerrainBatchIndices,
  packOverviewTerrainIndices,
  packOverviewTerrainCoverage,
  terrainArrayLayerBytes,
  planTerrainCellBatch,
  planSeabedGeometryBatch,
  residentTerrainBlock,
  sameTerrainCellInput,
  terrainBatchMatches,
  terrainCellIndexCount,
  terrainVertexRange,
  uploadTerrainCellBatch,
  type StreetTerrainBatchInput,
  type StreetTerrainCellBatch,
  type StreetTerrainIndexRange,
} from "./street-webgpu-terrain-batch.hot";
import {
  sameTerrainIndexRange,
  terrainIndexPatch,
  terrainIndexScratch,
  terrainRangeCount,
  writeTerrainIndexPatch,
} from "./street-webgpu-terrain-indices.hot";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { StreetChunk } from "../assets/street-mesh";
import {
  streetWebgpuGeometryUploadBytesPerFrame,
  streetWebgpuAtlasOriginFloats,
  streetWebgpuTextureUploadBytesPerFrame,
  streetWebgpuLayeredMaterialFloats,
  streetWebgpuRoadDetailArrayBinding,
  streetWebgpuRoadSurfaceSamplerBinding,
  streetWebgpuRoadTintSamplerBinding,
  streetWebgpuSurfaceMaterialBytes,
  streetWebgpuTerrainTable as terrainTable,
  streetWebgpuOverviewBatch as overviewBatch,
  streetWebgpuOrderedMeshBatch as orderedMesh,
  streetWebgpuTerrainCellBatch as terrainBatchLayout,
  streetWebgpuTerrainBatchStreaming as terrainStreaming,
  streetWebgpuUnifiedTerrain as unifiedTerrain,
  streetWebgpuVertexLayout,
} from "./street-webgpu-constants";
import { streetWebgpuCompanionBytes } from "./street-webgpu-cache-budget";
import { type PendingTerrain, surfacesByKind } from "./street-webgpu-pipeline-types";
import type {
  PendingTerrainEntry,
  LayeredTerrainBindings,
  ResidentTerrainTable,
  PreparedLayeredTerrain,
  ResidentTerrainBatch,
  GpuGeometry,
  PendingTerrainDraw,
} from "./street-webgpu-resources";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";

// A table can only serve a run if it contains the run's first vertex buffer.
// Index every block because the first draw can change as cells enter the view.
export class TerrainTableRuns {
  private byVertices?: Map<GPUBuffer, ResidentTerrainTable[]>;

  constructor(
    private readonly preview: Pick<
      StreetWebgpuPreview,
      "terrainTableBatches" | "frame" | "worldOrigin"
    >,
    readonly allowBuild: boolean,
  ) {}

  candidates(vertices: GPUBuffer, sampler: GPUSampler) {
    const { terrainTableBatches, frame, worldOrigin } = this.preview;
    if (!this.byVertices) {
      this.byVertices = new Map();
      for (const batch of terrainTableBatches) {
        if (batch.frame === frame || !batch.origin.every((value, i) => value === worldOrigin[i]))
          continue;
        for (const vertices of batch.byVertices.keys()) {
          const matches = this.byVertices.get(vertices);
          if (!matches) this.byVertices.set(vertices, [batch]);
          else matches.push(batch);
        }
      }
    }
    // New tables already belong to this frame. Older ones may have been
    // retired or submitted since indexing, in which case their indices are busy.
    return (
      this.byVertices
        .get(vertices)
        ?.filter(
          (batch) =>
            batch.frame !== frame &&
            batch.surfaceSampler === sampler &&
            terrainTableBatches.has(batch),
        ) ?? []
    );
  }

  replacement(first: TerrainTableInput, sampler: GPUSampler) {
    // A replacement may have a new vertex buffer. Preserve retirement order.
    const { terrainTableBatches, frame, worldOrigin } = this.preview;
    for (const batch of terrainTableBatches) {
      const previous = batch.inputs[0];
      if (
        batch.frame !== frame &&
        batch.surfaceSampler === sampler &&
        previous.mesh === first.mesh &&
        previous.first === first.first &&
        batch.origin.every((value, i) => value === worldOrigin[i])
      )
        return batch;
    }
  }
}

function drawResidentOverview(
  preview: StreetWebgpuPreview,
  batch: NonNullable<StreetWebgpuPreview["overviewBatch"]>,
) {
  const pass = preview.pass!;
  const setup = preview.overviewBatchPipeline!;
  const { meshes, ranges } = batch.draw!;
  batch.frame = preview.frame;
  preview.bindInteriorClip(pass, 0);
  if (setup.pipeline !== preview.pipeline) {
    preview.pipeline = setup.pipeline;
    pass.setPipeline(import.meta.hot ? livePipeline(setup.pipeline) : setup.pipeline);
  }
  pass.setVertexBuffer(0, batch.vertices);
  preview.bindAuxiliaryVertexBuffer(pass, 1, batch.tileIds);
  pass.setIndexBuffer(batch.indices, "uint32");
  preview.boundGeometry = undefined;
  preview.bindDrawSurface(pass, preview.fallback.group, surfacesByKind.overview.reference);
  pass.setBindGroup(overviewBatch.coverageGroup, batch.group);
  preview.roadGroup = undefined;
  for (const { first, count } of ranges) {
    preview.inspection?.describe(
      { kind: "terrain", id: `overview batch · ${meshes.length} tiles` },
      "overview fill",
      [],
    );
    pass.drawIndexed(count, 1, first);
    preview.inspection?.endDraw();
    if (preview.sceneDraws) preview.sceneDraws.terrain++;
  }
  if (preview.terrainDebugDraws)
    for (const mesh of meshes) preview.terrainDebugDraws.encoding.add(mesh);
  preview.ready = true;
  return true;
}

export interface StreetWebgpuTerrainPassesHotMethods {
  beginTerrainCellBatch(allowBuild: boolean): void;
  endTerrainCellBatch(): { ground: number; roads: number; layered: number } | undefined;
  layeredCountsAsGround(draw: PendingTerrainEntry): boolean;
  drawSeparateTerrain(input: PendingTerrainEntry): number;
  sameLayeredTerrainBindings(a: LayeredTerrainBindings, b: LayeredTerrainBindings): boolean;
  drawPartialTerrainCellBatch(
    draws: readonly PendingTerrainEntry[],
    allowBuild: boolean,
  ): { ground: number; roads: number; layered: number } | undefined;
  drawTerrainTableRun(
    draws: readonly PendingTerrainEntry[],
    start: number,
    runs: TerrainTableRuns,
    includeBase?: boolean,
  ): { length: number; layered: number; ground: number; roads: number } | undefined;
  updateTerrainTableDraw(
    batch: ResidentTerrainTable,
    inputs: readonly TerrainTableInput[],
  ): true | undefined;
  releaseTerrainTable(batch: ResidentTerrainTable): void;
  retireUnusedTerrainTables(): void;
  submitPreparedLayeredTerrain(input: PreparedLayeredTerrain): void;
  submitTerrainCellBatch(batch: ResidentTerrainBatch): void;
  canReuseTerrainCellBatch(batch: ResidentTerrainBatch): boolean;
  updateTerrainCellBatchIndices(
    batch: ResidentTerrainBatch,
    inputs: readonly StreetTerrainBatchInput[],
  ): ResidentTerrainBatch | undefined;
  appendTerrainCellBlock(batch: ResidentTerrainBatch, input: PendingTerrain): boolean;
  readyTerrainCellBatch(
    inputs: readonly PendingTerrain[],
    allowBuild: boolean,
  ): ResidentTerrainBatch | undefined;
  terrainCellBindings(
    batch: StreetTerrainCellBatch,
    roadViews: readonly (GPUTextureView | undefined)[],
  ): GPUBindGroup;
  discardTerrainRoadBindings(batch: ResidentTerrainBatch, texture: GPUTexture): void;
  releaseTerrainCellBatch(): void;
  drawTerrainRanges(
    mesh: StreetChunk,
    ranges: readonly StreetTerrainIndexRange[],
    texture: StreetTextureHandle,
    singleSided: boolean,
    projected: boolean,
    surface?: "terrain" | "terrainFallback" | "fill",
  ): boolean;
  packTerrainIndices(
    geometry: GpuGeometry,
    mesh: StreetChunk,
    ranges: readonly StreetTerrainIndexRange[],
    count: number,
    slot: "terrainIndices" | "fillIndices",
  ): GPUBuffer | undefined;
  drawSeabedBatch(meshes: readonly StreetChunk[]): boolean;
  releaseSeabedBatch(): void;
  drawOverviewBatch(meshes: readonly StreetChunk[], masks: readonly number[]): boolean;
  releaseOverviewBatch(): void;
  drawOverview(mesh: StreetChunk, coveredCells: number): boolean;
  overviewGroup(mesh: StreetChunk, geometry: GpuGeometry, mask: number): GPUBindGroup;
}

export const streetWebgpuTerrainPassesHot: StreetWebgpuTerrainPassesHotMethods &
  ThisType<StreetWebgpuPreview> = {
  beginTerrainCellBatch(allowBuild: boolean) {
    this.terrainBatchesMayBuild = allowBuild;
    if (this.inspection?.capturing) {
      if (!this.terrainTablePipeline)
        this.inspection.terrainTable("Layered table pipeline unavailable");
      else if (!allowBuild && !this.terrainTableBatches.size)
        this.inspection.terrainTable("Table build paused during movement or loading");
    }
    if (
      this.pass &&
      this.terrainCellBatchPipeline &&
      (allowBuild || this.terrainCellBatch || this.terrainTableBatches.size)
    )
      this.pendingTerrain = { draws: [], allowBuild };
  },

  endTerrainCellBatch() {
    const pending = this.pendingTerrain;
    this.pendingTerrain = undefined;
    if (!pending?.draws.length) return;
    const { draws, allowBuild } = pending;
    const candidates = draws.filter((draw) => draw.kind === "batch");
    const resident = this.terrainCellBatch;
    if (resident && this.canReuseTerrainCellBatch(resident)) {
      let admitted = 0;
      for (const draw of candidates) {
        if (admitted === terrainStreaming.admissionsPerFrame) break;
        if (!draw.road && !residentTerrainBlock(resident.vertexBlocks, draw))
          admitted += Number(this.appendTerrainCellBlock(resident, draw));
      }
    }
    const base = candidates.filter((draw) => !draw.road);
    const roads = candidates.filter((draw) => draw.road);
    const unified =
      this.unifiedTerrainPipeline &&
      roads.length > 0 &&
      base.length > 0 &&
      candidates.length === draws.length
        ? this.readyTerrainCellBatch([...roads, ...base], allowBuild)
        : undefined;
    const batch = unified || (base.length > 1 && this.readyTerrainCellBatch(base, allowBuild));
    if (!batch || !this.pass) {
      return this.drawPartialTerrainCellBatch(draws, allowBuild);
    }
    // Layered materials retain their original order with each other. The
    // batch preserves the simple range order and fills the base ground after.
    const residual = draws.filter((draw) => draw.kind !== "batch" || (draw.road && !unified));
    const runs = new TerrainTableRuns(this, allowBuild);
    if (
      this.terrainTablePipeline &&
      !roads.length &&
      residual.length &&
      residual.every((draw) => draw.kind === "layered")
    ) {
      const combined = this.drawTerrainTableRun([...residual, ...base], 0, runs, true);
      if (combined) return { ground: combined.ground, roads: 0, layered: combined.layered };
    }
    let layered = 0;
    let layeredGround = 0;
    let tableRoads = 0;
    for (let i = 0; i < residual.length;) {
      const table = this.drawTerrainTableRun(residual, i, runs);
      if (table) {
        layered += table.layered;
        layeredGround += table.ground;
        tableRoads += table.roads;
        i += table.length;
      } else {
        const draw = residual[i++];
        const saved = this.drawSeparateTerrain(draw);
        layered += saved;
        if (saved && this.layeredCountsAsGround(draw)) layeredGround += saved;
      }
    }
    this.submitTerrainCellBatch(batch);
    return {
      ground: base.length - 1 + layeredGround,
      roads: (unified ? roads.length : 0) + tableRoads,
      layered,
    };
  },

  layeredCountsAsGround(draw: PendingTerrainEntry) {
    return draw.kind === "layered" && (draw.atlasIndex !== 0 || draw.bindings.sectorPage);
  },

  drawSeparateTerrain(input: PendingTerrainEntry): number {
    if (input.kind === "fallback") {
      input.paint();
      return 0;
    }
    if (input.kind === "layered") {
      this.submitPreparedLayeredTerrain(input);
      return input.spans - 1;
    }
    if (input.fallback) {
      input.fallback();
      return 0;
    }
    const { mesh, ranges, handle, singleSided, atlasIndex } = input;
    if (
      ranges.length > 1 &&
      this.drawTerrainRanges(mesh, ranges, handle, singleSided, !!atlasIndex)
    )
      return 0;
    for (const { first, count } of ranges)
      this.draw(mesh, first, count, handle, singleSided, false, "terrain", !!atlasIndex);
    return 0;
  },

  sameLayeredTerrainBindings(a: LayeredTerrainBindings, b: LayeredTerrainBindings) {
    if (a === b) return true;
    const known = a.matches?.get(b);
    if (known !== undefined) return known;
    const same =
      a.roadMaterial === b.roadMaterial &&
      a.tintSampler === b.tintSampler &&
      a.maskSampler === b.maskSampler &&
      a.surfaceSampler === b.surfaceSampler &&
      a.views.length === b.views.length &&
      a.views.every((view, slot) => view === b.views[slot]) &&
      a.words.every((word, offset) => word === b.words[offset]);
    (a.matches ??= new WeakMap()).set(b, same);
    return same;
  },

  drawPartialTerrainCellBatch(draws: readonly PendingTerrainEntry[], allowBuild: boolean) {
    const resident = this.terrainCellBatch;
    let start = 0;
    let length = 0;
    if (resident && this.canReuseTerrainCellBatch(resident)) {
      // Keep unmatched submissions in order around one contiguous batched run.
      let runStart = 0;
      let indexCount = 0;
      for (const [i, draw] of draws.entries()) {
        const source = draw.kind === "batch" && residentTerrainBlock(resident.vertexBlocks, draw);
        const count =
          draw.kind === "batch" ? draw.ranges.reduce((sum, range) => sum + range.count, 0) : 0;
        if (
          !source ||
          (indexCount + count) * Uint32Array.BYTES_PER_ELEMENT > resident.indices.size
        ) {
          runStart = i;
          indexCount = 0;
        }
        if (
          source &&
          draw.kind === "batch" &&
          count * Uint32Array.BYTES_PER_ELEMENT <= resident.indices.size
        ) {
          indexCount += count;
          if (i - runStart + 1 > length) {
            length = i - runStart + 1;
            start = runStart;
          }
        } else runStart = i + 1;
      }
    }
    const best = draws.slice(start, start + length).filter((draw) => draw.kind === "batch");
    const partial =
      resident && best.length > 1 && this.updateTerrainCellBatchIndices(resident, best);
    const runs = new TerrainTableRuns(this, allowBuild);
    let submitted = false;
    let layered = 0;
    let layeredGround = 0;
    let tableRoads = 0;
    for (let i = 0; i < draws.length; i++) {
      if (partial && !partial.invalid && i === start) {
        this.submitTerrainCellBatch(partial);
        submitted = true;
        i += best.length - 1;
      } else {
        const table = this.drawTerrainTableRun(draws, i, runs);
        if (table) {
          layered += table.layered;
          layeredGround += table.ground;
          tableRoads += table.roads;
          i += table.length - 1;
          continue;
        }
        const draw = draws[i];
        const saved = this.drawSeparateTerrain(draw);
        layered += saved;
        if (saved && this.layeredCountsAsGround(draw)) layeredGround += saved;
      }
    }
    if (!submitted && !layered && !tableRoads) return;
    const roads = submitted
      ? best.reduce((count, draw) => count + Number(Boolean(draw.road)), 0)
      : 0;
    return {
      ground: (submitted ? best.length - roads - 1 : 0) + layeredGround,
      roads: roads + tableRoads,
      layered,
    };
  },

  drawTerrainTableRun(
    draws: readonly PendingTerrainEntry[],
    start: number,
    runs: TerrainTableRuns,
    includeBase = false,
  ): { length: number; layered: number; ground: number; roads: number } | undefined {
    const { allowBuild } = runs;
    const report = (reason: string) => {
      this.inspection?.terrainTable(reason);
      return undefined;
    };
    const setup = this.terrainTablePipeline;
    const first = draws[start];
    const pass = this.pass;
    if (
      !setup ||
      !pass ||
      !first ||
      first.kind === "fallback" ||
      (first.kind === "batch" && !first.road)
    )
      return;
    if (first.kind === "layered" && first.bindings.sectorPage)
      return report("Sector-page material needs a separate draw");
    if (!allowBuild && !this.terrainTableBatches.size)
      return report("No resident table during movement or loading");
    // This method runs again at each unbatched draw. When new tables are
    // paused, rule out a miss before walking the entire remaining suffix.
    const blocked = !allowBuild
      ? "Rebuild paused during movement or loading"
      : this.terrainTableTextureBytes >= terrainTable.textureCopyThresholdBytes
        ? "Terrain table copy budget in use"
        : this.textureUploadBytes
          ? "Table build deferred while scene textures upload"
          : undefined;
    const surfaceSampler =
      first.kind === "layered" ? first.bindings.surfaceSampler : this.roadSurfaceSampler;
    const firstVertices = first.kind === "layered" ? first.geometry.vertices : first.vertices;
    const reusable = runs.candidates(firstVertices, surfaceSampler);
    if (blocked) {
      if (!reusable.length) return report(blocked);
      // A new first row cannot match the identity of any resident material.
      const row =
        first.kind === "layered"
          ? first.bindings.tableRows?.get(first.material.texture)
          : this.projectedRoadTableRows.get(first.road!)?.get(first.texture)?.get(first.mip);
      if (
        !row ||
        !reusable.some((entry) =>
          residentTerrainTableBlock(
            entry,
            firstVertices,
            row,
            first.atlasIndex !== 0,
            first.singleSided,
          ),
        )
      )
        return report(blocked);
    }
    const compatible: (PreparedLayeredTerrain | PendingTerrainDraw)[] = [];
    const detailIndex = streetWebgpuRoadDetailArrayBinding - 1;
    for (let i = start; i < draws.length; i++) {
      const input = draws[i];
      if (input.kind === "fallback") break;
      if (input.kind === "batch") {
        if (
          (!includeBase && !input.road) ||
          !(input.vertices.usage & GPUBufferUsage.COPY_SRC) ||
          input.ranges.some((range) => range.count % 3)
        )
          break;
        if (input.road) {
          const vertices = this.geometry.get(input.mesh)?.road;
          if (
            !vertices ||
            !(vertices.usage & GPUBufferUsage.COPY_SRC) ||
            surfaceSampler !== this.roadSurfaceSampler
          )
            break;
        }
      } else {
        const next = input.bindings;
        const nextDetail = next.views[detailIndex];
        if (
          next.sectorPage ||
          input.count % 3 ||
          !(input.geometry.road!.usage & GPUBufferUsage.COPY_SRC) ||
          !(input.geometry.vertices.usage & GPUBufferUsage.COPY_SRC) ||
          next.surfaceSampler !== surfaceSampler ||
          (nextDetail !== this.emptyDetailArray && !this.terrainTableDetailSources.has(nextDetail))
        )
          break;
      }
      compatible.push(input);
    }
    if (compatible.length < 2 || (includeBase && compatible.length !== draws.length - start))
      return report("No contiguous compatible terrain run");
    const inputs: TerrainTableInput[] = [];
    const inputEnds: number[] = [];
    for (const draw of compatible) {
      if (draw.kind === "batch") {
        let rows = this.ordinaryTerrainTableRows;
        if (draw.road) {
          let projected = this.projectedRoadTableRows.get(draw.road);
          if (!projected) this.projectedRoadTableRows.set(draw.road, (projected = new WeakMap()));
          rows = projected;
        }
        let mips = rows.get(draw.texture);
        if (!mips) rows.set(draw.texture, (mips = new Map()));
        let row = mips.get(draw.mip);
        if (!row) {
          const source = { texture: draw.texture, mip: draw.mip };
          if (draw.road) {
            const textures = draw.road.views.map((view) => this.terrainTableSources.get(view));
            if (!textures.every((texture) => texture !== undefined))
              return report("A road texture has no table-compatible source");
            textures.splice(terrainTable.projectedColor, 0, source);
            row = {
              words: new Uint32Array(
                draw.road.values.buffer,
                draw.road.values.byteOffset,
                draw.road.values.length,
              ),
              mode: terrainTable.roadMode,
              textures,
            };
          } else {
            row = {
              words: new Uint32Array(streetWebgpuLayeredMaterialFloats),
              mode: terrainTable.ordinaryMode,
              textures: Array.from({ length: terrainTable.projectedColor + 1 }, () => source),
            };
          }
          mips.set(draw.mip, row);
        }
        for (const range of draw.ranges)
          inputs.push({
            ...range,
            mesh: draw.mesh,
            vertices: draw.vertices,
            road: draw.road ? this.geometry.get(draw.mesh)!.road : undefined,
            material: row,
            projected: draw.atlasIndex !== 0,
            singleSided: draw.singleSided,
          });
        inputEnds.push(inputs.length);
        continue;
      }
      const texture = draw.material.texture;
      let row = draw.bindings.tableRows?.get(texture);
      if (!row) {
        // Equivalent bindings share a row. Only a cold binding needs to
        // search this run, so warm runs need no temporary material list.
        for (let i = 0; i < inputEnds.length; i++) {
          const previous = compatible[i];
          if (
            previous.kind === "layered" &&
            previous.material.texture === texture &&
            this.sameLayeredTerrainBindings(previous.bindings, draw.bindings)
          ) {
            row = inputs[inputEnds[i] - 1].material;
            break;
          }
        }
        if (!row) {
          const textures = draw.bindings.views.map((view, i) =>
            i === detailIndex ? { texture, mip: 0 } : this.terrainTableSources.get(view),
          );
          if (!textures.every((source) => source !== undefined))
            return report("A texture has no table-compatible source");
          const samplerFlags =
            (draw.bindings.tintSampler === this.clampSampler ? terrainTable.clampTintBit : 0) |
            (draw.bindings.maskSampler === this.clampSampler ? terrainTable.clampMaskBit : 0);
          const words = draw.bindings.words;
          const detailTexture = this.terrainTableDetailSources.get(
            draw.bindings.views[detailIndex],
          );
          const detailLayers = new Float32Array(words.buffer, words.byteOffset, words.length);
          const details = detailTexture
            ? Array.from({ length: terrainTable.detailLayerCount }, (_, lane) => ({
                texture: detailTexture,
                mip: 0,
                layer: detailLayers[terrainTable.detailLayerUniformWord + lane],
              }))
            : undefined;
          row = {
            words,
            details,
            mode: draw.bindings.roadMaterial ? terrainTable.roadMode : undefined,
            samplerFlags,
            textures,
          };
        }
        (draw.bindings.tableRows ??= new WeakMap()).set(texture, row);
      }
      inputs.push({
        mesh: draw.mesh,
        first: draw.first,
        count: draw.count,
        vertices: draw.geometry.vertices,
        road: draw.geometry.road!,
        material: row,
        projected: draw.atlasIndex !== 0,
        singleSided: draw.singleSided,
      });
      inputEnds.push(inputs.length);
    }
    // Each run keeps its own index buffer until submission. Queue writes to an
    // earlier run's buffer would be visible to both draws in this command buffer.
    let batch =
      reusable.find((entry) => terrainTableMatches(entry.inputs, inputs)) ??
      reusable.find((entry) => this.updateTerrainTableDraw(entry, inputs));
    if (!batch && !includeBase) {
      // Keep the largest resident prefix. Cells beyond it can stream in and
      // use their own run without replanning an oversized allocation every frame.
      let prefixLength = 1;
      for (const entry of reusable) {
        if (entry.inputs.length >= inputs.length) continue;
        const drawCount = inputEnds.indexOf(entry.inputs.length) + 1;
        if (drawCount <= prefixLength || !terrainTableMatches(entry.inputs, inputs, true)) continue;
        batch = entry;
        prefixLength = drawCount;
      }
      if (batch) compatible.length = prefixLength;
    }
    const retryPrefix = (reason: string) => {
      this.inspection?.terrainTable(reason);
      if (includeBase || compatible.length <= 2) return;
      const length = Math.max(2, Math.floor(compatible.length / 2));
      return this.drawTerrainTableRun(draws.slice(0, start + length), start, runs);
    };
    if (!batch) {
      if (blocked) return report(blocked);
      // An obsolete allocation for this same run can be replaced without
      // disturbing any of the draws that already referenced a table.
      const replace = runs.replacement(inputs[0], surfaceSampler);
      const limits = this.device.limits;
      const plan = planTerrainTable(inputs, {
        banks: setup.arrayBindings.length,
        layersPerBank: Math.min(limits.maxTextureArrayLayers, terrainTable.layerMask + 1),
      });
      if (!plan) return retryPrefix("Material table exceeds array limits");
      if (
        Object.values(plan.sizes).some((bytes) => bytes > limits.maxBufferSize) ||
        Math.max(plan.sizes.table, plan.sizes.origins) > limits.maxStorageBufferBindingSize
      )
        return retryPrefix("Material table exceeds device buffer limits");
      const shareableBanks = [...this.terrainTableBatches].flatMap((entry) => entry.banks);
      // Texture banks are immutable after uploading. Multiple ordered draws can
      // therefore share a bank without sharing their mutable draw indices.
      reuseTerrainTableBanks(plan, shareableBanks, Infinity);
      const retained = new Set(plan.banks.map((bank) => bank.resident));
      const allocatedBytes = plan.banks.reduce(
        (sum, bank) => sum + (bank.resident ? 0 : bank.bytes),
        0,
      );
      const retire = new Set<ResidentTerrainTable>();
      const releasedReferences = new Map<GPUTexture, number>();
      let releasedBytes = 0;
      let releasedGeometryBytes = 0;
      const planRetirement = (entry: ResidentTerrainTable) => {
        retire.add(entry);
        releasedGeometryBytes += entry.geometryBytes;
        for (const texture of new Set(entry.textures)) {
          if (retained.has(texture)) continue;
          const count = (releasedReferences.get(texture) ?? 0) + 1;
          releasedReferences.set(texture, count);
          const resident = this.terrainTableTextures.get(texture)!;
          if (count === resident.references) releasedBytes += resident.bytes;
        }
      };
      if (replace) planRetirement(replace);
      const textureHeadroom = this.residentTextureLimit() - this.textureBytes;
      for (const entry of this.terrainTableBatches) {
        if (allocatedBytes - releasedBytes <= textureHeadroom) break;
        // Give visible runs a chance to reclaim their existing allocations.
        // Older, off-screen batches can otherwise pin the texture budget.
        if (entry.frame < this.frame - 1 && !retire.has(entry)) planRetirement(entry);
      }
      if (allocatedBytes - releasedBytes > textureHeadroom)
        return retryPrefix("Material table exceeds the renderer texture budget");
      const geometryLimit =
        this.residency.geometryBytes -
        streetWebgpuCompanionBytes(this.residency, allocatedBytes - releasedBytes);
      const uploadLimit =
        includeBase && !this.geometryUploadBytes
          ? terrainTable.maxGeometryBuildBytes
          : streetWebgpuGeometryUploadBytesPerFrame;
      if (this.geometryUploadBytes + plan.geometryBytes > uploadLimit)
        return retryPrefix("Material table exceeds the frame geometry upload budget");
      if (this.geometryBytes - releasedGeometryBytes + plan.geometryBytes > geometryLimit)
        return retryPrefix("Material table exceeds the resident geometry budget");
      const spareBytes = Math.min(terrainStreaming.spareIndexBytes, plan.sizes.indices);
      if (
        plan.sizes.indices + spareBytes <= limits.maxBufferSize &&
        this.geometryUploadBytes + plan.geometryBytes + spareBytes <= uploadLimit &&
        this.geometryBytes - releasedGeometryBytes + plan.geometryBytes + spareBytes <=
          geometryLimit
      ) {
        plan.sizes.indices += spareBytes;
        plan.geometryBytes += spareBytes;
      }
      const uploads = () =>
        (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
      this.vertexPacker.flushBaseBatch(uploads);
      const resources = uploadTerrainTable(this.device, uploads(), plan, this.worldOrigin);
      const views = resources.textures.map((texture) =>
        texture.createView({ dimension: "2d-array" }),
      );
      const group = this.device.createBindGroup({
        layout: setup.layout,
        entries: [
          { binding: terrainTable.tableBinding, resource: { buffer: resources.table } },
          ...setup.arrayBindings.map((binding, i) => ({
            binding,
            resource: views[i] ?? views[0],
          })),
          { binding: streetWebgpuRoadTintSamplerBinding, resource: this.clampSampler },
          { binding: streetWebgpuRoadSurfaceSamplerBinding, resource: surfaceSampler },
        ],
      });
      for (const [texture, bytes] of new Map(
        resources.banks.map((bank) => [bank.texture, bank.bytes]),
      )) {
        const resident = this.terrainTableTextures.get(texture);
        if (resident) resident.references++;
        else {
          this.terrainTableTextures.set(texture, { references: 1, bytes });
          this.terrainTableTextureBytes += bytes;
          this.textureBytes += bytes;
        }
      }
      for (const entry of retire) this.releaseTerrainTable(entry);
      this.geometryBytes += plan.geometryBytes;
      this.geometryUploadBytes += plan.geometryBytes;
      this.terrainTableRebuilt = true;
      batch = {
        frame: this.frame,
        ...resources,
        origin: [...this.worldOrigin],
        group,
        inputs,
        indexCount: plan.indexCount,
        indexRevision: 0,
        surfaceSampler,
        geometryBytes: plan.geometryBytes,
      };
    }
    // Reinsert at the end so reclamation prefers the least recently used table.
    batch.frame = this.frame;
    this.terrainTableBatches.delete(batch);
    this.terrainTableBatches.add(batch);
    this.inspection?.terrainTable("Table submitted");
    this.bindInteriorClip(pass, 0);
    const live = this.cameraBindings(0);
    if (batch.camera?.live !== live)
      batch.camera = { live, batch: this.createCameraBindings(0, batch.origins) };
    pass.setBindGroup(0, batch.camera.batch);
    // Preserve hardware culling when every span is single-sided. Mixed
    // runs carry the original culling mode in flat vertex metadata.
    const variant = setup.variants[Number(compatible.every((draw) => draw.singleSided))];
    pass.setPipeline(import.meta.hot ? livePipeline(variant) : variant);
    pass.setVertexBuffer(0, batch.vertices);
    this.bindAuxiliaryVertexBuffer(pass, 1, batch.road);
    this.bindAuxiliaryVertexBuffer(pass, 2, batch.metadata);
    pass.setIndexBuffer(batch.indices, "uint32");
    this.terrainTableSurface ??= this.device.createBindGroup({
      layout: this.textureLayout,
      entries: [
        { binding: 0, resource: this.fallback.view },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.hasDiffuse } },
      ],
    });
    pass.setBindGroup(1, this.terrainTableSurface);
    pass.setBindGroup(2, batch.group);
    pass.setStencilReference(surfacesByKind.terrain.reference);
    this.inspection?.describe(
      { kind: "terrain", id: "layered material table" },
      "terrain",
      batch.textures,
      batch.indexRevision,
    );
    pass.drawIndexed(batch.indexCount);
    // The terrain table can replace indices in place during this draw. It
    // contributes to main depth but cannot support a retained solid proof.
    this.inspection?.endDraw();
    if (this.sceneDraws) this.sceneDraws.terrain++;
    pass.setBindGroup(0, live);
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.diffuse = undefined;
    this.roadGroup = undefined;
    this.stencilReference = surfacesByKind.terrain.reference;
    let layered = 0;
    let ground = 0;
    let roads = 0;
    for (const draw of compatible) {
      this.terrainDebugDraws?.encoding.add(draw.mesh);
      if (draw.kind === "batch") {
        if (draw.road) roads++;
        else ground++;
      } else if (draw.bindings.roadMaterial) {
        roads += draw.spans;
      } else {
        layered += draw.spans;
        if (this.layeredCountsAsGround(draw)) ground += draw.spans;
      }
    }
    return {
      length: compatible.length,
      layered: Math.max(0, layered - 1),
      ground: Math.max(0, ground - 1),
      roads: layered || ground ? roads : Math.max(0, roads - 1),
    };
  },

  updateTerrainTableDraw(batch: ResidentTerrainTable, inputs: readonly TerrainTableInput[]) {
    const indexCount = inputs.reduce((sum, input) => sum + input.count, 0);
    const word = Uint32Array.BYTES_PER_ELEMENT;
    if (indexCount * word > batch.indices.size || batch.frame === this.frame) return;
    const patch = terrainIndexPatch(
      batch.inputs,
      batch.indexCount,
      inputs,
      indexCount,
      sameTerrainTableInput,
      terrainRangeCount,
    );
    if (patch.count) {
      const bytes = patch.count * word;
      if (this.geometryUploadBytes + bytes > streetWebgpuGeometryUploadBytesPerFrame) return;
      if (!this.terrainIndexScatter?.queue(this.frame, this.geometry, batch, inputs, patch)) {
        const scratch = terrainIndexScratch(batch, patch.count);
        const count = updateTerrainTableIndices(scratch, batch, inputs, patch.start, patch.end);
        if (count === undefined) return;
        this.device.queue.writeBuffer(batch.indices, patch.offset * word, scratch, 0, count);
      }
      // Keep the same logical work budget and depth invalidation for both paths.
      this.geometryUploadBytes += bytes;
    }
    batch.inputs = inputs;
    batch.indexCount = indexCount;
    batch.indexRevision++;
    return true;
  },

  releaseTerrainTable(batch: ResidentTerrainTable) {
    this.terrainTableBatches.delete(batch);
    for (const buffer of [
      batch.vertices,
      batch.road,
      batch.metadata,
      batch.indices,
      batch.table,
      batch.origins,
    ])
      buffer.destroy();
    for (const texture of new Set(batch.textures)) {
      const resident = this.terrainTableTextures.get(texture)!;
      if (--resident.references) continue;
      this.terrainTableTextures.delete(texture);
      this.inspection?.removeTexture(texture);
      texture.destroy();
      this.textureBytes -= resident.bytes;
      this.terrainTableTextureBytes -= resident.bytes;
    }
    this.geometryBytes -= batch.geometryBytes;
  },

  retireUnusedTerrainTables() {
    this.terrainTableRebuilt = false;
    // The new ordered runs are submitted. Retain their banks and the previous
    // frame's runs for a handoff, then release older unmatched copies.
    for (const batch of this.terrainTableBatches)
      if (batch.frame < this.frame - 1) this.releaseTerrainTable(batch);
  },

  submitPreparedLayeredTerrain(input: PreparedLayeredTerrain) {
    const pass = this.pass!;
    const { mesh, geometry, first, count, atlasIndex, pipeline, road, material, diffuse } = input;
    this.bindInteriorClip(pass, 0);
    this.bindDrawGeometry(pass, pipeline, geometry);
    this.bindAuxiliaryVertexBuffer(pass, 1, geometry.road!);
    if (road !== this.roadGroup) {
      pass.setBindGroup(2, road);
      this.roadGroup = road;
    }
    this.bindDrawSurface(pass, material.group, surfacesByKind.terrain.reference);
    if (this.inspection?.active) {
      const layers = this.inspectionLayers.get(road);
      this.inspection.describe(mesh, "terrain", layers ? [...layers, diffuse] : [diffuse]);
    }
    pass.drawIndexed(count, 1, first, 0, atlasIndex);
    this.inspection?.endDraw();
    if (this.sceneDraws) this.sceneDraws.terrain++;
    if (count) this.terrainDebugDraws?.encoding.add(mesh);
  },

  submitTerrainCellBatch(batch: ResidentTerrainBatch) {
    const pass = this.pass!;
    this.bindInteriorClip(pass, 0);
    const liveCamera = this.cameraBindings(0);
    if (batch.camera?.live !== liveCamera)
      batch.camera = { live: liveCamera, batch: this.createCameraBindings(0, batch.atlasOrigins) };
    pass.setBindGroup(0, batch.camera.batch);
    const pipeline = batch.roadTable ? this.unifiedTerrainPipeline : this.terrainCellBatchPipeline;
    const variant = pipeline!.variants[Number(batch.inputs[0].singleSided)];
    pass.setPipeline(import.meta.hot ? livePipeline(variant) : variant);
    pass.setVertexBuffer(0, batch.vertices);
    this.bindAuxiliaryVertexBuffer(pass, 1, batch.materials);
    pass.setIndexBuffer(batch.indices, "uint32");
    pass.setBindGroup(1, batch.surface);
    if (batch.roadBindingsDirty) {
      batch.group = this.terrainCellBindings(batch, batch.roadViews);
      batch.roadBindingsDirty = undefined;
    }
    pass.setBindGroup(terrainBatchLayout.bindGroup, batch.group);
    pass.setStencilReference(surfacesByKind.terrain.reference);
    if (this.inspection?.active)
      this.inspection.describe(
        { kind: "terrain", id: batch.roadTable ? "unified batch" : "cell batch" },
        "terrain",
        batch.texturesForInspection,
        batch.indexRevision,
      );
    pass.drawIndexed(batch.indexCount);
    if (this.sceneDraws) this.sceneDraws.terrain++;
    this.inspection?.endDraw();
    pass.setBindGroup(0, liveCamera);
    batch.lastFrame = this.frame;
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.diffuse = undefined;
    this.roadGroup = undefined;
    this.stencilReference = surfacesByKind.terrain.reference;
    for (const { mesh } of batch.inputs) this.terrainDebugDraws?.encoding.add(mesh);
  },

  canReuseTerrainCellBatch(batch: ResidentTerrainBatch) {
    return !batch.invalid && batch.origin.every((value, axis) => value === this.worldOrigin[axis]);
  },

  updateTerrainCellBatchIndices(
    batch: ResidentTerrainBatch,
    inputs: readonly StreetTerrainBatchInput[],
  ) {
    if (!batch.indexInputsDirty && terrainBatchMatches(batch.inputs, inputs)) return batch;
    const word = Uint32Array.BYTES_PER_ELEMENT;
    const indexCount = inputs.reduce((sum, input) => sum + terrainCellIndexCount(input), 0);
    if (indexCount * word > batch.indices.size || batch.lastFrame === this.frame) return;
    const patch = terrainIndexPatch(
      batch.indexInputsDirty ? undefined : batch.inputs,
      batch.indexCount,
      inputs,
      indexCount,
      sameTerrainCellInput,
      terrainCellIndexCount,
    );
    if (patch.count) {
      const bytes = patch.count * word;
      if (this.geometryUploadBytes + bytes > streetWebgpuGeometryUploadBytesPerFrame) return;
      const remap: { base: number; input: StreetTerrainBatchInput }[] = [];
      for (let i = patch.start; i < patch.end; i++) {
        const input = inputs[i];
        const block = residentTerrainBlock(batch.vertexBlocks, input);
        if (!block) return;
        remap.push({ base: block.offset - block.first, input });
      }
      const scratch = terrainIndexScratch(batch, patch.count);
      packTerrainBatchIndices(scratch, remap);
      this.device.queue.writeBuffer(batch.indices, patch.offset * word, scratch, 0, patch.count);
      this.geometryUploadBytes += bytes;
    }
    batch.inputs = inputs;
    batch.indexCount = indexCount;
    batch.indexRevision++;
    batch.indexInputsDirty = undefined;
    return batch;
  },

  appendTerrainCellBlock(batch: ResidentTerrainBatch, input: PendingTerrain) {
    const { vertices, texture, mip } = input;
    if (
      input.singleSided !== batch.inputs[0].singleSided ||
      !(vertices.usage & GPUBufferUsage.COPY_SRC) ||
      !(texture.usage & GPUTextureUsage.COPY_SRC)
    )
      return false;
    const group = batch.textures.findIndex(
      (array) =>
        array.format === texture.format &&
        array.width === Math.max(1, texture.width >> mip) &&
        array.height === Math.max(1, texture.height >> mip) &&
        array.mipLevelCount === texture.mipLevelCount - mip,
    );
    if (group < 0) return false;
    const array = batch.textures[group];
    const sources = batch.arraySources[group];
    const existing = sources.findIndex(
      (source) => source.texture === texture && source.mip === mip,
    );
    const layer = existing < 0 ? sources.length : existing;
    if (layer >= array.depthOrArrayLayers) return false;
    const vertexStride = streetWebgpuVertexLayout.strideBytes;
    const materialStride = batch.roadTable
      ? unifiedTerrain.vertexStrideBytes
      : terrainBatchLayout.materialStrideBytes;
    const slice = terrainVertexRange(input);
    if (!slice) return false;
    const { first, count } = slice;
    const offset = batch.vertexCount;
    const atlasOffset = batch.atlasOriginCount * streetWebgpuAtlasOriginFloats;
    const atlasByteOffset = atlasOffset * Float32Array.BYTES_PER_ELEMENT;
    const atlasBytes = input.atlasIndex
      ? streetWebgpuAtlasOriginFloats * Float32Array.BYTES_PER_ELEMENT
      : 0;
    const geometryBytes = count * (vertexStride + materialStride) + atlasBytes;
    if (
      (offset + count) * vertexStride > batch.vertices.size ||
      atlasByteOffset + atlasBytes > batch.atlasOrigins.size ||
      this.geometryUploadBytes + geometryBytes > streetWebgpuGeometryUploadBytesPerFrame ||
      (existing < 0 &&
        this.textureUploadBytes +
          terrainArrayLayerBytes({
            width: array.width,
            height: array.height,
            mips: array.mipLevelCount,
            format: array.format,
          }) >
          streetWebgpuTextureUploadBytesPerFrame)
    )
      return false;

    const uploads = () =>
      (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
    this.vertexPacker.flushBaseBatch(uploads);
    const encoder = uploads();
    if (existing < 0) {
      const source = { texture, mip };
      copyTerrainArrayLayer(encoder, array, layer, source);
      sources.push(source);
      this.textureUploadBytes += terrainArrayLayerBytes({
        width: array.width,
        height: array.height,
        mips: array.mipLevelCount,
        format: array.format,
      });
    }
    let atlasIndex = 0;
    if (input.atlasIndex) {
      this.device.queue.writeBuffer(
        batch.atlasOrigins,
        atlasByteOffset,
        this.atlasData,
        (input.atlasIndex - 1) * streetWebgpuAtlasOriginFloats,
        streetWebgpuAtlasOriginFloats,
      );
      atlasIndex = ++batch.atlasOriginCount;
    }
    const material =
      (layer << terrainBatchLayout.layerShift) | (group ? terrainBatchLayout.arrayFlag : 0);
    const stride = materialStride / Uint32Array.BYTES_PER_ELEMENT;
    const metadata = new Uint32Array(count * stride);
    for (let i = 0; i < metadata.length; i += stride) {
      metadata[i] = atlasIndex;
      metadata[i + 1] = material;
    }
    this.device.queue.writeBuffer(batch.materials, offset * materialStride, metadata);
    encoder.copyBufferToBuffer(
      vertices,
      first * vertexStride,
      batch.vertices,
      offset * vertexStride,
      count * vertexStride,
    );
    batch.vertexBlocks.push({ input, material, offset, first, count });
    batch.vertexCount += count;
    this.geometryUploadBytes += geometryBytes;
    return true;
  },

  readyTerrainCellBatch(inputs: readonly PendingTerrain[], allowBuild: boolean) {
    const previous = this.terrainCellBatch;
    if (previous && this.canReuseTerrainCellBatch(previous)) {
      const updated = this.updateTerrainCellBatchIndices(previous, inputs);
      if (updated) return updated;
    }
    if (previous?.lastFrame === this.frame) return;
    if (!allowBuild || this.textureUploadBytes || this.geometryUploadBytes) return;
    const plan = planTerrainCellBatch(inputs);
    if (!plan) return;
    const originCount = Math.max(1, this.atlasIndices.size) * streetWebgpuAtlasOriginFloats;
    const baseGeometryBytes =
      plan.vertexBytes +
      plan.indexBytes +
      plan.materialBytes +
      originCount * Float32Array.BYTES_PER_ELEMENT +
      plan.roadRows.size *
        (streetWebgpuLayeredMaterialFloats + unifiedTerrain.tableSlotWords) *
        Float32Array.BYTES_PER_ELEMENT;
    // Batch construction is optional. Keep large selections on the existing
    // individual draws instead of mapping an oversized buffer in one frame.
    if (this.pacedWorker && baseGeometryBytes > streetWebgpuGeometryUploadBytesPerFrame) return;
    const geometryLimit =
      this.residency.geometryBytes -
      streetWebgpuCompanionBytes(this.residency, plan.textureBytes - (previous?.textureBytes ?? 0));
    const maxBuffer = this.device.limits.maxBufferSize;
    if (
      Math.max(plan.vertexBytes, plan.indexBytes, plan.materialBytes) > maxBuffer ||
      plan.arrays.some(
        (array) => array.sources.length > this.device.limits.maxTextureArrayLayers,
      ) ||
      this.textureBytes - (previous?.textureBytes ?? 0) + plan.textureBytes >
        this.residentTextureLimit() ||
      this.geometryBytes - (previous?.geometryBytes ?? 0) + baseGeometryBytes > geometryLimit
    )
      return;
    // Leave bounded space for newly resident cells without rebuilding existing array layers.
    const stride = streetWebgpuVertexLayout.strideBytes;
    const materialStride = plan.roadRows.size
      ? unifiedTerrain.vertexStrideBytes
      : terrainBatchLayout.materialStrideBytes;
    const extraVertices = Math.floor(terrainStreaming.spareVertexBytes / stride);
    const extraAtlasFloats = terrainStreaming.spareAtlasOrigins * streetWebgpuAtlasOriginFloats;
    const extraGeometry =
      extraVertices * (stride + materialStride) +
      terrainStreaming.spareIndexBytes +
      extraAtlasFloats * Float32Array.BYTES_PER_ELEMENT;
    const reserveGeometry =
      (!this.pacedWorker ||
        baseGeometryBytes + extraGeometry <= terrainTable.maxGeometryBuildBytes) &&
      Math.max(
        plan.vertexBytes + extraVertices * stride,
        plan.materialBytes + extraVertices * materialStride,
        plan.indexBytes + terrainStreaming.spareIndexBytes,
      ) <= maxBuffer &&
      (originCount + extraAtlasFloats) * Float32Array.BYTES_PER_ELEMENT <=
        this.device.limits.maxStorageBufferBindingSize &&
      this.geometryBytes - (previous?.geometryBytes ?? 0) + baseGeometryBytes + extraGeometry <=
        geometryLimit;
    const geometryBytes = baseGeometryBytes + (reserveGeometry ? extraGeometry : 0);
    let textureBytes = plan.textureBytes;
    let remainingTextureReserve = Math.min(
      terrainStreaming.spareTextureBytes,
      this.residentTextureLimit() -
        (this.textureBytes - (previous?.textureBytes ?? 0)) -
        streetWebgpuCompanionBytes(this.residency, geometryBytes - (previous?.geometryBytes ?? 0)) -
        textureBytes,
    );
    const layers = plan.arrays.map((array) => {
      if (!reserveGeometry) return 0;
      const bytes = terrainArrayLayerBytes(array);
      const count = Math.min(
        terrainStreaming.spareLayersPerArray,
        this.device.limits.maxTextureArrayLayers - array.sources.length,
        Math.floor(remainingTextureReserve / bytes),
      );
      textureBytes += count * bytes;
      remainingTextureReserve -= count * bytes;
      return count;
    });
    const uploads = () =>
      (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
    this.vertexPacker.flushBaseBatch(uploads);
    const batch = uploadTerrainCellBatch(this.device, uploads(), plan, {
      vertexBytes: reserveGeometry ? extraVertices * stride : 0,
      materialBytes: reserveGeometry ? extraVertices * materialStride : 0,
      indexBytes: reserveGeometry ? terrainStreaming.spareIndexBytes : 0,
      layers,
    });
    const atlasOrigins = this.device.createBuffer({
      size:
        (originCount + (reserveGeometry ? extraAtlasFloats : 0)) * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(atlasOrigins, 0, this.atlasData, 0, originCount);
    const group = this.terrainCellBindings(batch, plan.roadViews);
    const surface = this.device.createBindGroup({
      layout: this.textureLayout,
      entries: [
        {
          binding: 0,
          resource: batch.textures[0].createView({ dimension: "2d", arrayLayerCount: 1 }),
        },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.hasDiffuse } },
      ],
    });
    this.releaseTerrainCellBatch();
    this.textureBytes += textureBytes;
    this.geometryBytes += geometryBytes;
    const roadTextures = new Set(
      plan.roadViews.flatMap((view) => this.layeredViewTextures.get(view) ?? []),
    );
    return (this.terrainCellBatch = {
      ...batch,
      group,
      surface,
      inputs,
      indexCount: plan.indexCount,
      indexRevision: 0,
      geometryBytes,
      textureBytes,
      vertexCount: plan.vertexBytes / stride,
      atlasOriginCount: originCount / streetWebgpuAtlasOriginFloats,
      arraySources: plan.arrays.map((array) => array.sources),
      origin: [...this.worldOrigin],
      atlasOrigins,
      roadViews: plan.roadViews,
      roadTextures,
      texturesForInspection: [...batch.textures, ...roadTextures],
    });
  },

  terrainCellBindings(
    batch: StreetTerrainCellBatch,
    roadViews: readonly (GPUTextureView | undefined)[],
  ) {
    const primary = batch.textures[0].createView({ dimension: "2d-array" });
    return this.device.createBindGroup({
      layout: (batch.roadTable ? this.unifiedTerrainPipeline : this.terrainCellBatchPipeline)!
        .layout,
      entries: [
        { binding: terrainBatchLayout.primaryBinding, resource: primary },
        {
          binding: terrainBatchLayout.secondaryBinding,
          resource: batch.textures[1]?.createView({ dimension: "2d-array" }) ?? primary,
        },
        ...(batch.roadTable
          ? [
              { binding: unifiedTerrain.tableBinding, resource: { buffer: batch.roadTable } },
              { binding: unifiedTerrain.samplerBinding, resource: this.roadSurfaceSampler },
              ...Array.from({ length: unifiedTerrain.textureSlots }, (_, i) => ({
                binding: unifiedTerrain.textureBindingStart + i,
                resource: roadViews[i] ?? this.fallback.view,
              })),
            ]
          : []),
      ],
    });
  },

  discardTerrainRoadBindings(batch: ResidentTerrainBatch, texture: GPUTexture) {
    const retired = new Set<GPUTextureView>();
    for (const [slot, view] of batch.roadViews.entries()) {
      if (!view || this.layeredViewTextures.get(view) !== texture) continue;
      retired.add(view);
      batch.roadViews[slot] = undefined;
    }
    if (!retired.size) {
      batch.invalid = true;
      return;
    }
    // Retired layers only invalidate their own spans. Keep the buffers, array
    // and stable road slot numbers for the terrain that is still on screen.
    batch.vertexBlocks = batch.vertexBlocks.filter(
      ({ input }) => !input.road?.views.some((view) => retired.has(view)),
    );
    batch.roadTextures = new Set(
      batch.roadViews.flatMap((view) => (view ? (this.layeredViewTextures.get(view) ?? []) : [])),
    );
    batch.texturesForInspection = [...batch.textures, ...batch.roadTextures];
    batch.roadBindingsDirty = true;
    batch.indexInputsDirty = true;
  },

  releaseTerrainCellBatch() {
    const batch = this.terrainCellBatch;
    if (!batch) return;
    batch.vertices.destroy();
    batch.materials.destroy();
    batch.indices.destroy();
    batch.roadTable?.destroy();
    batch.atlasOrigins.destroy();
    for (const texture of batch.textures) {
      this.inspection?.removeTexture(texture);
      texture.destroy();
    }
    this.textureBytes -= batch.textureBytes;
    this.geometryBytes -= batch.geometryBytes;
    this.terrainCellBatch = undefined;
  },

  drawTerrainRanges(
    mesh: StreetChunk,
    ranges: readonly StreetTerrainIndexRange[],
    texture: StreetTextureHandle,
    singleSided: boolean,
    projected: boolean,
    surface: "terrain" | "terrainFallback" | "fill" = "terrain",
  ) {
    return this.draw(
      mesh,
      ranges[0].first,
      ranges.reduce((total, range) => total + range.count, 0),
      texture,
      singleSided,
      false,
      surface,
      projected,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ranges,
    );
  },

  packTerrainIndices(
    geometry: GpuGeometry,
    mesh: StreetChunk,
    ranges: readonly StreetTerrainIndexRange[],
    count: number,
    slot: "terrainIndices" | "fillIndices",
  ) {
    const previous = geometry[slot];
    const indexBytes = mesh.indices.BYTES_PER_ELEMENT;
    const word = Uint32Array.BYTES_PER_ELEMENT;
    const bytes = Math.ceil((count * indexBytes) / word) * word;
    const reuse = previous && previous.buffer.size >= bytes ? previous : undefined;
    const patch = terrainIndexPatch(
      reuse?.ranges,
      reuse?.count ?? 0,
      ranges,
      count,
      sameTerrainIndexRange,
      terrainRangeCount,
      word / indexBytes,
    );
    // A prefix can share the current buffer, even after a longer draw in
    // this frame. Keep the full range list so it can serve both selections.
    if (reuse && !patch.count) {
      reuse.frame = this.frame;
      return reuse.buffer;
    }
    const fill = slot === "fillIndices";
    if (previous?.frame === this.frame || (fill && !this.terrainBatchesMayBuild)) return;
    const patchBytes = Math.ceil((patch.count * indexBytes) / word) * word;
    const uploadBytes = this.geometryUploadBytes + patchBytes;
    if (fill && uploadBytes > streetWebgpuGeometryUploadBytesPerFrame) return;
    let buffer = reuse?.buffer;
    if (!buffer) {
      // This buffer is optional. Do not evict scene geometry to make room.
      if (
        this.geometryBytes + bytes > this.residency.geometryBytes ||
        uploadBytes > streetWebgpuGeometryUploadBytesPerFrame
      )
        return;
      buffer = this.device.createBuffer({
        size: bytes,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      });
      this.accountGeometryUpload(geometry, bytes);
      if (previous) {
        previous.buffer.destroy();
        geometry.bytes -= previous.buffer.size;
        this.geometryBytes -= previous.buffer.size;
      }
    } else if (fill) this.geometryUploadBytes = uploadBytes;
    writeTerrainIndexPatch(
      this.device,
      () => (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" })),
      buffer,
      geometry.indices,
      mesh.indices,
      ranges,
      patch,
    );
    geometry[slot] = { buffer, ranges, count, frame: this.frame };
    return buffer;
  },

  drawSeabedBatch(meshes: readonly StreetChunk[]) {
    const pass = this.pass;
    if (!pass || this.portalIndex || this.meshDebugDraws) return false;
    const pipeline = this.surfacePipeline(this.pipelines.get("fill"), false);
    if (!pipeline) return false;
    let batch = this.seabedBatch;
    if (
      !batch ||
      batch.meshes.length !== meshes.length ||
      !meshes.every((mesh, index) => mesh === batch!.meshes[index])
    ) {
      // An encoded draw may still reference this batch until the frame is submitted.
      if (
        batch?.frame === this.frame ||
        !this.terrainBatchesMayBuild ||
        meshes.length > orderedMesh.spansPerDraw
      )
        return false;
      const inputs = [];
      for (const mesh of meshes) {
        const vertices = this.geometry.get(mesh)?.vertices;
        if (
          !vertices ||
          !mesh.overview ||
          !mesh.id.startsWith("seabed:") ||
          mesh.instances ||
          mesh.roller
        )
          return false;
        inputs.push({ mesh, vertices });
      }
      const plan = planSeabedGeometryBatch(
        inputs,
        Math.min(
          orderedMesh.geometryBytesPerBatch,
          streetWebgpuGeometryUploadBytesPerFrame - this.geometryUploadBytes,
          this.residency.geometryBytes - this.geometryBytes + (batch?.geometryBytes ?? 0),
        ),
      );
      if (!plan) return false;
      const uploads = () =>
        (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
      this.vertexPacker.flushBaseBatch(uploads);
      const encoder = uploads();
      const vertices = this.device.createBuffer({
        label: "Explore seabed batch vertices",
        size: plan.vertexBytes,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      const indices = this.device.createBuffer({
        label: "Explore seabed batch indices",
        size: plan.indices.byteLength,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      });
      for (const block of plan.blocks)
        encoder.copyBufferToBuffer(
          block.vertices,
          0,
          vertices,
          block.byteOffset,
          block.vertices.size,
        );
      this.device.queue.writeBuffer(indices, 0, plan.indices);
      this.releaseSeabedBatch();
      this.seabedBatch = batch = {
        meshes,
        vertices,
        indices,
        indexCount: plan.indices.length,
        geometryBytes: plan.geometryBytes,
        frame: this.frame,
      };
      this.geometryBytes += plan.geometryBytes;
      this.geometryUploadBytes += plan.geometryBytes;
    }
    this.bindInteriorClip(pass, 0);
    if (pipeline !== this.pipeline) {
      this.pipeline = pipeline;
      pass.setPipeline(import.meta.hot ? livePipeline(pipeline) : pipeline);
    }
    pass.setVertexBuffer(0, batch.vertices);
    pass.setIndexBuffer(batch.indices, "uint32");
    this.boundGeometry = undefined;
    this.bindDrawSurface(pass, this.fallback.group, surfacesByKind.fill.reference);
    if (this.inspection?.active) {
      this.inspection.describe(
        { id: `seabed batch · ${meshes[0].id} (${meshes.length} tiles)`, kind: "terrain" },
        "seabed fill",
        [],
      );
    }
    pass.drawIndexed(batch.indexCount);
    this.inspection?.endDraw();
    batch.frame = this.frame;
    if (this.sceneDraws) this.sceneDraws.terrain++;
    for (const mesh of meshes) this.terrainDebugDraws?.encoding.add(mesh);
    this.ready = true;
    return true;
  },

  releaseSeabedBatch() {
    const batch = this.seabedBatch;
    if (!batch) return;
    batch.vertices.destroy();
    batch.indices.destroy();
    this.geometryBytes -= batch.geometryBytes;
    this.seabedBatch = undefined;
  },

  drawOverviewBatch(meshes: readonly StreetChunk[], masks: readonly number[]) {
    const pass = this.pass;
    const setup = this.overviewBatchPipeline;
    if (!pass || !setup || this.portalIndex || this.meshDebugDraws || meshes.length < 2)
      return false;
    const stride = streetWebgpuVertexLayout.strideBytes;
    const indexBytes = Uint32Array.BYTES_PER_ELEMENT;
    const vertexCountOf = (mesh: StreetChunk) => mesh.vertices.length / 4;
    let batch = this.overviewBatch;
    if (batch?.frame === this.frame) return false;
    const previous = batch?.draw;
    const sameOrigin = batch?.origin.every((value, axis) => value === this.worldOrigin[axis]);
    const sameSelection =
      sameOrigin &&
      previous?.meshes.length === meshes.length &&
      meshes.every((mesh, i) => mesh === previous.meshes[i]);
    if (batch && sameSelection && masks.every((mask, i) => mask === previous.masks[i]))
      return drawResidentOverview(this, batch);
    const rowBytes = overviewBatch.coverageStrideBytes;
    let missing: StreetChunk[] = [];
    const gaps: StreetChunk[] = [];
    if (batch && sameOrigin && !sameSelection) {
      for (const mesh of meshes) {
        const block = batch.blocks.get(mesh);
        if (!block) missing.push(mesh);
        if (block?.first === undefined) gaps.push(mesh);
      }
    }
    const resident =
      batch &&
      sameOrigin &&
      batch.vertexCount + missing.reduce((sum, mesh) => sum + vertexCountOf(mesh), 0) <=
        batch.vertices.size / stride &&
      (batch.blocks.size + missing.length) * rowBytes <= batch.coverage.size
        ? batch
        : undefined;
    // If a dense tile exhausts index space first, drop inactive index spans.
    // Keep the vertex blocks and masks even if their sources were evicted.
    const gapBytes = gaps.reduce((sum, mesh) => sum + mesh.indices.length * indexBytes, 0);
    const repack = !resident || resident.indexCount * indexBytes + gapBytes > resident.indices.size;
    const indexTiles = repack ? meshes : gaps;
    const indexSize = repack
      ? meshes.reduce((sum, mesh) => sum + mesh.indices.length * indexBytes, 0)
      : gapBytes;
    const retained = resident && indexSize <= resident.indices.size ? resident : undefined;
    if (!retained) missing = [...meshes];
    if (indexTiles.length > 1 && new Set(indexTiles).size !== indexTiles.length) return false;
    const sources: { mesh: StreetChunk; vertices: GPUBuffer; count: number }[] = [];
    for (const mesh of missing) {
      const vertices = this.mesh(mesh, true)?.vertices;
      const count = vertexCountOf(mesh);
      if (
        !vertices ||
        vertices.size !== count * stride ||
        !(vertices.usage & GPUBufferUsage.COPY_SRC)
      )
        return false;
      sources.push({ mesh, vertices, count });
    }
    // A tile keeps a stable coverage row, including while it leaves the
    // selection. Delay the edits until the upload and allocation checks pass.
    const changed: { mesh: StreetChunk; row: number; origin: readonly number[]; mask: number }[] =
      [];
    let nextRow = retained?.blocks.size ?? 0;
    let firstRow = nextRow;
    let endRow = 0;
    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      const block = retained?.blocks.get(mesh);
      const mask = masks[i];
      if (block && block.mask === mask) continue;
      const row = block?.row ?? nextRow++;
      changed.push({ mesh, row, origin: mesh.origin, mask });
      firstRow = Math.min(firstRow, row);
      endRow = Math.max(endRow, row + 1);
    }
    const coverageBytes = Math.max(0, endRow - firstRow) * rowBytes;
    const uploaded =
      sources.reduce(
        (sum, source) => sum + source.count * (stride + overviewBatch.vertexStrideBytes),
        0,
      ) +
      indexSize +
      coverageBytes;
    if (this.geometryUploadBytes + uploaded > streetWebgpuGeometryUploadBytesPerFrame) return false;
    if (!retained) {
      const vertices = sources.reduce((sum, source) => sum + source.count, 0);
      const headroom =
        this.residency.geometryBytes - this.geometryBytes + (batch?.geometryBytes ?? 0);
      const capacity = (growth: number) => ({
        vertices: vertices * stride * growth,
        indices: indexSize * growth,
        tileIds: vertices * overviewBatch.vertexStrideBytes * growth,
        coverage: meshes.length * overviewBatch.coverageStrideBytes * growth,
      });
      let sizes = capacity(overviewBatch.capacityGrowth);
      const fitsLimits = () =>
        sizes.coverage <= this.device.limits.maxStorageBufferBindingSize &&
        Object.values(sizes).every((size) => size <= this.device.limits.maxBufferSize) &&
        Object.values(sizes).reduce((a, b) => a + b, 0) <= headroom;
      if (!fitsLimits()) sizes = capacity(1);
      if (!fitsLimits()) return false;
      const create = (name: keyof typeof sizes, usage: GPUBufferUsageFlags) =>
        this.device.createBuffer({
          label: `Explore overview terrain ${name}`,
          size: sizes[name],
          usage: usage | GPUBufferUsage.COPY_DST,
        });
      const coverage = create("coverage", GPUBufferUsage.STORAGE);
      this.releaseOverviewBatch();
      this.overviewBatch = batch = {
        frame: this.frame,
        origin: [...this.worldOrigin],
        blocks: new Map(),
        vertices: create("vertices", GPUBufferUsage.VERTEX),
        tileIds: create("tileIds", GPUBufferUsage.VERTEX),
        indices: create("indices", GPUBufferUsage.INDEX),
        indexCount: 0,
        coverage,
        coverageData: new ArrayBuffer(sizes.coverage),
        group: this.device.createBindGroup({
          layout: setup.layout,
          entries: [{ binding: overviewBatch.coverageBinding, resource: { buffer: coverage } }],
        }),
        vertexCount: 0,
        geometryBytes: Object.values(sizes).reduce((a, b) => a + b, 0),
      };
      this.geometryBytes += batch.geometryBytes;
    }
    if (!batch) return false;
    if (sources.length) {
      const uploads = () =>
        (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
      this.vertexPacker.flushBaseBatch(uploads);
      const encoder = uploads();
      const firstVertex = batch.vertexCount;
      const tileIds = new Uint32Array(sources.reduce((sum, source) => sum + source.count, 0));
      for (const { mesh, vertices, count } of sources) {
        const base = batch.vertexCount;
        const row = batch.blocks.size;
        encoder.copyBufferToBuffer(vertices, 0, batch.vertices, base * stride, vertices.size);
        tileIds.fill(row, base - firstVertex, base - firstVertex + count);
        batch.blocks.set(mesh, { base, row });
        batch.vertexCount += count;
      }
      this.device.queue.writeBuffer(
        batch.tileIds,
        firstVertex * overviewBatch.vertexStrideBytes,
        tileIds,
      );
    }
    if (indexTiles.length) {
      if (repack && retained) {
        batch.indexCount = 0;
        for (const block of batch.blocks.values()) block.first = undefined;
      }
      const firstIndex = batch.indexCount;
      for (const mesh of indexTiles) {
        batch.blocks.get(mesh)!.first = batch.indexCount;
        batch.indexCount += mesh.indices.length;
      }
      const indices = new Uint32Array(indexSize / indexBytes);
      packOverviewTerrainIndices(indices, indexTiles, batch.blocks);
      this.device.queue.writeBuffer(batch.indices, firstIndex * indexBytes, indices);
    }
    if (changed.length) {
      const data = packOverviewTerrainCoverage(
        changed,
        batch.blocks.size,
        this.worldOrigin,
        batch.coverageData,
      );
      const start = firstRow * rowBytes;
      this.device.queue.writeBuffer(batch.coverage, start, data, start, coverageBytes);
      for (const { mesh, mask } of changed) batch.blocks.get(mesh)!.mask = mask;
    }
    // Adjacent resident spans coalesce into one draw, while holes and
    // reorderings preserve visible tile order.
    if (sameSelection) previous.masks = masks;
    else {
      const ranges: StreetTerrainIndexRange[] = [];
      for (const mesh of meshes) {
        const first = batch.blocks.get(mesh)!.first!;
        const last = ranges[ranges.length - 1];
        if (last && last.first + last.count === first) last.count += mesh.indices.length;
        else ranges.push({ first, count: mesh.indices.length });
      }
      batch.draw = { meshes, masks, ranges };
    }
    this.geometryUploadBytes += uploaded;
    return drawResidentOverview(this, batch);
  },

  releaseOverviewBatch() {
    const batch = this.overviewBatch;
    if (!batch) return;
    for (const buffer of [batch.vertices, batch.tileIds, batch.indices, batch.coverage])
      buffer.destroy();
    this.geometryBytes -= batch.geometryBytes;
    this.overviewBatch = undefined;
  },

  drawOverview(mesh: StreetChunk, coveredCells: number) {
    const pass = this.pass;
    if (!pass) return false;
    const geometry = this.mesh(mesh, true);
    if (!geometry) return false;
    const land = mesh.id.startsWith("overview:");
    const surface = coveredCells ? "overview" : "fill";
    const base = this.surfacePipeline(this.pipelines.get(surface), land);
    if (!base) return false;
    const group = coveredCells
      ? this.overviewGroup(mesh, geometry, coveredCells)
      : this.fallback.group;
    const pipeline = this.portalIndex ? this.portalPipeline(base) : base;
    if (!pipeline) return false;
    this.bindInteriorClip(pass, this.portalIndex);
    if (pipeline !== this.pipeline) {
      pass.setPipeline(import.meta.hot ? livePipeline(pipeline) : pipeline);
      this.pipeline = pipeline;
    }
    if (geometry !== this.boundGeometry) {
      pass.setVertexBuffer(0, geometry.vertices);
      pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
      this.boundGeometry = geometry;
    }
    if (group !== this.diffuse) {
      pass.setBindGroup(1, group);
      this.diffuse = group;
    }
    const reference = surfacesByKind[surface].reference;
    if (reference !== this.stencilReference) {
      pass.setStencilReference(reference);
      this.stencilReference = reference;
    }
    pass.drawIndexed(mesh.indices.length);
    if (this.sceneDraws) this.sceneDraws[mesh.kind === "terrain" ? "terrain" : "meshes"]++;
    if (mesh.kind === "terrain" && mesh.indices.length) this.terrainDebugDraws?.encoding.add(mesh);
    this.ready = true;
    return true;
  },

  overviewGroup(mesh: StreetChunk, geometry: GpuGeometry, mask: number) {
    const x = mesh.origin[0] - this.worldOrigin[0],
      y = mesh.origin[1] - this.worldOrigin[1];
    let coverage = geometry.overview;
    if (!coverage) {
      const buffer = this.device.createBuffer({
        size: streetWebgpuSurfaceMaterialBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const group = this.device.createBindGroup({
        layout: this.textureLayout,
        entries: [
          { binding: 0, resource: this.fallback.view },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: { buffer } },
        ],
      });
      geometry.overview = coverage = { mask: 0, x, y, buffer, group };
      this.accountGeometryUpload(geometry, streetWebgpuSurfaceMaterialBytes);
    }
    if (coverage.mask !== mask || coverage.x !== x || coverage.y !== y) {
      const data = new ArrayBuffer(streetWebgpuSurfaceMaterialBytes);
      new Uint32Array(data)[1] = mask;
      new Float32Array(data).set([x, y], 4);
      this.device.queue.writeBuffer(coverage.buffer, 0, data);
      Object.assign(coverage, { mask, x, y });
    }
    return coverage.group;
  },
};

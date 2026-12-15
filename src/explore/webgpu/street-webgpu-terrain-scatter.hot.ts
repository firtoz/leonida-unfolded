import type { StreetChunk } from "../assets/street-mesh";
import { streetWebgpuTerrainScatter as layout } from "./street-webgpu-constants";
import type { GpuGeometry, ResidentTerrainTable } from "./street-webgpu-resources";
import type { terrainIndexPatch } from "./street-webgpu-terrain-indices.hot";
import { terrainScatterSlotBytes } from "./street-webgpu-terrain-scatter";
import { terrainTableIndexBlocks, type TerrainTableInput } from "./street-webgpu-terrain-table.hot";

type Dispatch = {
  source: GPUBuffer;
  target: GPUBuffer;
  ranges: number;
  width: number;
};
const word = Uint32Array.BYTES_PER_ELEMENT;

export class StreetTerrainIndexScatter {
  private readonly offsets = new Uint32Array(layout.maxDispatches);
  private readonly words: Uint32Array<ArrayBuffer>;
  private readonly pending: Dispatch[] = [];
  private readonly bindings = new WeakMap<GPUBuffer, WeakMap<GPUBuffer, GPUBindGroup>>();
  private parameters?: GPUBuffer;

  constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
  ) {
    const alignment = device.limits.minUniformBufferOffsetAlignment;
    const stride = Math.ceil(terrainScatterSlotBytes / alignment) * alignment;
    for (let i = 0; i < this.offsets.length; i++) this.offsets[i] = i * stride;
    this.words = new Uint32Array((stride * layout.maxDispatches) / word);
  }

  queue(
    frame: number,
    geometry: ReadonlyMap<StreetChunk, Pick<GpuGeometry, "vertices" | "indices" | "frame">>,
    batch: Pick<ResidentTerrainTable, "frame" | "indices" | "byVertices" | "materials">,
    inputs: readonly TerrainTableInput[],
    patch: ReturnType<typeof terrainIndexPatch>,
  ) {
    const { limits } = this.device;
    const target = batch.indices;
    if (
      batch.frame === frame ||
      patch.count < layout.minimumIndicesPerDispatch ||
      this.pending.length === layout.maxDispatches ||
      !(target.usage & GPUBufferUsage.STORAGE) ||
      target.size > limits.maxStorageBufferBindingSize ||
      (patch.offset + patch.count) * word > target.size
    )
      return false;
    const blocks = terrainTableIndexBlocks(patch.count, batch, inputs, patch.start, patch.end);
    if (!blocks) return false;
    // Each dispatch has one source, with independent output windows assigned in
    // draw order. Commit only complete patches. A declined patch can be written
    // by the queue with no earlier compute command targeting that same buffer.
    const dispatches: Dispatch[] = [];
    let run: Dispatch | undefined;
    let destination = patch.offset;
    let at = 0;
    for (let i = patch.start; i < patch.end; i++) {
      const { mesh, vertices, first, count } = inputs[i];
      const resident = geometry.get(mesh);
      if (!resident || resident.frame !== frame || resident.vertices !== vertices) return false;
      const source = resident.indices;
      const width = Math.ceil(count / layout.workgroup);
      if (
        source === target ||
        !(source.usage & GPUBufferUsage.STORAGE) ||
        source.size > limits.maxStorageBufferBindingSize ||
        width > limits.maxComputeWorkgroupsPerDimension ||
        first < 0 ||
        count <= 0 ||
        count >= layout.packed16Bit ||
        first + count > mesh.indices.length ||
        (first + count) * mesh.indices.BYTES_PER_ELEMENT > source.size
      )
        return false;
      if (run?.source !== source || run.ranges === layout.rangesPerDispatch) {
        const slot = this.pending.length + dispatches.length;
        if (
          slot >= layout.maxDispatches ||
          (dispatches.length + 1) * layout.minimumIndicesPerDispatch > patch.count
        )
          return false;
        run = { source, target, width, ranges: 0 };
        dispatches.push(run);
        at = this.offsets[slot] / word;
      }
      run.width = Math.max(run.width, width);
      run.ranges++;
      const block = blocks[i - patch.start];
      this.words[at++] = first;
      this.words[at++] = count | (mesh.indices.BYTES_PER_ELEMENT === 2 ? layout.packed16Bit : 0);
      this.words[at++] = destination;
      // A negative delta is represented modulo 2^32 in both JS and WGSL.
      this.words[at++] = block.offset - block.low;
      destination += count;
    }
    if (destination !== patch.offset + patch.count) return false;
    this.pending.push(...dispatches);
    return true;
  }

  encode(uploads: () => GPUCommandEncoder) {
    const count = this.pending.length;
    if (!count) return;
    const params = (this.parameters ??= this.device.createBuffer({
      label: "Explore terrain index ranges",
      size: this.words.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }));
    const words =
      this.offsets[count - 1] / word + this.pending[count - 1].ranges * layout.wordsPerRange;
    this.device.queue.writeBuffer(params, 0, this.words, 0, words);
    const pass = uploads().beginComputePass({ label: "Scatter terrain table indices" });
    pass.setPipeline(this.pipeline);
    for (let i = 0; i < count; i++) {
      const { source, target, width, ranges } = this.pending[i];
      let bySource = this.bindings.get(target);
      if (!bySource) this.bindings.set(target, (bySource = new WeakMap()));
      let group = bySource.get(source);
      if (!group) {
        group = this.device.createBindGroup({
          layout: this.pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: params, size: terrainScatterSlotBytes } },
            { binding: 1, resource: { buffer: source } },
            { binding: 2, resource: { buffer: target } },
          ],
        });
        bySource.set(source, group);
      }
      pass.setBindGroup(0, group, this.offsets, i, 1);
      pass.dispatchWorkgroups(width, ranges);
    }
    pass.end();
    this.pending.length = 0;
  }

  dispose() {
    this.pending.length = 0;
    this.parameters?.destroy();
    this.parameters = undefined;
  }
}

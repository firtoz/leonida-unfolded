import { streetShadowSelection as layout } from "../lighting/street-shadow-constants";
import { streetShadowIntersectsBounds, type StreetShadowTarget } from "../lighting/street-shadows";
import type { InstanceTile, StreetChunk } from "../assets/street-mesh";
import type { Bounds } from "../../map/native-spatial";
import type { GpuGeometry } from "./street-webgpu-resources";
import type { StreetWebgpuShadowCaster } from "./street-webgpu-shadows";
import type { ShadowSelectionPipelines } from "./street-webgpu-shadow-selection";

export type ShadowSelectionSource = {
  bounds: Bounds;
  tiles?: readonly InstanceTile[];
  instances: number;
  stride: number;
};

type CascadeInputs = {
  view: GPUBuffer;
  draws: GPUBuffer;
  group: GPUBindGroup;
};

// A zero-instance indirect command cannot tell the host whether a light
// layer has a contributing caster. Find one exact witness per layer. The
// same tests restore the complete direct path if a GPU budget is exhausted.
export function shadowSelectionCoverage(
  source: ShadowSelectionSource,
  axes: number[][],
  witnessOnly: boolean,
) {
  if (!streetShadowIntersectsBounds(axes, source.bounds)) return false;
  if (!source.tiles) return true;
  const ranges: { first: number; count: number }[] = [];
  for (const { bounds, first, count } of source.tiles) {
    if (!streetShadowIntersectsBounds(axes, bounds)) continue;
    if (witnessOnly) return true;
    const prior = ranges.at(-1);
    if (prior && prior.first + prior.count === first) prior.count += count;
    else ranges.push({ first, count });
  }
  return ranges.length ? ranges : false;
}

const word = Uint32Array.BYTES_PER_ELEMENT;
const { draw, tile } = layout;

export class StreetShadowSelection {
  private readonly projection = new Float32Array(layout.view.words);
  private readonly header = new Uint32Array(this.projection.buffer);
  private readonly boxes = new Float32Array(layout.maxBounds * tile.words);
  private readonly spans = new Uint32Array(this.boxes.buffer);
  private readonly draws = new Uint32Array(layout.maxDraws * draw.words);
  private readonly rows = new Int32Array(layout.maxDraws);
  private readonly offsets = new Uint32Array(layout.maxDraws);
  private readonly sources: GPUBindGroup[] = [];
  private readonly groups = new WeakMap<GPUBuffer, GPUBindGroup>();
  private readonly inputs = new Map<string, CascadeInputs>();
  private residents = new WeakMap<ShadowSelectionSource, number>();
  private readonly bounds: GPUBuffer;
  private readonly indices: GPUBuffer;
  readonly commands: GPUBuffer;
  readonly poses: GPUBuffer;
  private allocated = 0;
  private full = false;

  constructor(
    private readonly device: GPUDevice,
    private readonly pipelines: ShadowSelectionPipelines,
  ) {
    const storage = GPUBufferUsage.STORAGE;
    this.bounds = device.createBuffer({
      label: "Shadow caster bounds",
      size: this.boxes.byteLength,
      usage: storage | GPUBufferUsage.COPY_DST,
    });
    this.commands = device.createBuffer({
      label: "Shadow indirect draws",
      size: layout.maxDraws * layout.commandBytes,
      usage: storage | GPUBufferUsage.INDIRECT,
    });
    this.poses = device.createBuffer({
      label: "Shadow tile poses",
      size: layout.maxPoseWords * word,
      usage: storage | GPUBufferUsage.VERTEX,
    });
    // A dynamic offset selects the mesh's first draw without a queue write
    // or a newly created bind group per dispatch.
    const alignment = device.limits.minUniformBufferOffsetAlignment;
    this.indices = device.createBuffer({
      label: "Shadow draw indices",
      size: layout.maxDraws * alignment,
      usage: GPUBufferUsage.UNIFORM,
      mappedAtCreation: true,
    });
    const indices = new Uint32Array(this.indices.getMappedRange());
    for (let i = 0; i < layout.maxDraws; i++) indices[(i * alignment) / word] = i;
    this.indices.unmap();
  }

  dispose() {
    this.bounds.destroy();
    this.commands.destroy();
    this.poses.destroy();
    this.indices.destroy();
    for (const { view, draws } of this.inputs.values()) {
      view.destroy();
      draws.destroy();
    }
    this.inputs.clear();
  }

  beginFrame() {
    // No bounds can be overwritten between cascades in the same encoder.
    // On exhaustion, unsupported rows take the direct path until next frame.
    if (this.full) {
      this.residents = new WeakMap();
      this.allocated = 0;
      this.full = false;
    }
  }

  private cascade(target: StreetShadowTarget) {
    // Selections are queued before submission, so each pending light volume
    // needs distinct CPU-written inputs. GPU outputs can be reused in order.
    const key = target.detail
      ? "detail"
      : target.overhead
        ? "overhead"
        : target.distant
          ? "distant"
          : "near";
    const prior = this.inputs.get(key);
    if (prior) return prior;
    const view = this.device.createBuffer({
      label: "Shadow light volume",
      size: this.projection.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const draws = this.device.createBuffer({
      label: "Shadow caster draws",
      size: this.draws.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    const group = this.device.createBindGroup({
      layout: this.pipelines.common,
      entries: [view, this.bounds, draws, this.commands, this.poses].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    });
    const inputs = { view, draws, group };
    this.inputs.set(key, inputs);
    return inputs;
  }

  private append(bounds: Bounds, first: number, count: number) {
    const base = this.allocated++ * tile.words;
    for (let i = 0; i < 3; i++) {
      this.boxes[base + i] = bounds[i];
      this.boxes[base + tile.high + i] = bounds[i + 3];
    }
    this.spans[base + tile.first] = first;
    this.spans[base + tile.count] = count;
  }

  private retain(source: ShadowSelectionSource) {
    const resident = this.residents.get(source);
    if (resident !== undefined) return resident;
    const size = 1 + (source.tiles?.length ?? 0);
    if (size > layout.maxBounds) return;
    if (this.allocated + size > layout.maxBounds) {
      this.full = true;
      return;
    }
    const start = this.allocated;
    this.append(source.bounds, 0, source.instances);
    if (source.tiles)
      for (const { bounds, first, count } of source.tiles) this.append(bounds, first, count);
    this.residents.set(source, start);
    return start;
  }

  private poseGroup(poses: GPUBuffer) {
    let group = this.groups.get(poses);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.pipelines.source,
        entries: [
          { binding: 0, resource: { buffer: poses } },
          { binding: 1, resource: { buffer: this.indices, size: word } },
        ],
      });
      this.groups.set(poses, group);
    }
    return group;
  }

  encode(
    encoder: GPUCommandEncoder,
    target: StreetShadowTarget,
    axes: number[][],
    casters: readonly StreetWebgpuShadowCaster[],
    geometry: ReadonlyMap<StreetChunk, GpuGeometry>,
  ) {
    const start = this.allocated;
    let active = 0,
      output = 0,
      primary = 0;
    let previous: ShadowSelectionSource | undefined;
    const length = Math.min(casters.length, this.rows.length);
    this.rows.fill(-1, 0, length);
    for (let i = 0; i < length; i++) {
      const { selection, mesh, first, count } = casters[i];
      if (!selection) continue;
      const resident = geometry.get(mesh);
      if (!resident) continue;
      const tileCount = selection.tiles?.length ?? 0;
      const shared = tileCount && previous === selection;
      const words = selection.instances * selection.stride;
      const poses = resident.poses;
      if (
        tileCount &&
        !shared &&
        (!poses ||
          !(poses.usage & GPUBufferUsage.STORAGE) ||
          poses.size < words * word ||
          poses.size > this.device.limits.maxStorageBufferBindingSize ||
          output + words > layout.maxPoseWords)
      )
        continue;
      const bounds = this.retain(selection);
      if (bounds === undefined) continue;
      const row = active++,
        base = row * draw.words;
      this.rows[i] = row;
      this.draws[base + draw.first] = first;
      this.draws[base + draw.count] = count;
      this.draws[base + draw.bounds] = bounds;
      this.draws[base + draw.instances] = selection.instances;
      this.draws[base + draw.tiles] = tileCount;
      this.draws[base + draw.stride] = selection.stride;
      this.draws[base + draw.spans] = 1;
      if (shared) {
        this.draws[primary + draw.spans]++;
        this.draws[base + draw.output] = this.draws[primary + draw.output];
      } else if (tileCount) {
        primary = base;
        this.draws[base + draw.output] = output;
        output += words;
        this.offsets[this.sources.length] =
          row * this.device.limits.minUniformBufferOffsetAlignment;
        this.sources.push(this.poseGroup(poses!));
      }
      previous = selection;
    }
    if (!active) return false;
    const inputs = this.cascade(target);
    for (let i = 0; i < 3; i++) this.projection.set(axes[i], i * 4);
    this.header[layout.view.draws] = active;
    const { queue } = this.device;
    queue.writeBuffer(inputs.view, 0, this.projection);
    queue.writeBuffer(inputs.draws, 0, this.draws, 0, active * draw.words);
    if (this.allocated > start)
      queue.writeBuffer(
        this.bounds,
        start * tile.words * word,
        this.boxes,
        start * tile.words,
        (this.allocated - start) * tile.words,
      );
    const pass = encoder.beginComputePass({ label: "Select shadow casters" });
    pass.setPipeline(this.pipelines.select);
    pass.setBindGroup(0, inputs.group);
    pass.dispatchWorkgroups(Math.ceil(active / layout.lanes));
    if (this.sources.length) {
      pass.setPipeline(this.pipelines.compact);
      pass.setBindGroup(0, inputs.group);
      for (let i = 0; i < this.sources.length; i++) {
        pass.setBindGroup(1, this.sources[i], this.offsets, i, 1);
        pass.dispatchWorkgroups(1);
      }
      this.sources.length = 0;
    }
    pass.end();
    return true;
  }

  row(index: number) {
    return this.rows[index] ?? -1;
  }

  poseOffset(row: number) {
    return this.draws[row * draw.words + draw.output] * word;
  }
}

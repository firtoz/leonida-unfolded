import { plantLevelSelection as layout } from "../foliage/street-plant-level-constants";
import { streetAffineInstanceLayout } from "../world/street-instance-layout";
import type { InstanceRange } from "../world/street-world-types";

const stride = streetAffineInstanceLayout.strideFloats;
const word = Uint32Array.BYTES_PER_ELEMENT;
const { batch, draw, range } = layout;

export type PlantLevelCommand = {
  poses: GPUBuffer;
  commands: GPUBuffer;
  offset: number;
};

// Each table has a single writer. Compare the actual words sent to WebGPU,
// including eye and distance tails, without hashing or reading back device data.
function updateTable(
  queue: GPUQueue,
  buffer: GPUBuffer,
  next: Uint32Array<ArrayBuffer>,
  prior: Uint32Array,
  words: number,
) {
  for (let i = 0; i < words; i++)
    if (prior[i] !== next[i]) {
      prior.set(next.subarray(0, words));
      queue.writeBuffer(buffer, 0, next, 0, words);
      return true;
    }
  return false;
}

// A material run may merge adjacent spans of the same tier. Record the actual
// draw once, then reuse it for the core, translucent edge and temporal depth.
export class StreetPlantSelection {
  private readonly batches = new Uint32Array(layout.maxBatches * batch.words);
  private readonly floats = new Float32Array(this.batches.buffer);
  private readonly ranges = new Uint32Array(layout.maxRanges * range.words);
  private readonly draws = new Uint32Array(layout.maxDraws * draw.words);
  private readonly previousBatches = new Uint32Array(this.batches.length);
  private readonly previousRanges = new Uint32Array(this.ranges.length);
  private readonly previousDraws = new Uint32Array(this.draws.length);
  private previousActive = 0;
  private readonly descriptors: GPUBuffer;
  private readonly segments: GPUBuffer;
  private readonly materials: GPUBuffer;
  private readonly source: GPUBuffer;
  private readonly poses: GPUBuffer;
  private readonly commands: GPUBuffer;
  private readonly group: GPUBindGroup;
  private readonly copies: { buffer: GPUBuffer; offset: number }[] = [];
  private residents = new WeakMap<Float32Array, number>();
  private allocated = 0;
  private full = false;
  private active = 0;
  private accepted = 0;
  private submitted = 0;
  private reserved = 0;

  constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
  ) {
    const make = (label: string, size: number, usage = GPUBufferUsage.COPY_DST) =>
      device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | usage });
    const bytes = layout.maxInstances * stride * word;
    this.descriptors = make("Plant batches", this.batches.byteLength);
    this.segments = make("Plant visibility ranges", this.ranges.byteLength);
    this.materials = make("Plant material runs", this.draws.byteLength);
    this.source = make("Resident plant poses", bytes);
    this.poses = make("Plant level poses", bytes, GPUBufferUsage.VERTEX);
    this.commands = make(
      "Plant level draws",
      layout.maxDraws * layout.commandBytes,
      GPUBufferUsage.INDIRECT,
    );
    this.group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        this.descriptors,
        this.segments,
        this.materials,
        this.source,
        this.poses,
        this.commands,
      ].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
  }

  dispose() {
    this.descriptors.destroy();
    this.segments.destroy();
    this.materials.destroy();
    this.source.destroy();
    this.poses.destroy();
    this.commands.destroy();
    this.copies.length = 0;
  }

  add(
    poses: Float32Array<ArrayBuffer>,
    resident: GPUBuffer,
    eye: readonly [number, number, number],
    cuts: Float64Array,
    visible: readonly InstanceRange[] | undefined,
    spans: number,
  ) {
    const total = poses.length / stride;
    const count = visible?.length ?? 1;
    if (
      !Number.isInteger(total) ||
      !total ||
      total > layout.maxInstances ||
      !cuts.length ||
      cuts.length >= layout.levels ||
      this.active === layout.maxBatches ||
      !count ||
      this.accepted + count > layout.maxRanges ||
      !spans ||
      this.reserved + spans > layout.maxDraws
    )
      return;
    let instances = 0,
      end = 0;
    for (let i = 0; i < count; i++) {
      const first = visible?.[i].first ?? 0;
      const length = visible?.[i].count ?? total;
      if (
        !Number.isInteger(first) ||
        !Number.isInteger(length) ||
        first < end ||
        length <= 0 ||
        first + length > total
      )
        return;
      const base = (this.accepted + i) * range.words;
      this.ranges[base + range.first] = first;
      this.ranges[base + range.count] = length;
      instances += length;
      end = first + length;
    }
    if (instances > layout.maxGroup || this.submitted + instances > layout.maxInstances) return;
    let source = this.residents.get(poses);
    if (source === undefined) {
      if (this.allocated + total > layout.maxInstances) {
        this.full = true;
        return;
      }
      source = this.allocated;
      // The same addresses can contain different placements after the pool fills.
      this.previousActive = 0;
      const offset = source * stride * word;
      if (resident.usage & GPUBufferUsage.COPY_SRC && resident.size === poses.byteLength)
        this.copies.push({ buffer: resident, offset });
      else this.device.queue.writeBuffer(this.source, offset, poses);
      this.residents.set(poses, source);
      this.allocated += total;
    }
    const base = this.active++ * batch.words;
    for (let i = 0; i < 3; i++) {
      this.floats[base + batch.eye + i] = eye[i];
      this.floats[base + batch.eyeTail + i] = eye[i] - Math.fround(eye[i]);
    }
    for (let i = 0; i < cuts.length; i++) {
      this.floats[base + batch.cuts + i] = cuts[i];
      this.floats[base + batch.cutTails + i] = cuts[i] - Math.fround(cuts[i]);
    }
    this.batches[base + batch.levels] = cuts.length + 1;
    this.batches[base + batch.source] = source;
    this.batches[base + batch.firstRange] = this.accepted;
    this.batches[base + batch.ranges] = count;
    this.batches[base + batch.instances] = instances;
    this.batches[base + batch.destination] = this.submitted;
    this.batches[base + batch.firstDraw] = this.reserved;
    this.batches[base + batch.draws] = 0;
    this.accepted += count;
    this.submitted += instances;
    this.reserved += spans;
    return (level: number, first: number, count: number): PlantLevelCommand => {
      const slot = this.batches[base + batch.firstDraw] + this.batches[base + batch.draws]++;
      const descriptor = slot * draw.words;
      this.draws[descriptor + draw.level] = level;
      this.draws[descriptor + draw.first] = first;
      this.draws[descriptor + draw.count] = count;
      return { poses: this.poses, commands: this.commands, offset: slot * layout.commandBytes };
    };
  }

  encode(uploads: () => GPUCommandEncoder) {
    if (this.active) {
      const queue = this.device.queue;
      const batches = updateTable(
        queue,
        this.descriptors,
        this.batches,
        this.previousBatches,
        this.active * batch.words,
      );
      const ranges = updateTable(
        queue,
        this.segments,
        this.ranges,
        this.previousRanges,
        this.accepted * range.words,
      );
      const draws = updateTable(
        queue,
        this.materials,
        this.draws,
        this.previousDraws,
        this.reserved * draw.words,
      );
      // The compact poses and indirect arguments also survive a held view.
      if (batches || ranges || draws || this.active !== this.previousActive) {
        const encoder = uploads();
        for (const { buffer, offset } of this.copies)
          encoder.copyBufferToBuffer(buffer, 0, this.source, offset, buffer.size);
        this.copies.length = 0;
        const pass = encoder.beginComputePass({ label: "Select plant levels" });
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.group);
        pass.dispatchWorkgroups(this.active);
        pass.end();
        this.previousActive = this.active;
      }
      this.active = this.accepted = this.submitted = this.reserved = 0;
    }
    // Never recycle input poses while another cascade or color pass in the
    // same submission can still refer to them.
    if (this.full) {
      this.residents = new WeakMap();
      this.allocated = 0;
      this.full = false;
    }
  }
}

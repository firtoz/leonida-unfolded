import { streetTerrainLipSelection as layout } from "../lighting/street-shadow-constants";
import type { StreetStreamView } from "../streaming/street-priority";

const { cell, pair } = layout;
const word = Uint32Array.BYTES_PER_ELEMENT;

export type TerrainLipCommand = { indices: GPUBuffer; commands: GPUBuffer; offset: number };

export class StreetTerrainLipSelection {
  private readonly cells = new Uint32Array(layout.maxCells * cell.words);
  private readonly eyes = new Float32Array(this.cells.buffer);
  private readonly descriptors: GPUBuffer;
  private readonly pairs: GPUBuffer;
  private readonly indices: GPUBuffer;
  private readonly commands: GPUBuffer;
  private readonly group: GPUBindGroup;
  private residents = new WeakMap<Uint32Array, number>();
  private active = 0;
  private allocated = 0;
  private submitted = 0;
  private full = false;

  constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
  ) {
    const make = (label: string, size: number, usage = GPUBufferUsage.COPY_DST) =>
      device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | usage });
    this.descriptors = make("Terrain lip cells", this.cells.byteLength);
    this.pairs = make("Terrain lip pairs", layout.maxPairs * pair.words * word);
    this.indices = make("Terrain lip indices", layout.maxPairs * 3 * word, GPUBufferUsage.INDEX);
    this.commands = make(
      "Terrain lip commands",
      layout.maxCells * layout.commandBytes,
      GPUBufferUsage.INDIRECT,
    );
    this.group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [this.descriptors, this.pairs, this.indices, this.commands].map(
        (buffer, binding) => ({ binding, resource: { buffer } }),
      ),
    });
  }

  dispose() {
    this.descriptors.destroy();
    this.pairs.destroy();
    this.indices.destroy();
    this.commands.destroy();
  }

  add(
    data: Uint32Array<ArrayBuffer>,
    eye: StreetStreamView["eye"],
    witness: number,
  ): TerrainLipCommand | undefined {
    const count = data.length / pair.words;
    if (
      !Number.isInteger(count) ||
      count < layout.minPairs ||
      count > layout.maxCellPairs ||
      this.active === layout.maxCells ||
      this.submitted + count > layout.maxPairs
    )
      return;
    let source = this.residents.get(data);
    if (source === undefined) {
      if (this.allocated + count > layout.maxPairs) {
        this.full = true;
        return;
      }
      source = this.allocated;
      this.device.queue.writeBuffer(this.pairs, source * pair.words * word, data);
      this.residents.set(data, source);
      this.allocated += count;
    }
    const row = this.active++;
    const base = row * cell.words;
    for (let i = 0; i < 2; i++) {
      this.eyes[base + cell.eye + i] = eye[i];
      this.eyes[base + cell.eyeTail + i] = eye[i] - Math.fround(eye[i]);
    }
    this.cells[base + cell.source] = source;
    this.cells[base + cell.count] = count;
    this.cells[base + cell.destination] = this.submitted * 3;
    this.cells[base + cell.witness] = witness;
    this.submitted += count;
    return { indices: this.indices, commands: this.commands, offset: row * layout.commandBytes };
  }

  encode(encoder: GPUCommandEncoder) {
    if (this.active) {
      this.device.queue.writeBuffer(this.descriptors, 0, this.cells, 0, this.active * cell.words);
      const pass = encoder.beginComputePass({ label: "Select terrain lips" });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.group);
      pass.dispatchWorkgroups(this.active);
      pass.end();
      this.active = this.submitted = 0;
    }
    // Reclaim the full pool only after all pending cell commands are encoded.
    if (this.full) {
      this.residents = new WeakMap();
      this.allocated = 0;
      this.full = false;
    }
  }
}

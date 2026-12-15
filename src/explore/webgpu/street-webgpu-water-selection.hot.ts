import type { Bounds } from "../../map/native-spatial";
import { streetWaterReflection } from "../water/street-water-constants";

const { maximumDraws, selection } = streetWaterReflection;
const { tile } = selection;
const word = Uint32Array.BYTES_PER_ELEMENT;
export const reflectionCommandBytes = selection.commandWords * word;
type Draw = { first: number; count: number; bounds?: Bounds };

export class StreetWaterSelection {
  private readonly tiles: GPUBuffer;
  private readonly group: GPUBindGroup;
  private readonly previous: (Bounds | undefined)[] = [];
  private readonly coordinates = new Float32Array(maximumDraws * tile.words);
  private readonly words = new Uint32Array(this.coordinates.buffer);
  readonly commands: GPUBuffer;

  constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
    view: GPUBuffer,
  ) {
    this.tiles = device.createBuffer({
      label: "Reflection tile bounds",
      size: this.coordinates.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.commands = device.createBuffer({
      label: "Reflection indirect commands",
      size: maximumDraws * reflectionCommandBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT,
    });
    this.group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [view, this.tiles, this.commands].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    });
  }

  encode(encoder: GPUCommandEncoder, draws: readonly Draw[]) {
    if (!draws.length || draws.length > maximumDraws) return;
    let first = draws.length,
      end = 0;
    for (let i = 0; i < draws.length; i++) {
      const draw = draws[i];
      const row = i * tile.words;
      if (
        i < this.previous.length &&
        this.previous[i] === draw.bounds &&
        this.words[row + tile.first] === draw.first &&
        this.words[row + tile.count] === draw.count
      )
        continue;
      const b = draw.bounds;
      if (b && b.every((v, i) => Number.isFinite(Math.fround(v)) && (i >= 3 || v <= b[i + 3]))) {
        for (let axis = 0; axis < 3; axis++) {
          this.coordinates[row + axis] = b[axis];
          this.coordinates[row + tile.high + axis] = b[axis + 3];
        }
      } else {
        this.coordinates[row] = 1;
        this.coordinates[row + tile.high] = 0;
      }
      this.words[row + tile.first] = draw.first;
      this.words[row + tile.count] = draw.count;
      this.previous[i] = b;
      first = Math.min(first, i);
      end = i + 1;
    }
    this.previous.length = draws.length;
    if (end > first) {
      const start = first * tile.words;
      this.device.queue.writeBuffer(
        this.tiles,
        start * word,
        this.words,
        start,
        (end - first) * tile.words,
      );
    }
    const pass = encoder.beginComputePass({ label: "Select water reflections" });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.group);
    pass.dispatchWorkgroups(Math.ceil(draws.length / selection.workgroup));
    pass.end();
    return this.commands;
  }

  dispose() {
    this.tiles.destroy();
    this.commands.destroy();
    this.previous.length = 0;
  }
}

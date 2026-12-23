import { streetSceneAttachments } from "./street-webgpu-scene-attachments.hot";
import {
  streetWebgpuOcclusion as depthLayout,
  streetWebgpuOpaqueSelection as layout,
} from "./street-webgpu-constants";
import { streetStreamingFocus } from "../streaming/street-streaming-constants";
import type { StreetOpaqueBlock } from "./street-webgpu-resources";

type Frame = {
  encoder: GPUCommandEncoder;
  color: GPUTextureView;
  contacts?: GPUTextureView;
  depth: GPUTexture;
  depthView: GPUTextureView;
};

type DepthInput = {
  depth: GPUTexture;
  buffer: GPUBuffer;
  reduce: GPUBindGroup;
  select: GPUBindGroup;
  columns: number;
  rows: number;
};

// Record one compute pass after the first opaque draws. The number of
// later runs is known only when the pass ends, so dispatch indirectly.
// Queue writes precede the command buffer and never wait for a result.
export class StreetOpaqueSelection {
  private readonly records = new Float32Array(layout.records * layout.recordWords);
  private readonly indices = new Uint32Array(this.records.buffer);
  private readonly active = new Uint32Array(layout.runs * layout.runWords);
  private readonly size = new Uint32Array([0, 1, 1]);
  private readonly bounds: GPUBuffer;
  private readonly runs: GPUBuffer;
  private readonly dispatch: GPUBuffer;
  readonly commands: GPUBuffer;
  private frame?: Frame;
  private targets?: DepthInput;
  private addresses = new WeakMap<StreetOpaqueBlock, { start: number; frame: number }>();
  private serial = 0;
  private recorded = 0;
  private uploaded = 0;
  private reset = false;
  count = 0;

  constructor(
    private readonly device: GPUDevice,
    private readonly camera: GPUBuffer,
    private readonly reduction: GPUComputePipeline,
    private readonly pipeline: GPUComputePipeline,
  ) {
    const create = (label: string, size: number, usage: number) =>
      device.createBuffer({ label, size, usage });
    const storage = GPUBufferUsage.STORAGE;
    this.bounds = create(
      "Opaque span bounds",
      this.records.byteLength,
      storage | GPUBufferUsage.COPY_DST,
    );
    this.runs = create(
      "Active opaque runs",
      this.active.byteLength,
      storage | GPUBufferUsage.COPY_DST,
    );
    this.dispatch = create(
      "Opaque run count",
      this.size.byteLength,
      GPUBufferUsage.COPY_DST | GPUBufferUsage.INDIRECT,
    );
    this.commands = create(
      "Selected opaque draws",
      layout.records * layout.commandBytes,
      storage | GPUBufferUsage.INDIRECT,
    );
  }

  begin(
    encoder: GPUCommandEncoder,
    color: GPUTextureView,
    depth: GPUTexture,
    depthView: GPUTextureView,
    contacts?: GPUTextureView,
  ) {
    this.serial++;
    this.frame = { encoder, color, depth, depthView, contacts };
    return this;
  }

  reserve(block: StreetOpaqueBlock) {
    if (!this.frame || !block.bounds || this.count >= layout.runs) return;
    const length = block.draws.length;
    const record = this.addresses.get(block);
    if (record?.frame === this.serial) return record.start * layout.commandBytes;
    let start = record?.start;
    if (start === undefined) {
      if (length > layout.records) return;
      if (this.recorded + length > layout.records) {
        this.reset = true;
        return;
      }
      start = this.recorded;
      for (let i = 0; i < length; i++) {
        const box = block.bounds[i];
        const out = this.recorded++ * layout.recordWords;
        for (let axis = 0; axis < 3; axis++) {
          this.records[out + axis] = box[axis];
          this.records[out + layout.high + axis] = box[axis + 3];
        }
        this.indices[out + layout.first] = block.draws[i].first;
        this.indices[out + layout.count] = block.draws[i].count;
      }
      this.addresses.set(block, { start, frame: this.serial });
    } else record!.frame = this.serial;
    const at = this.count++ * layout.runWords;
    this.active[at] = start;
    this.active[at + 1] = length;
    return start * layout.commandBytes;
  }

  private input(depth: GPUTexture) {
    if (this.targets?.depth === depth) return this.targets;
    this.targets?.buffer.destroy();
    const columns = Math.ceil(depth.width / depthLayout.tilePixels);
    const rows = Math.ceil(depth.height / depthLayout.tilePixels);
    const buffer = this.device.createBuffer({
      label: "Opaque depth tile cache",
      size:
        (columns * rows + streetStreamingFocus.surfaceSamples.length) *
        Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE,
    });
    const reduce = this.device.createBindGroup({
      layout: this.reduction.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: depth.createView({ aspect: "depth-only" }) },
        { binding: 1, resource: { buffer } },
      ],
    });
    const select = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [this.camera, this.bounds, this.runs, buffer, this.commands].map(
        (resource, binding) => ({ binding, resource: { buffer: resource } }),
      ),
    });
    return (this.targets = { depth, buffer, columns, rows, reduce, select });
  }

  resume() {
    const { encoder, depth, depthView, color, contacts } = this.frame!;
    const input = this.input(depth);
    const pass = encoder.beginComputePass({ label: "Select visible opaque spans" });
    pass.setPipeline(this.reduction);
    pass.setBindGroup(0, input.reduce);
    pass.dispatchWorkgroups(input.columns, input.rows);
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, input.select);
    pass.dispatchWorkgroupsIndirect(this.dispatch, 0);
    pass.end();
    return encoder.beginRenderPass({
      label: "Continue opaque scene",
      colorAttachments: streetSceneAttachments(color, "load", contacts),
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: "load",
        depthStoreOp: "store",
        stencilLoadOp: "load",
        stencilStoreOp: "store",
      },
    });
  }

  finish() {
    this.frame = undefined;
    if (this.count) {
      const queue = this.device.queue;
      if (this.uploaded < this.recorded) {
        const first = this.uploaded * layout.recordWords;
        queue.writeBuffer(
          this.bounds,
          first * Float32Array.BYTES_PER_ELEMENT,
          this.records,
          first,
          this.recorded * layout.recordWords - first,
        );
        this.uploaded = this.recorded;
      }
      this.size[0] = this.count;
      queue.writeBuffer(this.dispatch, 0, this.size);
      queue.writeBuffer(this.runs, 0, this.active, 0, this.count * layout.runWords);
      this.count = 0;
    }
    if (this.reset) {
      this.addresses = new WeakMap();
      this.recorded = this.uploaded = 0;
      this.reset = false;
    }
  }

  dispose() {
    this.targets?.buffer.destroy();
    for (const buffer of [this.bounds, this.runs, this.dispatch, this.commands]) buffer.destroy();
    this.frame = undefined;
    this.targets = undefined;
  }
}

import { streetTileVisibilityLayout as tile } from "../world/street-instance-layout";
import type { StreetCanopyTiles } from "../world/street-world-visibility.hot";
import { streetWebgpuCanopyCulling as layout } from "./street-webgpu-constants";
import type { GpuGeometry } from "./street-webgpu-resources";

type ResidentTiles = {
  data: Float64Array;
  start: number;
  group: GPUBindGroup;
  preferred: number;
  offset: number;
};

// Tile bounds are immutable for the lifetime of the poses. Stage them once.
// Only the camera and compact batch descriptors change on each moving frame.
export class StreetCanopyCulling {
  private readonly camera = new Float32Array((layout.planes + 1) * 4);
  private readonly bounds = new Float32Array(layout.maxTiles * layout.tile.words);
  private readonly spans = new Uint32Array(this.bounds.buffer);
  private readonly batches = new Float32Array(layout.maxBatches * layout.batch.words);
  private readonly indices = new Uint32Array(this.batches.buffer);
  // At most one partly occupied word per batch, even when every pose is masked.
  private readonly excluded = new Uint32Array(
    Math.ceil(layout.maxInstances / layout.bitsPerWord) + layout.maxBatches,
  );
  private maskWords = 0;
  private readonly view: GPUBuffer;
  private readonly tiles: GPUBuffer;
  private readonly input: GPUBuffer;
  readonly visible: GPUBuffer;
  readonly commands: GPUBuffer;
  private readonly group: GPUBindGroup;
  private residents = new WeakMap<GpuGeometry, ResidentTiles>();
  private tileCount = 0;
  private uploaded = 0;
  private retired = false;
  private full = false;
  private active = 0;
  private readonly used = new Uint8Array(layout.maxBatches);
  private next = 0;
  private instances = 0;
  private frame?: StreetCanopyTiles["view"];

  constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPUComputePipeline,
  ) {
    const storage = GPUBufferUsage.STORAGE;
    const create = (label: string, size: number, usage: number) =>
      device.createBuffer({ label, size, usage });
    this.view = create(
      "Canopy view",
      this.camera.byteLength,
      GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    );
    this.tiles = create("Canopy tiles", this.bounds.byteLength, storage | GPUBufferUsage.COPY_DST);
    this.input = create(
      "Canopy batches",
      this.batches.byteLength + this.excluded.byteLength,
      storage | GPUBufferUsage.COPY_DST,
    );
    this.visible = create(
      "Visible canopy indices",
      layout.maxInstances * Uint32Array.BYTES_PER_ELEMENT,
      storage | GPUBufferUsage.VERTEX,
    );
    this.commands = create(
      "Canopy draws",
      layout.maxBatches * layout.commandBytes,
      storage | GPUBufferUsage.INDIRECT,
    );
    this.group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [this.view, this.tiles, this.input, this.visible, this.commands].map(
        (buffer, binding) => ({ binding, resource: { buffer } }),
      ),
    });
  }

  forget(geometry: GpuGeometry) {
    if (this.residents.delete(geometry)) this.retired = true;
  }

  add(
    tiles: StreetCanopyTiles,
    geometry: GpuGeometry,
    parameters: GPUBuffer,
    bind: GPUBindGroupLayout,
    first: number,
    count: number,
  ) {
    const { data, view, instances, covered, poseByOrdinal } = tiles;
    if (covered && !poseByOrdinal) return;
    if (
      this.active >= layout.maxBatches ||
      this.instances + instances > layout.maxInstances ||
      (this.frame && this.frame !== view)
    )
      return;
    let entry = this.residents.get(geometry);
    const size = data.length / tile.stride;
    if (!entry || entry.data !== data) {
      const poses = geometry.poses!;
      if (
        !(poses.usage & GPUBufferUsage.STORAGE) ||
        poses.size > this.device.limits.maxStorageBufferBindingSize ||
        size > layout.maxTiles
      )
        return;
      if (entry) this.retired = true;
      if (this.tileCount + size > layout.maxTiles) {
        this.full = true;
        return;
      }

      const group = this.device.createBindGroup({
        layout: bind,
        entries: [
          { binding: 0, resource: { buffer: parameters } },
          { binding: 1, resource: { buffer: poses } },
        ],
      });
      entry = { data, group, start: this.tileCount, preferred: -1, offset: 0 };
      this.residents.set(geometry, entry);
      for (let i = 0; i < data.length; i += tile.stride) {
        const out = this.tileCount++ * layout.tile.words;
        for (let axis = 0; axis < 3; axis++) {
          this.bounds[out + axis] = data[i + axis];
          this.bounds[out + layout.tile.high + axis] = data[i + 3 + axis];
        }
        this.spans[out + layout.tile.first] = data[i + tile.first];
        this.spans[out + layout.tile.count] = data[i + tile.count];
      }
    }

    this.frame = view;
    const batch = layout.batch;
    const start = this.active * batch.words;
    this.indices[start + batch.tileStart] = entry.start;
    this.indices[start + batch.tiles] = size;
    this.indices[start + batch.destination] = this.instances;
    this.indices[start + batch.firstIndex] = first;
    this.indices[start + batch.indexCount] = count;
    this.batches[start + batch.horizon] = tiles.horizon;
    this.batches[start + batch.radius] = tiles.radius;
    this.indices[start + batch.planes] = tiles.parent ? view.regular!.planes.length : layout.planes;
    // A zero offset means all visible poses contribute. Translate only the
    // ready children, preserving the order of every other pose in the tile.
    this.indices[start + batch.mask] = 0;
    if (covered && poseByOrdinal) {
      const first = this.maskWords;
      const bits = layout.bitsPerWord;
      this.maskWords += Math.ceil(instances / bits);
      this.excluded.fill(0, first, this.maskWords);
      for (const ordinal of covered) {
        const index = poseByOrdinal[ordinal];
        if (!index) continue;
        const pose = index - 1;
        this.excluded[first + Math.floor(pose / bits)] |= 1 << (pose % bits);
      }
      this.indices[start + batch.mask] = first + 1;
    }
    // The compact input and pose destinations follow submission order, but
    // a stable indirect address lets bundles survive nearby changes. If a
    // geometry reappears or draws twice, reserve a distinct free address.
    let slot = entry.preferred;
    if (slot < 0 || this.used[slot]) {
      while (this.used[this.next]) this.next = (this.next + 1) % layout.maxBatches;
      slot = this.next;
      if (entry.preferred < 0) entry.preferred = slot;
      this.next = (slot + 1) % layout.maxBatches;
    }
    this.used[slot] = 1;
    this.indices[start + batch.command] = slot;
    entry.offset = slot * layout.commandBytes;
    this.active++;
    this.instances += instances;
    return entry;
  }

  encode(uploads: () => GPUCommandEncoder) {
    if (this.frame) {
      const { frustum, x, y } = this.frame;
      for (let plane = 0; plane < layout.planes; plane++) {
        const p = frustum.planes[plane];
        // A missing far plane places no restriction on the tile.
        for (let j = 0; j < 4; j++) this.camera[plane * 4 + j] = p?.[j] ?? 0;
      }
      this.camera[layout.planes * 4] = x;
      this.camera[layout.planes * 4 + 1] = y;
      const queue = this.device.queue;
      queue.writeBuffer(this.view, 0, this.camera);
      queue.writeBuffer(this.input, 0, this.batches, 0, this.active * layout.batch.words);
      if (this.maskWords)
        queue.writeBuffer(this.input, this.batches.byteLength, this.excluded, 0, this.maskWords);
      if (this.uploaded < this.tileCount) {
        const first = this.uploaded * layout.tile.words;
        queue.writeBuffer(
          this.tiles,
          first * Float32Array.BYTES_PER_ELEMENT,
          this.bounds,
          first,
          this.tileCount * layout.tile.words - first,
        );
        this.uploaded = this.tileCount;
      }
      const pass = uploads().beginComputePass({ label: "Cull distant canopy tiles" });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.group);
      pass.dispatchWorkgroups(this.active);
      pass.end();
      this.frame = undefined;
      this.active = this.instances = this.maskWords = 0;
      this.used.fill(0);
    }
    // Repack only after the last use of the old offsets, and only if
    // geometry evictions actually left gaps. Full pools fall back to ranges.
    if (this.full && this.retired) {
      this.residents = new WeakMap();
      this.next = this.tileCount = this.uploaded = 0;
      this.full = this.retired = false;
    }
  }

  dispose() {
    for (const buffer of [this.view, this.tiles, this.input, this.visible, this.commands])
      buffer.destroy();
  }
}

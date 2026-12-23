import type { StreetStreamView } from "../streaming/street-priority";
import { streetTexturePlanning } from "../streaming/street-streaming-constants";
import { streetTileVisibilityLayout } from "../world/street-instance-layout";
import { streetWebgpuTextureFeedback as plan } from "./street-webgpu-constants";
import { prepareTextureFeedback, textureFeedbackMaskWords } from "./street-webgpu-texture-feedback";

const { maskBits, vectorWords, coordinateBits } = plan;
const { stride } = streetTileVisibilityLayout;
const bias = 1 << (coordinateBits - 1);

function packInterval(min: number, max: number) {
  const low = Math.floor(min) + bias;
  const high = Math.ceil(max) + bias;
  // Treat unrepresentable axes as overlapping every possible eye interval.
  return low >= 0 && low <= high && high < bias * 2
    ? low | (high << coordinateBits)
    : (bias * 2 - 1) << coordinateBits;
}

type Entry = { offset: number; serial: number; word: number; radius: number };

// One submission at most per moving texture plan, with a single readback in
// flight. Pending, stale or missing feedback leaves CPU prefetch unrestricted.
export class StreetWebgpuTextureFeedback {
  readonly masks = new Uint32Array(textureFeedbackMaskWords);
  private readonly descriptors = new Uint32Array((1 + plan.maximumGroups) * vectorWords);
  private readonly uploads = new Uint32Array(plan.uploadTiles * vectorWords);
  private resident = new WeakMap<Float64Array, Entry>();
  private uploaded = 0;
  private occupied = 0;
  private full = false;
  private groups = 0;
  private tiles = 0;
  private words = 0;
  private gpu?: Awaited<ReturnType<typeof prepareTextureFeedback>>;
  private disposed = false;
  private mapping = false;
  private camera?: StreetStreamView;
  private started = 0;
  private travel = Infinity;
  private rapid = false;
  private serial = 0;
  private completed = 0;

  constructor(private readonly device: GPUDevice) {
    void prepareTextureFeedback(device, () => !this.disposed)
      .then((gpu) => {
        if (this.disposed) gpu?.dispose();
        else this.gpu = gpu;
      })
      .catch(() => this.dispose());
  }

  begin(camera: StreetStreamView, now = performance.now()) {
    if (!this.gpu || this.mapping) return;
    if (this.full && this.tiles + plan.uploadTiles < plan.maximumTiles) {
      // Reclaim stale ranges after a change in the working set, without
      // constantly reuploading a scene larger than the fixed pool.
      this.resident = new WeakMap();
      this.occupied = this.uploaded = this.completed = 0;
      this.full = false;
    }
    const previous = this.camera;
    const age = now - this.started;
    const {
      immediateTurnRadians,
      immediateMoveMeters,
      smallMotionMilliseconds,
      warmWebgpuMilliseconds,
    } = streetTexturePlanning;
    const recent = previous && age >= 0 && age <= smallMotionMilliseconds + warmWebgpuMilliseconds;
    const [x, y, z] = camera.eye;
    const distance = recent
      ? Math.hypot(x - previous.eye[0], y - previous.eye[1], z - previous.eye[2])
      : Infinity;
    const stable =
      recent &&
      distance <= immediateMoveMeters &&
      previous.fov === camera.fov &&
      previous.aspect === camera.aspect &&
      previous.pixelHeight === camera.pixelHeight &&
      previous.nearPlane === camera.nearPlane &&
      previous.farPlane === camera.farPlane &&
      Math.abs(previous.pitch - camera.pitch) <= immediateTurnRadians &&
      Math.cos(previous.yaw - camera.yaw) >= Math.cos(immediateTurnRadians);
    this.travel = stable && this.completed === this.serial ? distance : Infinity;
    this.camera = { ...camera, eye: [...camera.eye] };
    this.started = now;
    this.serial++;
    this.groups = this.tiles = this.words = 0;
    // Refresh after an isolated cut. While successive views outrun the
    // feedback, avoid dispatching work that cannot help the next plan.
    const rapid = Boolean(recent && !stable);
    const skip = rapid && this.rapid;
    this.rapid = rapid;
    if (skip) return;
    for (let i = 0; i < 3; i++) this.descriptors[i] = packInterval(camera.eye[i], camera.eye[i]);
    return this;
  }

  get ready() {
    return (
      !this.disposed &&
      !this.mapping &&
      this.completed + 1 === this.serial &&
      this.travel < Infinity
    );
  }

  maskIndex(data: Float64Array, score: number) {
    if (!this.ready || !Number.isFinite(score)) return;
    const entry = this.resident.get(data);
    if (!entry || entry.serial !== this.completed) return;
    // The previous winner is reprojected in the current view. The focus score
    // is at least squared distance, and the eye has moved by at most travel.
    // Thus every tile that can beat the winner was inside the old radius.
    if (Math.sqrt(score) + this.travel <= entry.radius) return entry.word;
  }

  stage(data: Float64Array, score: number) {
    const count = data.length / stride;
    // An unstageable group must never force eviction of the rest of the pool.
    if (
      count < plan.minimumGroupTiles ||
      count > plan.uploadTiles ||
      this.groups >= plan.maximumGroups
    )
      return;
    const radius =
      Math.ceil(Math.sqrt(score) * plan.radiusScale) + streetTexturePlanning.immediateMoveMeters;
    if (!(radius < bias)) return;
    let entry = this.resident.get(data);
    if (!entry) {
      if (this.occupied + count > plan.maximumTiles) {
        this.full = true;
        return;
      }
      if (this.occupied + count - this.uploaded > plan.uploadTiles) return;
      let offset = (this.occupied - this.uploaded) * vectorWords;
      for (let i = 0; i < data.length; i += stride, offset += vectorWords) {
        this.uploads[offset] = packInterval(data[i], data[i + 3]);
        this.uploads[offset + 1] = packInterval(data[i + 1], data[i + 4]);
        this.uploads[offset + 2] = packInterval(data[i + 2], data[i + 5]);
      }
      entry = { offset: this.occupied, serial: 0, radius: 0, word: 0 };
      this.resident.set(data, entry);
      this.occupied += count;
    }
    if (entry.serial === this.serial) return;
    const base = ++this.groups * vectorWords;
    this.descriptors[base] = entry.offset;
    this.descriptors[base + 1] = count;
    this.descriptors[base + 2] = entry.word = this.words;
    this.descriptors[base + 3] = entry.radius = radius;
    entry.serial = this.serial;
    this.tiles += count;
    this.words += Math.ceil(count / maskBits);
  }

  encode(encoder: GPUCommandEncoder) {
    const gpu = this.gpu;
    if (!gpu || !this.groups || this.mapping) return;
    const groups = this.groups;
    this.groups = 0;
    const queue = this.device.queue;
    if (this.uploaded < this.occupied) {
      queue.writeBuffer(
        gpu.bounds,
        this.uploaded * vectorWords * Uint32Array.BYTES_PER_ELEMENT,
        this.uploads,
        0,
        (this.occupied - this.uploaded) * vectorWords,
      );
      this.uploaded = this.occupied;
    }
    if (this.tiles < plan.minimumPlanTiles) return;
    queue.writeBuffer(gpu.descriptors, 0, this.descriptors, 0, (1 + groups) * vectorWords);
    const pass = encoder.beginComputePass({ label: "Packed texture priority" });
    pass.setPipeline(gpu.pipeline);
    pass.setBindGroup(0, gpu.bindings);
    pass.dispatchWorkgroups(groups);
    pass.end();
    const bytes = this.words * Uint32Array.BYTES_PER_ELEMENT;
    encoder.copyBufferToBuffer(gpu.masks, 0, gpu.readback, 0, bytes);
    this.mapping = true;
    return () => {
      if (this.disposed) return;
      void gpu.readback
        .mapAsync(GPUMapMode.READ, 0, bytes)
        .then(() => {
          if (this.disposed) return;
          this.masks.set(new Uint32Array(gpu.readback.getMappedRange(0, bytes)));
          gpu.readback.unmap();
          this.completed = this.serial;
          this.mapping = false;
        })
        .catch(() => this.dispose());
    };
  }

  dispose() {
    this.disposed = true;
    this.gpu?.dispose();
    this.gpu = undefined;
  }
}

import { streetWebgpuFramePacing } from "./street-webgpu-constants";

// Four overlay updates per second, only while visible.
export const memorySampleIntervalMs = 250;
// Requested payloads for this Explore device only. Native heap alignment,
// swapchain images, browser staging copies and delayed driver frees are opaque.
export function texturePayloadBytes(
  t: Pick<
    GPUTexture,
    | "format"
    | "width"
    | "height"
    | "depthOrArrayLayers"
    | "dimension"
    | "mipLevelCount"
    | "sampleCount"
  >,
) {
  const format = t.format;
  const bc = format.startsWith("bc");
  const block = bc ? 4 : 1;
  const bytes = bc
    ? /^bc[14]/.test(format)
      ? 8
      : 16
    : format === "depth32float-stencil8"
      ? 8
      : /^(rgba32)/.test(format)
        ? 16
        : /^(rg32|rgba16)/.test(format)
          ? 8
          : /^(r16|rg8|depth16)/.test(format)
            ? 2
            : /^(r8|stencil8)/.test(format)
              ? 1
              : 4;
  let size = 0;
  for (let mip = 0; mip < t.mipLevelCount; mip++) {
    const x = Math.max(1, t.width >> mip),
      y = Math.max(1, t.height >> mip);
    const layers =
      t.dimension === "3d" ? Math.max(1, t.depthOrArrayLayers >> mip) : t.depthOrArrayLayers;
    size += Math.ceil(x / block) * Math.ceil(y / block) * layers * bytes * t.sampleCount;
  }
  return size;
}

export type MemorySample = {
  total: number;
  peak: number;
  buffers: number;
  textures: number;
  targets: number;
  geometry: number;
  materials: number;
  packing: number;
  pending: number;
  deferred: number;
  failures: number;
  reclaimed: number;
  limit: number;
  target?: number;
  paused: boolean;
};
export type MemoryListener = (sample: MemorySample) => void;
type Allocation = { category: "buffers" | "textures" | "targets"; bytes: number; packing: boolean };

const ledgers = new WeakMap<GPUDevice, ExploreMemory>();
export function exploreMemory(device: GPUDevice) {
  return ledgers.get(device);
}

export class ExploreMemory {
  buffers = 0;
  textures = 0;
  targets = 0;
  peak = 0;
  packing = 0;
  private readonly releases = new FinalizationRegistry<Allocation>((entry) => this.release(entry));
  private readonly retired: (() => void)[] = [];
  private retiredBytes = 0;
  private retaining = false;

  // A render bundle holds native references, but explicit destroy() would
  // still invalidate it. Defer retirements only until the next selection.
  // Under pressure abandon the cached list instead of retaining a large batch.
  retainScene() {
    this.retaining = true;
  }

  get sceneRetained() {
    return this.retaining;
  }

  releaseScene() {
    this.retaining = false;
    for (const release of this.retired) release();
    this.retired.length = 0;
    this.retiredBytes = 0;
  }

  get total() {
    return this.buffers + this.textures + this.targets;
  }

  // Install before creating any pipelines. Keep the native objects and their
  // identity intact, including for WebIDL calls, and never patch prototypes.
  static install(device: GPUDevice) {
    if (ledgers.has(device)) return;
    const ledger = new ExploreMemory();
    ledgers.set(device, ledger);
    const buffer = device.createBuffer.bind(device),
      texture = device.createTexture.bind(device);
    device.createBuffer = (descriptor) => {
      const resource = buffer(descriptor);
      ledger.track(resource, {
        category: "buffers",
        bytes: resource.size,
        packing: descriptor.label?.endsWith("packing input") ?? false,
      });
      return resource;
    };
    device.createTexture = (descriptor) => {
      const resource = texture(descriptor);
      ledger.track(resource, {
        category: resource.usage & GPUTextureUsage.RENDER_ATTACHMENT ? "targets" : "textures",
        bytes: texturePayloadBytes(resource),
        packing: false,
      });
      return resource;
    };
  }

  private track(resource: GPUBuffer | GPUTexture, entry: Allocation) {
    this[entry.category] += entry.bytes;
    if (entry.packing) this.packing += entry.bytes;
    this.peak = Math.max(this.peak, this.total);
    this.releases.register(resource, entry, entry);
    const destroy = resource.destroy.bind(resource);
    resource.destroy = () => {
      if (!this.releases.unregister(entry)) return;
      if (this.retaining) {
        this.retiredBytes += entry.bytes;
        if (
          this.retiredBytes <= streetWebgpuFramePacing.maximumRetiredBytes &&
          this.retired.length < streetWebgpuFramePacing.maximumRetiredResources
        ) {
          this.retired.push(() => {
            this.release(entry);
            destroy();
          });
          return;
        }
        this.releaseScene();
      }
      this.release(entry);
      destroy();
    };
  }

  private release(entry: Allocation) {
    this[entry.category] -= entry.bytes;
    if (entry.packing) this.packing -= entry.bytes;
  }
}

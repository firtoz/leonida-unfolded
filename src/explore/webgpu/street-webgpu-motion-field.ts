import { streetMotionField as field } from "../foliage/street-wind-constants";
import { streetMotionBindings as slots } from "./street-webgpu-constants";

export function motionFieldLayout(): GPUBindGroupLayoutEntry[] {
  const visibility = GPUShaderStage.VERTEX;
  return [
    { binding: slots.texture, visibility, texture: { sampleType: "float" } },
    { binding: slots.sampler, visibility, sampler: { type: "filtering" } },
    { binding: slots.controls, visibility, buffer: { type: "uniform" } },
  ];
}

// Keep both views valid while the worker reads the optional motion texture.
// The phase control stays zero until a complete image has been uploaded.
export class StreetWebgpuMotionField {
  private source?: Uint8Array<ArrayBuffer>;
  readonly texture: GPUTexture;
  readonly controls: GPUBuffer;
  readonly values = new Float32Array(slots.controlFloats);
  readonly entries: GPUBindGroupEntry[];

  constructor(private readonly device: GPUDevice) {
    const texture = (this.texture = device.createTexture({
      label: "Explore plant wind",
      format: "bgra8unorm",
      size: [field.width, field.height],
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    }));
    const sampler = device.createSampler({
      addressModeU: "repeat",
      addressModeV: "repeat",
      minFilter: "linear",
      magFilter: "linear",
    });
    const buffer = (this.controls = device.createBuffer({
      label: "Explore plant wind phase",
      size: this.values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    }));
    this.entries = [
      { binding: slots.texture, resource: texture.createView() },
      { binding: slots.sampler, resource: sampler },
      { binding: slots.controls, resource: { buffer } },
    ];
  }

  get available() {
    return this.source !== undefined;
  }

  upload(source: Uint8Array<ArrayBuffer>) {
    if (
      source === this.source ||
      source.byteLength !== field.width * field.height * field.texelBytes
    )
      return false;
    this.device.queue.writeTexture(
      { texture: this.texture },
      source,
      { bytesPerRow: field.width * field.texelBytes },
      [field.width, field.height],
    );
    this.source = source;
    return true;
  }

  dispose() {
    this.source = undefined;
    this.controls.destroy();
    this.texture.destroy();
  }
}

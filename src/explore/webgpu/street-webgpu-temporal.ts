import { temporalShader } from "./street-webgpu-temporal-shader";

// Two matrices and two aligned vec4 slots for eye motion, depth bias, weight and jitter.
export const temporalUniformFloats = 2 * 16 + 2 * 4;
const historyFormat = "rgba16float";

export function createTemporalPipeline(device: GPUDevice, format: GPUTextureFormat) {
  const module = device.createShaderModule({ label: "Explore temporal AA", code: temporalShader });
  return device.createRenderPipelineAsync({
    label: "Explore temporal resolve",
    layout: "auto",
    vertex: { module, entryPoint: "fullscreen" },
    fragment: { module, entryPoint: "resolve", targets: [{ format }, { format: historyFormat }] },
  });
}

export class TemporalResources {
  protected readonly buffer: GPUBuffer;
  protected readonly histories: GPUTexture[];
  protected readonly groups: GPUBindGroup[];

  constructor(
    protected readonly device: GPUDevice,
    scene: GPUTexture,
    depth: GPUTexture,
    protected readonly pipeline: GPURenderPipeline,
  ) {
    this.buffer = device.createBuffer({
      size: temporalUniformFloats * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
    const color = scene.createView();
    const z = depth.createView({ aspect: "depth-only" });
    const stencil = depth.createView({ aspect: "stencil-only" });
    this.histories = [0, 1].map(() =>
      device.createTexture({
        label: "Explore temporal color and linear depth",
        size: [scene.width, scene.height],
        format: historyFormat,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
      }),
    );
    this.groups = this.histories.map((history) =>
      device.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: color },
          { binding: 1, resource: z },
          { binding: 2, resource: history.createView() },
          { binding: 3, resource: sampler },
          { binding: 4, resource: { buffer: this.buffer } },
          { binding: 5, resource: stencil },
        ],
      }),
    );
  }

  destroy() {
    this.buffer.destroy();
    for (const texture of this.histories) texture.destroy();
  }
}

type PreviewFormat = "rgba8unorm" | "rgba8unorm-srgb";

export interface StreetFrameInspectorTextureOptions {
  layer?: number;
  mip?: number;
  maxSize?: number;
  aspect?: "color" | "alpha";
}

type PreviewRequest = {
  texture: GPUTexture;
  options: StreetFrameInspectorTextureOptions;
  resolve: (bitmap: ImageBitmap) => void;
  reject: (error: unknown) => void;
};

const defaultPreviewSizePixels = 384;
const maxPreviewSizePixels = 512;
const rgba8BytesPerPixel = 4;
const textureCopyRowAlignmentBytes = 256;

const previewShader = /* wgsl */ `
struct PreviewVertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@group(0) @binding(0) var source: texture_2d<f32>;

@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> PreviewVertex {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return PreviewVertex(vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0), uv);
}

fn sampleSource(uv: vec2f) -> vec4f {
  let size = vec2i(textureDimensions(source));
  let pixel = clamp(vec2i(uv * vec2f(size)), vec2i(0), size - vec2i(1));
  return textureLoad(source, pixel, 0);
}

@fragment fn colorMain(input: PreviewVertex) -> @location(0) vec4f {
  return sampleSource(input.uv);
}

@fragment fn alphaMain(input: PreviewVertex) -> @location(0) vec4f {
  return vec4f(vec3f(sampleSource(input.uv).a), 1.0);
}
`;

function boundedIndex(value: number | undefined, count: number, name: string) {
  const index = value ?? 0;
  if (!Number.isInteger(index) || index < 0 || index >= count)
    throw new RangeError(`Texture ${name} must be between 0 and ${count - 1}.`);
  return index;
}

function previewAborted() {
  return new DOMException("The texture preview was replaced or closed.", "AbortError");
}

/** A bounded readback of a single resident mip and array layer. Callers own returned bitmaps. */
export class StreetFrameInspectorTextureReader {
  private readonly variants = new Map<string, Promise<GPURenderPipeline>>();
  private bindGroupLayout?: GPUBindGroupLayout;
  private shaderModule?: GPUShaderModule;
  private readback?: GPUBuffer;
  private pending?: PreviewRequest;
  private busy = false;
  private disposed = false;

  constructor(private readonly device: GPUDevice) {}

  read(
    texture: GPUTexture,
    options: StreetFrameInspectorTextureOptions = {},
  ): Promise<ImageBitmap> {
    if (this.disposed) return Promise.reject(previewAborted());
    return new Promise((resolve, reject) => {
      this.pending?.reject(previewAborted());
      this.pending = { texture, options: { ...options }, resolve, reject };
      void this.process();
    });
  }

  dispose() {
    this.disposed = true;
    this.pending?.reject(previewAborted());
    this.pending = undefined;
    this.readback?.destroy();
    this.variants.clear();
    this.shaderModule = undefined;
    this.bindGroupLayout = undefined;
  }

  private async process() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.pending && !this.disposed) {
        const request = this.pending;
        this.pending = undefined;
        try {
          const bitmap = await this.capture(request.texture, request.options);
          if (this.disposed || this.pending) {
            bitmap.close();
            throw previewAborted();
          }
          request.resolve(bitmap);
        } catch (error) {
          request.reject(this.disposed || this.pending ? previewAborted() : error);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private pipeline(alpha: boolean, format: PreviewFormat) {
    this.bindGroupLayout ??= this.device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "unfilterable-float", viewDimension: "2d" },
        },
      ],
    });
    this.shaderModule ??= this.device.createShaderModule({
      label: "Frame inspection texture preview",
      code: previewShader,
    });
    const entryPoint = alpha ? "alphaMain" : "colorMain";
    const key = `${format}:${entryPoint}`;
    let variant = this.variants.get(key);
    if (!variant) {
      variant = this.device.createRenderPipelineAsync({
        label: "Frame inspection texture preview",
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.bindGroupLayout] }),
        vertex: { module: this.shaderModule, entryPoint: "vertexMain" },
        fragment: { module: this.shaderModule, entryPoint, targets: [{ format }] },
      });
      this.variants.set(key, variant);
    }
    return variant;
  }

  private async capture(
    texture: GPUTexture,
    {
      layer,
      mip,
      maxSize = defaultPreviewSizePixels,
      aspect = "color",
    }: StreetFrameInspectorTextureOptions,
  ) {
    if (texture.dimension !== "2d" || texture.sampleCount !== 1)
      throw new Error("Preview requires a single-sample 2D or 2D-array texture.");
    if (
      texture.format.startsWith("depth") ||
      texture.format === "stencil8" ||
      texture.format.endsWith("uint") ||
      texture.format.endsWith("sint")
    )
      throw new Error(`Preview does not support the ${texture.format} format.`);
    if (!(texture.usage & GPUTextureUsage.TEXTURE_BINDING))
      throw new Error("This texture was created without sampling access.");
    if (!Number.isInteger(maxSize) || maxSize < 1)
      throw new RangeError("Texture preview size must be a positive integer.");

    const baseMipLevel = boundedIndex(mip, texture.mipLevelCount, "mip");
    const baseArrayLayer = boundedIndex(layer, texture.depthOrArrayLayers, "layer");
    const sourceWidth = Math.max(1, Math.floor(texture.width / 2 ** baseMipLevel));
    const sourceHeight = Math.max(1, Math.floor(texture.height / 2 ** baseMipLevel));
    const scale = Math.min(
      1,
      Math.min(maxSize, maxPreviewSizePixels) / Math.max(sourceWidth, sourceHeight),
    );
    const width = Math.max(1, Math.floor(sourceWidth * scale));
    const height = Math.max(1, Math.floor(sourceHeight * scale));
    const format =
      aspect === "color" && texture.format.endsWith("-srgb") ? "rgba8unorm-srgb" : "rgba8unorm";
    const pipeline = await this.pipeline(aspect === "alpha", format);
    if (this.disposed || this.pending) throw previewAborted();

    const rowBytes = width * rgba8BytesPerPixel;
    const bytesPerRow =
      Math.ceil(rowBytes / textureCopyRowAlignmentBytes) * textureCopyRowAlignmentBytes;
    const size = { width, height };
    let output: GPUTexture | undefined;
    let readback: GPUBuffer | undefined;
    try {
      this.device.pushErrorScope("validation");
      let validation: Promise<GPUError | null>;
      try {
        output = this.device.createTexture({
          label: "Frame inspection downscaled texture",
          size,
          format,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        });
        readback = this.device.createBuffer({
          label: "Frame inspection texture readback",
          size: bytesPerRow * height,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        this.readback = readback;
        const source = texture.createView({
          dimension: "2d",
          baseMipLevel,
          mipLevelCount: 1,
          baseArrayLayer,
          arrayLayerCount: 1,
        });
        const group = this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: source }],
        });
        const encoder = this.device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: output.createView(), loadOp: "clear", storeOp: "store" }],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
        encoder.copyTextureToBuffer({ texture: output }, { buffer: readback, bytesPerRow }, size);
        this.device.queue.submit([encoder.finish()]);
      } finally {
        validation = this.device.popErrorScope();
      }
      const error = await validation;
      if (error) throw new Error(`Texture preview failed: ${error.message}`);
      if (this.disposed || this.pending) throw previewAborted();
      await readback.mapAsync(GPUMapMode.READ);
      const mapped = new Uint8Array(readback.getMappedRange());
      const pixels = new Uint8ClampedArray(rowBytes * height);
      for (let row = 0; row < height; row++) {
        const start = row * bytesPerRow;
        pixels.set(mapped.subarray(start, start + rowBytes), row * rowBytes);
      }
      readback.unmap();
      return await createImageBitmap(new ImageData(pixels, width, height), {
        premultiplyAlpha: "none",
        colorSpaceConversion: "none",
      });
    } finally {
      this.readback = undefined;
      readback?.destroy();
      output?.destroy();
    }
  }
}

import type { WaterFingerprintInput } from "../water/street-water-tiles";
import { waterFingerprintChannels } from "../water/street-water-constants";

// One workgroup per tile, one lane per RGB sample in the existing 4 × 4
// fingerprint. Match the original texel centres and row-major channel order.
export function createWaterFingerprintPipeline(device: GPUDevice) {
  const module = device.createShaderModule({
    label: "Water tile fingerprints",
    code: `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> output: array<f32>;

@compute @workgroup_size(4, 4)
fn main(@builtin(workgroup_id) cell: vec3u, @builtin(local_invocation_index) lane: u32,
        @builtin(global_invocation_id) pixel: vec3u, @builtin(num_workgroups) cells: vec3u) {
  let stepSize = textureDimensions(source).x / (cells.x * 16u);
  let corner = pixel.xy * 4u * stepSize + stepSize / 2u;
  var sum = vec3f(0);
  for (var y = 0u; y < 4u; y++) {
    for (var x = 0u; x < 4u; x++) {
      let value = textureLoad(source, corner + vec2u(x, y) * stepSize, 0).rgb;
      sum += log(vec3f(1) + 300.0 * clamp(value, vec3f(0), vec3f(1.5)));
    }
  }
  let offset = (cell.y * cells.x + cell.x) * ${waterFingerprintChannels}u + lane * 3u;
  for (var c = 0u; c < 3u; c++) {
    output[offset + c] = sum[c] / 16.0;
  }
}`,
  });
  return device.createComputePipelineAsync({ layout: "auto", compute: { module } });
}

async function sampleSurface(
  device: GPUDevice,
  pipeline: GPUComputePipeline,
  { source, columns, rows }: WaterFingerprintInput,
) {
  const { width, height, bytes } = source;
  const step = width / (columns * 16);
  if (
    !Number.isInteger(step) ||
    step < 1 ||
    step !== height / (rows * 16) ||
    bytes.byteLength !== width * height
  )
    return;
  const size = columns * rows * waterFingerprintChannels * Float32Array.BYTES_PER_ELEMENT;
  let texture: GPUTexture | undefined;
  let storage: GPUBuffer | undefined;
  let readback: GPUBuffer | undefined;
  try {
    // The device also draws the scene. Close both scopes before yielding so
    // an unrelated frame can never report its errors to the index builder.
    device.pushErrorScope("validation");
    device.pushErrorScope("out-of-memory");
    try {
      texture = device.createTexture({
        size: [width, height],
        format: "bc6h-rgb-ufloat",
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
      });
      device.queue.writeTexture({ texture }, bytes, { bytesPerRow: width * 4 }, [width, height]);
      storage = device.createBuffer({
        size,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      readback = device.createBuffer({
        size,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: texture.createView() },
          { binding: 1, resource: { buffer: storage } },
        ],
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(columns, rows);
      pass.end();
      encoder.copyBufferToBuffer(storage, 0, readback, 0, size);
      device.queue.submit([encoder.finish()]);
    } finally {
      const errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]);
      if (errors.some(Boolean)) throw Error("Water tile sampling failed");
    }
    await readback.mapAsync(GPUMapMode.READ);
    return new Float32Array(readback.getMappedRange().slice(0));
  } finally {
    readback?.destroy();
    storage?.destroy();
    texture?.destroy();
  }
}

// The environment worker asks once on a cold water-index cache. Use the
// existing device and allow normal frame submissions between readbacks.
export function sampleStreetWaterTiles(device: GPUDevice | undefined, port: MessagePort) {
  port.onmessage = async ({ data }: MessageEvent<WaterFingerprintInput[]>) => {
    try {
      if (!device?.features.has("texture-compression-bc")) return port.postMessage(undefined);
      const pipeline = await createWaterFingerprintPipeline(device);
      const result: Float32Array<ArrayBuffer>[] = [];
      for (const input of data) {
        const samples = await sampleSurface(device, pipeline, input);
        if (!samples) return port.postMessage(undefined);
        result.push(samples);
      }
      port.postMessage(
        result,
        result.map(({ buffer }) => buffer),
      );
    } catch {
      // Device loss or a missing texture format leaves the original sampler available.
      port.postMessage(undefined);
    } finally {
      port.close();
    }
  };
  port.onmessageerror = () => {
    port.postMessage(undefined);
    port.close();
  };
}

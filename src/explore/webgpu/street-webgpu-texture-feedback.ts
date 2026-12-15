import { streetWebgpuTextureFeedback as plan } from "./street-webgpu-constants";

// One vec4 per tile and per group. The first descriptor holds the eye.
// Rounding out each group's last mask word adds at most one word per group.
export const textureFeedbackMaskWords = plan.maximumTiles / plan.maskBits + plan.maximumGroups;
const vectorBytes = plan.vectorWords * Uint32Array.BYTES_PER_ELEMENT;
const boundsBytes = plan.maximumTiles * vectorBytes;
const descriptorBytes = (1 + plan.maximumGroups) * vectorBytes;
const maskBytes = textureFeedbackMaskWords * Uint32Array.BYTES_PER_ELEMENT;

export function createTextureFeedbackPipeline(device: GPUDevice) {
  // Use only core integer operations. A lane owns a whole mask word, so
  // different lanes never need atomics or an output clear.
  const module = device.createShaderModule({
    label: "Packed texture priority",
    code: `
@group(0) @binding(0) var<storage, read> groups: array<vec4u>;
@group(0) @binding(1) var<storage, read> bounds: array<vec4u>;
@group(0) @binding(2) var<storage, read_write> masks: array<u32>;

fn low(packed: vec3u) -> vec3i {
  return vec3i(packed & vec3u(${(1 << plan.coordinateBits) - 1}u));
}
fn high(packed: vec3u) -> vec3i {
  return vec3i(packed >> vec3u(${plan.coordinateBits}u));
}

@compute @workgroup_size(${plan.workgroupSize})
fn priority(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  let eye = groups[0].xyz;
  let row = groups[group.x + 1u];
  let radius = row.w;
  for (var word = lane; word * ${plan.maskBits}u < row.y; word += ${plan.workgroupSize}u) {
    let first = word * ${plan.maskBits}u;
    let count = min(${plan.maskBits}u, row.y - first);
    var mask = 0u;
    for (var i = 0u; i < count; i++) {
      let tile = bounds[row.x + first + i].xyz;
      let delta = vec3u(max(vec3i(0), max(low(tile) - high(eye), low(eye) - high(tile))));
      // Three squares fit u32 once each axis is within the signed 16-bit radius.
      if (all(delta <= vec3u(radius)) && dot(delta, delta) <= radius * radius) {
        mask |= 1u << i;
      }
    }
    masks[row.z + word] = mask;
  }
}`,
  });
  return device.createComputePipelineAsync({
    label: "Packed texture priority",
    layout: "auto",
    compute: { module, entryPoint: "priority" },
  });
}

export async function prepareTextureFeedback(device: GPUDevice, active: () => boolean) {
  const limits = device.limits;
  const largest = Math.max(boundsBytes, descriptorBytes, maskBytes);
  if (
    !limits ||
    !(
      limits.maxStorageBuffersPerShaderStage >= 3 &&
      limits.maxBindingsPerBindGroup >= 3 &&
      limits.maxBufferSize >= largest &&
      limits.maxStorageBufferBindingSize >= largest &&
      limits.maxComputeWorkgroupsPerDimension >= plan.maximumGroups &&
      limits.maxComputeWorkgroupSizeX >= plan.workgroupSize &&
      limits.maxComputeInvocationsPerWorkgroup >= plan.workgroupSize
    )
  )
    return;
  const pipeline = await createTextureFeedbackPipeline(device);
  if (!active()) return;
  const buffers: GPUBuffer[] = [];
  const buffer = (label: string, size: number, usage: GPUBufferUsageFlags) => {
    const result = device.createBuffer({ label, size, usage });
    buffers.push(result);
    return result;
  };
  const dispose = () => {
    for (const resource of buffers) resource.destroy();
  };
  const allocate = () => {
    const inputs = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
    const descriptors = buffer("Texture groups", descriptorBytes, inputs);
    const bounds = buffer("Texture bounds", boundsBytes, inputs);
    const masks = buffer(
      "Texture masks",
      maskBytes,
      GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    );
    const readback = buffer(
      "Texture feedback",
      maskBytes,
      GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    );
    const bindings = device.createBindGroup({
      label: "Packed texture priority",
      layout: pipeline.getBindGroupLayout(0),
      entries: [descriptors, bounds, masks].map((buffer, binding) => ({
        binding,
        resource: { buffer },
      })),
    });
    return { pipeline, descriptors, bounds, masks, readback, bindings, dispose };
  };
  // Only scope our synchronous allocations. Other frame work may be using
  // the same device while the promises resolve.
  device.pushErrorScope("out-of-memory");
  device.pushErrorScope("validation");
  let resources;
  try {
    resources = allocate();
  } finally {
    const errors = await Promise.allSettled([device.popErrorScope(), device.popErrorScope()]);
    if (!resources || errors.some((error) => error.status === "rejected" || error.value)) {
      dispose();
      resources = undefined;
    }
  }
  return resources;
}

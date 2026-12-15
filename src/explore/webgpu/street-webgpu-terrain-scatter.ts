import { rendererReview } from "../inspection/street-renderer-review";
import { streetWebgpuTerrainScatter as layout } from "./street-webgpu-constants";

export function terrainIndexStorageUsage() {
  return rendererReview.terrainIndexScatter && rendererReview.layeredTerrainTable
    ? GPUBufferUsage.STORAGE
    : 0;
}

export const terrainScatterSlotBytes =
  layout.rangesPerDispatch * layout.wordsPerRange * Uint32Array.BYTES_PER_ELEMENT;

const shader = `
struct Range {
  first: u32, count: u32, destination: u32, base: u32,
}
@group(0) @binding(0) var<uniform> ranges: array<Range, ${layout.rangesPerDispatch}>;
@group(0) @binding(1) var<storage, read> source: array<u32>;
@group(0) @binding(2) var<storage, read_write> indices: array<u32>;

@compute @workgroup_size(${layout.workgroup})
fn scatter(@builtin(global_invocation_id) id: vec3u) {
  let range = ranges[id.y];
  let packed16 = ${layout.packed16Bit}u;
  if (id.x >= (range.count & ~packed16)) { return; }
  let at = range.first + id.x;
  var index: u32;
  if ((range.count & packed16) != 0u) {
    index = (source[at >> 1u] >> ((at & 1u) * 16u)) & 65535u;
  } else {
    index = source[at];
  }
  // The host has already proved that the rebased index fits its vertex block.
  indices[range.destination + id.x] = index + range.base;
}`;

export async function createTerrainScatterPipeline(device: GPUDevice) {
  const { limits } = device;
  if (
    limits.maxStorageBuffersPerShaderStage < 2 ||
    limits.maxDynamicUniformBuffersPerPipelineLayout < 1 ||
    limits.maxUniformBufferBindingSize < terrainScatterSlotBytes ||
    limits.maxComputeWorkgroupSizeX < layout.workgroup ||
    limits.maxComputeInvocationsPerWorkgroup < layout.workgroup ||
    limits.maxComputeWorkgroupsPerDimension < layout.rangesPerDispatch
  )
    return;
  const label = "Scatter terrain table indices";
  const visibility = GPUShaderStage.COMPUTE;
  const bindings = device.createBindGroupLayout({
    label,
    entries: [
      {
        binding: 0,
        visibility,
        buffer: {
          type: "uniform",
          hasDynamicOffset: true,
          minBindingSize: terrainScatterSlotBytes,
        },
      },
      { binding: 1, visibility, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility, buffer: { type: "storage" } },
    ],
  });
  return device.createComputePipelineAsync({
    label,
    layout: device.createPipelineLayout({ bindGroupLayouts: [bindings] }),
    compute: {
      module: device.createShaderModule({ label, code: shader }),
      entryPoint: "scatter",
    },
  });
}

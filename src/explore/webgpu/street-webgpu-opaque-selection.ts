import {
  streetWebgpuOcclusion as depth,
  streetWebgpuOpaqueSelection as layout,
} from "./street-webgpu-constants";

const shader = /* wgsl */ `
struct Frame {
  matrix: mat4x4f,
  lighting: array<vec4f, ${layout.viewportWord / 4 - 4}>,
  size: vec2f,
}
struct Bounds {
  low: vec3f,
  first: u32,
  high: vec3f,
  count: u32,
}
struct DrawIndexed {
  count: u32,
  instances: u32,
  first: u32,
  base: i32,
  start: u32,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage,read> bounds: array<Bounds>;
@group(0) @binding(2) var<storage,read> runs: array<vec2u>;
@group(0) @binding(3) var<storage,read> depths: array<f32>;
@group(0) @binding(4) var<storage,read_write> draws: array<DrawIndexed>;

const tolerance = ${layout.tolerance};
const tileSize = ${depth.tilePixels}u;

// These samples come from earlier draws in the same camera pass. The
// reduction stores max(1 - reversedDepth), including every uncovered pixel.
fn visible(box: Bounds) -> bool {
  let matrix = frame.matrix;
  let center = (box.low + box.high) * 0.5;
  let radius = (box.high - box.low) * 0.5;
  let clip = matrix * vec4f(center, 1.);
  let reach = abs(matrix[0]) * radius.x + abs(matrix[1]) * radius.y + abs(matrix[2]) * radius.z;
  let scale = abs(matrix[0]) * abs(center.x) + abs(matrix[1]) * abs(center.y) +
              abs(matrix[2]) * abs(center.z) + abs(matrix[3]);
  let extent = reach + tolerance * (scale + reach + 1.);
  let lo = clip - extent;
  let hi = clip + extent;
  if (hi.w < 0. || any(lo.xy > hi.ww) || any(hi.xy < -hi.ww)) { return false; }
  if (lo.w <= 0. || hi.z >= lo.w) { return true; }

  // Divide intervals, preserving the sign at either side of the screen.
  let a = min(lo.xy / lo.w, lo.xy / hi.w);
  let b = max(hi.xy / lo.w, hi.xy / hi.w);
  let start = vec2f(a.x,-b.y) * .5 + .5;
  let end = vec2f(b.x,-a.y) * .5 + .5;
  let last = frame.size - 1.;
  let low = vec2u(clamp(start * frame.size - ${layout.screenPadding}.0, vec2f(0), last)) / tileSize;
  let high = vec2u(clamp(end * frame.size + ${layout.screenPadding}.0, vec2f(0), last)) / tileSize;
  let size = high - low + 1u;
  if (size.x * size.y > ${layout.maximumTilesPerDraw}u) { return true; }
  let nearest = 1. - hi.z / lo.w - ${depth.depthMargin};
  let columns = (u32(frame.size.x) + tileSize - 1u) / tileSize;
  for (var y = low.y; y <= high.y; y++) {
    for (var x = low.x; x <= high.x; x++) {
      if (depths[y * columns + x] >= nearest) { return true; }
    }
  }
  return false;
}

@compute @workgroup_size(${layout.lanes})
fn selectRuns(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let run = runs[id.x];
  for (var i = lane; i < run.y; i += ${layout.lanes}u) {
    let slot = run.x + i;
    let box = bounds[slot];
    draws[slot] = DrawIndexed(box.count, select(0u, 1u, visible(box)), box.first, 0, 0);
  }
}
`;

export function createOpaqueSelectionPipeline(device: GPUDevice) {
  const label = "Select opaque spans against current depth";
  return device.createComputePipelineAsync({
    label,
    layout: "auto",
    compute: {
      module: device.createShaderModule({ label, code: shader }),
      entryPoint: "selectRuns",
    },
  });
}

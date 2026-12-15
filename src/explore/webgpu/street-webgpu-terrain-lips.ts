import {
  streetTerrainLipShadow as settings,
  streetTerrainLipSelection as layout,
} from "../lighting/street-shadow-constants";

const shader = `
struct Pair {
  topIndices: vec4u,
  top: array<vec2f,3>,
  wall: array<vec2f,3>,
}
struct Cell {
  eye: vec4f,
  source: u32, count: u32, destination: u32, witness: u32,
}
struct Command {
  indices: u32, instances: u32, firstIndex: u32, baseVertex: i32, firstInstance: u32,
}
@group(0) @binding(0) var<storage, read> cells: array<Cell>;
@group(0) @binding(1) var<storage, read> pairs: array<Pair>;
@group(0) @binding(2) var<storage, read_write> indices: array<u32>;
@group(0) @binding(3) var<storage, read_write> commands: array<Command>;

const radiusSquared = ${settings.radiusMeters ** 2}.0;
fn inRadius(point: vec2f, eye: vec4f) -> bool {
  let delta = point - eye.xy;
  let square = delta * delta;
  let sum = square.x + square.y;
  let margin = (1.0 + radiusSquared + dot(abs(delta), abs(eye.xy))) * ${layout.relativeTolerance};
  if (abs(sum - radiusSquared) > margin) { return sum <= radiusSquared; }
  // Distinguish both sides of the inclusive radius even at a large rebased
  // coordinate. Retain the low parts of the eye, subtraction and products.
  let part = delta - point;
  let tail = (point - (delta - part)) + (-eye.xy - part) - eye.zw;
  let hi = bitcast<vec2f>(bitcast<vec2u>(delta) & vec2u(${layout.highBits}u));
  let lo = delta - hi;
  let error = (hi * hi - square) + 2.0 * hi * lo + lo * lo + tail * (2.0 * delta + tail);
  let low = (max(square.x, square.y) - sum) + min(square.x, square.y);
  return sum - radiusSquared + (low + error.x + error.y) <= 0.0;
}

fn nearby(points: array<vec2f,3>, eye: vec4f) -> bool {
  return inRadius(points[0], eye) || inRadius(points[1], eye) || inRadius(points[2], eye);
}

const lanes = ${layout.lanes}u;
var<workgroup> selected: array<u32,lanes>;
var<workgroup> emitted: u32;
var<workgroup> prior: u32;

@compute @workgroup_size(${layout.lanes})
fn compact(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let cell = cells[id.x];
  for (var base = 0u; base < cell.count; base += lanes) {
    let index = base + lane;
    var top: vec4u;
    var key = 0u;
    if (index < cell.count) {
      let pair = pairs[cell.source + index];
      top = pair.topIndices;
      if (top.x == cell.witness ||
          (top.x > cell.witness && nearby(pair.top, cell.eye) && nearby(pair.wall, cell.eye))) {
        key = top.x + 1u;
      }
    }
    selected[lane] = key;
    workgroupBarrier();
    if (lane == 0u) {
      // Pairs are ordered by top triangle. Several walls can share one top,
      // including across the boundary between successive workgroup scans.
      for (var i = 0u; i < min(lanes, cell.count - base); i++) {
        let first = selected[i];
        selected[i] = 0u;
        if (first != 0u && first != prior) {
          prior = first;
          emitted++;
          selected[i] = emitted;
        }
      }
    }
    workgroupBarrier();
    let slot = selected[lane];
    if (slot > 0u) {
      let offset = cell.destination + (slot - 1u) * 3u;
      indices[offset] = top.y;
      indices[offset + 1u] = top.z;
      indices[offset + 2u] = top.w;
    }
  }
  if (lane == 0u) {
    commands[id.x] = Command(emitted * 3u, 1u, cell.destination, 0, 0u);
  }
}
`;

export function createTerrainLipPipeline(device: GPUDevice) {
  const label = "Explore terrain lip selection";
  return device.createComputePipelineAsync({
    label,
    layout: "auto",
    compute: { module: device.createShaderModule({ label, code: shader }), entryPoint: "compact" },
  });
}

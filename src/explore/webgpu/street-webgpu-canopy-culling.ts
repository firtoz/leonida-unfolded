import { streetWebgpuCanopyCulling as layout } from "./street-webgpu-constants";

// The first instance selects this batch's portion of the shared remap vertex
// buffer. The index at that location selects an original pose in vertexCanopyRemap.
const shader = `
struct Tile {
  low: vec3f,
  first: u32,
  high: vec3f,
  count: u32,
}
struct Batch {
  tileStart: u32,
  tiles: u32,
  destination: u32,
  firstIndex: u32,
  indexCount: u32,
  horizon: f32,
  radius: f32,
  command: u32,
  planes: u32,
  mask: u32,
}
struct Inputs {
  batches: array<Batch, ${layout.maxBatches}>,
  excluded: array<u32>,
}
struct DrawIndexed {
  indexCount: u32,
  instanceCount: u32,
  firstIndex: u32,
  baseVertex: i32,
  firstInstance: u32,
}
struct View {
  planes: array<vec4f, ${layout.planes}>,
  eye: vec2f,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> tiles: array<Tile>;
@group(0) @binding(2) var<storage, read> inputs: Inputs;
@group(0) @binding(3) var<storage, read_write> visible: array<u32>;
@group(0) @binding(4) var<storage, read_write> draws: array<DrawIndexed>;

// Bounds and planes were computed in double precision. Round borderline
// cases towards drawing the tile so it cannot disappear at a plane edge.
const tolerance = ${layout.relativeTolerance};
fn inView(tile: Tile, batch: Batch) -> bool {
  let distance = max(tile.low.xy - view.eye, view.eye - tile.high.xy);
  let scale = max(max(abs(tile.low.xy), abs(tile.high.xy)), abs(view.eye));
  let delta = max(distance - scale * tolerance, vec2f(0));
  if (any(delta > vec2f(batch.horizon)) || dot(delta, delta) > batch.radius * batch.radius) {
    return false;
  }
  for (var i = 0u; i < batch.planes; i++) {
    let plane = view.planes[i];
    let point = select(tile.high, tile.low, plane.xyz < vec3f(0));
    let error = dot(abs(plane.xyz), abs(point)) + abs(plane.w);
    if (dot(plane.xyz, point) < plane.w - tolerance * error) { return false; }
  }
  return true;
}

fn excluded(batch: Batch, pose: u32) -> bool {
  const bits = ${layout.bitsPerWord}u;
  let word = inputs.excluded[batch.mask - 1u + pose / bits];
  return (word & (1u << (pose % bits))) != 0u;
}

const lanes = ${layout.lanes}u;
var<workgroup> offsets: array<u32, lanes>;
var<workgroup> emitted: u32;

@compute @workgroup_size(${layout.lanes})
fn compact(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let batch = inputs.batches[id.x];
  // A workgroup owns one draw. Scan its tile counts in source order so
  // overlapping cutouts have the same depth ties as the original ranges.
  for (var base = 0u; base < batch.tiles; base += lanes) {
    let index = base + lane;
    var tile: Tile;
    var count = 0u;
    if (index < batch.tiles) {
      tile = tiles[batch.tileStart + index];
      if (inView(tile, batch)) {
        count = tile.count;
        if (batch.mask != 0u) {
          for (var i = 0u; i < tile.count; i++) {
            if (excluded(batch, tile.first + i)) { count--; }
          }
        }
      }
    }
    offsets[lane] = count;
    workgroupBarrier();
    if (lane == 0u) {
      var next = emitted;
      for (var i = 0u; i < min(lanes, batch.tiles - base); i++) {
        let length = offsets[i];
        offsets[i] = next;
        next += length;
      }
      emitted = next;
    }
    workgroupBarrier();
    let start = batch.destination + offsets[lane];
    if (batch.mask == 0u) {
      for (var i = 0u; i < count; i++) { visible[start + i] = tile.first + i; }
    } else if (count > 0u) {
      var next = start;
      for (var i = 0u; i < tile.count; i++) {
        let pose = tile.first + i;
        if (!excluded(batch, pose)) {
          visible[next] = pose;
          next++;
        }
      }
    }
    workgroupBarrier();
  }
  if (lane == 0u) {
    draws[batch.command] = DrawIndexed(batch.indexCount, emitted, batch.firstIndex, 0, batch.destination);
  }
}`;

export function createCanopyCullingPipeline(device: GPUDevice) {
  const label = "Cull distant canopy tiles";
  return device.createComputePipelineAsync({
    label,
    layout: "auto",
    compute: { module: device.createShaderModule({ label, code: shader }), entryPoint: "compact" },
  });
}

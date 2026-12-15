import { streetWaterReflection } from "../water/street-water-constants";

const { workgroup, tolerance } = streetWaterReflection.selection;
const shader = `
struct View {
  camera: mat4x4f,
  plane: vec4f,
}
struct Tile {
  low: vec3f, first: u32,
  high: vec3f, count: u32,
}
struct Command {
  count: u32, instances: u32, first: u32, base: i32, start: u32,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> tiles: array<Tile>;
@group(0) @binding(2) var<storage, read_write> commands: array<Command>;

fn reflected(box:Tile)->bool {
  // Inverted bounds mark unsupported or dynamic geometry.
  if (box.low.x > box.high.x) { return true; }
  let water = view.plane.x;
  let epsilon = ${tolerance};
  if (box.high.z < water - epsilon * (1.0 + abs(water))) { return false; }
  let m = view.camera;
  let midpoint = (box.low + box.high) * 0.5;
  let center = vec3f(midpoint.xy,2.0*water - midpoint.z);
  let radius = (box.high - box.low) * 0.5;
  let clip = m * vec4f(center,1.);
  let reach = abs(m[0])*radius.x + abs(m[1])*radius.y + abs(m[2])*radius.z;
  // Include the terms of the reflection itself. A near-zero reflected
  // height may be the difference of two large values.
  let scale = abs(m[0])*abs(center.x) + abs(m[1])*abs(center.y)
            + abs(m[2])*(2.0*abs(water)+abs(midpoint.z)) + abs(m[3]);
  let extent = reach + epsilon*(scale+reach+1.);
  let lo = clip - extent;
  let hi = clip + extent;
  // WebGPU clip depth is [0,w]. Never divide intervals crossing the eye.
  return !(hi.w < 0. || any(lo.xy > hi.ww) || any(hi.xy < -hi.ww)
           || hi.z < 0. || lo.z > hi.w);
}

@compute @workgroup_size(${workgroup})
fn selectReflections(@builtin(global_invocation_id) id:vec3u) {
  if (id.x >= u32(view.plane.y)) { return; }
  let tile=tiles[id.x];
  commands[id.x]=Command(tile.count,select(0u,1u,reflected(tile)),tile.first,0,0u);
}`;

export function createWaterSelectionPipeline(device: GPUDevice) {
  const label = "Select mirrored water tiles";
  return device.createComputePipelineAsync({
    label,
    layout: "auto",
    compute: {
      module: device.createShaderModule({ label, code: shader }),
      entryPoint: "selectReflections",
    },
  });
}

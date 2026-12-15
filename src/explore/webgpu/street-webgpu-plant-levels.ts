import { plantLevelSelection as layout } from "../foliage/street-plant-level-constants";

const shader = `
struct Batch {
  eye: vec3f, levels: u32,
  eyeTail: vec3f, source: u32,
  cuts: vec3f, firstRange: u32,
  cutTails: vec3f, ranges: u32,
  instances: u32, destination: u32, firstDraw: u32, draws: u32,
}
struct Draw { first: u32, count: u32, level: u32 }
struct Command {
  indices: u32, instances: u32, first: u32, baseVertex: i32, firstInstance: u32,
}
// Preserve packed placement controls and per-instance fade onset bit for bit.
struct Pose { data: array<vec4u, 4> }
@group(0) @binding(0) var<storage, read> batches: array<Batch>;
@group(0) @binding(1) var<storage, read> ranges: array<vec2u>;
@group(0) @binding(2) var<storage, read> draws: array<Draw>;
@group(0) @binding(3) var<storage, read> original: array<Pose>;
@group(0) @binding(4) var<storage, read_write> visible: array<Pose>;
@group(0) @binding(5) var<storage, read_write> commands: array<Command>;

fn sumTail(a: f32, b: f32, sum: f32) -> f32 {
  let part = sum - a;
  return (a - (sum - part)) + (b - part);
}

// Camera and cut distances originate in double precision. Resolve points
// close to a tier transition using the low parts of both inputs. Splitting
// the product also retains the fine side of an exact radial boundary.
fn beyond(p: vec3f, delta: vec3f, squared: f32, b: Batch, i: u32) -> bool {
  let cut = b.cuts[i];
  let margin = (1.0 + cut + dot(abs(delta), abs(b.eye))) * ${layout.relativeTolerance};
  if (abs(squared - cut) > margin) { return squared > cut; }
  let part = delta - p;
  let tail = ((p - (delta - part)) + (-b.eye - part)) - b.eyeTail;
  let hi = bitcast<vec3f>(bitcast<vec3u>(delta) & vec3u(${layout.highBits}u));
  let lo = delta - hi;
  let square = delta * delta;
  let error = ((hi * hi - square) + 2.0 * hi * lo) + lo * lo + tail * (2.0 * delta + tail);
  let x = square.x - cut;
  let xy = x + square.y;
  let xyz = xy + square.z;
  let lost = sumTail(square.x, -cut, x) + sumTail(x, square.y, xy)
    + sumTail(xy, square.z, xyz);
  return xyz + (lost + error.x + error.y + error.z) > b.cutTails[i];
}

const lanes = ${layout.lanes}u;
const levels = ${layout.levels}u;
var<workgroup> slots: array<vec2u, ${layout.maxGroup}>;
var<workgroup> starts: array<u32, levels>;
@compute @workgroup_size(${layout.lanes})
fn compact(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let b = batches[id.x];
  var base = 0u;
  for (var r = 0u; r < b.ranges; r++) {
    let span = ranges[b.firstRange + r];
    for (var i = lane; i < span.y; i += lanes) {
      let source = b.source + span.x + i;
      let p = bitcast<vec3f>(original[source].data[0].xyz);
      let delta = p - b.eye;
      let squared = dot(delta, delta);
      var level = 0u;
      while (level + 1u < b.levels && beyond(p, delta, squared, b, level)) { level++; }
      slots[base + i] = vec2u(source, level);
    }
    base += span.y;
  }
  workgroupBarrier();
  if (lane == 0u) {
    var counts: array<u32, levels>;
    for (var i = 0u; i < b.instances; i++) {
      let level = slots[i].y;
      slots[i].y = counts[level] * levels + level;
      counts[level]++;
    }
    var first = b.destination;
    for (var i = 0u; i < b.levels; i++) {
      starts[i] = first;
      first += counts[i];
    }
    for (var i = b.firstDraw; i < b.firstDraw + b.draws; i++) {
      let draw = draws[i];
      commands[i] = Command(draw.count, counts[draw.level], draw.first, 0, starts[draw.level]);
    }
  }
  workgroupBarrier();
  for (var i = lane; i < b.instances; i += lanes) {
    let slot = slots[i];
    visible[starts[slot.y % levels] + slot.y / levels] = original[slot.x];
  }
}
`;

export function createPlantLevelPipeline(device: GPUDevice) {
  const label = "Explore plant levels";
  const module = device.createShaderModule({ label, code: shader });
  return device.createComputePipelineAsync({
    label,
    layout: "auto",
    compute: { module, entryPoint: "compact" },
  });
}

import { streetShadowSelection as layout } from "../lighting/street-shadow-constants";

export const shadowSelectionShader = `
struct View {
  axis: array<vec4f, 3>,
  draws: u32,
}
struct Tile {
  low: vec3f, first: u32,
  high: vec3f, count: u32,
}
struct Draw {
  first: u32, count: u32, bounds: u32, instances: u32,
  tiles: u32, stride: u32, outputStart: u32, spans: u32,
}
struct Command {
  indices: u32, instances: u32, firstIndex: u32, baseVertex: i32, firstInstance: u32,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> tiles: array<Tile>;
@group(0) @binding(2) var<storage, read> draws: array<Draw>;
@group(0) @binding(3) var<storage, read_write> commands: array<Command>;
@group(0) @binding(4) var<storage, read_write> visible: array<u32>;
@group(1) @binding(0) var<storage, read> poses: array<u32>;
@group(1) @binding(1) var<uniform> row: u32;

// The same three slab tests as streetShadowIntersectsBounds, widened by
// the projected coordinate scale to retain uncertain f32 boundary cases.
fn intersects(box: Tile) -> bool {
  let center = (box.low + box.high) * 0.5;
  let extent = (box.high - box.low) * 0.5;
  let magnitude = max(abs(box.low), abs(box.high));
  for (var i = 0u; i < 3u; i++) {
    let axis = view.axis[i];
    let reach = dot(abs(axis.xyz), extent);
    let margin = (1.0 + abs(axis.w) + dot(abs(axis.xyz), magnitude)) * ${layout.projectionEpsilon};
    if (abs(dot(axis.xyz, center) + axis.w) > 1.0 + reach + margin) { return false; }
  }
  return true;
}

@compute @workgroup_size(${layout.lanes})
fn selectCasters(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x;
  if (index >= view.draws) { return; }
  let draw = draws[index];
  let count = select(0u, draw.instances, draw.tiles == 0u && intersects(tiles[draw.bounds]));
  commands[index] = Command(draw.count, count, draw.first, 0, 0u);
}

const lanes = ${layout.lanes}u;
var<workgroup> offsets: array<u32, lanes>;
var<workgroup> emitted: u32;

@compute @workgroup_size(${layout.lanes})
fn compactTiles(@builtin(local_invocation_index) lane: u32) {
  let draw = draws[row];
  let inside = intersects(tiles[draw.bounds]);
  // All spans of one mesh share the same source-ordered poses. Copy the
  // words verbatim, including packed controls, and retain the vertex shader's
  // exact per-instance fade and wind tests.
  for (var base = 0u; base < draw.tiles; base += lanes) {
    let index = base + lane;
    var tile: Tile;
    var count = 0u;
    if (inside && index < draw.tiles) {
      tile = tiles[draw.bounds + 1u + index];
      if (intersects(tile)) { count = tile.count; }
    }
    offsets[lane] = count;
    workgroupBarrier();
    if (lane == 0u) {
      var end = emitted;
      for (var i = 0u; i < min(lanes, draw.tiles - base); i++) {
        let size = offsets[i];
        offsets[i] = end;
        end += size;
      }
      emitted = end;
    }
    workgroupBarrier();
    let out = draw.outputStart + offsets[lane] * draw.stride;
    let start = tile.first * draw.stride;
    for (var i = 0u; i < count * draw.stride; i++) { visible[out + i] = poses[start + i]; }
    workgroupBarrier();
  }
  if (lane == 0u) {
    for (var i = 0u; i < draw.spans; i++) { commands[row + i].instances = emitted; }
  }
}
`;

export async function shadowSelectionPipelines(device: GPUDevice) {
  const label = "Explore shadow selection";
  const visibility = GPUShaderStage.COMPUTE;
  const module = device.createShaderModule({ label, code: shadowSelectionShader });
  const common = device.createBindGroupLayout({
    entries: (
      ["uniform", "read-only-storage", "read-only-storage", "storage", "storage"] as const
    ).map((type, binding) => ({ binding, visibility, buffer: { type } })),
  });
  const source = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility, buffer: { type: "read-only-storage" } },
      { binding: 1, visibility, buffer: { type: "uniform", hasDynamicOffset: true } },
    ],
  });
  const create = (entryPoint: string, bindGroupLayouts: GPUBindGroupLayout[]) =>
    device.createComputePipelineAsync({
      label: label + " " + entryPoint,
      layout: device.createPipelineLayout({ bindGroupLayouts }),
      compute: { module, entryPoint },
    });
  const [select, compact] = await Promise.all([
    create("selectCasters", [common]),
    create("compactTiles", [common, source]),
  ]);
  return { common, source, select, compact };
}

export type ShadowSelectionPipelines = Awaited<ReturnType<typeof shadowSelectionPipelines>>;

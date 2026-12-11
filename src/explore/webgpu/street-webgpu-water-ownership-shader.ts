import { streetInlandWater, streetWaterOwnership as layout } from "../water/street-water-constants";

export const streetWebgpuWaterOwnershipShader = `
@group(${streetInlandWater.coverageBinding.group}) @binding(${layout.binding})
var<storage, read> waterOwnership: array<u32>;
override previewOwnershipEnabled: bool = false;

fn ownershipPoint(at: u32) -> vec2f {
  return vec2f(bitcast<f32>(waterOwnership[at]),bitcast<f32>(waterOwnership[at+1u]));
}

fn ownershipEdge(a: vec2f,b: vec2f,p: vec2f) -> f32 {
  let edge = b-a;
  let point = p-a;
  return edge.x*point.y-edge.y*point.x;
}

fn authoredWaterAt(point: vec2f) -> bool {
  if (!previewOwnershipEnabled) { return false; }
  let local = point - ownershipPoint(0u);
  let size = vec2u(waterOwnership[2],waterOwnership[3]);
  let bin = vec2u(clamp(floor(local/${layout.cellMeters}.0),vec2f(0.0),vec2f(size-1u)));
  let offset = ${layout.headerWords}u + bin.y*size.x+bin.x;
  let start = waterOwnership[offset];
  let end = waterOwnership[offset+1u];
  let triangles = waterOwnership[4];
  for (var i = start; i < end; i++) {
    let at = triangles + ${layout.triangleWords}u*waterOwnership[i];
    let a = ownershipPoint(at);
    let b = ownershipPoint(at+2u);
    let c = ownershipPoint(at+4u);
    let edges = vec3f(ownershipEdge(a,b,local),ownershipEdge(b,c,local),ownershipEdge(c,a,local));
    if (all(edges >= vec3f(0.0)) || all(edges <= vec3f(0.0))) { return true; }
  }
  return false;
}
`;

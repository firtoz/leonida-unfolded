import {
  streetDirectionalAmbient as ao,
  streetReflectionCones as cone,
} from "../lighting/street-shadow-constants";

// For a stationary view keep the visible depth, not a downsized normal
// estimate. The next opaque pass can then use the material's resolved normal.
export const reflectionDepthShader = `
@group(0) @binding(0) var<uniform> control: DirectionalAmbientControl;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var<storage, read_write> history: array<f32>;

@compute @workgroup_size(${ao.workgroupSide},${ao.workgroupSide})
fn gather(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= control.size)) { return; }
  let z = textureLoad(depth,vec2i(id.xy),0);
  history[id.y*control.size.x + id.x] = directionalAmbientDepth(z,control);
}
`;

export const groundReflectionConeShader = `
// In reflection mode the same binding holds two full-resolution f32
// depths per pair of words instead of a reduced cone and its centre depth.
fn coneDepth(index: u32) -> f32 {
  return bitcast<vec2f>(directionalAmbientField[index >> 1u])[index & 1u];
}
const conePi = 3.141592653589793;

// Stable two-byte jitter while the pose is held. Keep the radial and angular
// samples independent and use identical radii on the two perpendicular slices.
fn conePattern(pixel: vec2u) -> vec2f {
  var seed = (pixel.x & 127u) | ((pixel.y & 127u) << 7u);
  seed = seed * 747796405u + 2891336453u;
  let word = ((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u;
  let bits = (word >> 22u) ^ word;
  return (vec2f(vec2u(bits, bits >> 8u) & vec2u(255u)) + .5) / 256.;
}
fn coneInverseLength(squared: f32) -> f32 {
  return bitcast<f32>(0x5f3759dfu - (bitcast<u32>(squared) >> 1u));
}
// Cubic approximation used for both the horizon and the lobe overlap.
// The alignment in the lobe test can exceed the unit interval.
fn coneArc(x: f32) -> f32 {
  return .5 * conePi - x * (.872664 + .698131 * x*x);
}
fn coneTilt(c: f32) -> f32 {
  let p = ((-.0187293*c+.074261)*c-.2121144)*c+1.5707288;
  return sqrt(1.-c)*p;
}

struct ConeView {
  center: vec2i,
  position: vec3f,
  eye: vec3f,
  normal: vec3f,
  radius: vec2f,
  depthScale: f32,
}
fn conePoint(pixel: vec2i, z: f32) -> vec3f {
  let uv = (vec2f(pixel)+.5) / directionalAmbient.viewport;
  return vec3f((2.*uv-1.) * z / directionalAmbient.projection, z);
}

fn coneSample(view: ConeView, offset: vec2i, openCosine: f32) -> f32 {
  let p = view.center + offset;
  let size = directionalAmbient.size;
  if (any(p < vec2i(0)) || any(vec2u(p) >= size)) { return openCosine; }
  let z = coneDepth(u32(p.y)*size.x + u32(p.x));
  let delta = conePoint(p,z) - view.position;
  let cosine = dot(view.eye,delta) * coneInverseLength(dot(delta,delta));
  let dz = delta.z * view.depthScale;
  return mix(cosine,openCosine,saturate(dz*dz));
}

fn coneHorizon(view: ConeView, axis: vec2f, openCosine: f32) -> f32 {
  let a = coneSample(view,vec2i(round(axis*view.radius.x)),openCosine);
  let b = coneSample(view,vec2i(round(axis*view.radius.y)),openCosine);
  return coneArc(max(-1.,max(a,b)));
}

// Integrate the unblocked arc in one slice. xyz is the first moment in a
// view-aligned frame and w is the projected solid-angle contribution.
fn coneSlice(view: ConeView, axis: vec2f) -> vec4f {
  let plane = cross(vec3f(axis,0.),view.eye);
  let normal = view.normal - plane*(dot(plane,view.normal)*coneInverseLength(dot(plane,plane)));
  let weight = length(normal);
  let facing = saturate(dot(normal,view.eye)/max(weight,1e-7));
  let tangent = vec3f(axis,0.) - dot(axis,view.eye.xy)*view.eye;
  let tilt = sign(dot(normal,tangent))*coneTilt(facing);
  let left = tilt-.5*conePi;
  let right = tilt+.5*conePi;
  let low = max(left,-coneHorizon(view,-axis,cos(left)));
  let high = min(right,coneHorizon(view,axis,cos(right)));
  let h = vec2f(low,high);
  let span = sin(tilt);
  let area = 2.*facing - dot(cos(2.*h-tilt),vec2f(1.)) + 2.*(low+high)*span;
  let u = (16.*span - dot(sin(3.*h-tilt) + 3.*sin(h+tilt) - 6.*sin(h-tilt),vec2f(1.))) / 12.;
  let z = (dot(cos(3.*h-tilt) + 3.*cos(h+tilt),vec2f(1.))-8.*facing) / 12.;
  return vec4f(axis*u,z,area) * mix(${cone.projectionFloor},1.,weight);
}

fn visibleCone(view: ConeView, direction: vec2f) -> vec4f {
  let m = coneSlice(view,direction) + coneSlice(view,vec2f(-direction.y,direction.x));
  let eye = view.eye;
  // Rotate the combined moment back to camera space, including at the pole.
  let d = dot(m.xy,eye.xy);
  let bent = vec3f(m.xy - eye.xy*(d/(1.-eye.z)+m.z), d-eye.z*m.z);
  return vec4f(safeNormalize(bent),clamp(m.w*.125,${cone.minimumLength},1.));
}

// Only the indirect reflection receives this factor. Sun, contact shadows
// and diffuse irradiance are separate. Use a neutral slope and unit band.
fn reflectionVisibility(open: vec4f, n: vec3f, reflected: vec3f, roughness: f32) -> f32 {
  if (open.w >= 1.) { return 1.; }
  let axis = safeNormalize(mix(open.xyz,n,open.w));
  let alignment = dot(axis,reflected) / open.w;
  let width = max(roughness,${cone.minimumRoughness});
  let gap = abs(width-open.w);
  let angle = coneArc(alignment)-conePi*gap;
  return saturate(1.-angle/(conePi*(width+open.w-gap)));
}

fn groundReflectionVisibility(pixel: vec4f, depthFootprint: f32, n: vec3f, roughness: f32) -> f32 {
  let control = directionalAmbient;
  if (control.source != ${ao.source.reflections}u) { return 1.; }
  let center = vec2u(pixel.xy);
  if (any(center >= control.size)) { return 1.; }
  let depth = coneDepth(center.y*control.size.x+center.x);
  let receiver = directionalAmbientDepth(pixel.z,control);
  // Adjacent temporal samples can differ by almost one pixel. Bound the
  // resulting change in linear depth using the triangle's depth gradient.
  let slope = depthFootprint * receiver * depth / control.nearPlane;
  let tolerance = ${cone.receiverToleranceMeters} + min(slope,${cone.maximumSlopeMeters});
  if (depth >= ${ao.fadeEndMeters}. || abs(depth-receiver) > tolerance) {
    return 1.;
  }
  let camera = transpose(frame.camera);
  // The clip-space X and Y rows include subpixel shifts along forward.
  let forward = safeNormalize(camera[3].xyz);
  let right = safeNormalize(camera[0].xyz - dot(camera[0].xyz,forward)*forward);
  let basis = mat3x3f(right,cross(forward,right),forward);
  let normal = n*basis;
  let p = conePoint(vec2i(center),depth);
  let eye = -safeNormalize(p);
  let jitter = conePattern(center);
  let angle = .5*conePi*jitter.x;
  let r = .5*(vec2f(0.,1.) + jitter.y);
  let reach = ${cone.radiusPixels}.*control.viewport.y/${cone.referenceHeight}.;
  let radii = ${cone.minimumOffsetPixels} + reach*r*r;
  let view = ConeView(vec2i(center),p,eye,normal,radii,${cone.relativeDepthScale}./depth);
  let cone = visibleCone(view,vec2f(cos(angle),sin(angle)));
  let gain = reflectionVisibility(cone,normal,reflect(-eye,normal),roughness);
  return mix(gain,1.,smoothstep(${ao.fadeStartMeters}.,${ao.fadeEndMeters}.,depth));
}
`;

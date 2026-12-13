import { plantNoiseShader } from "./street-webgpu-plant-noise";
import { nativePackedTintMaterial } from "../foliage/street-vegetation";
import {
  branchWindEncoding as wind,
  grassWindEncoding as grass,
} from "../foliage/street-wind-constants";
import { streetWebgpuOpacitySnormDecode } from "./street-webgpu-constants";

// The same static field is used for color, coverage, depth and shadow
// passes. Local axes may include an instance scale or a mirrored transform.
export const branchWindShader = `
${plantNoiseShader}
fn facingGrass(id: f32) -> bool {
  return id == ${grass.facingTinted}.0 || id == ${grass.facingUntinted}.0;
}

// Rotate only the vector from a flower's authored center to its vertex.
// Project it back onto the unscaled instance axes before applying the
// regular blade transform. Height-only instances still scale along local Z.
fn faceGrass(point: vec4f, basis: mat3x3f, normal: vec3f, tangent: vec4f,
    right: vec3f, up: vec3f, toward: vec3f) -> vec4f {
  let n = normalize(normal);
  let r = normalize(vec3f(n.y, -n.x, 0.));
  let u = cross(r, n);
  let delta = tangent.xyz * ${grass.offsetMeters}.;
  let turned = dot(delta, r) * right + dot(delta, u) * up + dot(delta, n) * toward;
  let axes = mat3x3f(normalize(basis[0]), normalize(basis[1]), normalize(basis[2]));
  return vec4f(point.xyz - delta + turned * axes, point.w);
}

fn grassTangent(w: f32, right: vec3f, up: vec3f) -> vec4f {
  let turn = (abs(w) * ${grass.angleSteps + 1}. - 1.) / ${grass.angleSteps}.;
  let angle = (turn - .5) * ${2 * Math.PI};
  return vec4f(cos(angle) * right + sin(angle) * up, sign(w));
}

fn plantMaterial(id: f32) -> f32 {
  if (hasLinkNoise(id)) {return ${wind.ordinaryMaterial}.0;}
  if (id == ${grass.tinted}.0 || id == ${grass.facingTinted}.0) { return ${nativePackedTintMaterial}.0; }
  if (id == ${grass.untinted}.0 || id == ${grass.facingUntinted}.0) { return ${wind.ordinaryMaterial}.0; }
  return id;
}

fn bendBranch(point: vec4f, basis: mat3x3f, packed: vec4f, normal: vec4f, field: vec2f, pivot: vec3f, tangent: vec4f) -> vec3f {
  let moving = hasLinkNoise(point.w);
  if ((!moving && point.w != ${wind.material}.0) || all(field == vec2f(0.0))) { return point.xyz; }
  let u = packed.xyz*2.0-1.0;
  let q = vec4f(2.*u,1.-dot(u,u))/(1.+dot(u,u));
  let x = vec3f(1.-2.*(q.y*q.y+q.z*q.z), 2.*(q.x*q.y+q.z*q.w), 2.*(q.x*q.z-q.y*q.w));
  let y = vec3f(2.*(q.x*q.y-q.z*q.w), 1.-2.*(q.x*q.x+q.z*q.z), 2.*(q.y*q.z+q.x*q.w));
  let axes = mat3x2f(basis[0].xy,basis[1].xy,basis[2].xy);
  let sizes = vec3f(dot(basis[0],basis[0]),dot(basis[1],basis[1]),dot(basis[2],basis[2]));
  let local = (field*axes)*inverseSqrt(max(sizes,vec3f(1.e-12)));
  var force = vec2f(dot(local,x),dot(local,y));
  var flutter = vec3f(0.);
  if (moving && windControl.placement.w>0.) {
    let random = linkRandom(pivot);
    let strength = min(1.,length(field));
    force += linkNoise(point.w,random,strength);
    flutter = petalMotion(point.w,random,windControl.response.z,normal.xyz,tangent);
  }
  let encoded = vec2f(packed.w,normal.w*${streetWebgpuOpacitySnormDecode});
  let factors = encoded/max(1.-encoded,vec2f(1./${wind.byteMaximum}.));
  let d = force*factors.x;
  let slope = force*factors.y;
  let h = sqrt(1.+slope*slope);
  let bend = d/h;
  // Rationalized (sqrt(1+s*s)-1)/s stays stable for a nearly still stem.
  let shorten = select(vec2f(0.),slope/(h+1.),abs(slope)>vec2f(${wind.slopeThreshold}));
  return point.xyz + flutter + x*bend.x + y*bend.y - cross(x,y)*dot(bend,shorten);
}

fn plantOffset(point: vec4f, basis: mat3x3f, packed: vec4f, normal: vec4f,
    field: vec2f, pivot: vec3f, tangent: vec4f) -> vec3f {
  if (point.w == ${grass.tinted}.0 || point.w == ${grass.untinted}.0 || facingGrass(point.w)) {
    let strength=length(field);
    if (strength<=0.) { return basis*point.xyz; }
    let gains=packed.zw / max(1.-packed.zw,vec2f(1./${wind.byteMaximum}.));
    let size=length(basis[2]);
    var samples=vec2f(${grass.fieldMean});
    if (windControl.placement.w>0. && size>0.) {
      let rate=round(packed.x*${wind.byteMaximum}.)*${grass.rateScale};
      samples=bladeSamples(pivot,basis[2]/size,packed.y,rate,normal.w*${streetWebgpuOpacitySnormDecode});
    }
    let bend=mix(gains.x*samples.x,gains.y*samples.y,windControl.response.y);
    let axis=basis[2]+vec3f(field,0.)*(size*bend/strength);
    // Bend just the height component. Preserve the authored tilt, scale
    // and horizontal footprint, including when a vertex is at the root.
    let z=axis * (size*inverseSqrt(max(dot(axis,axis),1e-12)));
    return basis[0]*point.x+basis[1]*point.y+z*point.z;
  }
  return basis*bendBranch(point,basis,packed,normal,field*windControl.response.x,pivot,tangent);
}
`;

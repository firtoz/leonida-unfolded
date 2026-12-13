import { flowLinkEncoding as link, windSampling as sample } from "../foliage/street-wind-constants";
import { streetMotionBindings as slots } from "./street-webgpu-constants";

// Shared by every affine color, history and shadow vertex entry point.
// A fixed clock also keeps consecutive subpixel camera samples coherent.
export const plantNoiseShader = `
struct PlantWind {
  placement: vec4f,
  response: vec4f,
}
@group(0) @binding(${slots.controls}) var<uniform> windControl: PlantWind;
@group(0) @binding(${slots.texture}) var branchMotion: texture_2d<f32>;
@group(0) @binding(${slots.sampler}) var branchSampler: sampler;
const phaseMask = ${sample.phaseMask}u;
const phaseUnit = ${sample.phaseUnit};
const phaseStep = ${sample.multiplier}u;
const phaseAdd = ${sample.increment}u;

fn windClock() -> f32 {
  return (windControl.placement.w - ${slots.phaseOffset}.) * ${1 / (2 * Math.PI)};
}
fn windPlacement(pivot: vec3f) -> u32 {
  var h = bitcast<vec3u>(vec3i(pivot * ${sample.placementUnits}.)) * ${sample.placementMultiplier}u + vec3u(phaseAdd);
  h.x += h.y*h.z;
  h.y += h.x*h.z;
  h.z += h.x*h.y;
  h ^= h >> vec3u(16);
  return h.x + h.y*h.z;
}
fn windProduct(x: u32,y: u32) -> u32 {
  return (x & phaseMask) * (y & phaseMask);
}
fn windStep(x: u32) -> u32 {
  return windProduct(x,phaseStep) + phaseAdd;
}
fn windPair(a: u32) -> vec2u {
  var x = windStep(a);
  var y = windStep(x);
  for (var i=0u; i<2u; i++) {
    x += windProduct(phaseStep,y);
    y += windProduct(phaseStep,x);
    x ^= x >> 12u;
    y ^= y >> 12u;
  }
  return vec2u(x,y);
}
fn windMix3(seed: vec3u) -> vec3u {
  var v = (seed & vec3u(phaseMask))*phaseStep + vec3u(phaseAdd);
  for (var i=0u; i<2u; i++) {
    v.x += windProduct(v.y,v.z);
    v.y += windProduct(v.x,v.z);
    v.z += windProduct(v.x,v.y);
    if (i==0u) { v ^= v >> vec3u(12); }
  }
  return v;
}
fn windMix4(seed: vec4u) -> vec4u {
  var v = (seed & vec4u(phaseMask))*phaseStep + vec4u(phaseAdd);
  for (var i=0u; i<2u; i++) {
    v.x += windProduct(v.y,v.w);
    v.y += windProduct(v.x,v.z);
    v.z += windProduct(v.x,v.y);
    v.w += windProduct(v.y,v.z);
    if (i==0u) { v ^= v >> vec4u(12); }
  }
  return v;
}
fn windCoords(pair: vec2u) -> vec2f {
  return vec2f(pair & vec2u(phaseMask))*phaseUnit;
}
fn windDirection(pair: vec2u) -> vec2f {
  let t = 2.*windCoords(pair)-1.;
  return t * inverseSqrt(max(dot(t,t),1.e-12));
}
fn windTexture(coord: vec2f) -> vec3f {
  return textureSampleLevel(branchMotion,branchSampler,coord,0.).rgb;
}
fn windTag(code: f32) -> u32 {
  return bitcast<u32>(code) >> ${link.highByteShift}u;
}
fn hasLinkNoise(code: f32) -> bool {
  let tag=windTag(code);
  return tag == ${link.branch}u || tag == ${link.fallback}u;
}
fn linkRandom(pivot: vec3f) -> vec3f {
  let seed=windPlacement(windControl.placement.xyz+pivot);
  let a=windStep(seed);
  let v=windMix3(vec3u(seed,a,windProduct(a,phaseStep)+${sample.branchIncrement}u));
  return vec3f(v & vec3u(phaseMask))*phaseUnit;
}
fn linkNoise(code: f32, random: vec3f, strength: f32) -> vec2f {
  let linkId=bitcast<u32>(code) & 255u;
  let key=windPair(bitcast<u32>(random.z)+linkId);
  let start=windCoords(key)+random.xy;
  let delta=windDirection(windPair(key.x))*windClock();
  let slow=windTexture(start+delta*${sample.branchRates[0]});
  let fast=windTexture(start+delta*${sample.branchRates[1]});
  let response=select(${link.ordinaryResponse},${link.fallbackResponse}.,windTag(code)==${link.fallback}u);
  let w=strength*response;
  let noise=2.*mix(slow.rg,fast.rg,w)-1.;
  // The vertex bend and slope already contain the projected force gain.
  return noise * (mix(${sample.branchLowGain},${sample.branchHighGain}.,w)/(response*${link.projectedGain}));
}
fn petalMotion(code: f32, random: vec3f, amount: f32, n: vec3f, tangent: vec4f) -> vec3f {
  let color=unpack4x8unorm(bitcast<u32>(code));
  if (color.b<=0.) { return vec3f(0.); }
  let v=windMix3(bitcast<vec3u>(vec3f(random.xy,color.g)));
  let start=windCoords(v.xy);
  let delta=windDirection(windMix3(v).xy)*(windClock()+3.*color.b);
  let a=windTexture(start+delta*${sample.flutterRates[0]});
  let b=windTexture(start+delta*${sample.flutterRates[1]});
  let d=(2.*mix(a,b,amount)-1.)*(${sample.flutterMeters}*color.b);
  let t=tangent.xyz;
  let bitangent=-tangent.w*cross(t,n);
  return amount*(d.x*t+d.y*bitangent)+(1.+7.*amount)*d.z*n;
}
fn bladeSamples(pivot: vec3f, axis: vec3f, phase: f32, rate: f32, delay: f32) -> vec2f {
  let h=windMix4(bitcast<vec4u>(vec4f(windControl.placement.xyz+pivot+axis,phase)));
  let start=windCoords(h.xy);
  let delta=windDirection(windMix4(h).xy)*(windClock()+delay);
  return vec2f(windTexture(start).b, windTexture(start+delta*rate).b);
}
`;

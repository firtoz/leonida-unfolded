import { streetShadowMap } from "../lighting/street-shadow-constants";
import { displayTransferShader, filmicShader } from "./street-webgpu-display";
import { rendererReview } from "../inspection/street-renderer-review";
import { streetWebgpuInteriorShader } from "./street-webgpu-interior";
import {
  streetWebgpuInstanceTransformShader,
  streetWebgpuShadowSamplingShader,
} from "./street-webgpu-shadows";
import {
  streetCloudShadow,
  streetSkyIrradiance,
  streetSolarTransmittance,
} from "../environment/street-sky-constants";
import { streetSolarTransmittanceShader } from "../environment/street-solar-transmittance";
import { streetWebgpuSkyIrradianceSampling } from "./street-webgpu-sky-irradiance";
import { streetAerialHazeShader } from "../environment/street-aerial-haze";
import { streetWebgpuWaterShader } from "./street-webgpu-water-shader";
import {
  streetWebgpuMaterialArrival,
  streetWebgpuLayeredPlacementAttributes,
  streetDisplay,
} from "./street-webgpu-constants";

// Used by more than one pass. Changes need a fresh renderer.
export const layeredPlacement = streetWebgpuLayeredPlacementAttributes;
export const frameUniformShader = `
struct Frame {
  camera: mat4x4<f32>,
  eye: vec4<f32>,
  sunDirection: vec4<f32>, // w: horizontal plant wind X
  sunlight: vec4<f32>, // w: horizontal plant wind Y
  skyLight: vec4<f32>, // w: accumulated surface wetness
  groundLight: vec4<f32>, // w: filmic gain, zero for the original curve
  horizon: vec4<f32>,
  zenith: vec4<f32>, // w: monotonic milliseconds for material arrivals
  fog: vec4<f32>,
  viewport: vec4<f32>,
  cloudRegion: vec4<f32>,
  cloudSpace: vec4<f32>,
  hazeAir: vec4<f32>,
  sunTransmittance: array<vec4<f32>,${streetSolarTransmittance.entries}>,
  ambientSkyControl: vec4f,
  ambientSkyCurrent: array<vec4f,${streetSkyIrradiance.coefficients}>,
  ambientSkyPrevious: array<vec4f,${streetSkyIrradiance.coefficients}>,
}
@group(0) @binding(0) var<uniform> frame: Frame;
`;
export const frameShader = `${frameUniformShader}
@group(0) @binding(1) var<storage, read> atlasOrigins: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> cloudMask: array<f32>;
fn materialArrival(endMs: f32) -> f32 {
  return 1.0-smoothstep(0.0,${streetWebgpuMaterialArrival.durationMs}.0,endMs-frame.zenith.w);
}
${streetWebgpuSkyIrradianceSampling}
`;
export const colorShader = `
${displayTransferShader}
${filmicShader}
fn displaySceneRadiance(light: vec3f) -> vec3f {
  if (frame.groundLight.w > 0.) { return srgbColor(filmicLight(light,frame.groundLight.w)); }
  return srgbColor(light/(1.0+${streetDisplay.originalShoulder}*light));
}
fn safeNormalize(v: vec3<f32>) -> vec3<f32> {
  return v * inverseSqrt(max(dot(v, v), 1e-12));
}
fn grain(point: vec3<f32>) -> f32 {
  var p = fract(point * .1031);
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
`;
export const atmosphereShader = `
fn cloudMaskAt(pixel: vec2<i32>) -> f32 {
  let cell=clamp(pixel,vec2(0),vec2(${streetCloudShadow.side - 1}));
  return cloudMask[u32(cell.y)*${streetCloudShadow.side}u+u32(cell.x)];
}
fn cloudSunVisibility(position: vec3<f32>) -> f32 {
  if(frame.cloudRegion.w<=0.0) { return 1.0; }
  let altitude=frame.fog.w+position.z-frame.eye.z;
  let projected=(position.xy+frame.cloudSpace.xy-frame.sunDirection.xy*altitude/max(${streetCloudShadow.minimumSunElevation},frame.sunDirection.z))*.001;
  let uv=(projected-frame.cloudRegion.xy)/frame.cloudRegion.z;
  let edge=min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y));
  if(edge<=0.0) { return 1.0; }
  let pixel=uv*${streetCloudShadow.side}.0-.5;
  let i=vec2<i32>(floor(pixel));
  let f=fract(pixel);
  let a=mix(cloudMaskAt(i),cloudMaskAt(i+vec2(1,0)),f.x);
  let b=mix(cloudMaskAt(i+vec2(0,1)),cloudMaskAt(i+vec2(1,1)),f.x);
  let fade=smoothstep(0.0,${streetCloudShadow.fadeUv},edge)*(1.0-smoothstep(frame.cloudSpace.z,frame.cloudSpace.w,altitude*.001));
  return mix(1.0,mix(a,b,f.y),frame.cloudRegion.w*fade);
}
${streetAerialHazeShader("wgsl")}
${streetSolarTransmittanceShader("wgsl")}
fn atmosphereHaze(distance:f32,worldZ:f32) -> f32 {
  let surfaceZ=frame.fog.w+(worldZ-frame.eye.z);
  return aerialHaze(distance,frame.fog.w,surfaceZ,frame.fog.xyz, frame.hazeAir);
}
`;
export const visibilityShader = (
  receiveShadows: boolean,
  shadowGroup?: number,
  localShadows = false,
  overheadOcclusion = false,
  terrainLipShadows = false,
) => `
${atmosphereShader}
// At low elevations the projected shadow passes stop. Fade their combined
// contribution before the cutoff, leaving the sky and cloud lighting intact.
fn fadeSunShadow(visibility: f32, sunZ: f32) -> f32 {
  return mix(1.0, visibility, smoothstep(${streetShadowMap.minimumSunZ},${streetShadowMap.fullShadowSunZ},sunZ));
}
${
  receiveShadows
    ? streetWebgpuShadowSamplingShader(
        shadowGroup,
        localShadows,
        overheadOcclusion,
        terrainLipShadows,
      )
    : `
fn shadowVisibility(position: vec3<f32>, normal: vec3<f32>, light: vec3<f32>) -> f32 { return 1.0; }
`
}
`;
export const waterShader = (receiveShadows: boolean, localShadows: boolean, moments = false) => `
${frameShader}
${streetWebgpuInteriorShader}
${colorShader}
${streetWebgpuInstanceTransformShader}
${visibilityShader(receiveShadows, undefined, localShadows)}
${streetWebgpuWaterShader(rendererReview.waterHeightCoverage, moments)}
`;

export const mipShader = `
struct Vertex {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}
@group(0) @binding(0) var previousLevel: texture_2d<f32>;
@group(0) @binding(1) var mipSampler: sampler;
@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> Vertex {
  let points = array(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  let clip = points[index];
  return Vertex(vec4(clip, 0.0, 1.0), clip * vec2(.5, -.5) + .5);
}
@fragment fn fragmentMain(v: Vertex) -> @location(0) vec4<f32> {
  return textureSampleLevel(previousLevel, mipSampler, v.uv, 0.0);
}
`;

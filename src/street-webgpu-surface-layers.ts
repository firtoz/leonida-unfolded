import { streetWebgpuVertexFlags } from "./street-webgpu-constants";
import type { StreetTextureHandle } from "./street-texture-handle";
import {
  streetPropParallaxStartMeters,
  streetPropParallaxFadeMeters,
  streetPropParallaxSteps,
  streetPropDetailNoiseSide,
  streetPropDetailNoiseScale,
  streetPropDetailPhases,
  streetPropDetailPhaseBits,
  streetPropDetailBlendCompensation,
} from "./street-prop-parallax";
import type { StaticMaterialLayers } from "./street-mesh";
import {
  streetLayeredWeightFloor,
  streetDecalControlSharpness,
  streetDecalPrimaryAlphaFloor,
} from "./street-material-constants";

type StaticDetail = {
  texture: StreetTextureHandle;
  settings: readonly [number, number, number, number];
};
export type StreetWebgpuStaticInputs = {
  material: StaticMaterialLayers;
  layers: readonly StreetTextureHandle[];
  details: readonly (StaticDetail | undefined)[];
  normals?: readonly StreetTextureHandle[];
  dirt?: StreetTextureHandle;
  noise?: StreetTextureHandle;
  parallax: boolean;
};

export const streetWebgpuSurfaceLayersShader = `
fn marchStaticHeight(mask: texture_2d<f32>, uv: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>,
    direction: vec2<f32>, steps: f32, travel: f32, start: f32) -> vec2<f32> {
  var previousRay = 1.0;
  var previousGap = previousRay-textureSampleGrad(mask,baseSampler,uv+direction*start,dx,dy).b-1e-6;
  if (previousGap<=0.0) { return direction*start; }
  for (var i=1; i<=${streetPropParallaxSteps}; i++) {
    let fraction = f32(i)/steps;
    let ray = 1.0-fraction;
    let gap = ray-textureSampleGrad(mask,baseSampler,uv+direction*(start-travel*fraction),dx,dy).b;
    if (gap<=0.0 || i==${streetPropParallaxSteps}) {
      let denominator = previousGap-gap;
      let height = clamp(select(ray-gap,(ray*previousGap-previousRay*gap)/denominator,denominator>0.0),0.0,1.0);
      return direction*(start-travel*(1.0-height));
    }
    previousRay=ray; previousGap=gap;
  }
  return direction*(start-travel);
}

fn staticNoiseRank(pixel: vec2<i32>) -> f32 {
  let bytes = textureLoad(roadTint, pixel&vec2(${streetPropDetailNoiseSide - 1}), 0).rg;
  return dot(bytes,vec2(256.0,1.0))/257.0;
}
fn staticNoiseShift(phase: f32) -> f32 {
  return sin(6.28318530718*fract(phase*bitcast<f32>(${streetPropDetailPhaseBits}u)));
}
fn staticDetailGain(atlas: texture_2d<f32>, uv: vec2<f32>, coverage: f32, config: vec4<f32>) -> f32 {
  let tiled = uv*config.xy;
  let dx = dpdx(tiled);
  let dy = dpdy(tiled);
  if (config.z<=0.0) { return 0.0; }
  var blue: f32;
  if (config.w>0.0) {
    let pixel = tiled*(${streetPropDetailNoiseScale}*${streetPropDetailNoiseSide}.0)-.5;
    let p = vec2<i32>(floor(pixel));
    let f = fract(pixel);
    let phase = ${streetPropDetailPhases}.0*mix(mix(staticNoiseRank(p),staticNoiseRank(p+vec2(1,0)),f.x),
      mix(staticNoiseRank(p+vec2(0,1)),staticNoiseRank(p+vec2(1,1)),f.x),f.y);
    let a = textureSampleGrad(atlas,baseSampler,tiled+staticNoiseShift(floor(phase)),dx,dy).rgb;
    let b = textureSampleGrad(atlas,baseSampler,tiled+staticNoiseShift(floor(phase)+1.0),dx,dy).rgb;
    blue=mix(a.b,b.b,clamp(fract(phase)+${streetPropDetailBlendCompensation}*dot(b-a,vec3(1.0)),0.0,1.0));
  } else {
    blue=textureSampleGrad(atlas,baseSampler,tiled,dx,dy).b;
  }
  return config.z*(2.0*clamp(.5+(blue-.5)*coverage,0.0,1.0)-1.0);
}

@fragment fn fragmentStaticLayers(v: Vertex) -> @location(0) vec4<f32> {
  var uv0=v.uv;
  var uv1=select(v.thirdUv,v.uv,road.staticSurface.z==2.0);
  let baseNormal=surfaceNormalOf(v);
  let toward=safeNormalize(frame.eye.xyz-v.world);
  let dx=dpdx(v.uv);
  let dy=dpdy(v.uv);
  if (road.staticMarch.x>0.0) {
    let nv=dot(baseNormal,toward);
    let incidence=abs(nv);
    let fade=clamp((length(frame.eye.xyz-v.world)-${streetPropParallaxStartMeters}.0)/${streetPropParallaxFadeMeters}.0,0.0,1.0);
    let steps=floor(${streetPropParallaxSteps}.0-${streetPropParallaxSteps - 1}.0*clamp(.2*incidence+.8*fade,0.0,1.0));
    let gate=clamp(4.0*(1.0-incidence),0.0,1.0)*(1.0-fade);
    let axis=v.roadTangent.xyz-baseNormal*dot(v.roadTangent.xyz,baseNormal);
    if (steps>1.0 && gate>0.0 && abs(nv)>1e-5 && dot(axis,axis)>1e-8 && v.roadTangent.w!=0.0) {
      let tangent=safeNormalize(axis);
      let bitangent=cross(tangent,baseNormal)*sign(v.roadTangent.w);
      let ray=vec2(dot(tangent,toward),dot(bitangent,toward))*gate/nv;
      uv0+=marchStaticHeight(roadColor1,uv0,dx,dy,ray,steps,road.staticMarch.x,road.staticMarch.y);
      uv1+=marchStaticHeight(roadColor2,uv1,dx,dy,ray,steps,road.staticMarch.z,road.staticMarch.w);
    }
  }
  let control=dot(textureSample(roadColor3,baseSampler,select(uv1,uv0,road.staticFlags.x!=0.0)),road.staticControlChannels);
  uv1=(uv1-vec2(0.0,1.0))*road.staticScale.zw+vec2(0.0,1.0);
  let primary=textureSample(roadMask,baseSampler,uv0);
  let secondary=textureSample(roadColor0,baseSampler,uv1);
  let raw=clamp(v.tint.a*(1.0+control),0.0,1.0);
  let shaped=clamp(raw/max(${streetLayeredWeightFloor},mix(road.staticSurface.x,1.0,raw)),0.0,1.0);
  let weight=clamp(shaped*min(1.0,3.0*road.staticSurface.y),0.0,1.0)*secondary.a;
  var normal=vec3(0.0);
  if (road.staticFlags.y!=0.0) {
    let n0=unpackTerrainNormal(textureSample(roadNormal0,baseSampler,uv0).rg,1.0);
    let n1=unpackTerrainNormal(textureSample(roadNormal1,baseSampler,uv1).rg,1.0);
    normal=safeNormalize(roadNormalInWorld(mix(n0,n1,weight),v.roadTangent,baseNormal));
  }
  let mask0=textureSample(roadColor1,baseSampler,uv0);
  let mask1=textureSample(roadColor2,baseSampler,uv1);
  let a=primary.rgb*mix(vec3(1.0),v.tint.rgb,mask0.a*road.staticScale.x);
  let b=secondary.rgb*mix(vec3(1.0),v.tint.rgb,mask1.a*road.staticScale.y);
  let gain0=staticDetailGain(roadHeight0,uv0,mask0.r,road.staticDetail0);
  let gain1=staticDetailGain(roadHeight1,uv1,mask1.r,road.staticDetail1);
  var color=mix(a,b,weight)*(1.0+mix(gain0,gain1,weight));
  if (road.staticSurface.z!=0.0) {
    let direct=road.staticSurface.z==2.0;
    let dirt=textureSample(roadHeight2,baseSampler,select(v.uv,v.thirdUv,direct));
    let faded=mix(color,vec3(dot(color,vec3(.2125,.7154,.0721))),dirt.a*v.decalOpacity);
    let overlay=select(2.0*faded*dirt.rgb,1.0-2.0*(1.0-faded)*(1.0-dirt.rgb),dirt.rgb>vec3(.5));
    color=mix(color,select(overlay,dirt.rgb,direct),v.decalOpacity*dirt.a);
  }
  return shadeSurface(v,vec4(srgbColor(color),1.0),true,true,normal,false);
}

@fragment fn fragmentLayeredDecal(v: Vertex, @builtin(front_facing) facing: bool) -> @location(0) vec4<f32> {
  let retro=road.decalFlags.x>0.0;
  let palette=road.decalFlags.w!=0.0;
  let uv0=select(v.uv,vec2(v.uv.x,1.0-v.uv.y),retro&&!palette);
  let primaryUv=select(v.secondaryUv,uv0,road.decalFlags.y!=0.0);
  let secondaryUv=select(uv0,v.secondaryUv,road.decalFlags.y!=0.0);
  let primary=textureSample(diffuse,baseSampler,select(v.uv,primaryUv,retro));
  let secondary=textureSample(roadMask,baseSampler,secondaryUv);
  var raw=v.decalBlend;
  if (road.decalFlags.z!=0.0) { raw*=1.0+textureSample(roadColor0,baseSampler,v.uv).b; }
  raw=clamp(raw,0.0,1.0);
  let sharpness=select(select(1.0,${streetDecalControlSharpness}.0,road.decalFlags.z!=0.0),road.decalFlags.x,retro);
  let weight=raw/mix(sharpness,1.0,raw)*secondary.a;
  var a=linearColor(primary.rgb);
  var b=linearColor(secondary.rgb);
  if(palette){
    a*=mix(vec3(1.0),v.tint.rgb,textureSample(roadColor1,baseSampler,primaryUv).a);
    b*=mix(vec3(1.0),v.tint.rgb,textureSample(roadColor2,baseSampler,secondaryUv).a);
  }
  let secondaryOnly=palette&&primary.a<${streetDecalPrimaryAlphaFloor};
  let color=select(mix(a,b,weight),b,secondaryOnly);
  let opacity=select(mix(primary.a,secondary.a,weight),secondary.a*weight,secondaryOnly);
  let shaded=shadeSurface(v,vec4(srgbColor(color),opacity),true,true,vec3(0.0),false);
  if(frontOnlyDecal && facing == ((v.flags & ${streetWebgpuVertexFlags.mirrored}u) != 0u)){discard;}
  return shaded;
}
`;

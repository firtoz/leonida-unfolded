import { streetDiffuseCutoutAlpha } from "../materials/street-material-constants";
import { streetWebgpuInstancePaletteLayout as layout } from "./street-webgpu-constants";

export const streetWebgpuInstancePaletteShader = `
@group(2) @binding(${layout.paletteBinding}) var<storage,read> instancePalette: array<u32>;
@group(2) @binding(${layout.placementBinding}) var<storage,read> instancePalettePlacements: array<u32>;
@group(2) @binding(${layout.maskBinding}) var instancePaletteMask: texture_2d<f32>;

fn instancePaletteTint(tint:vec4<f32>, instance:u32) -> vec4<f32>{
  let placement=instancePalettePlacements[instance];
  let selector=placement & 255u;
  let dirt=placement >> 8u;
  if(selector >= ${layout.selectorLimit}u || (instancePalette[${layout.zeroDirtWord}] != 0u && dirt != 0u)){
    return vec4(1.0,1.0,1.0,tint.a);
  }
  let width=instancePalette[${layout.widthWord}];
  let shift=${layout.variantShiftBase}u - (width & ${layout.variantShiftMask}u);
  let variants=width >> shift;
  let index=(min(selector,variants-1u) << shift) + u32(round(tint.b*255.0));
  if(index >= width){return vec4(0.0,0.0,0.0,tint.a);}
  let packed=instancePalette[${layout.headerWords}u+index];
  let rgb=vec3(f32(packed & 255u),f32((packed >> 8u) & 255u),f32((packed >> 16u) & 255u))/255.0;
  return vec4(linearColor(rgb),tint.a);
}

@vertex fn vertexRigidPalette(@location(0) point:vec4<f32>, @location(1) uv:vec2<f32>,
  @location(2) normal:vec4<f32>, @location(3) tint:vec4<f32>,
  @location(4) position:vec3<f32>, @location(5) rotation:vec4<f32>, @location(6) scale:vec2<f32>,
  @builtin(instance_index) instance:u32) -> Vertex {
  var result=buildRigidVertex(point,uv,normal,tint,position,rotation,scale);
  result.tint=instancePaletteTint(tint,instance);
  return result;
}

@vertex fn vertexRigidPaletteNormal(@location(0) point:vec4<f32>, @location(1) uv:vec2<f32>,
  @location(2) normal:vec4<f32>, @location(3) tint:vec4<f32>,
  @location(4) position:vec3<f32>, @location(5) rotation:vec4<f32>, @location(6) scale:vec2<f32>,
  @location(8) tangent:vec4<f32>, @builtin(instance_index) instance:u32) -> Vertex {
  var result=buildRigidVertex(point,uv,normal,tint,position,rotation,scale);
  result.tint=instancePaletteTint(tint,instance);
  result.roadTangent=vec4(rotateRigid(tangent.xyz*scale.xxy,rotation),tangent.w);
  return result;
}

fn sampleMaskedPalette(v:Vertex,front:bool,maskScale:f32,backBlend:f32) -> vec4<f32>{
  let sampled=textureSample(diffuse,baseSampler,v.uv);
  let alpha=textureSample(instancePaletteMask,baseSampler,v.uv).a;
  let mask=1.0-maskScale*(1.0-alpha);
  let back=select(backBlend,0.0,front);
  let source=mix(linearColor(sampled.rgb),vec3(1.0),back);
  return vec4(srgbColor(source*mix(vec3(1.0),v.tint.rgb,mask)),sampled.a);
}

fn sampleInstancePalette(v:Vertex,front:bool) -> vec4<f32>{
  return sampleMaskedPalette(v,front,bitcast<f32>(instancePalette[${layout.maskScaleWord}]),bitcast<f32>(instancePalette[${layout.backBlendWord}]));
}

@fragment fn fragmentMaskedPalette(v:Vertex,@builtin(front_facing) front:bool) -> SceneFragment{
  let sampled=sampleMaskedPalette(v,front,surfaceMaterial.alternate.x,surfaceMaterial.alternate.y);
  if(rejectsDiffuse(sampled.a,v)){discard;}
  return sceneFragment(shadeSurface(v,sampled,true,false,vec3(0.0),false));
}

@fragment fn fragmentMaskedPaletteNormal(v:Vertex,@builtin(front_facing) front:bool) -> SceneFragment{
  let sampled=sampleMaskedPalette(v,front,surfaceMaterial.alternate.x,surfaceMaterial.alternate.y);
  let normal=propNormal(v,front);
  if(rejectsDiffuse(sampled.a,v)){discard;}
  return sceneFragment(shadeSurface(v,sampled,true,false,normal,true));
}

@fragment fn fragmentInstancePalette(v:Vertex,@builtin(front_facing) front:bool) -> SceneFragment{
  let sampled=sampleInstancePalette(v,front);
  if((alphaCutout && sampled.a < ${streetDiffuseCutoutAlpha}) || rejectVegetation(v)){discard;}
  return sceneFragment(shadeSurface(v,sampled,true,false,vec3(0.0),false));
}

@fragment fn fragmentInstancePaletteNormal(v:Vertex,@builtin(front_facing) front:bool) -> SceneFragment{
  let sampled=sampleInstancePalette(v,front);
  let normal=propNormal(v,true);
  if((alphaCutout && sampled.a < ${streetDiffuseCutoutAlpha}) || rejectVegetation(v)){discard;}
  return sceneFragment(shadeSurface(v,sampled,true,false,normal,true));
}
`;

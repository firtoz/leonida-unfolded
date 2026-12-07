import { streetCanopySampling as sampling } from "../foliage/street-canopy-atlas";
import { streetWebgpuCanopyBasis } from "./street-webgpu-canopy";
import { streetPackedCanopyShadowInputFlag } from "../lighting/street-shadow-constants";

export const streetWebgpuCanopyShadowShader = `
${streetWebgpuCanopyBasis}
struct CanopyCaster {
  @builtin(position) position:vec4<f32>,
  @location(0) uv0:vec4<f32>,
  @location(1) uv1:vec4<f32>,
  @location(2) uv2:vec4<f32>,
  @location(3) @interpolate(flat) views:vec3<f32>,
  @location(4) @interpolate(flat) weights:vec3<f32>,
  @location(5) @interpolate(flat) light:vec4<f32>,
  @location(6) @interpolate(flat) axis:vec3<f32>,
  @location(7) @interpolate(flat) aspect:vec2<f32>,
  @location(8) @interpolate(flat) targetSize:f32,
}
@vertex fn canopyShadow(@location(0) point:vec4<f32>,@location(1) uv:vec2<f32>,
  @location(4) pivot:vec3<f32>,@location(5) x:vec3<f32>,@location(6) y:vec3<f32>,@location(7) z:vec3<f32>,
  @location(8) crop:vec4<f32>,@builtin(vertex_index) index:u32)->CanopyCaster {
  var out:CanopyCaster;
  out.position=vec4(2.0,0.0,0.0,1.0);
  if(shadow.eyeAndRange.w>0.0&&distance(pivot,shadow.eyeAndRange.xyz)>shadow.eyeAndRange.w){return out;}
  let cx=cross(y,z);
  let cy=cross(z,x);
  let cz=cross(x,y);
  let determinant=dot(x,cx);
  if(abs(determinant)<1e-10){return out;}
  let transform=transpose(mat3x3(x,y,z));
  // The fitted cascade's depth row points in the opposite direction of the sun.
  let sun=-canopyNormalize(shadow.z.xyz);
  let toward=canopyNormalize((cx*sun.x+cy*sun.y+cz*sun.z)/determinant);
  let axis=select(select(vec3(0.0,0.0,1.0),vec3(0.0,1.0,0.0),uv.y==1.0),vec3(1.0,0.0,0.0),uv.y==0.0);
  let right=canopyRight(axis,toward);
  let aspect=select(vec2(1.0),crop.xy,crop.x>0.0);
  let corner=(vec2(select(0.0,1.0,index==1u||index==2u),select(0.0,1.0,index>=2u))*2.0-1.0)*aspect;
  let card=(right*corner.x+cross(right,toward)*corner.y)*uv.x;
  let selection=canopyViews(toward);
  let t=selection.tiles;
  out.position=project(transform*(point.xyz+card)+pivot,uv).position;
  out.uv0=projectTile(t[0],axis,card,-toward,uv.x,aspect);
  out.uv1=projectTile(t[1],axis,card,-toward,uv.x,aspect);
  out.uv2=projectTile(t[2],axis,card,-toward,uv.x,aspect);
  out.views=vec3(dot(t[0],vec2(1.0,8.0)),dot(t[1],vec2(1.0,8.0)),dot(t[2],vec2(1.0,8.0)));
  out.weights=selection.weights;
  out.light=vec4(toward,-dot(shadow.z.xyz,transform*toward)*uv.x);
  out.axis=axis;
  out.aspect=aspect;
  out.targetSize=shadow.viewport.x;
  return out;
}
fn fragmentTile(index:f32)->vec2<f32>{
  let y=floor(index/8.0);
  return vec2(index-8.0*y,y);
}
fn towardCanopySun(tile:f32,uv:vec2<f32>,depth:f32,light:vec3<f32>,axis:vec3<f32>,aspect:vec2<f32>,size:vec2<u32>)->f32{
  let normal=tileNormal(fragmentTile(tile));
  let right=canopyRight(axis,normal);
  let inset=vec2(8,4)/vec2<f32>(size);
  let sample=(clamp(uv,inset,1.0-inset)-.5)*aspect;
  return dot(light,right*sample.x+cross(right,normal)*sample.y+normal*(.5-depth));
}
@fragment fn canopyShadowDepth(v:CanopyCaster)->@builtin(frag_depth) f32 {
  let packed=maskInput.x==${streetPackedCanopyShadowInputFlag}u;
  let dims=textureDimensions(mask);
  let size=select(dims,dims*vec2(2u,1u),packed);
  let halfAtlas=select(vec2(.5,0.0),vec2(0.0),packed);
  let horizontal=select(vec2(1.0),vec2(2.0,1.0),packed);
  let p0=atlasUV(v.views.x,v.uv0.xy,size)*horizontal+halfAtlas;
  let p1=atlasUV(v.views.y,v.uv1.xy,size)*horizontal+halfAtlas;
  let p2=atlasUV(v.views.z,v.uv2.xy,size)*horizontal+halfAtlas;
  let lod=vec3(${sampling.samplingLodBias}.0)-${sampling.samplingLodWeight}.0*v.weights;
  let d0=textureSampleLevel(mask,maskSampler,p0,lod.x).rg;
  let d1=textureSampleLevel(mask,maskSampler,p1,lod.y).rg;
  let d2=textureSampleLevel(mask,maskSampler,p2,lod.z).rg;
  let baseCoverage=v.weights*vec3(d0.g,d1.g,d2.g);
  let baseTotal=dot(baseCoverage,vec3(1.0));
  let shift=clamp(2.0*dot(baseCoverage,.5-vec3(d0.r,d1.r,d2.r))/(baseTotal+${sampling.reprojectionEpsilon}),-1.0,1.0);
  let uv0=mix(v.uv0.xy,v.uv0.zw,shift);
  let uv1=mix(v.uv1.xy,v.uv1.zw,shift);
  let uv2=mix(v.uv2.xy,v.uv2.zw,shift);
  let a=atlasUV(v.views.x,uv0,size)*horizontal+halfAtlas;
  let b=atlasUV(v.views.y,uv1,size)*horizontal+halfAtlas;
  let c=atlasUV(v.views.z,uv2,size)*horizontal+halfAtlas;
  let r0=textureSampleGrad(mask,maskSampler,a,dpdx(a),dpdy(a)).rg;
  let r1=textureSampleGrad(mask,maskSampler,b,dpdx(b),dpdy(b)).rg;
  let r2=textureSampleGrad(mask,maskSampler,c,dpdx(c),dpdy(c)).rg;
  let coverage=v.weights*vec3(r0.g,r1.g,r2.g);
  let total=dot(coverage,vec3(1.0));
  let pixel=vec2<u32>(vec2(v.position.x,v.targetSize-v.position.y))&vec2(1u);
  let thresholds=array(${sampling.shadowThresholds.join(",")});
  if(baseTotal<=0.0||${sampling.shadowCoverageGain}.0*total<thresholds[pixel.x+2u*pixel.y]){discard;}
  let depths=vec3(towardCanopySun(v.views.x,uv0,r0.r,v.light.xyz,v.axis,v.aspect,size),
    towardCanopySun(v.views.y,uv1,r1.r,v.light.xyz,v.axis,v.aspect,size),
    towardCanopySun(v.views.z,uv2,r2.r,v.light.xyz,v.axis,v.aspect,size));
  let towardSun=dot(coverage,depths)/(total+${sampling.reprojectionEpsilon});
  return max(0.0,v.position.z-max(0.0,towardSun)*v.light.w);
}
`;

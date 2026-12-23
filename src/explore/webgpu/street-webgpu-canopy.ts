import {
  streetImposterBandGeometry as bandGeometry,
  streetImposterExtentLayout as extent,
  streetImposterShapeMode,
} from "../foliage/street-imposter-constants";
import {
  streetCanopyBasis as basis,
  streetCanopySampling as sampling,
} from "../foliage/street-canopy-atlas";
import {
  streetDiffuseCutoutAlpha,
  streetLeafBacklight as leaf,
  streetVegetationDither as dither,
} from "../materials/street-material-constants";
import { streetWebgpuCrownLight as crown } from "./street-webgpu-constants";
import type { StreetEnvironment } from "../environment/street-environment";

export type StreetWebgpuCanopyEnvironment = Pick<
  StreetEnvironment,
  "octaDiffuseTint" | "octaViewWeights"
>;
// Word offsets of the six vec4 fields preceding the canopy extent table.
export const streetCanopyParameterLayout = {
  center: 0,
  fade: 4,
  cropRange: 8,
  viewWeights: 12,
  diffuseTint: 16,
  tintRampAndCoverage: 20,
} as const;
export const streetCanopyParameterFloats = 24;
export const streetCanopyParameterBytes =
  streetCanopyParameterFloats * Float32Array.BYTES_PER_ELEMENT;
export const streetCanopyExtentBytes = extent.views * extent.viewBytes;

export const streetWebgpuCanopyExtentShader = `
fn extentByte(words:array<vec4<u32>,${streetCanopyExtentBytes / 16}>,tile:u32,lane:u32)->u32{
  let index=tile*${extent.viewBytes}u+lane;
  return (words[index/16u][(index%16u)/4u]>>((index%4u)*8u))&255u;
}
fn extentUnion(words:array<vec4<u32>,${streetCanopyExtentBytes / 16}>,tiles:vec3<u32>,lane:u32)->vec2<f32>{
  let a=extentByte(words,tiles.x,lane);
  let b=extentByte(words,tiles.y,lane);
  let c=extentByte(words,tiles.z,lane);
  let d=extentByte(words,tiles.x,lane+1u);
  let e=extentByte(words,tiles.y,lane+1u);
  let f=extentByte(words,tiles.z,lane+1u);
  return vec2(f32(min(min(a,b),c)),f32(max(max(d,e),f)));
}
fn canopyExtentCorner(words:array<vec4<u32>,${streetCanopyExtentBytes / 16}>,tiles:vec3<u32>,index:u32,mode:u32)->vec2<f32>{
  let corner=index%${bandGeometry.verticesPerBand}u;
  let right=corner==1u||corner==2u;
  let top=corner>=2u;
  if(mode==${streetImposterShapeMode.full}u){return vec2(f32(right),f32(top))*2.0-1.0;}
  let band=index/${bandGeometry.verticesPerBand}u;
  let split=mode==${streetImposterShapeMode.bands}u;
  let horizontal=extentUnion(words,tiles,select(${extent.horizontalOffsetBytes}u,${extent.bandsOffsetBytes}u+band*2u,split));
  let vertical=extentUnion(words,tiles,${extent.verticalOffsetBytes}u);
  var y=select(vertical.y,vertical.x,top);
  if(split){y=clamp((f32(band)+f32(!top))*${extent.endpointMaximum}.0/${extent.bands}.0,vertical.x,vertical.y);}
  return 1.0-2.0*vec2(select(horizontal.y,horizontal.x,right),y)/${extent.endpointMaximum}.0;
}
`;

export const streetWebgpuCanopyBasis = `
fn canopyNormalize(value:vec3<f32>)->vec3<f32>{
  return value*inverseSqrt(max(dot(value,value),1e-12));
}
fn canopyRight(axis:vec3<f32>,toward:vec3<f32>)->vec3<f32>{
  let right=cross(axis,toward);
  let alternate=select(vec3(0.0,1.0,0.0),vec3(1.0,0.0,0.0),abs(toward.x)<${basis.alternateAxisMaximumX});
  return canopyNormalize(select(cross(alternate,toward),right,dot(right,right)>=${basis.minimumRightLengthSquared}));
}
fn tileNormal(tile:vec2<f32>)->vec3<f32>{
  let p=vec2(tile.x+tile.y,tile.x-tile.y);
  let xy=vec2(p.y,p.x-7.0)/7.0;
  return canopyNormalize(vec3(xy,(1.0-abs(xy.x)-abs(xy.y))*8.0/7.0-1.0/7.0));
}
fn projectTile(tile:vec2<f32>,axis:vec3<f32>,point:vec3<f32>,ray:vec3<f32>,radius:f32,aspect:vec2<f32>)->vec4<f32>{
  let normal=tileNormal(tile);
  let u=canopyRight(axis,normal);
  let v=cross(u,normal);
  let base=.5+vec2(dot(point,u),dot(point,v))/(2.0*radius*aspect);
  return vec4(base,base-.5*vec2(dot(ray,u),dot(ray,v))/aspect);
}
struct CanopyViews {
  view:vec2<f32>,
  tiles:array<vec2<f32>,3>,
  weights:vec3<f32>,
}
fn canopyViews(toward:vec3<f32>) -> CanopyViews {
  let up=clamp((toward.z+1.0/14.0)*(14.0/15.0),0.0,1.0);
  let denom=max(${basis.minimumOctahedralDenominator},abs(toward.x)+abs(toward.y)+up);
  let view=3.5*clamp(vec2(1.0)+vec2(toward.y+toward.x,toward.y-toward.x)/denom,vec2(0.0),vec2(2.0));
  let tile=floor(view);
  let f=fract(view);
  let tiles=array(clamp(tile+select(0.0,1.0,f.x+f.y>1.0),vec2(0.0),vec2(7.0)),
    clamp(tile+vec2(1,0),vec2(0.0),vec2(7.0)),clamp(tile+vec2(0,1),vec2(0.0),vec2(7.0)));
  let weights=vec3(abs(1.0-f.x-f.y),min(f.x,1.0-f.y),min(f.y,1.0-f.x));
  return CanopyViews(view,tiles,weights);
}
fn atlasUV(tile:f32,uv:vec2<f32>,size:vec2<u32>)->vec2<f32>{
  let xy=vec2(tile-8.0*floor(tile/8.0),floor(tile/8.0));
  let inset=vec2(8,4)/vec2<f32>(size);
  return (xy+clamp(uv,inset,1.0-inset))/vec2(16,8);
}
`;

export const streetWebgpuCanopyShader = `
struct CanopyMaterial {
  slodCenter:vec4<f32>,
  fade:vec4<f32>, // distance range, mode, late atlas fade deadline
  cropRange:vec4<f32>,
  viewWeights:vec4<f32>,
  diffuseTint:vec4<f32>,
  tintRampAndCoverage:vec4<f32>,
  extents:array<vec4<u32>,${streetCanopyExtentBytes / 16}>,
}
@group(1) @binding(0) var canopyAtlas:texture_2d<f32>;
@group(1) @binding(1) var canopySampler:sampler;
@group(2) @binding(0) var<uniform> canopy:CanopyMaterial;
struct CanopyVertex {
  @builtin(position) position:vec4<f32>,
  @location(0) world:vec3<f32>,
  @location(1) uv0:vec4<f32>,
  @location(2) uv1:vec4<f32>,
  @location(3) uv2:vec4<f32>,
  @location(4) @interpolate(flat) views:vec3<f32>,
  @location(5) @interpolate(flat) weights:vec3<f32>,
  @location(6) @interpolate(flat) xNormal:vec3<f32>,
  @location(7) @interpolate(flat) yNormal:vec3<f32>,
  @location(8) @interpolate(flat) zNormal:vec3<f32>,
  @location(9) @interpolate(flat) facing:vec4<f32>,
  @location(10) @interpolate(flat) crop:vec4<f32>,
  @location(11) @interpolate(flat) coverage:vec2<f32>,
  @location(12) viewDepth:f32,
  @location(13) radial:vec3f,
}
${streetWebgpuCanopyBasis}
${streetWebgpuCanopyExtentShader}
fn canopyDistanceFade(distance:f32)->f32{
  if(canopy.fade.y<=0.0){return 1.0;}
  if(canopy.fade.x>=canopy.fade.y){return select(0.0,1.0,distance<=canopy.fade.y);}
  if(canopy.fade.z>0.0){return clamp((canopy.fade.y-distance)/(canopy.fade.y-canopy.fade.x),0.0,1.0);}
  return 1.0-smoothstep(canopy.fade.x,canopy.fade.y,distance);
}
@vertex fn vertexCanopy(@location(0) point:vec4<f32>,@location(1) uv:vec2<f32>,
  @location(4) pivot:vec3<f32>,@location(5) row0:vec3<f32>,@location(6) row1:vec3<f32>,
  @location(7) row2:vec3<f32>,@location(8) crop:vec4<f32>,@location(9) limits:vec4<f32>,
  @builtin(vertex_index) index:u32)->CanopyVertex{
  return projectCanopy(point,uv,pivot,row0,row1,row2,crop,limits,index);
}
struct CanopyAffinePose {
  // Matches streetAffineInstanceLayout: pivot, three tightly packed rows, extras.
  a:vec4<f32>,
  b:vec4<f32>,
  c:vec4<f32>,
  extras:vec4<f32>,
}
@group(2) @binding(1) var<storage,read> canopyPoses:array<CanopyAffinePose>;
@vertex fn vertexCanopyRemap(@location(0) point:vec4<f32>,@location(1) uv:vec2<f32>,
  @location(4) poseIndex:u32,@location(8) crop:vec4<f32>,
  @builtin(vertex_index) index:u32)->CanopyVertex{
  let pose=canopyPoses[poseIndex];
  return projectCanopy(point,uv,pose.a.xyz,vec3(pose.a.w,pose.b.xy),
    vec3(pose.b.zw,pose.c.x),pose.c.yzw,crop,pose.extras,index);
}
fn projectCanopy(point:vec4<f32>,uv:vec2<f32>,pivot:vec3<f32>,
  row0:vec3<f32>,row1:vec3<f32>,row2:vec3<f32>,crop:vec4<f32>,
  limits:vec4<f32>,index:u32)->CanopyVertex{
  var out:CanopyVertex;
  out.position=vec4(2.0,0.0,0.0,1.0);
  let offset=pivot-frame.eye.xyz;
  let squared=dot(offset,offset);
  if(canopy.slodCenter.w>0.0){
    let scale=length(vec3(row0.x,row1.x,row2.x));
    let center=offset+canopy.slodCenter.xyz*scale;
    let distance=dot(center,center);
    if(squared>limits.x*limits.x||squared<=limits.y*limits.y||
      distance<limits.z*limits.z||distance>limits.w*limits.w){return out;}
  }
  let instanceDistance=sqrt(squared);
  let fade=canopyDistanceFade(instanceDistance)*materialArrival(canopy.fade.w);
  let cx=cross(row1,row2);
  let cy=cross(row2,row0);
  let cz=cross(row0,row1);
  let determinant=dot(row0,cx);
  if(fade<=0.0||abs(determinant)<1e-10){return out;}
  let transform=transpose(mat3x3(row0,row1,row2));
  let centerWorld=transform*point.xyz+pivot;
  let delta=frame.eye.xyz-centerWorld;
  let localEye=(cx*delta.x+cy*delta.y+cz*delta.z)/determinant;
  let toward=select(vec3(1.0,0.0,0.0),safeNormalize(localEye),dot(localEye,localEye)>${basis.minimumEyeDistanceSquared});
  let axis=select(select(vec3(0.0,0.0,1.0),vec3(0.0,1.0,0.0),uv.y==1.0),vec3(1.0,0.0,0.0),uv.y==0.0);
  let right=canopyRight(axis,toward);
  let regularAspect=select(vec2(1.0),crop.xy,crop.x>0.0);
  let aspect=select(regularAspect,canopy.cropRange.xy,canopy.slodCenter.w>0.0);
  let selection=canopyViews(toward);
  let ids=vec3<u32>(u32(dot(selection.tiles[0],vec2(1.0,8.0))),
    u32(dot(selection.tiles[1],vec2(1.0,8.0))),u32(dot(selection.tiles[2],vec2(1.0,8.0))));
  let shapeMode=u32(canopy.cropRange.z);
  let extentCorner=canopyExtentCorner(canopy.extents,ids,index,shapeMode);
  // Authored extents use the opposite U and V axes of this camera-facing basis.
  let corner=select(-extentCorner,extentCorner,shapeMode==${streetImposterShapeMode.full}u)*aspect;
  let card=(right*corner.x+cross(right,toward)*corner.y)*uv.x;
  let view=selection.view;
  var tiles=selection.tiles;
  var weights=selection.weights;
  if(canopy.viewWeights.w>0.0){
    for(var i=0;i<2;i++){
      for(var j=0;j<2-i;j++){
        if(weights[j]<weights[j+1]){
          let w=weights[j];weights[j]=weights[j+1];weights[j+1]=w;
          let t=tiles[j];tiles[j]=tiles[j+1];tiles[j+1]=t;
        }
      }
    }
    let ramp=clamp(length(delta)*canopy.viewWeights.x+canopy.viewWeights.y,0.0,1.0);
    let scale=mix(canopy.viewWeights.z,canopy.viewWeights.w,ramp);
    let axisDistance=abs(view-3.5);
    let bias=(2.0/7.0)*scale*max(axisDistance.x,axisDistance.y)*(weights.x-1.0/3.0);
    let first=weights.x+bias;
    let middle=clamp(weights.y-bias*.5,0.0,1.0);
    weights=vec3(clamp(first,0.0,1.0),middle,clamp(clamp(1.0-first,0.0,1.0)-middle,0.0,1.0));
  }
  let ray=safeNormalize(card-localEye);
  let handoff=select(1.0,clamp((instanceDistance-canopy.cropRange.x)/max(1e-6,canopy.cropRange.y-canopy.cropRange.x),0.0,1.0),
    canopy.slodCenter.w==0.0&&canopy.cropRange.y>canopy.cropRange.x);
  let normalMatrix=transpose(mat3x3(cx,cy,cz))*sign(determinant);
  out.radial=transform*card;
  out.world=centerWorld+out.radial;
  out.position=frame.camera*vec4(out.world,1.0);
  out.viewDepth=out.position.w;
  out.uv0=projectTile(tiles[0],axis,card,ray,uv.x,aspect);
  out.uv1=projectTile(tiles[1],axis,card,ray,uv.x,aspect);
  out.uv2=projectTile(tiles[2],axis,card,ray,uv.x,aspect);
  out.views=vec3(dot(tiles[0],vec2(1.0,8.0)),dot(tiles[1],vec2(1.0,8.0)),dot(tiles[2],vec2(1.0,8.0)));
  out.weights=weights;
  out.xNormal=normalMatrix[0];out.yNormal=normalMatrix[1];out.zNormal=normalMatrix[2];
  out.facing=vec4(safeNormalize(normalMatrix*toward),length(transform*toward)*uv.x);
  out.crop=crop;
  out.coverage=vec2(fade,handoff);
  return out;
}
fn colorAtlasUV(tile:f32,uv:vec2<f32>)->vec2<f32>{
  return atlasUV(tile,uv,textureDimensions(canopyAtlas));
}
fn atlasNormal(value:vec4<f32>)->vec3<f32>{
  if(max(value.b,value.a)<.03*value.g||value.g<1e-5){return vec3(0.0);}
  let oct=clamp((value.ba/value.g-128.0/255.0)*(255.0/112.0),vec2(-1.0),vec2(1.0));
  let z=1.0-abs(oct.x)-abs(oct.y);
  let xy=oct+select(vec2(1.0),vec2(-1.0),oct>=vec2(0.0))*max(0.0,-z);
  return safeNormalize(vec3(xy,z))*value.g;
}
fn canopyDepthTap(uv:vec2<f32>,weight:f32)->vec4<f32>{
  let lod=${sampling.samplingLodBias}.0-${sampling.samplingLodWeight}.0*weight;
  if(canopy.cropRange.w>0.0){return textureSampleBias(canopyAtlas,canopySampler,uv,lod);}
  return textureSampleLevel(canopyAtlas,canopySampler,uv,lod);
}
fn canopyOrderedThreshold(pixel:vec2<f32>)->f32{
  let order=array(.1,.8,.5,.7,.4,.3,.6,.2,.9);
  let xy=vec2<u32>(pixel)%3u;
  return order[xy.y*3u+xy.x];
}
fn shadeCanopy(v:CanopyVertex)->vec4<f32>{
  let side=vec2(.5,0.0);
  let d0=canopyDepthTap(colorAtlasUV(v.views.x,v.uv0.xy)+side,v.weights.x);
  let d1=canopyDepthTap(colorAtlasUV(v.views.y,v.uv1.xy)+side,v.weights.y);
  let d2=canopyDepthTap(colorAtlasUV(v.views.z,v.uv2.xy)+side,v.weights.z);
  let coverage=v.weights*vec3(d0.g,d1.g,d2.g);
  let total=dot(coverage,vec3(1.0));
  let shift=clamp(2.0*dot(coverage,.5-vec3(d0.r,d1.r,d2.r))/(total+${sampling.reprojectionEpsilon}),-1.0,1.0);
  let a=colorAtlasUV(v.views.x,mix(v.uv0.xy,v.uv0.zw,shift));
  let b=colorAtlasUV(v.views.y,mix(v.uv1.xy,v.uv1.zw,shift));
  let c=colorAtlasUV(v.views.z,mix(v.uv2.xy,v.uv2.zw,shift));
  let dx=mat3x2(dpdx(a),dpdx(b),dpdx(c));
  let dy=mat3x2(dpdy(a),dpdy(b),dpdy(c));
  let value=textureSampleGrad(canopyAtlas,canopySampler,a,dx[0],dy[0])*v.weights.x+
    textureSampleGrad(canopyAtlas,canopySampler,b,dx[1],dy[1])*v.weights.y+
    textureSampleGrad(canopyAtlas,canopySampler,c,dx[2],dy[2])*v.weights.z;
  let pixel=vec2(v.position.x,frame.viewport.y-v.position.y);
  let threshold=fract(${dither.scale}*fract(dot(pixel,vec2(${dither.x},${dither.y}))));
  let regularCoverage=canopy.tintRampAndCoverage.zw;
  if(total<=0.0){discard;}
  if(regularCoverage.y>0.0){
    // The sampled alpha carries the reprojected slot-zero coverage with unit gain.
    let cover=2.0*regularCoverage.y*v.coverage.x*clamp(value.a-regularCoverage.x,0.0,1.0);
    if(cover<canopyOrderedThreshold(pixel)){discard;}
  }else{
    if(v.coverage.x<1.0&&v.coverage.x<=threshold){discard;}
    if(v.crop.x>0.0){
      let cover=2.0*v.crop.w*v.coverage.y*v.coverage.x*max(0.0,value.a-v.crop.z);
      if(cover<canopyOrderedThreshold(pixel)){discard;}
    }else if(value.a<${streetDiffuseCutoutAlpha}){discard;}
  }
  let toEye=frame.eye.xyz-v.world;
  let distance=length(toEye);
  let toward=safeNormalize(toEye);
  let tint=mix(vec3(1.0),canopy.diffuseTint.xyz,clamp((v.viewDepth-canopy.tintRampAndCoverage.x)*canopy.tintRampAndCoverage.y,0.0,1.0));
  let base=srgbColor(value.rgb/max(value.a,1e-5))*tint;
  var normal=v.facing.xyz;
  if(frame.eye.w<=0.0){
    let shade=.36+.29*abs(dot(normal,safeNormalize(vec3(-.4,.5,.8))))+.31*abs(dot(normal,toward))/(1.0+distance*.05);
    return vec4(mix(base*mix(1.0,shade,.55),vec3(.54,.67,.75),smoothstep(220.0,3600.0,distance)),1.0);
  }
  let local=atlasNormal(textureSampleGrad(canopyAtlas,canopySampler,a+side,dx[0],dy[0]))*v.weights.x+
    atlasNormal(textureSampleGrad(canopyAtlas,canopySampler,b+side,dx[1],dy[1]))*v.weights.y+
    atlasNormal(textureSampleGrad(canopyAtlas,canopySampler,c+side,dx[2],dy[2]))*v.weights.z;
  let worldNormal=mat3x3(v.xNormal,v.yNormal,v.zNormal)*local;
  if(dot(worldNormal,worldNormal)>1e-8){normal=safeNormalize(worldNormal);}
  else if(dot(normal,toward)<0.0){normal=-normal;}
  let point=v.world+toward*(v.facing.w*shift);
  // Reconstruct the crown relative to the original card center. A card
  // facing the camera should still be lit from the sun-facing side.
  let sun=frame.sunDirection.xyz;
  let offset=v.radial+toward*(v.facing.w*shift);
  let radial=safeNormalize(offset);
  let height=smoothstep(${crown.lowerHeight},${crown.upperHeight},offset.z/max(v.facing.w,sqrt(${basis.minimumEyeDistanceSquared})));
  let incidence=dot(normal,sun);
  let broad=dot(safeNormalize(mix(normal,radial,${crown.normalBlend})),sun);
  let scattered=smoothstep(${crown.sunFacingStart},${crown.sunFacingEnd},dot(radial,sun))*height;
  let diffuse=mix(max(0.,incidence),max(0.,broad),.5)+${crown.scatteredLight}*scattered;
  let receiver=point+sun*(v.facing.w*${crown.shadowOffset});
  let sunlit=fadeSunShadow(shadowVisibility(receiver,normal,sun),sun.z)*cloudSunVisibility(point);
  let ambient=unoccludedAmbientIrradiance(normal)*mix(${crown.minimumSky},1.,height);
  let back=max(0.0,-incidence)*smoothstep(${leaf.start},${leaf.end},dot(-toward,frame.sunDirection.xyz));
  let light=ambient+surfaceSunlight(point.z)*sunlit*(vec3(diffuse)+vec3(${leaf.red},1.0,${leaf.blue})*(${leaf.strength}*back));
  let linear=linearColor(base)*light;
  let haze=mix(frame.horizon.xyz,frame.zenith.xyz,.15*max(0.0,-toward.z));
  return vec4(mix(displaySceneRadiance(linear),haze,atmosphereHaze(distance,v.world.z)),1.0);
}
@fragment fn fragmentCanopy(v:CanopyVertex)->SceneFragment{
  let color=shadeCanopy(v);
  if(interiorPortalEnabled&&!insideInteriorPortal(v.position.xy,frame.viewport.xy)){discard;}
  return sceneFragment(color);
}
`;

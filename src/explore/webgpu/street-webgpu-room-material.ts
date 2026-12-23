import type { StreetRoomMaterial } from "../assets/street-mesh-types";
import { roomVertexFrame } from "../materials/street-material-constants";

export const streetRoomSamplerBinding = 10;
export const streetWebgpuRoomParameterFloats = 56;

export function roomParameters(
  material: StreetRoomMaterial,
  projection: boolean,
  layers: readonly unknown[] | undefined,
  light: boolean,
  normal: boolean,
) {
  const data = new Float32Array(streetWebgpuRoomParameterFloats);
  data.set(material.parameters);
  data[7] = material.curvedScale ?? 0;
  data[12] = Number(projection);
  if (material.fixedSize) data.set(material.fixedSize, 13);
  const optics = material.optics;
  if (optics) {
    data.set(optics.density.slice(0, 3), 4);
    data.set(optics.absorption, 8);
    data.set(optics.emission, 16);
    data.set(optics.refraction, 20);
    data[22] = Number(normal);
    data[23] = Number(light);
    if (optics.uvBounds) data.set(optics.uvBounds, 24);
    data.set(optics.coating ?? [0, 1, 1, 0], 28);
    data.set(optics.response, 32);
    data.set(
      [Number(!!optics.coating), Number(optics.baseSecondary), optics.baseTint, optics.density[3]],
      36,
    );
    if (layers) for (let i = 0; i < 5; i++) data[40 + i] = Number(!!layers[i]);
    data[45] = Number(optics.refractionEnabled);
    data[46] = Number(!!layers?.[5]);
    data.set(optics.coverage ?? [1, 1, 1, 0], 48);
  } else if (layers && material.glass) {
    data.set(material.glass.density, 4);
    data.set(material.glass.absorption, 8);
  }
  return data;
}

// The viewer normalizes sunlight before shading. Convert the independent
// room emitters to the same working space before applying camera exposure.
// This substitutes for the live view's adaptation and diffuse-depth gain.
const roomLighting = {
  dayStops: 4,
  nightStops: 2,
  twilightStart: -0.14,
  twilightEnd: 0.22,
  diffuseGain: 1,
  diffuseFloor: 0.025,
  projectionBorder: 0.1,
  coatingCutoff: 0.02,
  minimumCosine: 0.0001,
} as const;

export const streetWebgpuRoomShader = `
struct RoomMaterial {
  state: vec4<f32>,
  density: vec4<f32>, // glass density, optional curved box scale
  absorption: vec4<f32>,
  flags: vec4<f32>, // projection ready, optional fixed depth/scale/height
  emission: vec4f, // intensity, projected intensity, angular exponent, absorption tint
  refraction: vec4f, // refractive index, normal strength, normal ready, light ready
  uvBounds: vec4f, // second UV midpoint, half-range
  coating: vec4f, // second UV selector, tile scale, tint
  response: vec4f, // base color mode, coating opacity mode, curtain gain, tint mask
  layers: vec4f, // layered, base UV selector, palette weight, mask density
  available: vec4f, // base, coating, tint and base material mask
  coatingMask: vec4f, // coating mask ready, transmission enabled, coating tint ready, reserved
  coverage: vec4f, // control gain, inverse contrast squared, placement gain, offset
  arrival: vec4f, // light, coating, projection and normal fade deadlines in ms
}
@group(2) @binding(0) var<uniform> room: RoomMaterial;
@group(2) @binding(1) var roomCube: texture_cube<f32>;
@group(2) @binding(2) var roomProjection: texture_2d<f32>;
@group(2) @binding(3) var roomCoatTint: texture_2d<f32>;
@group(2) @binding(4) var roomGlassLayer: texture_2d<f32>;
@group(2) @binding(5) var roomGlassTint: texture_2d<f32>;
@group(2) @binding(6) var roomGlassMask: texture_2d<f32>;
@group(2) @binding(7) var roomGlassLayerMask: texture_2d<f32>;
@group(2) @binding(8) var roomLight: texture_cube<f32>;
@group(2) @binding(9) var roomNormal: texture_2d<f32>;
@group(2) @binding(${streetRoomSamplerBinding}) var roomCubeSampler: sampler;

struct RoomVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) world: vec3<f32>,
  @location(2) normal: vec3<f32>,
  @location(3) tint: vec4<f32>,
  @location(4) @interpolate(flat) material: f32,
  @location(5) @interpolate(flat) dimensions: vec4<f32>,
  @location(6) @interpolate(flat) size: vec2<f32>,
  @location(7) anchor: vec2<f32>,
  @location(8) tangent: vec3<f32>,
  @location(9) bitangent: vec3<f32>,
  @location(10) @interpolate(flat) center: vec3<f32>,
  @location(11) coatingUV: vec2f,
  @location(12) paneU: vec3f,
  @location(13) paneV: vec3f,
}
@vertex fn vertexRoom(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(4) anchor: vec2<f32>, @location(5) size: vec2<f32>, @location(6) dimensions: vec4<f32>,
  @location(7) tangent: vec4<f32>, @location(8) bitangent: vec4<f32>,
  @location(9) controls: vec4f) -> RoomVertex {
  let v=buildVertex(point,uv,normal,tint,0u);
  let center=(v.world-frame.eye.xyz)+vec3(-anchor.x,anchor.y-1.0,-size.x);
  let packed=u32(round(controls.y*255.0))|(u32(round(controls.z*255.0))<<8u);
  let angle=f32(packed&${roomVertexFrame.angleMask}u)*${(2 * Math.PI) / roomVertexFrame.angleMask};
  let hand=select(1.,-1.,(packed&${roomVertexFrame.negativeHand}u)!=0u);
  let n=safeNormalize(v.normal);
  let paneU=safeNormalize(cos(angle)*tangent.xyz+sin(angle)*bitangent.xyz);
  let paneV=hand*safeNormalize(cross(paneU,n));
  return RoomVertex(v.position,v.uv,v.world,n,vec4f(linearColor(tint.rgb),tint.a),v.material,dimensions,size,anchor,tangent.xyz,bitangent.xyz,center,vec2f(tangent.w,bitangent.w),paneU,paneV);
}

fn paneNormal(n:vec3f,u:vec3f,t:vec3f,encoded:vec2f,strength:f32)->vec3f {
  let xy=2.*encoded-vec2f(1.);
  let z=sqrt(max(${roomLighting.minimumCosine},1.-dot(xy,xy)));
  return safeNormalize(z*n+strength*(xy.x*u+xy.y*t));
}
fn transmittedRay(incident:vec3f,outer:vec3f,inner:vec3f,index:f32)->vec3f {
  // The two crossings see different normals. Total internal reflection
  // at the second crossing retains the first ray for the room intersection.
  let first=refract(incident,outer,1./index);
  let second=refract(first,inner,index);
  return select(first,second,dot(second,second)>0.);
}
fn paneTransmission(exterior:vec3f,mask:f32,cosine:f32)->vec3f {
  let incidence=max(${roomLighting.minimumCosine},abs(cosine));
  let base=max(0.,room.density.x+room.layers.w*mask);
  let scale=select(incidence,1./incidence,room.density.z>0.);
  let density=max(0.,mix(base,min(room.density.y,base*scale),abs(room.density.z)));
  let extinction=room.absorption.rgb*(vec3f(1.)-room.emission.w*exterior);
  return exp(-density*extinction);
}
fn projectedGain(alpha:f32)->f32 {
  // The range above full coverage encodes additional light, not opacity.
  if(alpha<=room.state.w){return 1.;}
  return .96616137+.0000115622297*exp2(22.959801*alpha);
}
fn curtainWeight(alpha:f32)->f32 {
  let shoulder=40./255.;
  if(alpha>shoulder){return .1*(1.-saturate((alpha-shoulder)*(255./215.)));}
  if(alpha>0. && alpha<shoulder){return 1.-.9*saturate(alpha*(255./40.));}
  return 1.;
}
fn curtainTint(alpha:f32)->f32 {
  let fabric=saturate((alpha-.19607)*1.24388945);
  return fabric+select(0.,.4,alpha>25./255. && alpha<45./255.);
}
struct PaneSamples {
  base:vec4f,
  coating:vec4f,
  clear: f32,
  tint: vec2f,
  masks:vec2f,
  weight:f32,
}
struct WindowResponse {
  diffuse:vec3f,
  emitted:vec3f,
}
fn roomResponse(exterior:vec3f,mask:f32,cosine:f32,curtain:f32,coat:f32,clear:f32,weight:f32,
    color:vec3f,light:vec3f,projected:vec4f,depth:vec2f,border:f32)->WindowResponse {
  let opacity=saturate(projected.a/max(room.state.w,1e-6));
  let falloff=saturate(vec2f(1.)-depth/max(room.absorption.w,1e-6));
  let gain=mix(vec2f(${roomLighting.diffuseFloor}),vec2f(${roomLighting.diffuseGain}.),falloff*falloff);
  let diffuse=mix(color*gain.x,projected.rgb*gain.y,opacity);
  // Fade the foreground layer back to the walls at the edge of the box.
  let blend=opacity*select(1.,border,curtain>0.);
  let albedo=mix(color,projected.rgb,blend);
  let radiance=mix(light,vec3f(room.emission.y*projectedGain(projected.a)),blend);
  let single=room.layers.x==0.;
  let layeredOpacity=room.response.y==1.;
  var filterColor=curtainTint(curtain);
  var through=saturate(1.-curtain)*clear;
  var coverage=1.-coat;
  if(single){
    coverage=select(1.,1.-room.response.x*curtain,layeredOpacity);
  }
  if(layeredOpacity && room.coatingMask.y!=0.){
    let opticalAlpha=select(coat,1.-coverage,single);
    let amount=saturate((opticalAlpha-40./255.)*(255./215.));
    let visible=1.-amount;
    through*=visible*visible*visible;
    filterColor=mix(filterColor,amount,select(weight,1.,single));
  }
  let dim=select(1.,room.response.z*curtainWeight(curtain),room.response.z>=0. && curtain>.05);
  var angle=1.;
  if(room.emission.z>0.){angle=pow(saturate(cosine),room.emission.z);}
  let tint=mix(vec3f(1.),exterior,room.emission.w);
  let transmission=paneTransmission(exterior,mask,cosine);
  // Incident facade light crosses the glass twice. Local emitters cross once.
  let reflected=mix(exterior,transmission*transmission*mix(exterior,diffuse,through),coverage);
  let emission=room.emission.x*angle*dim*through*tint*transmission*radiance*mix(albedo,exterior,filterColor);
  return WindowResponse(reflected,emission);
}
fn coatingWeight(value:f32,alpha:f32)->f32 {
  let gain=room.coverage;
  let coverage=saturate(value*gain.x);
  let shaping=max(.01,mix(gain.y,1.,coverage));
  return alpha*saturate(saturate(coverage/shaping)*gain.z+gain.w);
}
fn readPane(v:RoomVertex,baseUv:vec2f,coatUv:vec2f,sampled:vec4f)->PaneSamples {
  let single=room.layers.x==0.;
  let base=select(vec4f(linearColor(sampled.rgb),sampled.a),sampled,room.available.x!=0.);
  var coat=vec4f(0.);
  var clear=1.;
  if(single && room.available.x!=0.){
    clear=step(${roomLighting.coatingCutoff},1.-textureSampleLevel(diffuse,baseSampler,baseUv,0.).a);
  }else if(!single && room.available.y!=0.){
    coat=textureSample(roomGlassLayer,baseSampler,coatUv);
    let amount=materialArrival(room.arrival.y);
    coat.a*=amount;
    let open=1.-textureSampleLevel(roomGlassLayer,baseSampler,coatUv,0.).a;
    clear=mix(1.,step(${roomLighting.coatingCutoff},open),amount);
  }
  var tint=vec2f(1.);
  if(room.available.z!=0.){tint.x=textureSample(roomGlassTint,baseSampler,baseUv).a;}
  if(room.coatingMask.z!=0.){tint.y=textureSample(roomCoatTint,baseSampler,coatUv).a;}
  var mask=vec2f(0.,.1);
  if(room.available.w!=0.){mask=textureSample(roomGlassMask,baseSampler,baseUv).rg;}
  let weight=coatingWeight(v.tint.a,coat.a);
  if(!single && room.coatingMask.x!=0.){
    mask=mix(mask,textureSample(roomGlassLayerMask,baseSampler,coatUv).rg,weight);
  }
  return PaneSamples(base,coat,clear,tint,mask,weight);
}

fn foldRoomCoordinate(coordinate:f32,extent:f32,copies:f32) -> f32 {
  let unit=2.0*coordinate*copies/extent;
  let periodic=2.0*fract(.5*unit)-1.0;
  let even=copies-2.0*floor(.5*copies)==0.0;
  return select(2.0*fract(.5*(unit+1.0))-1.0,select(periodic,unit,!even),even||(unit>=-1.0&&unit<=1.0));
}
struct RoomCoordinates {
  ray: vec3<f32>,
  unfolded: vec3f,
  projection: vec2<f32>,
  unwrapped: vec2<f32>,
  path: f32,
  projectedDepth: f32,
  insideProjection: bool,
  valid: bool,
  border: f32,
}
fn rotateRoom(value:vec3f,turns:u32)->vec3f {
  if(turns==1u){return vec3f(-value.y,value.x,value.z);}
  if(turns==2u){return vec3f(-value.xy,value.z);}
  if(turns==3u){return vec3f(value.y,-value.x,value.z);}
  return value;
}
fn roomCoordinates(v:RoomVertex,relative:vec3<f32>,eyeRay:vec3<f32>) -> RoomCoordinates {
  // With per-pane sizing the low two red bits select the cube rotation.
  // Constant-size materials instead use green for the quarter turn.
  let fixed=room.flags.z>0.0;
  let curved=room.density.w>0.0;
  let red=u32(round(255.0*v.dimensions.r));
  let rows=1.0+select(f32(red>>2u),round(31.875*v.dimensions.r),fixed);
  let turns=select(red&3u,u32(round(3.0*v.dimensions.g)),fixed);
  let scale=select(select(1.0-v.size.y,room.flags.z,fixed),room.density.w,curved);
  let depth=select(5.0*v.dimensions.g,room.flags.y,fixed);
  let height=select(select(v.size.x,room.flags.w,fixed),1.0,curved);
  let columns=round(20.0*v.dimensions.a);
  let rawExtent=scale*vec3(depth*rows,columns,room.state.y*height);
  let extent=max(rawExtent,vec3(1e-7));
  let n=v.normal;
  let u=v.tangent;
  let t=v.bitangent;
  let surface=u*(v.anchor.x-.5)*extent.y+t*(v.anchor.y-.5)*scale;
  var offset=-relative+surface;
  var boxOrigin=offset+.5*extent.x*n;
  var localFrame=transpose(mat3x3(n/extent.x,u/extent.y,-t/extent.z));
  var toWorld=mat3x3(n*extent.x,u*extent.y,-t*extent.z);
  if(curved){
    // Intersect the same upright volume across the bend. The first two
    // extents exchange roles for the intersection only, before repetition.
    let c=cos(v.size.y);
    let s=sin(v.size.y);
    let x=vec3f(c,s,0.);
    let y=vec3f(-s,c,0.);
    localFrame=transpose(mat3x3(x/extent.y,y/extent.x,vec3(0.0,0.0,1.0/extent.z)));
    toWorld=mat3x3(x*extent.y,y*extent.x,vec3f(0.,0.,extent.z));
    offset=-v.center;
    boxOrigin=offset;
  }
  let origin=localFrame*boxOrigin;
  let localRay=localFrame*eyeRay;
  let direction=safeNormalize(localRay);
  let side=select(vec3(-1.0),vec3(1.0),direction>vec3(0.0));
  let divisor=side*max(abs(direction),vec3(1e-7));
  let nearTime=(-.5*side-origin)/divisor;
  let farTime=(.5*side-origin)/divisor;
  let nearHit=max(nearTime.x,max(nearTime.y,nearTime.z));
  let farHit=min(farTime.x,min(farTime.y,farTime.z));
  let far=origin+direction*farHit;
  let farWorld=toWorld*far;
  // Use eye distances to the two world-space hits. Subtracting ray times
  // instead changes the falloff when the eye is inside a curved room.
  let nearWorld=toWorld*(origin+direction*nearHit);
  let path=length(farWorld-boxOrigin)-length(nearWorld-boxOrigin);
  let widthRepeat=select(max(1.0,room.state.x+columns-1.0),room.state.x*columns,room.state.x>=1.0);
  let hit=select(vec3(dot(farWorld,n),dot(farWorld,u),-dot(farWorld,t)),far*extent.yxz,curved);
  var ray=vec3(foldRoomCoordinate(hit.x,extent.x,rows),
    foldRoomCoordinate(hit.y,extent.y,widthRepeat),
    foldRoomCoordinate(hit.z,extent.z,room.state.y));
  if(farHit==farTime.x){ray.x=side.x;}
  else if(farHit==farTime.y){ray.y=side.y;}
  else{ray.z=side.z;}
  let projectionOrigin=localFrame*(offset+n*(room.state.z*extent.x/rows));
  let middle=projectionOrigin-direction*(projectionOrigin.x/divisor.x);
  // Each pair of blue codes shares one quadrant of a 2x2 atlas.
  // Odd codes mirror horizontally. 255 suppresses only the projection.
  let blue=u32(round(v.dimensions.b*255.0));
  let code=select(select(blue/15u,9u,blue>150u),0u,blue==255u);
  let cell=code>>1u;
  let quadrant=vec2(select(0.0,1.0,cell==1u||cell>=3u),select(0.0,1.0,cell>=2u));
  let unwrapped=vec2(widthRepeat*(middle.y+.5),room.state.y*(.5-middle.z));
  let tile=fract(unwrapped);
  let uv=.5*(quadrant+vec2(select(tile.x,1.0-tile.x,(code&1u)!=0u),tile.y));
  let inside=blue!=255u&&abs(middle.y)<.5&&abs(middle.z)<.5;
  let valid=room.state.y>0.0&&all(rawExtent>vec3(0.0))&&farHit>=max(0.0,nearHit);
  let border=saturate((vec2f(.5)-abs(middle.yz))/${roomLighting.projectionBorder});
  return RoomCoordinates(rotateRoom(ray,turns),rotateRoom(hit,turns),uv,unwrapped,path,scale*room.state.z,inside,valid,border.x*border.y);
}
@fragment fn fragmentRoom(v:RoomVertex) -> SceneFragment {
  let relative=v.world-frame.eye.xyz;
  let eyeRay=safeNormalize(relative);
  let secondUv=room.uvBounds.xy+v.coatingUV*room.uvBounds.zw;
  let baseUv=select(v.uv,secondUv,room.layers.y!=0.);
  let uv=select(v.uv,secondUv,room.coating.x!=0.);
  let coatUv=vec2f(uv.x*room.coating.y,1.-(1.-uv.y)*room.coating.z);
  let normalUv=select(baseUv,coatUv,room.layers.x!=0.);
  let n=safeNormalize(v.normal);
  var outer=n;
  if(room.refraction.z!=0.){
    let encoded=textureSample(roomNormal,baseSampler,normalUv).rg;
    outer=paneNormal(n,v.paneU,v.paneV,encoded,room.refraction.y*materialArrival(room.arrival.w));
  }
  var ray=eyeRay;
  var origin=relative;
  let index=room.refraction.x;
  if(index>0. && index!=1. && room.refraction.z!=0.){
    let refracted=transmittedRay(eyeRay,outer,n,index);
    if(dot(refracted,refracted)>0.){
      let amount=materialArrival(room.arrival.w);
      ray=mix(eyeRay,refracted,amount);
      origin=(1.+amount)*relative;
    }
  }
  let coords=roomCoordinates(v,origin,ray);
  // A room repeat jumps from +1 to -1 on a cube face. Take gradients of
  // the continuous hit before folding to keep lamps out of adjacent tiles.
  let dx=dpdx(coords.unfolded);
  let dy=dpdy(coords.unfolded);
  let color=textureSampleGrad(roomCube,roomCubeSampler,coords.ray,dx,dy).rgb;
  var light=vec3f(0.);
  if(room.refraction.w!=0.){
    light=textureSampleGrad(roomLight,roomCubeSampler,coords.ray,dx,dy).rgb*materialArrival(room.arrival.x);
  }
  // Differentiate before wrapping a tile or mirroring its UV.
  let projection=textureSampleGrad(roomProjection,baseSampler,coords.projection,
    dpdx(coords.unwrapped),dpdy(coords.unwrapped));
  var projected=select(vec4f(0.),projection,room.flags.x>0. && coords.insideProjection);
  projected.a*=materialArrival(room.arrival.z);
  let sampled=textureSample(diffuse,baseSampler,select(v.uv,baseUv,room.available.x!=0.));
  let inputs=readPane(v,baseUv,coatUv,sampled);
  let base=inputs.base;
  let layer=inputs.coating;
  let mask=saturate(1.-inputs.tint.x-room.response.w);
  let tint=vec2f(1.)-room.response.w*(vec2f(1.)-inputs.tint);
  let under=base.rgb*mix(vec3f(1.),v.tint.rgb,tint.x*room.layers.z);
  let coating=layer.rgb*mix(vec3f(1.),v.tint.rgb,tint.y*room.coating.w);
  let swap=room.layers.x!=0. && room.response.x==1. && inputs.weight!=0.;
  let exterior=mix(under,coating,select(inputs.weight,materialArrival(room.arrival.y),swap))*(1.-saturate(inputs.masks.x));
  let cosView=dot(-eyeRay,n);
  let result=roomResponse(exterior,mask,cosView,base.a,layer.a,inputs.clear,inputs.weight,
    color,light,projected,vec2f(coords.path,coords.projectedDepth),coords.border);
  let normal=safeNormalize(mix(n,outer,select(inputs.weight,1.,room.layers.x==0.)));
  let roughness=filteredRoughness(normal,inputs.masks.y);
  let daylight=smoothstep(${roomLighting.twilightStart},${roomLighting.twilightEnd},frame.sunDirection.z);
  let adaptation=exp2(-mix(${roomLighting.nightStops}.,${roomLighting.dayStops}.,daylight));
  let mapped=coords.valid && room.refraction.x>0.;
  let pane=PaneLight(result.diffuse,result.emitted*adaptation,roughness,mapped);
  let simple=mix(color,projected.rgb,saturate(projected.a/max(room.state.w,1e-6)));
  let curtain=select(0.,sampled.a,surfaceMaterial.flags.x!=0u);
  let interior=vec4f(simple,select(0.,select(1.-curtain,1.,mapped && frame.eye.w!=0.),coords.valid));
  let surface=Vertex(v.position,v.uv,v.world,v.normal,v.tint,v.material,0u,vec4(0.0,0.0,0.0,1.0),vec4f(v.anchor,v.size),v.bitangent,v.dimensions,vec4f(v.uv,0.0,0.0),
    vec4(v.tangent,0.0),vec4(v.bitangent,0.0),vec4f(0.0,1.0,0.0,0.0),1.0);
  let fallback=select(sampled,vec4f(srgbColor(sampled.rgb),sampled.a),room.available.x!=0.);
  return sceneFragment(shadeSurfaceLight(surface,fallback,surfaceMaterial.flags.x!=0u,false,normal,true,interior,false,unresolvedPlant,dryGround,pane));
}
`;

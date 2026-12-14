import { filmicShader } from "./street-webgpu-display";
import { streetSkyScatteringAltitudes } from "../environment/street-sky-scattering";
import {
  streetSkyEnvironment,
  streetCloudVolume,
  streetCloudShadow,
} from "../environment/street-sky-constants";

const fullscreen = `
struct Screen { @builtin(position) position: vec4<f32>, @location(0) point: vec2<f32> }
fn fullscreenVertex(index: u32, depth: f32) -> Screen {
  let point=vec2(f32((index<<1u)&2u),f32(index&2u))*2.0-1.0;
  return Screen(vec4(point,depth,1.0),point);
}
`;
const tonemap = `
fn linearColor(c: vec3<f32>) -> vec3<f32> {
  return select(c/12.92,pow((c+.055)/1.055,vec3(2.4)),c>=vec3(.04045));
}
fn srgbColor(c: vec3<f32>) -> vec3<f32> {
  return select(c*12.92,1.055*pow(c,vec3(1.0/2.4))-.055,c>=vec3(.0031308));
}
fn encodeSkyRadiance(color: vec3<f32>) -> vec3<f32> {
  let linear=linearColor(color);
  return linear/max(vec3(.11),1.0-${streetSkyEnvironment.displayRadianceShoulder}*linear);
}
fn displaySkyRadiance(radiance: vec3<f32>) -> vec3<f32> {
  return srgbColor(radiance/(1.0+${streetSkyEnvironment.displayRadianceShoulder}*radiance));
}
`;

const lastScatter = streetSkyScatteringAltitudes - 1;
const { densitySlices, profiles, controlsPerProfile } = streetCloudVolume;
export const streetWebgpuCloudShadowWorkgroupSide = 8;
const skyBake = `
${fullscreen}
${tonemap}
struct Atmosphere {
  sun: vec4<f32>,
  sunlight: vec4<f32>,
  skyLight: vec4<f32>,
  horizon: vec4<f32>,
  zenith: vec4<f32>,
  observer: vec4<f32>,
  cloudLayer: vec4<f32>,
  cloudShape: vec4<f32>,
  noiseWeights: vec4<f32>,
  rayleigh: vec4<f32>,
  mie: vec4<f32>,
  absorption: vec4<f32>,
  flags: vec4<f32>,
  cloudFrequency: vec4<f32>,
  cloudWarp: vec4<f32>,
  cloudContrast: vec2<f32>,
  fullScattering: f32,
  shadowExtinction: f32,
  scatter: array<vec4<f32>,${streetSkyScatteringAltitudes}>,
  nativeShapes: array<vec4<f32>,${profiles * controlsPerProfile}>,
  shadowDensity:vec4f,
  cloudPlacementKm:vec4f,
}
@group(0) @binding(0) var<uniform> sky: Atmosphere;
@group(0) @binding(1) var cloudNoise: texture_3d<f32>;
@group(0) @binding(2) var nativeDensity: texture_3d<f32>;
@group(0) @binding(3) var nativeNoise: texture_3d<f32>;
@group(0) @binding(4) var repeatVolume: sampler;
@group(0) @binding(5) var densitySampler: sampler;
@group(0) @binding(6) var<uniform> shadowRegion: vec4<f32>;
@group(0) @binding(7) var<storage,read_write> cloudMask: array<f32>;

fn grain(point: vec3<f32>) -> f32 {
  var p=fract(point*.1031);
  p+=dot(p,p.yxz+33.33);
  return fract((p.x+p.y)*p.z);
}
fn atmosphere(direction: vec3<f32>) -> vec3<f32> {
  let elevation=clamp(direction.z,0.0,1.0);
  let alignment=max(dot(direction,sky.sun.xyz),0.0);
  return mix(sky.horizon.xyz,sky.zenith.xyz,pow(elevation,.42))+sky.sunlight.xyz*pow(alignment,20.0)*.16;
}
fn valueNoise(p: vec2<f32>) -> f32 {
  let cell=floor(p);
  var f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(grain(vec3(cell,0.0)),grain(vec3(cell+vec2(1,0),0.0)),f.x),
    mix(grain(vec3(cell+vec2(0,1),0.0)),grain(vec3(cell+vec2(1,1),0.0)),f.x),f.y);
}
fn cloudDensity(p: vec2<f32>) -> f32 {
  return valueNoise(p)*.54+valueNoise(p*2.07+8.2)*.26+
    valueNoise(p*4.13-3.6)*.13+valueNoise(p*8.27+2.3)*.07;
}
fn cloudyAtmosphere(direction: vec3<f32>, clear: vec3<f32>) -> vec3<f32> {
  if (direction.z<=.018||sky.sun.w<=0.0) { return clear; }
  var p=direction.xy/(direction.z+.17)*2.25+vec2(7.6,4.2)+sky.observer.xy*1.38;
  p+=(vec2(valueNoise(p*.53),valueNoise(p*.47+4.8))-.5)*1.22;
  let shape=cloudDensity(p)*.77+valueNoise(p*.59+31.0)*.23;
  let occluder=cloudDensity(p+sky.sun.xy*.27)*.77+valueNoise(p*.59+31.0)*.23;
  let bias=(sky.sun.w-.55)*.34;
  let opticalDepth=5.7*smoothstep(.43-bias,.73-bias,shape);
  let cover=(1.0-exp(-opticalDepth))*smoothstep(.018,.12,direction.z);
  let rim=smoothstep(-.08,.12,shape-occluder);
  let radiance=sky.skyLight.xyz*(.74+.16*rim)+sky.sunlight.xyz*(.11+.35*rim)*exp(-opticalDepth*.12);
  let cloud=mix(srgbColor(radiance/(1.0+.27*radiance)),sky.horizon.xyz,.28*(1.0-smoothstep(.05,.33,direction.z)));
  return mix(clear,cloud,cover*smoothstep(0.0,.2,sky.sun.w));
}
fn scatterClearSky(direction: vec3<f32>, fallback: vec3<f32>) -> vec3<f32> {
  let height=sky.flags.x;
  let hdr=sky.flags.y>0.0;
  if (height<=0.0||sky.sun.z<-.12) { return select(fallback,encodeSkyRadiance(fallback),hdr); }
  let radius=sky.cloudLayer.w;
  let tangent=max(0.0,direction.z)*radius;
  let shell=height*(2.0*radius+height);
  let end=shell/(sqrt(tangent*tangent+shell)+tangent);
  let asymmetry=sky.absorption.w;
  let mu=dot(direction,sky.sun.xyz);
  let rayPhase=.0596831*(1.0+mu*mu);
  let miePhase=.1193662*(1.0-asymmetry*asymmetry)*(1.0+mu*mu)/
    ((2.0+asymmetry*asymmetry)*pow(max(.001,1.0+asymmetry*asymmetry-2.0*asymmetry*mu),1.5));
  let ray=sky.rayleigh.rgb;
  let mie=sky.mie.rgb;
  let extinction=mie+sky.absorption.rgb;
  let scale=vec2(sky.rayleigh.a,sky.mie.a);
  var viewColumn=vec2(0.0);
  var radiance=vec3(0.0);
  var start=0.0;
  for (var i=0; i<20; i++) {
    let u=f32(i+1)/20.0;
    let next=end*u*u;
    let distance=(start+next)*.5;
    let position=direction*distance+vec3(0.0,0.0,radius);
    let altitude=distance*(2.0*tangent+distance)/(length(position)+radius);
    let density=exp(-altitude/scale);
    let local=density*(next-start);
    let solar=dot(position,sky.sun.xyz)/(radius+altitude);
    if (solar>-sqrt(2.0*altitude/radius)) {
      let airMass=2.0/(max(0.0,solar)+sqrt(solar*solar+2.0*scale/radius));
      let column=viewColumn+local*.5+density*scale*airMass;
      radiance+=exp(-ray*column.x-extinction*column.y)*(ray*(rayPhase*local.x)+mie*(miePhase*local.y));
    }
    if (hdr) {
      let v=clamp(sqrt(altitude/height)*${lastScatter}.0,0.0,${lastScatter}.0);
      let level=u32(v);
      let multiple=mix(sky.scatter[level].rgb,sky.scatter[min(level+1u,${lastScatter}u)].rgb,fract(v));
      let column=viewColumn+local*.5;
      radiance+=exp(-ray*column.x-extinction*column.y)*(ray*local.x+mie*local.y)*multiple;
    }
    viewColumn+=local;
    start=next;
  }
  let daylight=smoothstep(-.09,.16,sky.sun.z);
  let direct=radiance*sky.sunlight.xyz*11.0;
  let legacyWeight=${streetSkyEnvironment.legacyScatteringWeight};
  if (hdr) {
    let scatteringWeight=select(legacyWeight,1.0,sky.fullScattering>0.0);
    return mix(encodeSkyRadiance(fallback),direct,scatteringWeight*daylight);
  }
  return mix(fallback,mix(fallback,displaySkyRadiance(direct),legacyWeight),daylight);
}
fn cloudVolumeNoise(p: vec3<f32>) -> f32 {
  var cell=floor(p);
  var f=fract(p);
  f=f*f*(3.0-2.0*f);
  let a=mix(mix(grain(cell),grain(cell+vec3(1,0,0)),f.x),
    mix(grain(cell+vec3(0,1,0)),grain(cell+vec3(1,1,0)),f.x),f.y);
  cell.z+=1.0;
  let b=mix(mix(grain(cell),grain(cell+vec3(1,0,0)),f.x),
    mix(grain(cell+vec3(0,1,0)),grain(cell+vec3(1,1,0)),f.x),f.y);
  return mix(a,b,f.z);
}
fn cloudBillow(p: vec3<f32>) -> f32 {
  if (sky.flags.z>0.0) {
    let shape=textureSampleLevel(cloudNoise,repeatVolume,p*.159,0.0).rg;
    return clamp(shape.r*.83+shape.g*.17-.065,0.0,1.0);
  }
  return cloudVolumeNoise(p);
}
fn nativeCloudVolume(point: vec3<f32>, altitude: f32,screenCloud: bool) -> f32 {
  var position=point+sky.cloudPlacementKm.xyz;
  let profiles=textureSampleLevel(nativeDensity,densitySampler,vec3(position.xy/32.0+.5,
    (altitude*${densitySlices}.0+1.0)/${densitySlices + 2}.0),0.0);
  if (all(profiles<=vec4(0.0))) { return 0.0; }
  let distance=select(0.0,length(position-sky.observer.xyz),screenCloud);
  let gate=clamp((distance-sky.cloudWarp.x)*sky.cloudWarp.y,0.0,1.0);
  if (gate>0.0) {
    let magnitudes=vec4(sky.nativeShapes[4].w,sky.nativeShapes[9].w,sky.nativeShapes[14].w,sky.nativeShapes[19].w);
    let amplitude=gate*dot(profiles,magnitudes)/dot(profiles,vec4(1.0));
    let warp=(textureSampleLevel(nativeNoise,repeatVolume,position*sky.cloudWarp.z,0.0).rg-.5)*amplitude;
    position+=vec3(warp.x,warp.y,warp.x);
  }
  let noiseLevel=select(${streetCloudVolume.shadowNoiseMip}.0,0.0,screenCloud);
  let n0=2.0*textureSampleLevel(nativeNoise,repeatVolume,position*sky.cloudFrequency.x,noiseLevel).rg-1.0;
  let n1=2.0*textureSampleLevel(nativeNoise,repeatVolume,position*sky.cloudFrequency.y,noiseLevel).rg-1.0;
  var n2=vec2(0.0);
  if (screenCloud && distance<10.0) { n2=2.0*textureSampleLevel(nativeNoise,repeatVolume,position*sky.cloudFrequency.z,0.0).rg-1.0; }
  let red=vec3(n0.r,n1.r,n2.r);
  let green=vec3(n0.g,n1.g,n2.g);
  var density=0.0;
  for (var i=0u; i<${profiles}u; i++) {
    let p=clamp(32.0*altitude,0.0,1.0)*profiles[i];
    if (p<=0.0) { continue; }
    let shape=i*${controlsPerProfile}u;
    let r=sky.nativeShapes[shape+2u];
    let g=sky.nativeShapes[shape+3u];
    let gate=sky.nativeShapes[shape+4u];
    let w=mix(sky.nativeShapes[shape],sky.nativeShapes[shape+1u],clamp(altitude*gate.z+gate.y,0.0,1.0));
    let raw=select(sky.shadowDensity[i],1.0,screenCloud)*max(0.0,w.w*clamp(gate.x*p,0.0,1.0)*(dot(w.xyz,red*r.xyz+green*g.xyz)+mix(r.w,g.w,p)));
    density=max(density,raw*mix(.15,1.0,clamp(1.25*abs(p-raw)-.25,0.0,1.0)));
  }
  return min(density,1.0);
}
fn cloudVolume(position: vec3<f32>, octaves: f32,screenCloud: bool) -> f32 {
  let altitude=(position.z-sky.cloudLayer.x)/(sky.cloudLayer.y-sky.cloudLayer.x);
  if (altitude<=0.0||altitude>=1.0) { return 0.0; }
  if (sky.flags.w>0.0) { return nativeCloudVolume(position,altitude,screenCloud); }
  var plane=position.xy*1.38+vec2(7.2,4.2);
  let curl=vec2(valueNoise(plane*.37+1.7),valueNoise(plane*.45+13.2))-.5;
  plane+=curl*2.3;
  let rotated=vec2(dot(plane,vec2(.61,.79)),dot(plane,vec2(-.79,.61)));
  let masses=valueNoise(plane)*.72+valueNoise(rotated*1.81+9.4)*.28;
  let threshold=mix(.77,.34,smoothstep(0.0,1.0,sky.sun.w))-.03*sky.cloudShape.x;
  let body=(masses-threshold)*3.65;
  if (body<-.36) { return 0.0; }
  let p=vec3(rotated*1.38+curl*sky.cloudShape.y,altitude*2.48+masses*1.12+11.6);
  let weights=sky.noiseWeights.xyz;
  var third=.5;
  if (octaves>2.0) { third=cloudBillow(p*4.12-3.0); }
  let billows=dot(weights,vec3(cloudBillow(p),cloudBillow(p*2.11+7.8),third))/max(.01,dot(weights,vec3(1.0)));
  let height=mix(.31,.94,smoothstep(-.05,.62,body+(billows-.5)*.39));
  let envelope=smoothstep(0.0,.10,altitude)*(1.0-smoothstep(height*mix(.56,.66,sky.cloudShape.x),height,altitude));
  var edge=body+(billows-.51)*mix(.78,.52,sky.cloudShape.x)-altitude*altitude*.15;
  if (sky.flags.z>0.0) {
    edge+=(cloudBillow(p*3.93+vec3(.2,6.5,11.7))-.47)*mix(.28,.10,sky.cloudShape.x);
    return envelope*smoothstep(.032,.20+sky.cloudShape.w*.21,edge);
  }
  return envelope*smoothstep(.015,.26+sky.cloudShape.w*.26,edge);
}
fn distantCloudAtmosphere(direction: vec3<f32>, clear: vec3<f32>) -> vec3<f32> {
  if (sky.flags.y>0.0) { return encodeSkyRadiance(cloudyAtmosphere(direction,displaySkyRadiance(clear))); }
  return cloudyAtmosphere(direction,clear);
}
fn volumeAtmosphere(direction: vec3<f32>) -> vec3<f32> {
  let clearGain=select(1.0,sky.cloudContrast.x,sky.cloudContrast.x>0.0);
  let clear=scatterClearSky(direction,atmosphere(direction))*clearGain;
  if (direction.z<=.004||sky.sun.w<=0.0||sky.cloudLayer.z<=0.0||sky.observer.z>=sky.cloudLayer.y) { return clear; }
  let elevation=direction.z;
  let radius=sky.cloudLayer.w+sky.observer.z;
  let lower=max(0.0,sky.cloudLayer.x-sky.observer.z);
  let upper=sky.cloudLayer.y-sky.observer.z;
  let tangent=radius*elevation;
  let base=2.0*radius*lower/(sqrt(tangent*tangent+2.0*radius*lower)+tangent);
  let top=2.0*radius*upper/(sqrt(tangent*tangent+2.0*radius*upper)+tangent);
  let span=top-base;
  let resolved=1.0-smoothstep(9.0,17.0,span);
  if (resolved<=0.0) { return distantCloudAtmosphere(direction,clear); }
  var stepSize=min(.184,span/10.0);
  var jitter=valueNoise(direction.xy*127.0+direction.z*13.0);
  var stepLimit=96;
  if (sky.flags.w>0.0) {
    stepSize=span/ceil(clamp(span/.100,16.0,144.0));
    jitter=.5;
    stepLimit=144;
  }
  var t=base+stepSize*mix(.09,.91,jitter);
  var transmittance=1.0;
  var scatter=vec3(0.0);
  let cloudGain=select(1.0,sky.cloudContrast.y,sky.cloudContrast.y>0.0);
  let phase=.72+.28*pow(max(0.0,dot(direction,sky.sun.xyz)),3.0);
  for (var i=0; i<stepLimit&&t<top; i++) {
    var p=sky.observer.xyz+direction*t;
    p.z+=t*t*(1.0-elevation*elevation)/(2.0*radius);
    let density=cloudVolume(p,3.0,true)*sky.cloudLayer.z;
    if (density>.003) {
      let column=cloudVolume(p+sky.sun.xyz*.18,2.0,true)+.65*cloudVolume(p+sky.sun.xyz*.47,2.0,true);
      let shade=exp(-column*(1.8+sky.cloudShape.z*2.5)-density*.50);
      let multiple=exp(-column*.68-density*.21);
      let above=smoothstep(sky.cloudLayer.x,sky.cloudLayer.y,p.z);
      let ambient=mix(vec3(dot(sky.skyLight.xyz,vec3(.2126,.7152,.0722))),sky.skyLight.xyz,.45);
      var radiance=ambient*(.71+.22*above)+sky.sunlight.xyz*(.04+.43*shade*phase+.19*multiple);
      if (sky.flags.z>0.0) {
        let powder=1.0-exp(-density*2.9);
        radiance=ambient*(.73+.24*above)+sky.sunlight.xyz*(.043+.51*shade*phase*(.7+.3*powder)+.23*multiple);
      }
      let light=mix(srgbColor(radiance/(1.0+.31*radiance)),sky.horizon.xyz,1.0-exp(-t*.014));
      let opacity=1.0-exp(-density*min(stepSize,top-t+stepSize*.5)*3.35);
      scatter+=select(light,encodeSkyRadiance(light),sky.flags.y>0.0)*cloudGain*opacity*transmittance;
      transmittance*=1.0-opacity;
      if (transmittance<.015) { break; }
    }
    t+=stepSize;
  }
  let volume=mix(clear,clear*transmittance+scatter,smoothstep(0.0,.2,sky.sun.w));
  if (resolved<1.0) { return mix(distantCloudAtmosphere(direction,clear),volume,resolved); }
  return volume;
}
@vertex fn vertexMain(@builtin(vertex_index) i: u32) -> Screen { return fullscreenVertex(i,0.0); }
@fragment fn fragmentMain(v: Screen) -> @location(0) vec4<f32> {
  let uv=v.position.xy/vec2(${streetSkyEnvironment.width}.0,${streetSkyEnvironment.height}.0);
  let a=(uv.x-.5)*6.2831853;
  let z=uv.y*uv.y;
  let direction=vec3(vec2(cos(a),sin(a))*sqrt(max(0.0,1.0-z*z)),z);
  return vec4(volumeAtmosphere(direction),1.0);
}
@compute @workgroup_size(${streetWebgpuCloudShadowWorkgroupSide},${streetWebgpuCloudShadowWorkgroupSide})
fn cloudShadow(@builtin(global_invocation_id) id: vec3<u32>) {
  let ground=shadowRegion.xy+((vec2<f32>(id.xy)+.5)/${streetCloudShadow.side}.0)*shadowRegion.z;
  let thickness=sky.cloudLayer.y-sky.cloudLayer.x;
  let elevation=max(${streetCloudShadow.minimumSunElevation},sky.sun.z);
  var density=0.0;
  for(var i=0u;i<${streetCloudShadow.samples}u;i++){
    let altitude=sky.cloudLayer.x+(f32(i)+.5)*thickness/${streetCloudShadow.samples}.0;
    let xy=ground+sky.sun.xy*altitude/elevation;
    density+=cloudVolume(vec3(xy,altitude),2.0,false);
  }
  // Native density is extinction per metre. Procedural clouds use normalized opacity.
  let stepKm=thickness/(${streetCloudShadow.samples}.0*elevation);
  let transmission=exp(-density*select(sky.cloudLayer.z*thickness*.42/elevation,stepKm*1000.0*sky.shadowExtinction,sky.flags.w>0.0));
  cloudMask[id.y*${streetCloudShadow.side}u+id.x]=round(clamp(transmission,0.0,1.0)*255.0)/255.0;
}
`;

const skyScreen = `
${fullscreen}
${tonemap}
${filmicShader}
struct SkyView { orientation: vec4<f32>, scale: vec4<f32>, sun: vec4<f32>, sunlight: vec4<f32> }
@group(0) @binding(0) var<uniform> view: SkyView;
@group(0) @binding(1) var environment: texture_2d<f32>;
@group(0) @binding(2) var previous: texture_2d<f32>;
@group(0) @binding(3) var linearSky: sampler;
@vertex fn vertexMain(@builtin(vertex_index) i: u32) -> Screen { return fullscreenVertex(i,0.0); }
@fragment fn fragmentMain(v: Screen) -> @location(0) vec4<f32> {
  let screenPoint=v.point*view.scale.xy;
  let heading=view.orientation.xy;
  let pitch=view.orientation.zw;
  let ray=normalize(vec3(heading*(pitch.x-screenPoint.y*pitch.y)+
    vec2(heading.y,-heading.x)*screenPoint.x,pitch.y+screenPoint.y*pitch.x));
  let uv=vec2(atan2(ray.y,ray.x)*(.5/3.14159265)+.5,sqrt(max(0.0,ray.z)));
  var sky=textureSampleLevel(environment,linearSky,uv,0.0).rgb;
  if (view.scale.w>0.0) { sky=mix(sky,textureSampleLevel(previous,linearSky,uv,0.0).rgb,view.scale.w); }
  if (view.sunlight.w>0.0) {
    let raw=select(encodeSkyRadiance(sky),sky,view.scale.z>0.0);
    sky=srgbColor(filmicLight(raw,view.sunlight.w));
  } else if (view.scale.z>0.0) { sky=displaySkyRadiance(sky); }
  sky+=view.sunlight.xyz*.65*smoothstep(.99985,.99994,dot(ray,view.sun.xyz));
  return vec4(sky,1.0);
}
`;

const skyMip = `
${fullscreen}
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linearSky: sampler;
@vertex fn vertexMain(@builtin(vertex_index) i: u32) -> Screen { return fullscreenVertex(i,0.0); }
@fragment fn fragmentMain(v: Screen) -> @location(0) vec4<f32> {
  let uv=v.point*vec2(.5,-.5)+.5;
  return textureSampleLevel(source,linearSky,uv,0.0);
}
`;

export const streetWebgpuSkyShaders = { bake: skyBake, screen: skyScreen, mip: skyMip };

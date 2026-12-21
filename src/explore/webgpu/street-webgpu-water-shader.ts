import { streetNearPlane } from "../world/street-grid";
import { streetSkyEnvironment } from "../environment/street-sky-constants";
import {
  streetInlandWater,
  streetWaterOpticalDepth,
  streetWaterReflection,
  streetWaterMaterial as material,
  streetWaterWave as waves,
  streetOceanSpectrum,
  streetWaterRoughness,
} from "../water/street-water-constants";

import { streetWebgpuWaterOwnershipShader } from "./street-webgpu-water-ownership-shader";
import { streetWebgpuWaterRoughnessShader } from "./street-webgpu-water-roughness-shader";

const orderedPair = (values: readonly [number, number]) => values.join(",");
export const streetWebgpuWaterShader = (coverage: boolean, moments = false) => `
struct WaterParameters {
  originTime: vec4<f32>,
  headingFar: vec4<f32>,
  viewport: vec4<f32>,
  flags: vec4<f32>,
  opticsBounds: vec4<f32>,
  tileBounds: vec4<f32>,
  opticsFlags: vec4<f32>,
  skyLight: vec4<f32>,
  oceanPhase: vec4<f32>,
  reflectionCamera: mat4x4<f32>,
  reflection: vec4<f32>,
}
@group(2) @binding(0) var<uniform> water: WaterParameters;
@group(2) @binding(1) var waterEnvironment: texture_2d<f32>;
@group(2) @binding(2) var waterPrevious: texture_2d<f32>;
@group(2) @binding(3) var waterBump: texture_2d<f32>;
@group(2) @binding(4) var waterFoam: texture_2d<f32>;
@group(2) @binding(5) var waterScatter: texture_2d<f32>;
@group(2) @binding(6) var waterExtinction: texture_2d<f32>;
@group(2) @binding(7) var tileScatter: texture_2d<f32>;
@group(2) @binding(8) var tileExtinction: texture_2d<f32>;
@group(2) @binding(9) var waterBackdrop: texture_2d<f32>;
@group(2) @binding(10) var opaqueDepth: texture_2d<f32>;
@group(2) @binding(11) var waterRepeat: sampler;
@group(2) @binding(12) var waterClamp: sampler;
@group(2) @binding(13) var waterSkySampler: sampler;
@group(2) @binding(14) var oceanWaves0: texture_2d_array<f32>;
@group(2) @binding(15) var oceanWaves1: texture_2d_array<f32>;
@group(2) @binding(16) var reflectionScene: texture_2d<f32>;
${
  coverage
    ? `@group(${streetInlandWater.coverageBinding.group}) @binding(${streetInlandWater.coverageBinding.texture})
var inlandWaterCoverage: texture_2d<f32>;
override inlandWaterCoverageEnabled: bool = false;`
    : ""
}

${streetWebgpuWaterOwnershipShader}
override archivedInlandMedium: bool = false;
override pauseMapOpticalDepth: bool = false;
const waveA=vec2(${orderedPair(waves.primary)});
const waveB=vec2(${orderedPair(waves.secondary)});
struct WaterVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) uv: vec2<f32>,
  @location(2) @interpolate(flat) ocean: u32,
}
fn waterVertex(point: vec4<f32>, uv: vec2<f32>) -> WaterVertex {
  let isOcean=point.w==${material.ocean}.0;
  var world=point.xyz;
  // The mesh covers high water. Offset both the plane and signed depth by
  // the same amount so a receding shoreline leaves the bed in place.
  let delta=select(0.0,water.headingFar.w-world.z,isOcean);
  world.z+=delta;
  let depth=uv.x+delta;
  if(isOcean&&frame.eye.w>0.0){
    let p=world.xy+water.originTime.xy;
    let time=water.originTime.z;
    let swell=${waves.primaryHeight}*sin(dot(p,waveA)-time*${waves.primarySpeed})+
      ${waves.secondaryHeight}*sin(dot(p,waveB)-time*${waves.secondarySpeed});
    world.z+=swell*water.originTime.w*smoothstep(.4,2.5,depth)*
      (1.0-smoothstep(${waves.vertexFadeStartMeters}.0,${waves.vertexFadeEndMeters}.0,length(frame.eye.xy-world.xy)));
  }
  return WaterVertex(frame.camera*vec4(world,1.0),world,vec2(depth,uv.y),select(0u,1u,isOcean));
}
@vertex fn vertexWater(@location(0) point: vec4<f32>,@location(1) uv: vec2<f32>) -> WaterVertex {
  return waterVertex(point,uv);
}
@vertex fn vertexWaterRigid(@location(0) point: vec4<f32>,@location(1) uv: vec2<f32>,
  @location(4) position: vec3<f32>, @location(5) rotation: vec4<f32>, @location(6) scale: vec2<f32>) -> WaterVertex {
  return waterVertex(vec4(rotateRigid(point.xyz*scale.xxy,rotation)+position,point.w),uv);
}
@vertex fn vertexWaterAffine(@location(0) point: vec4<f32>,@location(1) uv: vec2<f32>,
  @location(4) position: vec3<f32>, @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>) -> WaterVertex {
  return waterVertex(vec4(transpose(mat3x3(row0,row1,row2))*point.xyz+position,point.w),uv);
}
fn waterNoise(p: vec2<f32>) -> f32 {
  let cell=floor(p);
  var f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(grain(vec3(cell,0.0)),grain(vec3(cell+vec2(1,0),0.0)),f.x),
    mix(grain(vec3(cell+vec2(0,1),0.0)),grain(vec3(cell+vec2(1,1),0.0)),f.x),f.y);
}
fn unpackSlope(value: vec4<f32>) -> vec2<f32> {
  return select((value.rg*255.0-128.0)/127.0,(value.ag-vec2(${streetWaterRoughness.slopeCenter.join(",")}))*${streetWaterRoughness.slopeScale},water.flags.z>0.0);
}
fn waterDistance(reversedDepth:f32) -> f32 {
  return ${streetNearPlane}/max(.000001,reversedDepth+${streetNearPlane}/water.headingFar.z);
}
fn flatWaterFresnel(cosine:f32) -> f32 {
  return .0204+.9796*pow(saturate(1.0-cosine),5.0);
}
fn oceanSunGlint(view:vec3f, sun:vec3f, normal:vec3f, nv:f32, footprint:f32) -> f32 {
  let nl=saturate(dot(normal,sun));
  if(sun.z<=0.0 || nl<=0.0){return 0.0;}
  // A GGX lobe integrates the small facets within a pixel. Widen it as
  // the footprint grows so the solar path stays continuous at distance.
  let halfSun=normalize(view+sun);
  let nh=saturate(dot(halfSun,normal));
  let roughness=${waves.glint.roughness}*clamp(water.originTime.w,${waves.glint.minWindScale},${waves.glint.maxWindScale});
  let unresolved=smoothstep(${waves.glint.filterStartMetersPerPixel},${waves.glint.filterEndMetersPerPixel}.0,footprint);
  let a2=roughness*roughness*mix(1.0,${waves.glint.farVarianceScale}.0,unresolved);
  let d=1.0-(1.0-a2)*nh*nh;
  let distribution=a2/(${Math.PI}*d*d);
  let visibility=.5/max(.0001,nl*sqrt(mix(a2,1.0,nv*nv))+nv*sqrt(mix(a2,1.0,nl*nl)));
  let exposed=2.0*sun.z/(sun.z+sqrt(mix(a2,1.0,sun.z*sun.z)));
  return ${waves.glint.intensity}*exposed*distribution*flatWaterFresnel(dot(halfSun,view))*visibility*nl;
}
fn oceanReflection(cosine:f32, viewZ:f32, reflectedZ:f32, footprint:f32) -> f32 {
  // Normal mips average towards a level surface. At grazing angles that
  // average reflects the horizon, even if individual waves hide the sky.
  let unresolved=smoothstep(${waves.filterStartMetersPerPixel},${waves.filterEndMetersPerPixel}.0,footprint);
  let width=${waves.roughnessSlope}*water.originTime.w;
  let horizon=${waves.horizonBlendSine};
  let visible=mix(${waves.maskedSkyFraction},1.0,smoothstep(-horizon,horizon,reflectedZ));
  let facet=flatWaterFresnel(length(vec2f(cosine,width)))*visible;
  let mean=flatWaterFresnel(length(vec2f(viewZ,horizon*water.originTime.w)))*${waves.averagedSkyFraction};
  return mix(facet,mean,unresolved);
}
fn waterSky(direction: vec3<f32>) -> vec3<f32> {
  let uv=vec2(atan2(direction.y,direction.x)*(.5/3.14159265)+.5,sqrt(max(0.0,direction.z)));
  var value=textureSampleLevel(waterEnvironment,waterSkySampler,uv,2.0).rgb;
  if(water.flags.y>0.0) { value=mix(value,textureSampleLevel(waterPrevious,waterSkySampler,uv,2.0).rgb,water.flags.y); }
  if(frame.groundLight.w>0.0){
    let linear=linearColor(value);
    let raw=select(linear/max(vec3f(.11),1.-${streetSkyEnvironment.displayRadianceShoulder}*linear),value,water.flags.x>0.);
    return filmicLight(raw,frame.groundLight.w);
  }
  // Match the visible sky's HDR display curve. Legacy sky data is already display mapped.
  return select(
    linearColor(value),
    value/(1.0+${streetSkyEnvironment.displayRadianceShoulder}*value),
    water.flags.x>0.0
  );
}
${moments ? streetWebgpuWaterRoughnessShader : ""}
fn shadeWater(v:WaterVertex) -> vec4<f32> {
  let ocean=v.ocean!=0u;
  let useInlandAtlas=archivedInlandMedium&&!ocean;
  let lit=frame.eye.w>0.0;
  let time=water.originTime.z;
  let p=v.world.xy+water.originTime.xy;
  let east=vec2(.63,.29);
  let north=vec2(-.36,.84);
  let distance=length(frame.eye.xyz-v.world);
  let detail=1.0-smoothstep(${waves.nearMeters}.0,${waves.farMeters}.0,distance);
  let pointDx=dpdx(v.world.xy);let pointDy=dpdy(v.world.xy);
  let footprint=abs(pointDx)+abs(pointDy);
  let majorAxis=max(length(pointDx),length(pointDy));
  var slope=vec2(0.0);
  let wide=p*.0412+vec2(-.042,-.023)*time;
  let fine=vec2(dot(p,vec2(.65,.76)),dot(p,vec2(-.76,.65)))*.171+vec2(.121,.042)*time;
  let wideDx=pointDx*.0412;let wideDy=pointDy*.0412;
  let fineDx=dpdx(fine);let fineDy=dpdy(fine);
  // The complete spectrum replaces both bump samples beyond ripple range.
  let useBump=lit && water.opticsFlags.z>0.0 && (!ocean || detail>0.0 || water.opticsFlags.w<1.0);
  var primary=vec2(0.0);
  if(useBump){primary=unpackSlope(textureSampleGrad(waterBump,waterRepeat,wide,wideDx,wideDy));}
  var phase=0.0;var crossPhase=0.0;var wavePatch=.5;
  if(detail>0.0){
    phase=dot(p,east)-time*1.35+1.3*sin(dot(p,vec2(-.071,.097)));
    crossPhase=dot(p,north)+time*.93+1.1*sin(dot(p,vec2(.113,.063)));
    if(lit){
      phase+=2.2*sin(dot(p,vec2(.164,.131))+.29*time);
      crossPhase+=1.8*sin(dot(p,vec2(-.103,.179))-.24*time);
    }
    let bands=vec2(dot(footprint,abs(east)),dot(footprint,abs(north)));
    let ripple=vec2(cos(phase),cos(crossPhase))*(1.0-smoothstep(vec2(.30),vec2(1.5),bands));
    slope=east*ripple.x*.12+north*ripple.y*.10;
    if(lit){
      wavePatch=waterNoise(p*.162+vec2(12.8,8.0));
      if(useBump){
        let fineSlope=unpackSlope(textureSampleGrad(waterBump,waterRepeat,fine,fineDx,fineDy));
        let secondary=vec2(dot(fineSlope,vec2(.65,-.76)),dot(fineSlope,vec2(.76,.65)));
        slope=slope*.26+primary*.63+secondary*mix(.28,.49,wavePatch);
      }
      if(ocean) {
        slope+=(waveA*${waves.primaryHeight}*cos(dot(p,waveA)-time*${waves.primarySpeed})+
          waveB*${waves.secondaryHeight}*cos(dot(p,waveB)-time*${waves.secondarySpeed}))*smoothstep(.4,2.5,v.uv.x);
      }
    }
  }
  slope*=detail;
  let rotation=vec2(.527,.850);
  let offshore=vec2(dot(p,rotation),dot(p,vec2(-rotation.y,rotation.x)))*.0147+vec2(.023,-.012)*time;
  let offshoreDx=dpdx(offshore);let offshoreDy=dpdy(offshore);
  if(lit){
    if(useBump){
      let slow=unpackSlope(textureSampleGrad(waterBump,waterRepeat,offshore,offshoreDx,offshoreDy));
      let swell=vec2(dot(slow,vec2(rotation.x,-rotation.y)),dot(slow,rotation));
      let resolved=1.0-.74*smoothstep(1.1,6.0,length(footprint));
      slope+=swell*mix(.18,.34,1.0-detail)*resolved;
      slope+=primary*(1.0-detail)*.19*resolved;
    }
    slope*=water.originTime.w;
  }
  if(ocean&&water.opticsFlags.w>0.0){
    var spectrum=vec2(0.0);
    for(var band=0;band<${streetOceanSpectrum.bands};band++){
      let scale=water.oceanPhase[band];
      let first=textureSampleGrad(oceanWaves0,waterRepeat,p/scale,band,pointDx/scale,pointDy/scale).rg;
      let second=textureSampleGrad(oceanWaves1,waterRepeat,p/scale,band,pointDx/scale,pointDy/scale).rg;
      spectrum+=mix(first,second,water.oceanPhase.w);
    }
    let ripples=slope*(${waves.rippleSlopeGain}*detail);
    slope=mix(slope,spectrum*${waves.swellSlopeGain}+ripples,water.opticsFlags.w);
  }
  if (lit && ocean) {
    // Use the continuous bed depth, independent of objects in the depth buffer.
    let offshoreWeight=smoothstep(${waves.shallowMeters}.0,${waves.offshoreMeters}.0,v.uv.x);
    slope*=mix(${waves.shallowSlopeGain},1.0,offshoreWeight);
  }
  let normal=normalize(vec3(-slope,1.0));
  let view=normalize(frame.eye.xyz-v.world);
  let reflected=reflect(-view,normal);
  let cosine=clamp(dot(normal,view),0.0,1.0);
  let fresnel=pow(1.0-cosine,4.0);
  let previewBed=pauseMapOpticalDepth&&v.uv.y>0.0;
  var depth=select(select(${streetWaterOpticalDepth.inlandFallbackMeters},max(v.uv.x,0.0),previewBed),max(0.0,v.uv.x),ocean);
  let hasBackdrop=water.viewport.z>0.0;
  var waterHasBottom=water.viewport.w==0.0;
  let plane=waterDistance(v.position.z);
  if(hasBackdrop&&ocean&&depth<26.0){
    let sampled=textureLoad(opaqueDepth,vec2<i32>(v.position.xy),0).r;
    let actual=(waterDistance(sampled)-plane)*(frame.eye.z-v.world.z)/max(plane,.01);
    waterHasBottom=waterHasBottom||(sampled>0.0&&actual>0.0);
    if(sampled>0.0&&actual>=.025&&actual<max(depth*1.8,depth+3.0)){
      depth=mix(depth,actual,(1.0-smoothstep(10.0,24.0,depth))*.80);
    }
  }
  let depthFootprint=fwidth(depth);
  var color=mix(vec3(.12,.60,.54),vec3(.045,.23,.34),smoothstep(0.0,18.0,depth));
  let approxSky=mix(vec3(.56,.71,.79),vec3(.24,.47,.68),clamp(reflected.z,0.0,1.0));
  color=mix(color,approxSky,.88*fresnel);
  var glint=pow(max(0.0,dot(reflected,normalize(vec3(-.4,.5,.8)))),72.0);
  var opacity=mix(.18,.99,smoothstep(0.0,15.0,depth));
  let sun=frame.sunDirection.xyz;
  if(lit){
    let ray=refract(-view,normal,1.0/${streetWaterOpticalDepth.refractiveIndex});
    let opticalDepth=depth/max(.28,-ray.z);
    let absorption=1.0-exp(-opticalDepth*.163);
    let shelf=1.0-smoothstep(3.0,25.0,depth);
    var integratedScatter=mix(vec3(.008,.070,.196),vec3(.019,.277,.145),shelf)*absorption;
    var extinction=mix(vec3(.218,.145,.121),vec3(.335,.123,.181),shelf);
    var nativeOptics=0.0;
    ${moments ? "var previewRoughnessWeight=0.0;" : ""}
    let opticsUV=vec2(p.x-water.opticsBounds.x,water.opticsBounds.y-p.y)/max(water.opticsBounds.zw,vec2(1.0));
    if(water.opticsFlags.x>0.0&&(ocean||useInlandAtlas${moments ? "||(previewBed&&depth>0.0)" : ""})&&all(opticsUV>=vec2(0.0))&&all(opticsUV<=vec2(1.0))){
      var spectralExtinction=textureSampleLevel(waterExtinction,waterClamp,opticsUV,0.0).rgb;
      var spectralScatter=textureSampleLevel(waterScatter,waterClamp,opticsUV,0.0).rgb;
      if(water.opticsFlags.y>0.0){
        let uv=vec2(p.x-water.tileBounds.x,water.tileBounds.y-p.y)/water.tileBounds.zw;
        let center=abs(2.0*uv-1.0);
        let weight=1.0-smoothstep(.8,1.0,max(center.x,center.y));
        if(weight>0.0){
          let tile=textureSampleLevel(tileExtinction,waterClamp,uv,0.0).rgb;
          let valid=smoothstep(.0005,.01,min(tile.r,min(tile.g,tile.b)));
          spectralExtinction=mix(spectralExtinction,tile,weight*valid);
          spectralScatter=mix(spectralScatter,textureSampleLevel(tileScatter,waterClamp,uv,0.0).rgb,weight*valid);
        }
      }
      if(min(spectralExtinction.r,min(spectralExtinction.g,spectralExtinction.b))>.0005){
        let edge=min(opticsUV,1.0-opticsUV);
        let atlasCoverage=smoothstep(0.0,64.0,min(edge.x*water.opticsBounds.z,edge.y*water.opticsBounds.w));
        ${moments ? "if(previewBed&&depth>0.0){previewRoughnessWeight=atlasCoverage;}" : ""}
        nativeOptics=select(0.0,atlasCoverage,ocean||useInlandAtlas);
        let density=dot(spectralExtinction,vec3(.2126,.7152,.0722));
        let coastal=max(extinction*.72,spectralExtinction*max(1.0,.162/density));
        // Integrate the authored scattering and extinction coefficients together.
        let atlasScatter=min(spectralScatter/spectralExtinction,vec3(1.0))*(1.0-exp(-opticalDepth*spectralExtinction));
        if(ocean||useInlandAtlas){
          integratedScatter=mix(integratedScatter,atlasScatter,nativeOptics);
          extinction=mix(extinction,select(spectralExtinction,coastal,ocean),nativeOptics);
        }
      }
    }
    var interfaceReflection=flatWaterFresnel(cosine);
    ${
      moments
        ? `
    let momentWeight=previewRoughnessWeight;
    if (!ocean && momentWeight > 0.0 && water.skyLight.w > 0.0 && water.flags.z > 0.0) {
      let roughReflection=inlandWaterReflectance(
        interfaceReflection, cosine, view.xy, rotation, detail, wavePatch,
        pointDx, pointDy, offshore, offshoreDx, offshoreDy,
        wide, wideDx, wideDy, fine, fineDx, fineDy,
      );
      interfaceReflection=mix(interfaceReflection,roughReflection,momentWeight);
    }`
        : ""
    }
    var reflection=interfaceReflection*mix(.37,1.0,smoothstep(-.25,.05,reflected.z));
    if(ocean){reflection=oceanReflection(cosine,view.z,reflected.z,majorAxis);}
    reflection=min(reflection,.86);
    let sunlit=fadeSunShadow(shadowVisibility(v.world,vec3(0.0,0.0,1.0),sun),sun.z)*cloudSunVisibility(v.world);
    var skyIncident=water.skyLight.xyz;
    if(frame.ambientSkyControl.w>=0.0){
      skyIncident=bakedDiffuseSky(vec3(0.0,0.0,1.0));
    }
    let incidentSunlight=surfaceSunlight(v.world.z);
    // Ocean scatter receives diffuse skylight and the visible projected solar flux.
    // Approximate a diffuse outgoing lobe over the upper hemisphere.
    let irradiance=skyIncident+incidentSunlight*(max(0.0,sun.z)*sunlit);
    let inlandLight=skyIncident*.70+incidentSunlight*.59*mix(.46,1.0,sunlit);
    var scatter=integratedScatter*select(inlandLight,irradiance*${1 / Math.PI},ocean);
    scatter+=incidentSunlight*sunlit*shelf*(1.0-cosine)*(1.0-cosine)*.042*absorption*(1.0-nativeOptics);
    let bounced=normalize(mix(reflected,reflect(-view,vec3(0.0,0.0,1.0)),.36));
    var reflectedSky=waterSky(bounced);
    let mirror=water.reflectionCamera*vec4(v.world.xy,water.reflection.x,1.0);
    let forward=water.reflection.zw;
    let right=vec2(forward.y,-forward.x);
    let distortion=vec2(dot(right,slope),dot(forward,slope))*(.042+.054*detail);
    let reflectionUv=vec2(.5)+.5*mirror.xy/max(.01,mirror.w)+distortion;
    let sceneUv=vec2(reflectionUv.x,1.0-reflectionUv.y);
    let sceneDx=dpdx(sceneUv);let sceneDy=dpdy(sceneUv);
    let edge=min(min(sceneUv.x,1.0-sceneUv.x),min(sceneUv.y,1.0-sceneUv.y));
    if(water.reflection.y>0.0&&ocean&&mirror.w>.01&&edge>0.0&&reflection>.025&&distance<${streetWaterReflection.casterRadiusMeters}.0){
      let scene=textureSampleGrad(reflectionScene,waterClamp,sceneUv,sceneDx,sceneDy);
      let weight=scene.a*smoothstep(0.0,.058,edge)*(1.0-smoothstep(${streetWaterOpticalDepth.reflectionFadeFraction},1.0,distance/${streetWaterReflection.casterRadiusMeters}.0));
      reflectedSky=mix(reflectedSky,linearColor(scene.rgb/max(.01,scene.a)),weight*.91);
    }
    var glitter=0.0;
    if(ocean){
      glitter=oceanSunGlint(view,sun,normal,cosine,majorAxis)*sunlit;
    }else{
      let lobe=max(dot(normalize(view+sun),normal),0.0);
      let fineGlint=detail*(1.0-smoothstep(.07,.55,length(footprint)));
      glitter=(pow(lobe,20.0)*mix(.067,.033,shelf)+pow(lobe,52.0)*mix(.175,.125,shelf)+
        pow(lobe,180.0)*mix(.25,.57,wavePatch)*fineGlint)*sunlit*max(0.0,sun.z);
    }
    opacity=1.0-(1.0-absorption)*(1.0-reflection);
    // The sky, planar reflection, and background have already gone through
    // the display transform. Only newly scattered light needs exposure here.
    var added=scatter*(1.0-reflection)+incidentSunlight*glitter;
    if(ocean&&detail>.01&&depth>.13&&depth<7.0&&sun.z>.15){
      let projected=p+sun.xy*depth/max(.33,sun.z);
      let a=dot(projected,vec2(1.28,1.61))-time*2.1;
      let b=dot(projected,vec2(-1.55,1.11))+time*1.9;
      let caustic=pow(.5+.5*cos(a+sin(b)*1.5)*cos(b+sin(a)*1.3),8.0);
      let visible=(1.0-smoothstep(.3,2.0,length(footprint)))*smoothstep(.13,.55,depth)*exp(-depth*.48);
      added+=incidentSunlight*caustic*visible*sunlit*(1.0-reflection)*.028;
    }
    if(frame.groundLight.w>0.){
      let amount=max(opacity,.035);
      added=amount*filmicLight(added/amount,frame.groundLight.w);
    }
    added+=reflectedSky*reflection;
    if(hasBackdrop&&waterHasBottom&&ocean&&depth<20.0){
      let heading=water.headingFar.xy;
      let right=vec2(heading.y,-heading.x);
      let distortion=vec2(dot(slope,right),-dot(slope,heading))*(min(depth,5.0)*2.8*detail/(1.0+distance*.035));
      let center=v.position.xy;
      let bent=clamp(center+distortion,vec2(.5),water.viewport.xy-.5);
      let straight=textureSampleLevel(waterBackdrop,waterClamp,center/water.viewport.xy,0.0).rgb;
      var bottom=textureSampleLevel(waterBackdrop,waterClamp,bent/water.viewport.xy,0.0).rgb;
      if(waterDistance(textureLoad(opaqueDepth,vec2<i32>(bent),0).r)+.08<plane){bottom=straight;}
      bottom=mix(bottom,straight,smoothstep(.15,.41,length(bottom-straight)));
      let sunRay=refract(-sun,vec3(0.0,0.0,1.0),1.0/${streetWaterOpticalDepth.refractiveIndex});
      let illumination=depth/max(.28,-sunRay.z);
      let transmitted=exp(-(opticalDepth+illumination)*extinction);
      let lookup=1.0-smoothstep(14.0,20.0,depth);
      let wet=mix(vec3(1.0),vec3(${streetWaterOpticalDepth.wetBedTransmission.join(",")}),smoothstep(0.0,${streetWaterOpticalDepth.saturatedBedDepthMeters},depth));
      // The opaque pass has already shaded the bed, including cast shadows.
      let refracted=added+linearColor(bottom)*wet*transmitted*(1.0-reflection);
      let base=added+linearColor(straight)*(1.0-opacity);
      color=srgbColor(mix(base,refracted,lookup));
      opacity=1.0;
    }else { color=srgbColor(added/max(opacity,.035)); }
    glint=0.0;
  }
  color+=vec3(1.0,.88,.65)*glint*.5*detail;
  let shore=select(0.0,(1.0-smoothstep(.05,.60,depth))*detail,ocean);
  var foam=shore*smoothstep(.42,.88,sin(phase)*sin(crossPhase))*.38;
  if(lit&&ocean&&depth<4.3&&detail>0.0){
    let phaseDepth=depth*2.95+1.36*(wavePatch-.5)+1.10*waterNoise(p*.041)+.38*sin(dot(p,vec2(.38,.13))+time*.4);
    let crest=sin(phaseDepth-time*2.1);
    let wave=(1.0-smoothstep(.08,.41,depthFootprint))*smoothstep(.65,.97,crest);
    let breaking=smoothstep(.19,.67,depth)*(1.0-smoothstep(1.65,3.5,depth));
    var lacing=.26+.74*smoothstep(-.43,.70,sin(phase*.82)*cos(crossPhase*1.61));
    if(water.flags.w>0.0){
      let uv=p*.089+vec2(-.025,.009)*time;
      let authored=textureSampleGrad(waterFoam,waterRepeat,uv,wideDx*(.089/.0412),wideDy*(.089/.0412));
      lacing=mix(lacing,smoothstep(.22,.85,authored.r*.68+authored.a*.32),.82);
    }
    foam=max(foam,wave*breaking*lacing*detail*.58);
  }
  color=mix(color,vec3(.81,.93,.89),foam);
  let haze=select(smoothstep(900.0,3700.0,distance),atmosphereHaze(distance,v.world.z),lit);
  let opacityBoost=select(max(max(.92*fresnel,glint*.65),foam),foam,lit);
  // The opaque destination already includes haze along the view ray.
  let opacityHaze=select(haze,0.0,lit&&!ocean);
  opacity=mix(opacity,1.0,max(opacityBoost,opacityHaze));
  let horizon=select(vec3(.54,.67,.75),frame.horizon.xyz,lit);
  return vec4(mix(color,horizon,haze),opacity);
}
fn rejectsWater(v:WaterVertex) -> bool {
  if(interiorPortalEnabled&&!insideInteriorPortal(v.position.xy,frame.viewport.xy)){return true;}
  if(v.ocean!=0u&&v.uv.x<0.0){return true;}
  if(authoredWaterAt(v.world.xy)){return true;}
  ${
    coverage
      ? `
  // UVs outside the tile belong to authored geometry beyond the mask footprint.
  if(!inlandWaterCoverageEnabled||any(v.uv<vec2(0.0))||any(v.uv>vec2(1.0))){return false;}
  let size=textureDimensions(inlandWaterCoverage);
  let texel=min(vec2<u32>(v.uv*vec2<f32>(size)),size-vec2(1u));
  return textureLoad(inlandWaterCoverage,vec2<i32>(texel),0).r==0.0;
  `
      : `return false;`
  }
}
@fragment fn fragmentWater(v:WaterVertex) -> @location(0) vec4<f32> {
  let color=shadeWater(v);
  if(rejectsWater(v)){discard;}
  return color;
}
@fragment fn fragmentWaterTint(v:WaterVertex) -> @location(0) vec4<f32> {
  let color=shadeWater(v);
  if(rejectsWater(v)){discard;}
  return vec4(color.rgb*color.a,color.a);
}
@fragment fn fragmentWaterDepth(v:WaterVertex){
  if(rejectsWater(v)){discard;}
}
`;

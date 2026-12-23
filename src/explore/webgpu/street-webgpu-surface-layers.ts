import { batchDetail, batchMasks } from "../terrain/street-terrain-material";
import {
  terrainDecalLayout,
  layeredBatchLayout as batch,
} from "../materials/street-material-constants";
import { streetWebgpuVertexFlags } from "./street-webgpu-constants";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import {
  streetPropParallaxStartMeters,
  streetPropParallaxFadeMeters,
  streetPropParallaxSteps,
  streetPropDetailNoiseSide,
  streetPropDetailNoiseScale,
  streetPropDetailPhases,
  streetPropDetailPhaseBits,
  streetPropDetailBlendCompensation,
} from "../materials/street-prop-parallax";
import type { StaticMaterialLayers } from "../assets/street-mesh";
import {
  streetLayeredWeightFloor,
  streetStaticDirtMode,
  streetStaticLayerMode,
  streetDecalControlSharpness,
  streetDecalPrimaryAlphaFloor,
} from "../materials/street-material-constants";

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
struct LayeredBatchSurface {
  base: vec3f,
  normal: vec3f,
  roughness: f32,
}
fn layeredBatchSurface(v: Vertex, base: vec3f, normal: vec3f, tint: f32) -> LayeredBatchSurface {
  let uv = v.layerUvs.xy;
  let spec = textureSample(detailNormal, detailNormalSampler, v.uv, ${batchDetail.spec}).g;
  let control = textureSample(detailNormal, detailNormalSampler, uv, ${batchDetail.control}).b;
  let coating = textureSample(detailNormal, detailNormalSampler, uv, ${batchDetail.color});
  let layer = textureSample(detailNormal, detailNormalSampler, uv, ${batchDetail.coatingNormal});
  let coatSpec = textureSample(detailNormal, detailNormalSampler, uv, ${batchDetail.coatingSpec}).g;
  let coatTint = textureSample(plantSpec, detailNormalSampler, uv, ${batchMasks.coatingTint}).a;
  let dirt = textureSample(plantSpec, detailNormalSampler, uv, ${batchMasks.color});
  // A full placement byte selects the control channel's default (zero).
  // The separate gain after the curve still reaches full coverage.
  let placement = unpack4x8unorm(v.flags).yz;
  let channel = select(placement.x, 0., placement.x >= 1.);
  let raw = saturate(v.layerUvs.z * (1. + control * channel));
  let curve = mix(${1 / (batch.layerPower * batch.layerPower)}, 1., raw);
  let coverage = saturate(placement.x * ${batch.placementScale}.);
  let weight = saturate(raw / max(${streetLayeredWeightFloor}, curve)) * coverage * coating.a;
  let diffuse = mix(linearColor(base),linearColor(coating.rgb),weight);
  let color = dot(diffuse,vec3f(.2125,.7154,.0721))*v.tint.rgb;
  let stained = mix(diffuse,color,saturate(v.tint.a*mix(tint,coatTint,weight)));
  let gain = select(placement.y, ${batch.dirtGain}, placement.y >= 1.);
  let opacity = saturate((dirt.a+gain-1.)*${batch.dirtContrast}.);
  let xy = 2.*layer.rg-1.;
  let mapped = vec3f(xy,sqrt(max(.0001,1.-dot(xy,xy))));
  let second = roadNormalInWorld(mapped,v.roadTangent,surfaceNormalOf(v));
  return LayeredBatchSurface(mix(stained,linearColor(dirt.rgb),opacity),
    safeNormalize(mix(normal,second,weight)),mix(spec,coatSpec,weight));
}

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
fn staticDetailSample(atlas: texture_2d<f32>, uv: vec2<f32>, config: vec4<f32>, normalStrength: f32) -> vec3<f32> {
  let tiled = uv*config.xy;
  let dx = dpdx(tiled);
  let dy = dpdy(tiled);
  if (config.z<=0.0 && normalStrength<=0.0) { return vec3(.5); }
  if (config.w>0.0) {
    let pixel = tiled*(${streetPropDetailNoiseScale}*${streetPropDetailNoiseSide}.0)-.5;
    let p = vec2<i32>(floor(pixel));
    let f = fract(pixel);
    let phase = ${streetPropDetailPhases}.0*mix(mix(staticNoiseRank(p),staticNoiseRank(p+vec2(1,0)),f.x),
      mix(staticNoiseRank(p+vec2(0,1)),staticNoiseRank(p+vec2(1,1)),f.x),f.y);
    let a = textureSampleGrad(atlas,roadSurfaceSampler,tiled+staticNoiseShift(floor(phase)),dx,dy).rgb;
    let b = textureSampleGrad(atlas,roadSurfaceSampler,tiled+staticNoiseShift(floor(phase)+1.0),dx,dy).rgb;
    return mix(a,b,clamp(fract(phase)+${streetPropDetailBlendCompensation}*dot(b-a,vec3(1.0)),0.0,1.0));
  }
  return textureSampleGrad(atlas,roadSurfaceSampler,tiled,dx,dy).rgb;
}
fn staticLayerNormal(baseRG: vec2<f32>, detailRG: vec2<f32>, strength: f32) -> vec3<f32> {
  let base = baseRG*2.0-1.0;
  let bump = (detailRG*2.0-1.0)*strength;
  let xy = bump+base*(1.0-.5*dot(bump,base));
  return safeNormalize(vec3(xy,sqrt(max(.0001,1.0-dot(xy,xy)))));
}
fn pavementDirtShift(primary: vec2<f32>, secondary: vec2<f32>, weight: f32, green: f32) -> vec2<f32> {
  return mix(primary,secondary,max(0.0,weight-green));
}

@fragment fn fragmentStaticLayers(v: Vertex) -> SceneFragment {
  if (road.staticFlags.w==${streetStaticLayerMode.terrainLodDiffuse}.0) {
    // Ground atlases use unorm views, with the authored colors still encoded as sRGB.
    let primary=textureSample(roadMask,roadSurfaceSampler,v.uv).rgb;
    let secondary=textureSample(roadColor0,roadSurfaceSampler,v.layerUvs.zw).rgb;
    let color=srgbColor(mix(linearColor(primary),linearColor(secondary),v.decalBlendAndPlantLight.x));
    return sceneFragment(shadeSurface(v,vec4(color,1.0),true,false,vec3(0.0),false));
  }
  var uv0=v.uv;
  var uv1=select(v.layerUvs.zw,v.uv,road.staticSurface.z==${streetStaticDirtMode.direct}.0);
  var primaryShift=vec2(0.0);
  var secondaryShift=vec2(0.0);
  let baseNormal=surfaceNormalOf(v);
  let toward=safeNormalize(frame.eye.xyz-v.world);
  let dx=dpdx(v.uv);
  let dy=dpdy(v.uv);
  if (road.staticMarch.x>0.0) {
    let nv=dot(baseNormal,toward);
    let incidence=abs(nv);
    let fade=clamp((length(frame.eye.xyz-v.world)-${streetPropParallaxStartMeters}.0)/${streetPropParallaxFadeMeters}.0,0.0,1.0);
    let steps=floor(${streetPropParallaxSteps}.0-${streetPropParallaxSteps - 1}.0*clamp(.2*incidence+.8*fade,0.0,1.0));
    let pavementGate=select(1.0,1.0-v.roadWeights.b,road.staticFlags.w==${streetStaticLayerMode.pavement}.0);
    let gate=clamp(4.0*(1.0-incidence),0.0,1.0)*(1.0-fade)*pavementGate;
    let axis=v.roadTangent.xyz-baseNormal*dot(v.roadTangent.xyz,baseNormal);
    if (steps>1.0 && gate>0.0 && abs(nv)>1e-5 && dot(axis,axis)>1e-8 && v.roadTangent.w!=0.0) {
      let tangent=safeNormalize(axis);
      let bitangent=cross(tangent,baseNormal)*sign(v.roadTangent.w);
      let ray=vec2(dot(tangent,toward),dot(bitangent,toward))*gate/nv;
      primaryShift=marchStaticHeight(roadColor1,uv0,dx,dy,ray,steps,road.staticMarch.x,road.staticMarch.y);
      secondaryShift=marchStaticHeight(roadColor2,uv1,dx,dy,ray,steps,road.staticMarch.z,road.staticMarch.w);
      uv0+=primaryShift;
      uv1+=secondaryShift;
    }
  }
  let control=dot(textureSample(roadColor3,baseSampler,select(uv1,uv0,road.staticFlags.x!=0.0)),road.staticControlChannels);
  uv1=(uv1-vec2(0.0,1.0))*road.staticScale.zw+vec2(0.0,1.0);
  let primary=textureSample(roadMask,roadSurfaceSampler,uv0);
  let secondary=textureSample(roadColor0,roadSurfaceSampler,uv1);
  let raw=clamp(v.tint.a*(1.0+control),0.0,1.0);
  let shaped=clamp(raw/max(${streetLayeredWeightFloor},mix(road.staticSurface.x,1.0,raw)),0.0,1.0);
  let weight=clamp(shaped*min(1.0,3.0*road.staticSurface.y),0.0,1.0)*secondary.a;
  let mask0=textureSample(roadColor1,baseSampler,uv0);
  let mask1=textureSample(roadColor2,baseSampler,uv1);
  let detail0=staticDetailSample(roadHeight0,uv0,road.staticDetail0,road.detailNormalStrength.x);
  let detail1=staticDetailSample(roadHeight1,uv1,road.staticDetail1,road.detailNormalStrength.y);
  var normal=vec3(0.0);
  if (road.staticFlags.z!=0.0) {
    let primary=textureSampleGrad(roadNormal0,roadSurfaceSampler,uv0,dx,dy).rg*2.0-1.0;
    let secondary=textureSampleGrad(roadNormal1,roadSurfaceSampler,uv1,dx,dy).rg*2.0-1.0;
    let n0=vec3(primary,sqrt(max(.0001,1.0-dot(primary,primary))));
    let n1=vec3(secondary,sqrt(max(.0001,1.0-dot(secondary,secondary))));
    // Grounded materials use the opposite handedness convention from the packed road stream.
    let tangent=vec4(v.roadTangent.xyz,-v.roadTangent.w);
    normal=safeNormalize(roadNormalInWorld(mix(n0,n1,weight),tangent,baseNormal));
  } else if (road.staticFlags.y!=0.0) {
    let n0=staticLayerNormal(textureSample(roadNormal0,roadSurfaceSampler,uv0).rg,detail0.rg,mask0.r*road.detailNormalStrength.x);
    let n1=staticLayerNormal(textureSample(roadNormal1,roadSurfaceSampler,uv1).rg,detail1.rg,mask1.r*road.detailNormalStrength.y);
    normal=safeNormalize(roadNormalInWorld(mix(n0,n1,weight),v.roadTangent,baseNormal));
  }
  let a=primary.rgb*mix(vec3(1.0),v.tint.rgb,mask0.a*road.staticScale.x);
  let b=secondary.rgb*mix(vec3(1.0),v.tint.rgb,mask1.a*road.staticScale.y);
  let gain0=roadDetailGain(detail0.b,mask0.r,road.staticDetail0.z);
  let gain1=roadDetailGain(detail1.b,mask1.r,road.staticDetail1.z);
  var color=mix(a,b,weight)*mix(gain0,gain1,weight);
  if (road.staticSurface.z==${streetStaticDirtMode.pavement}.0) {
    let dirtShift=pavementDirtShift(primaryShift,secondaryShift,weight,v.roadWeights.g);
    let dirt=textureSample(roadHeight2,roadSurfaceSampler,v.layerUvs.xy+dirtShift);
    let opacity=clamp(dirt.a*v.bitangentAndOpacity.w*road.staticSurface.w,0.0,1.0);
    color=mix(color,dirt.rgb,opacity);
  } else if (road.staticSurface.z!=${streetStaticDirtMode.disabled}.0) {
    let direct=road.staticSurface.z==${streetStaticDirtMode.direct}.0;
    let dirtUv=select(select(v.uv,v.layerUvs.zw,direct),v.layerUvs.xy,road.staticSurface.z==${streetStaticDirtMode.overlayUv1}.0);
    let dirt=textureSample(roadHeight2,baseSampler,dirtUv);
    let faded=mix(color,vec3(dot(color,vec3(.2125,.7154,.0721))),dirt.a*v.bitangentAndOpacity.w);
    let overlay=select(2.0*faded*dirt.rgb,1.0-2.0*(1.0-faded)*(1.0-dirt.rgb),dirt.rgb>vec3(.5));
    color=mix(color,select(overlay,dirt.rgb,direct),v.bitangentAndOpacity.w*dirt.a);
  }
  return sceneFragment(shadeSurface(v,vec4(srgbColor(color),1.0),true,true,normal,false));
}

@fragment fn fragmentLayeredDecal(v: Vertex, @builtin(front_facing) facing: bool) -> SceneFragment {
  // The ground overlay owns a single diffuse layer. Its packed map holds
  // roughness, relief and palette weight. None of them is a second albedo.
  if (road.primary.z > 0.) {
    let layer = textureSample(diffuse, baseSampler, v.uv);
    let packed = textureSample(roadMask, baseSampler, v.uv);
    let bump = textureSample(roadColor0, baseSampler, v.uv).rg * 2. - 1.;
    let t = safeNormalize(v.roadTangent.xyz);
    let n = safeNormalize(v.normal);
    let b = safeNormalize(cross(t, n)) * -v.roadTangent.w;
    let z = sqrt(max(.0001, 1. - dot(bump, bump)));
    let normal = safeNormalize(n * z + (t * bump.x + b * bump.y) * road.secondary.x);
    let view = safeNormalize(frame.eye.xyz - v.world);
    let grazing = pow(saturate(1. - dot(normal, view)), 10.);
    let roughness = filteredRoughness(normal, packed.g * (1. + road.secondary.y * grazing));
    let base = linearColor(layer.rgb);
    let tint = v.tint.rgb * road.secondary.w * dot(base, vec3f(.2125, .7154, .0721));
    let color = mix(base, tint, saturate(road.secondary.z * packed.a));

    // Normalizing the two factors before the power preserves their ratio
    // even when both would underflow at a steep height transition.
    let height = clamp((packed.b - road.primary.x) / (road.primary.y - road.primary.x),
      ${terrainDecalLayout.heightEpsilon}, ${1 - terrainDecalLayout.heightEpsilon});
    let alpha = saturate(v.decalBlendAndPlantLight.x);
    let weights = vec2f(height * alpha, (1. - height) * (1. - alpha));
    let raised = pow(weights / max(weights.x, weights.y), vec2f(road.primary.z));
    let coverage = road.primary.w * layer.a * raised.x / (raised.x + raised.y);
    let material = GroundResponse(roughness, drySurface, 0., true, 0., false);
    let result = shadeSurfaceWithRoom(v, vec4f(srgbColor(color), 1.), true, true,
      normal, true, vec4f(0.), true, unresolvedPlant, material);
    return sceneFragment(vec4f(result.rgb, coverage));
  }
  let retro=road.decalFlags.x>0.0;
  let palette=road.decalFlags.w!=0.0;
  let uv0=select(v.uv,vec2(v.uv.x,1.0-v.uv.y),retro&&!palette);
  let primaryUv=select(v.layerUvs.xy,uv0,road.decalFlags.y!=0.0);
  let secondaryUv=select(uv0,v.layerUvs.xy,road.decalFlags.y!=0.0);
  let primary=textureSample(diffuse,baseSampler,select(v.uv,primaryUv,retro));
  let secondary=textureSample(roadMask,baseSampler,secondaryUv);
  var raw=v.decalBlendAndPlantLight.x;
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
  return sceneFragment(shaded);
}
`;

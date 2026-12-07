import { streetWebgpuRoadTableShader } from "./street-webgpu-road";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { Bounds } from "../../map/native-spatial";
import {
  terrainAuxiliaryBlend,
  terrainParallaxControls as pxm,
} from "../materials/street-material-constants";
import { terrainSectorMeters } from "../world/street-grid";
import {
  roadDetailFarDepth,
  roadHeightMinimumContribution,
  roadWeightBaseline,
  roadWeightDenominatorMinimum,
} from "../materials/street-road-material";
import {
  terrainProjectedDetailFloor,
  terrainProjectedDetailGain,
  terrainProjectedDetailMipBias,
  streetSectorRelief,
  type TerrainLayers,
} from "../terrain/street-terrain-material";
import {
  streetWebgpuRoadSurfaceSamplerBinding,
  streetWebgpuRoadTintSamplerBinding,
  streetWebgpuTerrainTable as terrainTable,
  streetWebgpuTerrainMaskSamplerBinding,
  streetWebgpuTerrainSectorPageMode,
} from "./street-webgpu-constants";

export type StreetWebgpuTerrainInputs = {
  material: TerrainLayers;
  colors: readonly StreetTextureHandle[];
  heights?: readonly StreetTextureHandle[];
  mask?: StreetTextureHandle;
  maskClamp: boolean;
  atlas?: StreetTextureHandle;
  sectorBlend?: { texture: StreetTextureHandle; bounds: Bounds };
  parallaxControl?: StreetTextureHandle;
  details?: readonly StreetTextureHandle[];
  normals?: readonly (StreetTextureHandle | undefined)[];
  tint?: StreetTextureHandle;
  vertexTint: boolean;
};

export const streetWebgpuTerrainShader = `
@group(2) @binding(${streetWebgpuTerrainMaskSamplerBinding}) var terrainMaskSampler: sampler;

fn terrainDetailGain(fine: vec3f, coarse: vec3f) -> f32 {
  let luminance = vec3(.2126,.7152,.0722);
  return (dot(linearColor(fine), luminance)+${terrainProjectedDetailFloor})/
    (dot(linearColor(coarse), luminance)+${terrainProjectedDetailFloor})-1.0;
}
fn terrainLayerDetail(source: texture_2d<f32>, uv: vec2<f32>) -> f32 {
  return terrainDetailGain(textureSample(source, roadSurfaceSampler, uv).rgb,
    textureSampleBias(source, roadSurfaceSampler, uv, ${terrainProjectedDetailMipBias}.0).rgb);
}
fn applyTerrainTint(base: vec3<f32>, tint: vec3<f32>, mode: f32, scale: f32, amount: f32) -> vec3<f32> {
  let scaled = tint*scale;
  let recolored = select(scaled*dot(base, vec3(.2125,.7154,.0721)), clamp(scaled*base, vec3(0.0), vec3(1.0)), mode == 1.0);
  return mix(base, recolored, amount);
}
fn unpackTerrainNormal(rg: vec2<f32>, strength: f32) -> vec3<f32> {
  let xy = (rg*2.0-1.0)*strength;
  return safeNormalize(vec3(xy,sqrt(max(.0001,1.0-dot(xy,xy)))));
}
fn terrainParallaxOffset(heightMap: texture_2d<f32>, uv: vec2f, dx: vec2f, dy: vec2f, ray: vec2f, center: f32, steps: i32) -> vec2f {
  if (steps <= 0 || dot(ray,ray) == 0.0) { return vec2(0.0); }
  let start = ray * center;
  let step = 1.0 / f32(steps);
  var lastHeight = 1.0;
  var lastGap = lastHeight - textureSampleGrad(heightMap,baseSampler,uv+start,dx,dy).r;
  if (lastGap <= 0.0) { return start; }
  for (var i = 1; i <= min(steps,${pxm.marchLimit}); i++) {
    let travel = f32(i) * step;
    let level = 1.0-travel;
    let height = textureSampleGrad(heightMap,baseSampler,uv+start-ray*travel,dx,dy).r;
    let gap = level-height;
    if (gap <= 0.0 || i == steps) {
      let divisor = lastGap-gap;
      let hit = select(level,clamp((lastGap*level-lastHeight*gap)/max(0.000001,divisor),0.0,1.0),divisor>0.0);
      return start-ray*(1.0-hit);
    }
    lastHeight = level;
    lastGap = gap;
  }
  return start-ray;
}
fn terrainReliefField(slot: u32, field: u32) -> f32 {
  let index = slot*${streetSectorRelief.tableRowTexels}u+field;
  let address = vec2<i32>(i32(index%${streetSectorRelief.mapSide}u),
    i32(index/${streetSectorRelief.mapSide}u)+${2 * streetSectorRelief.mapSide});
  let bytes = vec4<u32>(round(255.0*textureLoad(roadHeight0,address,0)));
  return bitcast<f32>(bytes.x|(bytes.y<<8u)|(bytes.z<<16u)|(bytes.w<<24u));
}
// XYZ carries the tangent-space normal and W carries the linear albedo gain.
fn terrainSectorRelief(uv: vec2<f32>, reciprocalDepth: f32, base: vec3<f32>) -> vec4<f32> {
  let projection = road.secondary.xy + uv*road.secondary.zw;
  let planar = projection*${streetSectorRelief.planarScale}.0;
  let dx = dpdx(planar);
  let dy = dpdy(planar);
  let fade = clamp((${streetSectorRelief.fadeEnd}.0-1.0/reciprocalDepth)/
    (${streetSectorRelief.fadeEnd}.0-${streetSectorRelief.fadeStart}.0),0.0,1.0);
  if (fade<=0.0) { return vec4(base,1.0); }
  let cell = clamp(vec2<i32>(uv*${streetSectorRelief.mapSide}.0),vec2(0),
    vec2(${streetSectorRelief.mapSide - 1}));
  let rows = vec4<u32>(round(255.0*textureLoad(roadHeight0,cell,0)));
  let weights = textureLoad(roadHeight0,cell+vec2(0,${streetSectorRelief.mapSide}),0);
  var normal = base;
  var colorGain = 1.0;
  for (var lane=0u; lane<4u; lane++) {
    let row = rows[lane];
    let weight = weights[lane];
    if (row==0u || weight<=0.0) { continue; }
    let scale = vec2(terrainReliefField(row,0u),terrainReliefField(row,1u));
    let strength = terrainReliefField(row,2u);
    let slice = i32(terrainReliefField(row,3u));
    let atlas = textureSampleGrad(roadDetail,roadSurfaceSampler,planar*scale,slice,dx*scale,dy*scale);
    let colorStrength = clamp(fade*terrainReliefField(row,4u),0.0,1.0);
    colorGain *= 1.0-weight*colorStrength*(2.0*atlas.r-1.0);
    let mixAmount = clamp(fade*strength,0.0,1.0);
    let detailXY = (2.0*atlas.rg-1.0)*clamp(fade*max(1.0,strength),0.0,1.0)*weight;
    let detailZ = sqrt(max(.0001,1.0-dot(detailXY,detailXY)));
    normal = safeNormalize(vec3(normal.xy+mixAmount*detailXY,normal.z*mix(1.0,detailZ,mixAmount)));
  }
  return vec4(normal,colorGain);
}
${terrainFragment(false)}
`;

export function terrainTableArrayBindings(count: number) {
  const bindings: number[] = [];
  for (let binding = terrainTable.tableBinding + 1; bindings.length < count; binding++) {
    if (
      binding !== streetWebgpuRoadTintSamplerBinding &&
      binding !== streetWebgpuRoadSurfaceSamplerBinding
    )
      bindings.push(binding);
  }
  return bindings;
}

export function streetWebgpuTerrainTableShader(arrayBindings: readonly number[]) {
  const arraySampler = (name: string, sample: string, extra = "", parameter = "") =>
    terrainArraySampler(arrayBindings, name, sample, extra, parameter);
  return `
struct LayeredTerrainRow {
  material: RoadMaterial,
  textures: array<vec4u, ${terrainTable.textureWords / 4}>,
}
@group(2) @binding(${terrainTable.tableBinding}) var<storage, read> layeredTerrainRows: array<LayeredTerrainRow>;
${arrayBindings
  .map(
    (binding, i) => `@group(2) @binding(${binding}) var layeredTexture${i}: texture_2d_array<f32>;`,
  )
  .join("\n")}
${arraySampler("sampleLayeredTerrain", "textureSample")}
${arraySampler("sampleLayeredTerrainCoarse", "textureSampleBias", `, ${terrainProjectedDetailMipBias}.0`)}
${arraySampler("sampleLayeredTerrainBias", "textureSampleBias", ", bias", ", bias: f32")}
${arraySampler("sampleLayeredTerrainLevel", "textureSampleLevel", ", level", ", level: f32")}
${arraySampler("sampleLayeredTerrainGrad", "textureSampleGrad", ", dx, dy", ", dx: vec2f, dy: vec2f")}
fn terrainTextureSlot(row: LayeredTerrainRow, role: u32) -> u32 {
  return row.textures[role/4u][role%4u];
}
fn sampleTerrainTableDetail(row: LayeredTerrainRow, uv: vec2f, weight: f32, inRange: bool, lane: u32, sourceSampler: sampler) -> vec3f {
  let dx = dpdx(uv);
  let dy = dpdy(uv);
  if (!inRange || weight <= 0.0) { return vec3(.5); }
  let slot = terrainTextureSlot(row,${terrainTable.detailTextureStart}u + lane);
  return sampleLayeredTerrainGrad(slot,sourceSampler,uv,dx,dy).rgb;
}
fn terrainRowMode(row: LayeredTerrainRow) -> u32 {
  return terrainTextureSlot(row,${terrainTable.modeWord}u) & ${terrainTable.modeMask}u;
}
fn terrainRowClamps(row: LayeredTerrainRow, flag: u32) -> bool {
  return (terrainTextureSlot(row,${terrainTable.modeWord}u) & flag) != 0u;
}
fn sampleTerrainTint(row: LayeredTerrainRow, uv: vec2f) -> vec4f {
  let slot = terrainTextureSlot(row,14u);
  if (terrainRowClamps(row,${terrainTable.clampTintBit}u)) {
    return sampleLayeredTerrain(slot,roadTintSampler,uv);
  }
  return sampleLayeredTerrain(slot,baseSampler,uv);
}
fn sampleTerrainTintLevel(row: LayeredTerrainRow, uv: vec2f, level: f32) -> vec4f {
  let slot = terrainTextureSlot(row,14u);
  if (terrainRowClamps(row,${terrainTable.clampTintBit}u)) {
    return sampleLayeredTerrainLevel(slot,roadTintSampler,uv,level);
  }
  return sampleLayeredTerrainLevel(slot,baseSampler,uv,level);
}
fn sampleTerrainMask(row: LayeredTerrainRow, uv: vec2f) -> vec4f {
  let slot = terrainTextureSlot(row,0u);
  if (terrainRowClamps(row,${terrainTable.clampMaskBit}u)) {
    return sampleLayeredTerrain(slot,roadTintSampler,uv);
  }
  return sampleLayeredTerrain(slot,baseSampler,uv);
}
fn terrainArrayDetail(slot: u32, uv: vec2f) -> f32 {
  return terrainDetailGain(sampleLayeredTerrain(slot,roadSurfaceSampler,uv).rgb,
    sampleLayeredTerrainCoarse(slot,roadSurfaceSampler,uv).rgb);
}
fn roadMeanTerrainTable(slot: u32, uv: vec2f, reference: f32) -> f32 {
  if (reference >= 0.0) { return reference; }
  return dot(linearColor(sampleLayeredTerrainLevel(slot,baseSampler,uv,12.0).rgb),vec3(.2126,.7152,.0722));
}
${streetWebgpuRoadTableShader}
override terrainTableCullBackFaces: bool = true;
@vertex fn vertexTerrainTable(@location(0) point: vec4f, @location(1) uv: vec2f,
  @location(2) normal: vec4f, @location(3) tint: vec4f,
  @location(4) secondaryUv: vec2f, @location(5) thirdUv: vec2f, @location(6) weights: vec4f,
  @location(7) tangent: vec4f, @location(8) secondTangent: vec4f, @location(9) blend: vec4f,
  @location(${terrainTable.metadataLocation}) metadata: vec2u) -> Vertex {
  let materialIndex = metadata.y & ${terrainTable.layerMask}u;
  let row = layeredTerrainRows[materialIndex];
  var v = buildVertex(point,uv,normal,tint,metadata.x);
  if (terrainRowMode(row) != ${terrainTable.ordinaryMode}u) {
    v = buildRoadVertex(point,uv,normal,tint,secondaryUv,thirdUv,weights,tangent,secondTangent,blend,
      metadata.x,row.material);
  }
  v.flags |= materialIndex << ${terrainTable.materialShift}u;
  if ((metadata.y & ${terrainTable.metadataCullBackBit}u) != 0u) {
    v.flags |= ${terrainTable.vertexCullBackBit}u;
  }
  return v;
}
${terrainFragment(true)}
`;
}

function terrainArraySampler(
  arrayBindings: readonly number[],
  name: string,
  sample: string,
  extra: string,
  parameter: string,
) {
  return `fn ${name}(location: u32, sourceSampler: sampler, uv: vec2f${parameter}) -> vec4f {
  let layer = i32(location & ${terrainTable.layerMask}u);
  switch location >> ${terrainTable.materialShift}u {
    ${arrayBindings
      .map(
        (_, i) => `case ${i}u: {
      return ${sample}(layeredTexture${i},sourceSampler,uv,layer${extra}); }`,
      )
      .join("\n")}
    default: { return vec4f(0.0); }
  }
}`;
}

function terrainFragment(batch: boolean) {
  const sample = (name: string, role: number, sampler: string, uv: string) =>
    batch
      ? `sampleLayeredTerrain(terrainTextureSlot(row,${role}u),${sampler},${uv})`
      : `textureSample(${name},${sampler},${uv})`;
  const detail = (i: number) =>
    batch
      ? `terrainArrayDetail(terrainTextureSlot(row,${i + 1}u),uv${i})`
      : `terrainLayerDetail(roadColor${i},uv${i})`;
  const normalDetail = (i: number, lane: string) => {
    const uv = `uv${i}*vec2(road.detailU.${lane},road.detailV.${lane})`;
    return batch
      ? `sampleTerrainTableDetail(row,${uv},weights.${lane},inRange,${i}u,baseSampler)`
      : `sampleRoadDetail(${uv},weights.${lane},inRange,road.detailLayers.${lane},baseSampler)`;
  };
  return `
${
  batch
    ? `@fragment fn fragmentTerrainTable(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  if (terrainTableCullBackFaces && !front && (v.flags & ${terrainTable.vertexCullBackBit}u) != 0u) { discard; }
  let row = layeredTerrainRows[v.flags>>${terrainTable.materialShift}u];
  if (terrainRowMode(row) == ${terrainTable.ordinaryMode}u) {
    let uv = select(v.uv,clamp(v.uv,vec2(0.0),vec2(1.0)),projectedVertex(v));
    return shadeOrdinarySurface(v,sampleLayeredTerrain(terrainTextureSlot(row,${terrainTable.projectedColor}u),baseSampler,uv));
  }
  if (terrainRowMode(row) == ${terrainTable.roadMode}u) {
    return shadeRoadTable(v,row);
  }
  let road = row.material;`
    : `@fragment fn fragmentTerrain(v: Vertex) -> @location(0) vec4<f32> {
  if (road.flags.w == ${streetWebgpuTerrainSectorPageMode.baked}.0 || road.flags.w == ${streetWebgpuTerrainSectorPageMode.relief}.0) {
    let uv = (v.world.xy - road.primary.xy) * road.primary.zw;
    var color = textureSample(roadColor0,terrainMaskSampler,uv).rgb;
    var detail = unpackTerrainNormal(textureSample(roadNormal0,terrainMaskSampler,uv).rg,1.0);
    if (road.flags.w==${streetWebgpuTerrainSectorPageMode.relief}.0) {
      let relief = terrainSectorRelief(uv,v.position.w,detail);
      detail = relief.xyz;
      if (relief.w != 1.0) {
        color = srgbColor(linearColor(color)*relief.w);
      }
    }
    let base = surfaceNormalOf(v);
    let east = safeNormalize(vec3(1.0,0.0,0.0)-base*base.x);
    let north = cross(base,east);
    let normal = safeNormalize(east*detail.x+north*detail.y+base*detail.z);
    return shadeSurface(v,vec4(color,1.0),true,true,normal,true);
  }`
}
  let vertexWeights = road.flags.y != 0.0;
  let maskUv = select(v.uv, v.thirdUv, road.flags.x == 3.0);
  let mask = select(${batch ? "sampleTerrainMask(row,maskUv)" : "textureSample(roadMask,terrainMaskSampler,maskUv)"}.rgb, v.roadWeights.rgb, vertexWeights);
  var weights = vec4(mask, max(0.0, 1.0-dot(mask,vec3(1.0))));
  if (road.terrainFlags.x != 0.0) {
    let residual = max(0.0,1.0-dot(v.roadWeights.rgb,vec3(1.0)));
    weights = mix(weights,vec4(v.roadWeights.rgb,residual),v.roadWeights.a);
  }
  let localBlend = road.terrainFlags.y != 0.0;
  if (localBlend) { weights = clamp(weights,vec4(0.0),vec4(1.0)); }
  let detailWeights = weights/max(dot(weights,vec4(1.0)),${roadWeightDenominatorMinimum});
  let uv = v.uv * road.primary.xy + road.primary.zw;
  let second = road.uvLanes;
  let parallax = road.terrainVertexFlags.w != 0.0;
  let secondaryUv = select(v.secondaryUv, v.secondaryUv*road.packedHeight.xy+road.packedHeight.zw,parallax);
  var uv0 = mix(uv,secondaryUv,second.x);
  var uv1 = mix(uv,secondaryUv,second.y);
  var uv2 = mix(uv,secondaryUv,second.z);
  var uv3 = mix(uv,secondaryUv,second.w);
  var packedAlpha = vec4(0.0);
  var sectorWeight = 0.0;
  var sectorColor = vec3(0.0);
  if (road.flags.z != 0.0) {
    let h0 = ${sample("roadHeight0", 5, "baseSampler", "uv0")}.rg;
    let h1 = ${sample("roadHeight1", 6, "baseSampler", "uv1")}.rg;
    let h2 = ${sample("roadHeight2", 7, "baseSampler", "uv2")}.rg;
    let h3 = ${sample("roadHeight3", 8, "baseSampler", "uv3")}.rg;
    packedAlpha = vec4(h0.y,h1.y,h2.y,h3.y);
    // The upload packs authored blue and alpha into RG.
    let height = vec4(h0.r,h1.r,h2.r,h3.r);
    weights = clamp(weights*max(vec4(${roadHeightMinimumContribution}),(height-road.cutoff)*road.gain),vec4(0.0),vec4(1.0));
    ${
      batch
        ? ""
        : `if (road.flags.w == ${streetWebgpuTerrainSectorPageMode.blend}.0) {
      let uv = (v.world.xy-road.secondary.xy)*road.secondary.zw;
      let inset = vec2(0.5)/vec2f(textureDimensions(diffuse));
      let page = textureSample(diffuse,baseSampler,clamp(uv,inset,1.0-inset));
      let auxiliary = v.decalBlend;
      let fifth = auxiliary * max(${roadHeightMinimumContribution}, page.a);
      weights *= clamp(1.0-${terrainAuxiliaryBlend.localFadeScale}.0*(auxiliary-${terrainAuxiliaryBlend.localFadeStart}),0.0,1.0);
      let peak = max(max(fifth,max(max(weights.x,weights.y),max(weights.z,weights.w))),${roadWeightDenominatorMinimum});
      let fifthPowered = pow(fifth/peak,${terrainAuxiliaryBlend.power}.0)-${roadWeightBaseline};
      weights = pow(weights/peak,road.powers)-${roadWeightBaseline};
      let denominator = max(fifthPowered + dot(weights,vec4(1.0)),${roadWeightDenominatorMinimum});
      weights = clamp(weights/denominator,vec4(0.0),vec4(1.0));
      sectorWeight = clamp(fifthPowered/denominator+dot(weights,road.references),0.0,1.0);
      sectorColor = linearColor(page.rgb);
    } else {`
    }
    weights /= max(max(max(weights.x,weights.y),max(weights.z,weights.w)),${roadWeightDenominatorMinimum});
    weights = pow(weights,road.powers)-${roadWeightBaseline};
    if (vertexWeights || localBlend || road.terrainFlags.w != 0.0) {
      weights = clamp(weights/max(dot(weights,vec4(1.0))-${roadWeightBaseline},${roadWeightDenominatorMinimum}),vec4(0.0),vec4(1.0));
    } else {
      weights = max(vec4(0.0),weights);
      weights /= max(dot(weights,vec4(1.0)),${roadWeightDenominatorMinimum});
    }
    ${batch ? "" : "}"}
  } else {
    weights /= max(dot(weights,vec4(1.0)),${roadWeightDenominatorMinimum});
  }
  let baseNormal = surfaceNormalOf(v);
  ${
    batch
      ? ""
      : `if (parallax) {
    let uv = (v.world.xy-road.parallaxOrigin.xy)/${terrainSectorMeters}.0;
    let inset = vec2(0.5)/vec2f(textureDimensions(roadDetail));
    let control = textureSampleLevel(roadDetail,baseSampler,clamp(vec2(uv.x,1.0-uv.y),inset,1.0-inset),i32(road.detailLayers.x),0.0).r;
    let fade = v.decalOpacity * (1.0-control);
    let steps = i32(min(${pxm.maxSteps}.0, f32(i32(${pxm.baseSteps}.0-${pxm.uvStepReduction}.0*clamp(v.secondaryUv.y,0.0,1.0)))*fade));
    let peak = max(max(weights.x,weights.y),max(weights.z,weights.w));
    let lane = select(select(select(0u,1u,weights.y==peak),2u,weights.z==peak),3u,weights.w==peak);
    let otherFrame = second[lane] != 0.0;
    let tangent = select(v.roadTangent,v.secondaryTangent,otherFrame);
    let t = safeNormalize(tangent.xyz);
    let b = safeNormalize(cross(t,baseNormal))*sign(tangent.w);
    let direction = safeNormalize(v.world-frame.eye.xyz);
    let ray = vec2(dot(t,direction),dot(b,direction))/min(${pxm.minimumViewZ},dot(baseNormal,direction));
    let amplitude = road.parallaxRefine[lane]*${pxm.layerWeightScale}*fade*pow(peak,4.0);
    let dx = mat4x2(dpdx(uv0),dpdx(uv1),dpdx(uv2),dpdx(uv3));
    let dy = mat4x2(dpdy(uv0),dpdy(uv1),dpdy(uv2),dpdy(uv3));
    var offset = vec2(0.0);
    switch lane {
      case 0u: { offset = terrainParallaxOffset(roadHeight0,uv0,dx[0],dy[0],ray*amplitude,road.parallaxCenter.x,steps); }
      case 1u: { offset = terrainParallaxOffset(roadHeight1,uv1,dx[1],dy[1],ray*amplitude,road.parallaxCenter.y,steps); }
      case 2u: { offset = terrainParallaxOffset(roadHeight2,uv2,dx[2],dy[2],ray*amplitude,road.parallaxCenter.z,steps); }
      default: { offset = terrainParallaxOffset(roadHeight3,uv3,dx[3],dy[3],ray*amplitude,road.parallaxCenter.w,steps); }
    }
    uv0 += offset; uv1 += offset; uv2 += offset; uv3 += offset;
    packedAlpha = vec4(textureSample(roadHeight0,baseSampler,uv0).g,textureSample(roadHeight1,baseSampler,uv1).g,
      textureSample(roadHeight2,baseSampler,uv2).g,textureSample(roadHeight3,baseSampler,uv3).g);
    weights *= 1.0-road.references;
  }`
  }
  var resolvedNormal = vec3(0.0);
  if (road.featureFlags.y != 0.0) {
    let flatNormal = vec3(0.0,0.0,1.0);
    let n0 = select(flatNormal,unpackTerrainNormal(${sample("roadNormal0", 10, "baseSampler", "uv0")}.rg,road.baseNormalStrength.x),road.normalAvailability.x != 0.0);
    let n1 = select(flatNormal,unpackTerrainNormal(${sample("roadNormal1", 11, "baseSampler", "uv1")}.rg,road.baseNormalStrength.y),road.normalAvailability.y != 0.0);
    let n2 = select(flatNormal,unpackTerrainNormal(${sample("roadNormal2", 12, "baseSampler", "uv2")}.rg,road.baseNormalStrength.z),road.normalAvailability.z != 0.0);
    let n3 = select(flatNormal,unpackTerrainNormal(${sample("roadNormal3", 13, "baseSampler", "uv3")}.rg,road.baseNormalStrength.w),road.normalAvailability.w != 0.0);
    let directions = mat4x3<f32>(n0,n1,n2,n3);
    if (dot(weights,weights)>0.0) {
      if (vertexWeights || any(second>vec4(0.0))) {
        let secondWeights = weights*second;
        var direction = roadNormalInWorld(directions*(weights-secondWeights),v.roadTangent,baseNormal);
        if (any(secondWeights>vec4(0.0))) {
          direction += roadNormalInWorld(directions*secondWeights,v.secondaryTangent,baseNormal);
        }
        direction += baseNormal * sectorWeight;
        if (dot(direction,direction)>.000001) { resolvedNormal = safeNormalize(direction); }
      } else {
        let tangent = safeNormalize(v.roadTangent.xyz);
        let bitangent = safeNormalize(cross(tangent,baseNormal))*sign(v.roadTangent.w);
        let direction = directions*weights;
        resolvedNormal = safeNormalize(tangent*direction.x+bitangent*direction.y+baseNormal*direction.z);
      }
    }
  }
  if (road.terrainFlags.z != 0.0) {
    let detail = vec4(${detail(0)},${detail(1)},
      ${detail(2)},${detail(3)});
    let gain = clamp(1.0+dot(detail,detailWeights),${terrainProjectedDetailGain.minimum},${terrainProjectedDetailGain.maximum});
    let atlas = ${sample("diffuse", terrainTable.projectedColor, "baseSampler", "clamp(v.atlasUv,vec2(0.0),vec2(1.0))")}.rgb;
    let color = srgbColor(clamp(linearColor(atlas)*gain,vec3(0.0),vec3(1.0)));
    return shadeSurface(v,vec4(color,1.0),true,true,resolvedNormal,true);
  }
  let decode = !vertexWeights && !localBlend;
  let raw0 = ${sample("roadColor0", 1, "roadSurfaceSampler", "uv0")}.rgb;
  let raw1 = ${sample("roadColor1", 2, "roadSurfaceSampler", "uv1")}.rgb;
  let raw2 = ${sample("roadColor2", 3, "roadSurfaceSampler", "uv2")}.rgb;
  let raw3 = ${sample("roadColor3", 4, "roadSurfaceSampler", "uv3")}.rgb;
  var c0 = select(raw0,linearColor(raw0),decode);
  var c1 = select(raw1,linearColor(raw1),decode);
  var c2 = select(raw2,linearColor(raw2),decode);
  var c3 = select(raw3,linearColor(raw3),decode);
  var v0 = c0; var v1 = c1; var v2 = c2; var v3 = c3;
  if (road.terrainVertexFlags.x != 0.0) {
    let tint = linearColor(v.tint.rgb);
    let amount = road.vertexTintAmount*select(vec4(1.0),mix(packedAlpha,1.0-packedAlpha,road.vertexInvertAlpha),road.terrainVertexFlags.z != 0.0);
    v0 = applyTerrainTint(c0,tint,road.terrainVertexMode.x,road.vertexTintScale.x,amount.x);
    v1 = applyTerrainTint(c1,tint,road.terrainVertexMode.y,road.vertexTintScale.y,amount.y);
    v2 = applyTerrainTint(c2,tint,road.terrainVertexMode.z,road.vertexTintScale.z,amount.z);
    v3 = applyTerrainTint(c3,tint,road.terrainVertexMode.w,road.vertexTintScale.w,amount.w);
    if (road.terrainVertexFlags.y != 0.0) { c0=v0; c1=v1; c2=v2; c3=v3; }
  }
  if (road.terrainTintFlags.x != 0.0) {
    var tintUv = select(select(v.uv,v.secondaryUv,road.terrainTintFlags.y==2.0),v.thirdUv,road.terrainTintFlags.y==3.0);
    if (road.terrainTintFlags.z != 0.0) { tintUv = tintUv*(508.0/512.0)+2.0/512.0; }
    let tint = ${batch ? "sampleTerrainTint(row,tintUv)" : "textureSample(roadTint,roadTintSampler,tintUv)"}.rgb;
    let amount = road.tintAmount*select(vec4(1.0),packedAlpha,road.terrainTintFlags.w != 0.0);
    c0 = applyTerrainTint(c0,tint,road.terrainTintMode.x,road.tintScale.x,amount.x);
    c1 = applyTerrainTint(c1,tint,road.terrainTintMode.y,road.tintScale.y,amount.y);
    c2 = applyTerrainTint(c2,tint,road.terrainTintMode.z,road.tintScale.z,amount.z);
    c3 = applyTerrainTint(c3,tint,road.terrainTintMode.w,road.tintScale.w,amount.w);
  }
  if (road.terrainVertexFlags.x != 0.0) {
    c0=mix(c0,v0,v.tint.a); c1=mix(c1,v1,v.tint.a); c2=mix(c2,v2,v.tint.a); c3=mix(c3,v3,v.tint.a);
  }
  if (road.featureFlags.x != 0.0) {
    let inRange = v.position.w*${roadDetailFarDepth}.0>1.0;
    let d0 = ${normalDetail(0, "x")};
    let d1 = ${normalDetail(1, "y")};
    let d2 = ${normalDetail(2, "z")};
    let d3 = ${normalDetail(3, "w")};
    c0 *= roadDetailGain(d0.b,weights.x,road.detailStrength.x);
    c1 *= roadDetailGain(d1.b,weights.y,road.detailStrength.y);
    c2 *= roadDetailGain(d2.b,weights.z,road.detailStrength.z);
    c3 *= roadDetailGain(d3.b,weights.w,road.detailStrength.w);
  }
  let color = srgbColor(c0*weights.x+c1*weights.y+c2*weights.z+c3*weights.w+sectorColor*sectorWeight);
  return shadeSurface(v,vec4(color,1.0),true,true,resolvedNormal,true);
}
`;
}

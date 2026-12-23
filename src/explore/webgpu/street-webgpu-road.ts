import type { StreetTextureHandle } from "../materials/street-texture-handle";
import {
  roadDetailFarDepth,
  roadDetailNearDepth,
  roadHeightMinimumContribution,
  roadParallaxSectorMeters,
  roadParallaxRefineStep,
  roadWeightBaseline,
  roadWeightDenominatorMinimum,
  type RoadLayers,
} from "../materials/street-road-material";

import {
  streetWebgpuRoadDetailArrayBinding,
  streetWebgpuRoadSurfaceSamplerBinding,
  streetWebgpuRoadTintSamplerBinding,
  streetWebgpuUnifiedTerrain as unified,
  streetWebgpuTerrainTable as terrainTable,
} from "./street-webgpu-constants";

type Layers<T> = readonly [T, T, T, T];
export type StreetWebgpuRoadInputs = {
  material: RoadLayers;
  handles?: readonly (StreetTextureHandle | undefined)[];
  colors: readonly StreetTextureHandle[];
  heights?: readonly (StreetTextureHandle | null | undefined)[];
  mask?: StreetTextureHandle;
  atlas?: StreetTextureHandle;
  references: Layers<number>;
  packedHeight: Layers<number>;
  heightMode: 0 | 1 | 2;
  localColor: boolean;
  details?: readonly StreetTextureHandle[];
  normals?: readonly StreetTextureHandle[];
  tint?: StreetTextureHandle;
  tintMode?: 1 | 2 | 3;
  tintClamp?: boolean;
  control?: StreetTextureHandle;
};

export const streetWebgpuRoadShader = `
struct RoadMaterial {
  primary: vec4<f32>,
  secondary: vec4<f32>,
  uvLanes: vec4<f32>,
  powers: vec4<f32>,
  gain: vec4<f32>,
  cutoff: vec4<f32>,
  references: vec4<f32>,
  packedHeight: vec4<f32>,
  flags: vec4<f32>,
  featureFlags: vec4<f32>,
  detailLayers: vec4<f32>,
  detailU: vec4<f32>,
  detailV: vec4<f32>,
  detailStrength: vec4<f32>,
  detailNormalStrength: vec4<f32>,
  baseNormalStrength: vec4<f32>,
  tintScale: vec4<f32>,
  tintAmount: vec4<f32>,
  vertexTintScale: vec4<f32>,
  vertexTintAmount: vec4<f32>,
  parallaxOrigin: vec4<f32>,
  // Roads use this slot for displacement. Terrain uses it for roughness at grazing angles.
  parallaxStrengthOrGrazing: vec4<f32>,
  parallaxCenter: vec4<f32>,
  parallaxRefine: vec4<f32>,
  terrainFlags: vec4<f32>,
  terrainTintFlags: vec4<f32>,
  terrainVertexFlags: vec4<f32>,
  terrainTintMode: vec4<f32>,
  terrainVertexMode: vec4<f32>,
  vertexInvertAlpha: vec4<f32>,
  normalAvailability: vec4<f32>,
  staticSurface: vec4<f32>,
  staticFlags: vec4<f32>,
  staticMarch: vec4<f32>,
  staticControlChannels: vec4<f32>,
  staticScale: vec4<f32>,
  staticDetail0: vec4<f32>,
  staticDetail1: vec4<f32>,
  decalFlags: vec4<f32>,
}
@group(2) @binding(0) var<uniform> road: RoadMaterial;
@group(2) @binding(1) var roadMask: texture_2d<f32>;
@group(2) @binding(2) var roadColor0: texture_2d<f32>;
@group(2) @binding(3) var roadColor1: texture_2d<f32>;
@group(2) @binding(4) var roadColor2: texture_2d<f32>;
@group(2) @binding(5) var roadColor3: texture_2d<f32>;
@group(2) @binding(6) var roadHeight0: texture_2d<f32>;
@group(2) @binding(7) var roadHeight1: texture_2d<f32>;
@group(2) @binding(8) var roadHeight2: texture_2d<f32>;
@group(2) @binding(9) var roadHeight3: texture_2d<f32>;
@group(2) @binding(${streetWebgpuRoadDetailArrayBinding}) var roadDetail: texture_2d_array<f32>;
@group(2) @binding(11) var roadNormal0: texture_2d<f32>;
@group(2) @binding(12) var roadNormal1: texture_2d<f32>;
@group(2) @binding(13) var roadNormal2: texture_2d<f32>;
@group(2) @binding(14) var roadNormal3: texture_2d<f32>;
@group(2) @binding(15) var roadTint: texture_2d<f32>;
@group(2) @binding(${streetWebgpuRoadTintSamplerBinding}) var roadTintSampler: sampler;
@group(2) @binding(${streetWebgpuRoadSurfaceSamplerBinding}) var roadSurfaceSampler: sampler;

fn roadSurfaceChannels(texel: vec4<f32>, packed: f32) -> vec2<f32> {
  return mix(texel.rg, texel.ba, packed);
}
fn roadLinear(color: vec3<f32>, reference: f32) -> vec3<f32> {
  return select(linearColor(color), color, reference >= 0.0);
}
fn roadMean(source: texture_2d<f32>, uv: vec2<f32>, reference: f32) -> f32 {
  if (reference >= 0.0) { return reference; }
  return dot(linearColor(textureSampleLevel(source, baseSampler, uv, 12.0).rgb), vec3(.2126,.7152,.0722));
}
fn sampleRoadDetail(uv: vec2<f32>, weight: f32, inRange: bool, layer: f32, detailSampler: sampler) -> vec3<f32> {
  let dx = dpdx(uv);
  let dy = dpdy(uv);
  if (!inRange || weight <= 0.0) { return vec3(.5); }
  return textureSampleGrad(roadDetail, detailSampler, uv, i32(layer), dx, dy).rgb;
}
fn roadDetailGain(blue: f32, weight: f32, strength: f32) -> f32 {
  return 1.0 + strength * (2.0 * clamp(.5 + (blue - .5) * weight, 0.0, 1.0) - 1.0);
}
fn roadNormalDirection(rg: vec2<f32>, weight: f32, fade: f32, base: vec2<f32>) -> vec3<f32> {
  let detail = (rg * 2.0 - 1.0) * weight;
  let detailZ = sqrt(max(.0001, 1.0 - dot(detail, detail)));
  let baseZ = sqrt(max(.0001, 1.0 - dot(base, base)));
  return safeNormalize(vec3(base + detail * fade, baseZ * mix(1.0, detailZ, fade)));
}
fn roadNormalInWorld(direction: vec3<f32>, tangentFrame: vec4<f32>, normal: vec3<f32>) -> vec3<f32> {
  let projected = tangentFrame.xyz - normal * dot(tangentFrame.xyz, normal);
  if (dot(projected, projected) < .000001) { return normal * direction.z; }
  let tangent = safeNormalize(projected);
  let bitangent = cross(tangent, normal) * sign(tangentFrame.w);
  return tangent * direction.x + bitangent * direction.y + normal * direction.z;
}
fn tintRoadLayer(diffuse: vec3<f32>, tint: vec3<f32>, coverage: f32, vertexTint: vec3<f32>,
  vertexAmount: f32, vertexAlpha: f32) -> vec3<f32> {
  let vertex = mix(diffuse, clamp(diffuse * vertexTint, vec3(0.0), vec3(1.0)), vertexAmount);
  let textured = mix(vertex, clamp(vertex * tint, vec3(0.0), vec3(1.0)), clamp(coverage, 0.0, 1.0));
  return mix(textured, vertex, vertexAlpha);
}
${roadFragment(false)}
`;

export const streetWebgpuRoadBatchShader = `
struct RoadBatchSlots {
  colors: vec4<u32>,
  heights: vec4<u32>,
  mask: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
}
struct RoadBatchRow {
  material: RoadMaterial,
  slots: RoadBatchSlots,
}
@group(2) @binding(${unified.tableBinding}) var<storage, read> roadBatchRows: array<RoadBatchRow>;
@group(2) @binding(${unified.samplerBinding}) var roadBatchSampler: sampler;
${Array.from(
  { length: unified.textureSlots },
  (_, i) =>
    `@group(2) @binding(${unified.textureBindingStart + i}) var roadBatchTexture${i}: texture_2d<f32>;`,
).join("\n")}
${roadBatchPicker(
  "fn sampleRoadBatch(slot: u32, colorSampler: sampler, uv: vec2f) -> vec4f",
  (i) => `textureSample(roadBatchTexture${i}, colorSampler, uv)`,
)}
${roadBatchPicker(
  "fn sampleRoadBatchBias(slot: u32, uv: vec2f, bias: f32) -> vec4f",
  (i) => `textureSampleBias(roadBatchTexture${i}, roadBatchSampler, uv, bias)`,
)}
${roadBatchPicker(
  "fn roadMeanBatchTexture(slot: u32, uv: vec2f) -> vec3f",
  (i) => `textureSampleLevel(roadBatchTexture${i}, baseSampler, uv, 12.0).rgb`,
  "vec3f",
)}
fn roadMeanBatch(slot: u32, uv: vec2f, reference: f32) -> f32 {
  if (reference >= 0.0) { return reference; }
  return dot(linearColor(roadMeanBatchTexture(slot, uv)), vec3(.2126,.7152,.0722));
}
${roadFragment(true)}
`;

function roadBatchPicker(signature: string, sample: (slot: number) => string, type = "vec4f") {
  return `${signature} {
    switch slot {
      ${Array.from(
        { length: unified.textureSlots },
        (_, i) => `case ${i}u: { return ${sample(i)}; }`,
      ).join("\n")}
      default: { return ${type}(0.0); }
    }
  }`;
}

export const streetWebgpuRoadTableShader = roadFragment("terrain-table");

function roadFragment(batch: boolean | "terrain-table") {
  const table = batch === "terrain-table";
  const simplified = batch === true;
  const tint = table
    ? `sampleTerrainTint(row, v.uv)`
    : "textureSample(roadTint, roadTintSampler, v.uv)";
  const controlUv = "vec2(sectorUv.x, 1.0-sectorUv.y)";
  const control = table
    ? `sampleTerrainTintLevel(row, ${controlUv}, 0.0)`
    : `textureSampleLevel(roadTint, roadTintSampler, ${controlUv}, 0.0)`;
  const shiftedHeight = (i: number) =>
    table
      ? `sampleLayeredTerrainGrad(terrainTextureSlot(row,${i + 5}u), baseSampler, shifted, dx[0], dy[0])`
      : `textureSampleGrad(roadHeight${i}, baseSampler, shifted, dx[0], dy[0])`;
  const normal = (i: number) =>
    table
      ? `sampleLayeredTerrainGrad(terrainTextureSlot(row,${i + 10}u), baseSampler, uv${i}, dx[${i}], dy[${i}])`
      : `textureSampleGrad(roadNormal${i}, baseSampler, uv${i}, dx[${i}], dy[${i}])`;
  const detail = (i: number, lane: string) => {
    const uv = `uv${i}*vec2(road.detailU.${lane}, road.detailV.${lane})`;
    return table
      ? `sampleTerrainTableDetail(row,${uv},weights.${lane},inRange,${i}u,roadSurfaceSampler)`
      : `sampleRoadDetail(${uv},weights.${lane},inRange,road.detailLayers.${lane},roadSurfaceSampler)`;
  };
  const height = (i: number, lane: string) =>
    table
      ? `sampleLayeredTerrain(terrainTextureSlot(row,${i + 5}u), baseSampler, uv${i})`
      : batch
        ? `sampleRoadBatch(slots.heights.${lane}, baseSampler, uv${i})`
        : `textureSample(roadHeight${i}, baseSampler, uv${i})`;
  const diffuse = (i: number, lane: string) =>
    table
      ? `sampleLayeredTerrainGrad(terrainTextureSlot(row,${i + 1}u), roadSurfaceSampler, uv${i}, dx[${i}] * diffuseScale, dy[${i}] * diffuseScale)`
      : batch
        ? `sampleRoadBatchBias(slots.colors.${lane}, uv${i}, diffuseMipBias)`
        : `textureSampleGrad(roadColor${i}, roadSurfaceSampler, uv${i}, dx[${i}] * diffuseScale, dy[${i}] * diffuseScale)`;
  const mean = (i: number, lane: string) =>
    table
      ? `roadMeanTerrainTable(terrainTextureSlot(row,${i + 1}u), uv${i}, road.references.${lane})`
      : batch
        ? `roadMeanBatch(slots.colors.${lane}, uv${i}, road.references.${lane})`
        : `roadMean(roadColor${i}, uv${i}, road.references.${lane})`;
  const mask = table
    ? "sampleLayeredTerrain(terrainTextureSlot(row,0u), baseSampler, maskUv)"
    : batch
      ? "sampleRoadBatch(slots.mask, baseSampler, maskUv)"
      : "textureSample(roadMask, baseSampler, maskUv)";
  const atlasUv = "clamp(v.atlasUvOrParallax.xy, vec2(0.0), vec2(1.0))";
  const sector = table
    ? `sampleLayeredTerrain(terrainTextureSlot(row,${terrainTable.projectedColor}u), baseSampler, ${atlasUv})`
    : batch
      ? `sampleTerrainCell(v.flags, ${atlasUv})`
      : `textureSample(diffuse, baseSampler, ${atlasUv})`;
  return `
${
  table
    ? "fn shadeRoadTable(v: Vertex, row: LayeredTerrainRow) -> vec4<f32>"
    : batch
      ? "fn shadeProjectedRoadBatch(v: Vertex, road: RoadMaterial, slots: RoadBatchSlots) -> vec4<f32>"
      : "@fragment fn fragmentRoad(v: Vertex) -> SceneFragment"
} {
  ${table ? "let road = row.material;" : ""}
  let vertexResidual = clamp(1.0 - dot(v.roadWeights.rgb, vec3(1.0)), 0.0, 1.0);
  var weights = vec4(v.roadWeights.rgb, vertexResidual);
  if (road.flags.y == 0.0) {
    let maskUv = select(select(v.uv, v.layerUvs.xy, road.flags.x == 1.0), v.layerUvs.zw, road.flags.x == 3.0);
    let mask = ${mask}.rgb;
    let residual = clamp(1.0 - dot(mask, vec3(1.0)), 0.0, 1.0);
    weights = mix(vec4(mask, residual), weights, v.roadWeights.a);
  }
  let primary = v.uv * road.primary.xy + road.primary.zw;
  let secondary = v.layerUvs.xy * road.secondary.xy + road.secondary.zw;
  var uv0 = mix(secondary, primary, road.uvLanes.x);
  var uv1 = mix(secondary, primary, road.uvLanes.y);
  var uv2 = mix(secondary, primary, road.uvLanes.z);
  var uv3 = mix(secondary, primary, road.uvLanes.w);
  let authored = road.flags.z == 2.0;
  var packedAlpha = vec4(0.0);
  var baseHeights = vec4(0.0);
  if (road.flags.z != 0.0) {
    let h0 = roadSurfaceChannels(${height(0, "x")}, road.packedHeight.x);
    let h1 = roadSurfaceChannels(${height(1, "y")}, road.packedHeight.y);
    let h2 = roadSurfaceChannels(${height(2, "z")}, road.packedHeight.z);
    let h3 = roadSurfaceChannels(${height(3, "w")}, road.packedHeight.w);
    if (authored) {
      packedAlpha = vec4(h0.y,h1.y,h2.y,h3.y);
      baseHeights = vec4(h0.x,h1.x,h2.x,h3.x);
    }
    var heights = vec4(h0.x,h1.x,h2.x,h3.x);
    if (!authored) { heights = select(vec4(0.0), heights, road.cutoff > vec4(${roadHeightMinimumContribution})); }
    let heightWeight = select(max(vec4(${roadHeightMinimumContribution}), road.cutoff - heights) * road.gain,
      max(vec4(${roadHeightMinimumContribution}), (heights - road.cutoff) * road.gain), authored);
    weights = clamp(weights * heightWeight, vec4(0.0), vec4(1.0));
  }
  weights /= max(max(max(weights.x, weights.y), max(weights.z, weights.w)), ${roadWeightDenominatorMinimum});
  weights = pow(weights, road.powers) - ${roadWeightBaseline};
  let normalization = dot(weights, vec4(1.0)) - select(0.0, ${roadWeightBaseline}, authored);
  weights = clamp(weights / max(normalization, ${roadWeightDenominatorMinimum}), vec4(0.0), vec4(1.0));
${
  simplified
    ? ""
    : `
  // Differentiating a displaced UV picks coarse mips across height discontinuities.
  // Preserve each layer's original pixel footprint through the refinement.
  let dx = array(dpdx(uv0),dpdx(uv1),dpdx(uv2),dpdx(uv3));
  let dy = array(dpdy(uv0),dpdy(uv1),dpdy(uv2),dpdy(uv3));
  if (road.featureFlags.w != 0.0) {
    let sectorUv = (v.world.xy - road.parallaxOrigin.xy) / ${roadParallaxSectorMeters}.0;
    let control = ${control}.r;
    let fade = v.secondaryTangent.w * (1.0-control);
    let tangent = v.secondaryTangent.xyz * inverseSqrt(max(dot(v.secondaryTangent.xyz, v.secondaryTangent.xyz), 1e-10));
    let direction = tangent.xy / min(-1.0, tangent.z);
    let refine = dot(weights, road.parallaxRefine);
    let ray = direction * select(0.0, fade, refine*fade > 0.0);
    let shifted = primary + ray * dot(weights, road.parallaxStrengthOrGrazing * (baseHeights - 1.0 + road.parallaxCenter));
    let shiftedHeights = vec4(
      roadSurfaceChannels(${shiftedHeight(0)}, road.packedHeight.x).x,
      roadSurfaceChannels(${shiftedHeight(1)}, road.packedHeight.y).x,
      roadSurfaceChannels(${shiftedHeight(2)}, road.packedHeight.z).x,
      roadSurfaceChannels(${shiftedHeight(3)}, road.packedHeight.w).x);
    let refined = shifted - ray * ${roadParallaxRefineStep} * refine * (1.0 - dot(weights, shiftedHeights));
    uv0 = refined; uv1 = refined; uv2 = refined; uv3 = refined;
  }
`
}
  // The road draw uses the first terrain-only word for its diffuse sampler bias.
  let diffuseMipBias = road.terrainFlags.x;
  ${simplified ? "" : "let diffuseScale = exp2(diffuseMipBias);"}
  var c0 = roadLinear(${diffuse(0, "x")}.rgb, road.references.x);
  var c1 = roadLinear(${diffuse(1, "y")}.rgb, road.references.y);
  var c2 = roadLinear(${diffuse(2, "z")}.rgb, road.references.z);
  var c3 = roadLinear(${diffuse(3, "w")}.rgb, road.references.w);
${
  simplified
    ? "  let resolvedNormal = vec3(0.0);"
    : `
  if (road.flags.w != 0.0) {
    let tint = linearColor(v.tint.rgb);
    c0 *= tint; c1 *= tint; c2 *= tint; c3 *= tint;
  } else if (road.featureFlags.z != 0.0) {
    let tint = ${tint}.rgb;
    if (road.featureFlags.z >= 2.0) {
      let vertexTint = linearColor(v.tint.rgb);
      let sector = packedAlpha * road.tintAmount;
      let vertex = road.vertexTintAmount * select(vec4(1.0), 1.0 - packedAlpha, road.featureFlags.z == 3.0);
      c0 = tintRoadLayer(c0, tint, sector.x, vertexTint * road.vertexTintScale.x, vertex.x, v.tint.a);
      c1 = tintRoadLayer(c1, tint, sector.y, vertexTint * road.vertexTintScale.y, vertex.y, v.tint.a);
      c2 = tintRoadLayer(c2, tint, sector.z, vertexTint * road.vertexTintScale.z, vertex.z, v.tint.a);
      c3 = tintRoadLayer(c3, tint, sector.w, vertexTint * road.vertexTintScale.w, vertex.w, v.tint.a);
    } else {
      c0 = mix(c0, clamp(c0 * tint * road.tintScale.x, vec3(0.0), vec3(1.0)), road.tintAmount.x);
      c1 = mix(c1, clamp(c1 * tint * road.tintScale.y, vec3(0.0), vec3(1.0)), road.tintAmount.y);
      c2 = mix(c2, clamp(c2 * tint * road.tintScale.z, vec3(0.0), vec3(1.0)), road.tintAmount.z);
      c3 = mix(c3, clamp(c3 * tint * road.tintScale.w, vec3(0.0), vec3(1.0)), road.tintAmount.w);
    }
  }
  let inRange = 1.0 < v.position.w * ${roadDetailFarDepth}.0;
  var d0 = vec3(.5);
  var d1 = vec3(.5);
  var d2 = vec3(.5);
  var d3 = vec3(.5);
  let hasDetail = road.featureFlags.x != 0.0;
  if (hasDetail) {
    d0 = ${detail(0, "x")};
    d1 = ${detail(1, "y")};
    d2 = ${detail(2, "z")};
    d3 = ${detail(3, "w")};
    c0 *= roadDetailGain(d0.b, weights.x, road.detailStrength.x);
    c1 *= roadDetailGain(d1.b, weights.y, road.detailStrength.y);
    c2 *= roadDetailGain(d2.b, weights.z, road.detailStrength.z);
    c3 *= roadDetailGain(d3.b, weights.w, road.detailStrength.w);
  }
  var b0 = vec2(0.0);
  var b1 = vec2(0.0);
  var b2 = vec2(0.0);
  var b3 = vec2(0.0);
  let baseNormals = road.featureFlags.y != 0.0;
  if (baseNormals) {
    b0 = (${normal(0)}.rg*2.0-1.0)*road.baseNormalStrength.x;
    b1 = (${normal(1)}.rg*2.0-1.0)*road.baseNormalStrength.y;
    b2 = (${normal(2)}.rg*2.0-1.0)*road.baseNormalStrength.z;
    b3 = (${normal(3)}.rg*2.0-1.0)*road.baseNormalStrength.w;
  }
  let detailNormals = hasDetail && inRange && any(road.detailNormalStrength > vec4(0.0));
  var resolvedNormal = vec3(0.0);
  let baseNormal = surfaceNormalOf(v);
  if (baseNormals || detailNormals) {
    let distanceFade = select(0.0, clamp((${roadDetailFarDepth}.0 - 1.0/v.position.w) /
      (${roadDetailFarDepth}.0 - ${roadDetailNearDepth}.0), 0.0, 1.0), detailNormals);
    let fade = road.detailNormalStrength * distanceFade;
    let n0 = roadNormalDirection(d0.rg, weights.x, fade.x, b0);
    let n1 = roadNormalDirection(d1.rg, weights.y, fade.y, b1);
    let n2 = roadNormalDirection(d2.rg, weights.z, fade.z, b2);
    let n3 = roadNormalDirection(d3.rg, weights.w, fade.w, b3);
    let secondaryNormal = n0*weights.x*(1.0-road.uvLanes.x) + n1*weights.y*(1.0-road.uvLanes.y)
      + n2*weights.z*(1.0-road.uvLanes.z) + n3*weights.w*(1.0-road.uvLanes.w);
    let primaryNormal = n0*weights.x + n1*weights.y + n2*weights.z + n3*weights.w - secondaryNormal;
    let combined = roadNormalInWorld(primaryNormal, v.roadTangent, baseNormal)
      + roadNormalInWorld(secondaryNormal, v.secondaryTangent, baseNormal);
    if (dot(combined, combined) > 1e-8) { resolvedNormal = safeNormalize(combined); }
  }
`
}
  var color = c0*weights.x + c1*weights.y + c2*weights.z + c3*weights.w;
  let sector = ${sector};
  if (projectedVertex(v)) {
    let means = vec4(${mean(0, "x")}, ${mean(1, "y")},
      ${mean(2, "z")}, ${mean(3, "w")});
    let detail = clamp(dot(color, vec3(.2126,.7152,.0722)) / max(.01, dot(weights, means)), .45, 1.8);
    let coverage = select(1.0, v.roadWeights.a, road.flags.y == 2.0);
    color = clamp(linearColor(sector.rgb) * mix(1.0, detail, coverage), vec3(0.0), vec3(1.0));
  }
  let result = shadeSurface(v, vec4(srgbColor(color), 1.0), true, true, resolvedNormal, false);
  return ${table || batch ? "result" : "sceneFragment(result)"};
}
`;
}

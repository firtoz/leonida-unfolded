import { rendererReview } from "../inspection/street-renderer-review";
import {
  frameShader,
  colorShader,
  visibilityShader,
  layeredPlacement,
} from "./street-webgpu-shared-shader";
import { environmentBrdfShader } from "./street-webgpu-environment-brdf";
import { materialDaylightShader } from "./street-webgpu-daylight";
import { foliageLightingShader } from "./street-webgpu-foliage-lighting";
import { terrainAuxiliaryBlend } from "../materials/street-material-constants";
import { groundContactOutput, groundContactSurface } from "./street-webgpu-ground-contact-shader";
import { terrainWaterLightShader } from "./street-webgpu-terrain-water";
import { branchWindShader } from "./street-webgpu-branch-wind";
import { streetWebgpuInstancePaletteShader } from "./street-webgpu-instance-palette";
import { streetDirectionalAmbientShader } from "./street-webgpu-directional-ambient";
import { streetFoliageCoverageShader } from "./street-webgpu-foliage-coverage";
import { streetWebgpuFoliageDirectShader } from "./street-webgpu-foliage-rays";
import { streetWebgpuFoliageRays as foliageRayConstants } from "./street-webgpu-foliage-ray-constants";
import { plantLevelSettings as plantLevels } from "../foliage/street-plant-level-constants";
import { streetWebgpuInteriorShader } from "./street-webgpu-interior";
import { streetWebgpuRoomShader } from "./street-webgpu-room-material";
import {
  streetWebgpuInstanceTransformShader,
  streetWebgpuShadowBindGroup,
  streetWebgpuSoftContactShadowShader,
} from "./street-webgpu-shadows";
import { streetWebgpuSurfaceLayersShader } from "./street-webgpu-surface-layers";
import { streetWebgpuTerrainShader, terrainSurfaceNormalShader } from "./street-webgpu-terrain";
import { streetWebgpuRoadShader } from "./street-webgpu-road";
import {
  roadParallaxFadeStartMeters,
  roadParallaxFadeSpanMeters,
} from "../materials/street-road-material";
import { CELL } from "../../map/recover";
import { overviewTerrainTileSize } from "../world/street-grid";
import {
  unresolvedVehiclePaintMaterial,
  exteriorGlassMaterial,
  unresolvedVehiclePaintSrgb,
  vehiclePropPaintNormal,
  streetDiffuseCutoutAlpha,
  streetFrontDecalNormalOffsetMeters,
  terrainParallaxControls as pxm,
  streetLeafBacklight,
  streetNavigationStyle,
  spxUv3StaticLayout as spxLayout,
  streetStaticLayerMode,
  streetSkylineMaterial,
  streetOverviewAlbedoColorMarker,
  streetOverviewLandMaterial,
  streetOverviewSeabedMaterial,
  streetVegetationDither,
} from "../materials/street-material-constants";
import { streetHorizon } from "../streaming/street-priority";
import { nativeWoodyInstanceLayout } from "../world/street-instance-layout";
import {
  standardPaletteMaterial,
  batchDetail,
  batchMasks,
} from "../terrain/street-terrain-material";
import {
  nativePackedTintInstanceTag,
  nativeRegionTintInstanceTag,
  nativeBatchTintInstanceTag,
  nativeRegionTintMaterial,
  nativePackedTintMaterial,
  nativeBatchTintMaterial,
  nativeLayeredBatchMaterial,
  nativePaletteMaterial,
} from "../foliage/street-vegetation";
import {
  streetWebgpuBindless,
  streetGroundSunReflection,
  streetWindowReflection,
  streetEnvironmentBrdf,
  streetGroundContact as relief,
  streetWetGround,
  streetSpecularAa,
  streetOutdoorContrast as outdoor,
  streetWebgpuFrameQuality,
  streetWebgpuOpacitySnormDecode,
  streetWebgpuSurfaceCutout,
  streetWebgpuGrassCoveragePhasePixels,
  streetWebgpuGrassAlpha,
  streetWebgpuVegetationColorAnisotropy,
  streetWebgpuPropNormalMode,
  streetWebgpuPlantSurface,
  streetWebgpuVertexFlags,
  streetWebgpuTerrainProjectionMode as terrainProjection,
  streetWebgpuTerrainCellBatch as terrainBatchLayout,
  streetWebgpuUnifiedTerrain as unifiedTerrain,
  streetWebgpuPackedTintAttributes as packedTintAttributes,
  streetWebgpuFoliageEdgeAlpha,
  streetWebgpuFoliageEdgePass,
} from "./street-webgpu-constants";

// The table and unified paths share the same scene shader revision.
export { streetWebgpuTerrainTableShader } from "./street-webgpu-terrain";
export {
  overviewBatchShader,
  orderedMeshShader,
  unifiedBatchShader,
} from "./street-webgpu-batch-shader";
export { streetWebgpuRoadBatchShader } from "./street-webgpu-road";

export const shader = (
  receiveShadows: boolean,
  bindless = false,
  foliageCoverage = false,
  localShadows = false,
  directionalAmbient = false,
  overheadOcclusion = false,
  contactShadowDetail = false,
  directFoliageRays = false,
  terrainLipShadows = false,
  terrainSurfaceNormals = false,
  terrainParallaxDetail = false,
) => `
${bindless ? `enable ${streetWebgpuBindless.wgslExtension};` : ""}
${foliageCoverage ? streetFoliageCoverageShader : ""}
${frameShader}
${directFoliageRays ? streetWebgpuFoliageDirectShader : ""}
${streetWebgpuInteriorShader}
@group(${bindless ? streetWebgpuShadowBindGroup : 1}) @binding(0) var diffuse: texture_2d<f32>;
@group(${bindless ? streetWebgpuShadowBindGroup : 1}) @binding(1) var baseSampler: sampler;
struct SurfaceMaterial {
  flags: vec4<u32>,
  alternate: vec4<f32>, // Foliage cutout controls or single-layer batch height scale and bias.
  normal: vec4<f32>, // x: normal strength; z: authored cutoff; w: decal opacity reduction
  vegetation: vec4<f32>,
}
${
  bindless
    ? "const surfaceMaterial = SurfaceMaterial(vec4<u32>(1u,0u,0u,0u),vec4f(0.0),vec4f(0.0),vec4f(0.0));"
    : "@group(1) @binding(2) var<uniform> surfaceMaterial: SurfaceMaterial;"
}
@group(${bindless ? streetWebgpuShadowBindGroup : 1}) @binding(3) var detailNormal: texture_2d_array<f32>;
@group(${bindless ? streetWebgpuShadowBindGroup : 1}) @binding(4) var detailNormalSampler: sampler;
@group(${bindless ? streetWebgpuShadowBindGroup : 1}) @binding(${streetWebgpuPlantSurface.specBinding}) var plantSpec: texture_2d_array<f32>;
override alphaCutout: bool = false;
override foliageEdgePass: u32 = 0u;
override inspectionPremultiply: bool = false;
fn inspectionOutput(color: vec4f) -> vec4f {
  if (inspectionPremultiply) { return vec4f(color.rgb * color.a, color.a); }
  return color;
}
// Approximate the sampler's mip-zero boundary in texel space. Oblique
// cards can stay resolved along their short axis under anisotropic sampling.
// Evaluate before discard so the core, color and history see the same quad.
fn grassCoverageAlpha(sampled: vec4f, uv: vec2f, map: texture_2d<f32>, visibility: f32) -> vec4f {
  if (!alphaCutout || surfaceMaterial.normal.z != ${streetWebgpuSurfaceCutout.grassCoverage}.0) {
    return sampled;
  }
  let size = vec2f(textureDimensions(map));
  let dx = dpdx(uv) * size;
  let dy = dpdy(uv) * size;
  let major2 = max(dot(dx,dx),dot(dy,dy));
  let area = dx.x * dy.y - dx.y * dy.x;
  let minified = major2 > ${streetWebgpuVegetationColorAnisotropy ** 2}.0 || area * area > major2;
  let amount = saturate(sampled.a * surfaceMaterial.alternate.x);
  let cut = ${streetWebgpuGrassAlpha.minifiedCutoff};
  // Resolve a narrow band around the cut as fractional coverage when the
  // renderer has a separate edge pass. Single-pass cutouts stay binary.
  let distant = select(smoothstep(0.,2.*cut,amount),step(cut,amount),
    foliageEdgePass == ${streetWebgpuFoliageEdgePass.cutout}u);
  // Fold placement visibility into the same fractional edge for color and
  // temporal depth. A stationary screen-door pattern would survive TAA.
  let edge = foliageEdgePass != ${streetWebgpuFoliageEdgePass.cutout}u;
  let resolved = saturate(amount * ${streetWebgpuGrassAlpha.resolvedGain}.0);
  return vec4f(sampled.rgb, select(resolved, distant, minified) * select(1., visibility, edge));
}

fn scaledFoliageAlpha(alpha: f32) -> f32 {
  // Packed blades already applied their own gain before the mip test.
  return select(alpha, saturate(alpha * surfaceMaterial.alternate.x),
    surfaceMaterial.normal.z == ${streetWebgpuSurfaceCutout.treeCoverage}.0);
}
fn scaledFoliageCoverage() -> bool {
  let mode = surfaceMaterial.normal.z;
  return mode == ${streetWebgpuSurfaceCutout.treeCoverage}.0 ||
    mode == ${streetWebgpuSurfaceCutout.grassCoverage}.0;
}
fn foliageCoverage(alpha: f32, position: vec4f) -> f32 {
  if (scaledFoliageCoverage()) {
    return scaledFoliageAlpha(alpha);
  }
  // The vertical projection row includes camera rotation. Its length gives the
  // focal scale even with roll. Fragment position.w is reciprocal clip depth.
  let focal = length(vec3(frame.camera[0].y,frame.camera[1].y,frame.camera[2].y));
  let footprint = 2.0 / (frame.viewport.y * focal * position.w);
  let minified = smoothstep(${streetWebgpuFoliageEdgeAlpha.resolvedMetersPerPixel},
    ${streetWebgpuFoliageEdgeAlpha.clumpMetersPerPixel},footprint);
  // Retain filtered coverage at thin blade tips and roots. Reach full
  // opacity at the same boundary where the depth-writing pass takes over.
  let resolved = alpha / ${streetWebgpuFoliageEdgeAlpha.end};
  // Approximate two overlapping blade edges, rising to six at distance. Their
  // uncovered fractions multiply, reaching zero at the opaque core.
  let uncovered = 1.0 - resolved;
  let pair = uncovered * uncovered;
  let coverage = mix(1.0-pair,1.0-pair*pair*pair,minified);
  return coverage;
}
fn foliageEdgeColor(color: vec4f, alpha: f32, position: vec4f) -> vec4f {
  if (foliageEdgePass != ${streetWebgpuFoliageEdgePass.edge}u) { return color; }
  return inspectionOutput(vec4f(color.rgb,foliageCoverage(alpha,position)));
}
fn rejectsDiffuse(alpha: f32, v: Vertex) -> bool {
  if (!alphaCutout) { return false; }
  let parameters = surfaceMaterial.alternate.xyz;
  let treeCoverage = surfaceMaterial.normal.z == ${streetWebgpuSurfaceCutout.treeCoverage}.0;
  if (foliageEdgePass != ${streetWebgpuFoliageEdgePass.cutout}u) {
    let amount = scaledFoliageAlpha(alpha);
    let opaque = select(${streetWebgpuFoliageEdgeAlpha.end}, 1.0, scaledFoliageCoverage());
    if (foliageEdgePass == ${streetWebgpuFoliageEdgePass.core}u) { return amount < opaque; }
    if (foliageEdgePass == ${streetWebgpuFoliageEdgePass.historyDepth}u) {
      return amount >= opaque || foliageCoverage(alpha,v.position) < ${streetWebgpuFoliageEdgeAlpha.historyCoverage};
    }
    return amount <= 0.0 || amount >= opaque;
  }
  if (surfaceMaterial.normal.z == 0.0) { return alpha < ${streetDiffuseCutoutAlpha}; }
  if (treeCoverage || surfaceMaterial.normal.z == ${streetWebgpuSurfaceCutout.grassCoverage}.0) {
    let pixel = v.position.xy + vec2f(${streetWebgpuGrassCoveragePhasePixels});
    let threshold = fract(${streetVegetationDither.scale} * fract(dot(pixel,
      vec2f(${streetVegetationDither.x}, ${streetVegetationDither.y}))));
    let coverage = scaledFoliageAlpha(alpha);
    return alpha <= 0.0 || (treeCoverage && coverage <= 0.0) || threshold > coverage;
  }
  var cutoff = parameters.x;
  if (parameters.y > 0.0) {
    let geometric = safeNormalize(cross(dpdx(v.world), -dpdy(v.world)));
    let interpolated = safeNormalize(v.normal);
    let alignment = clamp(abs(dot(geometric, interpolated)), 0.0, 1.0);
    cutoff = min(parameters.z, parameters.x + 1.0 - pow(alignment, parameters.y));
  }
  // An authored zero cutoff still leaves fully transparent texels invisible.
  return alpha <= 0.0 || alpha < cutoff;
}
override groundSurface: bool = false;
override alphaBlend: bool = false;
${groundContactOutput()}
${rendererReview.groundContacts ? groundContactSurface : ""}
override fullDecalTint: bool = false;
override frontOnlyDecal: bool = false;
override layeredVertexTint: bool = false;
override packedVegetationTint: bool = false;

struct Vertex {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) world: vec3<f32>,
  @location(2) normal: vec3<f32>,
  @location(3) tint: vec4<f32>,
  @location(4) @interpolate(flat) material: f32,
  @location(5) @interpolate(flat) flags: u32,
  @location(6) bitangentAndOpacity: vec4<f32>,
  // Sharing the two additional UV pairs leaves room for a second
  // signed, interpolated bitangent without another inter-stage location.
  @location(7) layerUvs: vec4f, // secondary xy, third zw
  @location(8) secondaryBitangent: vec3f,
  @location(9) roadWeights: vec4<f32>,
  // PXM uses local textures at every distance, leaving this interpolator
  // free for the tangent-space view and step control.
  @location(10) atlasUvOrParallax: vec4f,
  @location(11) roadTangent: vec4<f32>,
  @location(12) secondaryTangent: vec4<f32>,
  // Share one interpolator so front-facing fragments stay within 16 inputs.
  // PXM uses zw for COLOR2.R (relief) and COLOR2.A (water retention).
  @location(13) decalBlendAndPlantLight: vec4f,
  @location(14) @interpolate(flat) vegetationCoverage: f32,
}
${colorShader}
fn fallbackColor(v: Vertex, n: vec3<f32>, distance: f32) -> vec3<f32> {
  switch i32(v.material) {
    case 65: { return vec3(.47, .56, .35); }
    case 66, ${standardPaletteMaterial}: { return vec3(.72, .60, .47); }
    case 68: { return vec3(.34, .35, .36); }
    case ${unresolvedVehiclePaintMaterial}: { return vec3(${unresolvedVehiclePaintSrgb}); }
    case ${streetSkylineMaterial.distant}, ${streetSkylineMaterial.aggregate}: { return vec3(.49, .53, .55); }
    case 73: { return vec3(.46, .45, .42); }
    case ${streetOverviewLandMaterial}: {
      if (v.tint.a == ${streetOverviewAlbedoColorMarker}.0) { return srgbColor(v.tint.rgb); }
      return mix(vec3(.53, .49, .39), vec3(.43, .49, .34), abs(n.z));
    }
    case ${streetOverviewSeabedMaterial}: {
      let weight = 1.0 - smoothstep(8.0, 65.0, distance);
      return vec3(.53, .51, .39) + (grain(floor(v.world * 5.0)) - .5) * .12 * weight;
    }
    case ${exteriorGlassMaterial}: { return vec3(.17, .22, .24); }
    case 78: { return vec3(.48, .46, .43); }
    case ${nativePaletteMaterial}, ${nativeRegionTintMaterial}: { return srgbColor(v.tint.rgb); }
    case 2, 3, 6, 10: { return vec3(.40, .42, .43); }
    case 7, 9: { return vec3(.68, .49, .31); }
    default: {}
  }
  if (v.material >= 40.0) {
    return mix(vec3(.29, .35, .21), vec3(.58, .47, .35), clamp((v.world.z + 4.0) * .10, 0.0, 1.0));
  }
  if (v.material >= 32.0) { return vec3(.72, .62, .55); }
  if (v.material >= 16.0) { return vec3(.53, .56, .57); }
  return vec3(.62, .55, .45);
}
fn projectedVertex(v: Vertex) -> bool {
  return (v.flags & ${streetWebgpuVertexFlags.projected}u) != 0u;
}
// Set on skyline stand-in pipelines so nearby detail wins at any distance.
override skylineDepthOffset: f32 = 0.0;
fn buildVertex(point: vec4<f32>, uv: vec2<f32>,
  normal: vec4<f32>, tint: vec4<f32>, atlasIndex: u32) -> Vertex {
  var color = tint;
  if (point.w != ${streetOverviewLandMaterial}.0 && (fullDecalTint || surfaceMaterial.flags.z != 0u || point.w == ${standardPaletteMaterial}.0 || point.w == ${nativePaletteMaterial}.0)) {
    color = vec4(linearColor(tint.rgb), tint.a);
  }
  var materialUv = uv;
  if (atlasIndex != 0u) {
    let atlasUv = (point.xy - atlasOrigins[atlasIndex - 1u]) / ${CELL}.0;
    materialUv = vec2(atlasUv.x, 1.0 - atlasUv.y);
  }
  let decalOffset = select(vec3(0.0),safeNormalize(normal.xyz) * ${streetFrontDecalNormalOffsetMeters},frontOnlyDecal);
  let navigationOffset = select(0.0,${streetNavigationStyle.offsetMeters},point.w == ${streetNavigationStyle.materialId}.0);
  let clipPoint = point.xyz + decalOffset + vec3(0.0,0.0,navigationOffset);
  var clip = frame.camera * vec4(clipPoint, 1.0);
  clip.z -= skylineDepthOffset * clip.w;
  return Vertex(clip, materialUv, point.xyz, normal.xyz, color, point.w, u32(atlasIndex != 0u) * ${streetWebgpuVertexFlags.projected}u, vec4(vec3(0.0),normal.w * ${streetWebgpuOpacitySnormDecode}), vec4f(0.), vec3f(0.), vec4(0.0), vec4f(materialUv,0.0,0.0), vec4(0.0), vec4(0.0), vec4f(0.0, 1.0, 0.0, 0.0), 1.0);
}
@vertex fn vertexMain(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @builtin(instance_index) atlasIndex: u32) -> Vertex {
${
  bindless
    ? `  var v = buildVertex(point, uv, normal, tint, 0u);
  v.flags = atlasIndex;
  return v;`
    : "  return buildVertex(point, uv, normal, tint, atlasIndex);"
}
}
${streetWebgpuInstanceTransformShader}
fn vegetationCoverage(position: vec3<f32>, onset: f32) -> f32 {
  let range = surfaceMaterial.vegetation.xyz;
  if (range.y <= 0.0) { return 1.0; }
  let distance = length(position - frame.eye.xyz);
  if (range.x >= range.y) { return select(0.0, 1.0, distance <= range.y); }
  if (range.z == ${plantLevels.packedFadeMode}.0) {
    let edge = max(0., range.y - (range.y - range.x) * onset);
    let fade = saturate(1. - (distance - edge) / ${plantLevels.fadeWidthMeters}.0);
    let levels = ${plantLevels.fadeByteMaximum}.0;
    let stored = floor(fade * levels) / levels;
    return select(0., stored * stored, fade * fade > ${plantLevels.minimumVisibility});
  }
  if (range.z > 0.0) { return clamp((range.y - distance) / (range.y - range.x), 0.0, 1.0); }
  return 1.0 - smoothstep(range.x, range.y, distance);
}
fn buildRigidVertex(point: vec4<f32>, uv: vec2<f32>, normal: vec4<f32>, tint: vec4<f32>,
  position: vec3<f32>, rotation: vec4<f32>, scale: vec2<f32>) -> Vertex {
  let world = rotateRigid(point.xyz*scale.xxy,rotation)+position;
  let transformed = safeNormalize(rotateRigid(normal.xyz/scale.xxy,rotation));
  var result = buildVertex(vec4(world,point.w),uv,vec4(transformed,normal.w),tint,0u);
  result.vegetationCoverage = vegetationCoverage(position, 0.);
  return result;
}
@vertex fn vertexRigid(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(4) position: vec3<f32>, @location(5) rotation: vec4<f32>, @location(6) scale: vec2<f32>) -> Vertex {
  return buildRigidVertex(point,uv,normal,tint,position,rotation,scale);
}
@vertex fn vertexPropNormal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(8) tangent: vec4<f32>) -> Vertex {
  var result = buildVertex(point,uv,vec4(safeNormalize(normal.xyz),normal.w),tint,0u);
  result.roadTangent = tangent;
  return result;
}
@vertex fn vertexRigidNormal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(4) position: vec3<f32>, @location(5) rotation: vec4<f32>, @location(6) scale: vec2<f32>,
  @location(8) tangent: vec4<f32>) -> Vertex {
  var result = buildRigidVertex(point,uv,normal,tint,position,rotation,scale);
  result.roadTangent = vec4(rotateRigid(tangent.xyz*scale.xxy,rotation),tangent.w);
  return result;
}
${branchWindShader}
fn buildAffineVertex(point: vec4<f32>, uv: vec2<f32>, normal: vec4<f32>, tint: vec4<f32>,
  position: vec3<f32>, row0: vec3<f32>, row1: vec3<f32>, row2: vec3<f32>, tangent: vec4<f32>,
  onset: f32) -> Vertex {
  let transform = transpose(mat3x3(row0, row1, row2));
  let cx = cross(row1, row2);
  let cy = cross(row2, row0);
  let cz = cross(row0, row1);
  let determinant = dot(row0, cx);
  var local = point;
  let facing = facingGrass(point.w) && tangent.w != 0.;
  var cardNormal: vec3f;
  var cardTangent: vec4f;
  if (facing) {
    let camera = transpose(frame.camera);
    let right = safeNormalize(camera[0].xyz);
    let up = safeNormalize(camera[1].xyz);
    // cross(screenRight, screenUp) points back at the eye.
    cardNormal = safeNormalize(camera[3].xyz);
    cardTangent = grassTangent(tangent.w, right, up);
    local = faceGrass(point, transform, normal.xyz, tangent, right, up, cardNormal);
  }
  let offset = plantOffset(local,transform,tint,normal,vec2f(frame.sunDirection.w,frame.sunlight.w),position,tangent);
  let world = offset + position;
  let transformed = safeNormalize(transpose(mat3x3(cx, cy, cz)) * normal.xyz * sign(determinant));
  var result = buildVertex(vec4(world, plantMaterial(point.w)), uv, vec4(transformed, normal.w), tint, 0u);
  result.roadTangent = vec4(safeNormalize(transform * tangent.xyz), tangent.w * select(1.0, -1.0, determinant < 0.0));
  if (surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authoredGrass}u) {
    // The material basis uses rotation only. Blade height can vary
    // independently of the footprint and the wind bends positions only.
    let axes = mat3x3f(safeNormalize(transform[0]),safeNormalize(transform[1]),safeNormalize(transform[2]));
    result.normal = safeNormalize(axes * normal.xyz);
    result.roadTangent = vec4(safeNormalize(axes * tangent.xyz),tangent.w);
    result.secondaryTangent = vec4(axes[2],0.);
  } else if (surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authoredTree}u) {
    // Wind cards carry three independent interpolants. A crossed pair
    // reconstructed after interpolation can invert a curved petal's rim.
    let b = -result.roadTangent.w * cross(result.roadTangent.xyz, transformed);
    result.bitangentAndOpacity = vec4(b, result.bitangentAndOpacity.w);
  }
  if (facing) {
    result.normal = cardNormal;
    result.roadTangent = cardTangent;
  }
  result.flags |= u32(determinant < 0.0)*${streetWebgpuVertexFlags.mirrored}u;
  // Approximate self-shading within a plant independently of the normals
  // on its leaf cards. Use local height so the gradient scales with the plant.
  if (surfaceMaterial.vegetation.w != 0.0) {
    let top = smoothstep(0.0, ${outdoor.lowPlantHeightMeters}, point.z);
    result.decalBlendAndPlantLight.y = mix(${outdoor.lowPlantBase}, ${outdoor.lowPlantTop}, top);
    if (surfaceMaterial.normal.z == ${streetWebgpuSurfaceCutout.treeCoverage}.0) {
      let facing = saturate(.5 + .5 * dot(safeNormalize(offset), frame.sunDirection.xyz));
      result.decalBlendAndPlantLight.y = ${outdoor.treeBase} + ${outdoor.treeSunFacingGain} * facing * top;
    }
  }
  result.vegetationCoverage = vegetationCoverage(position, onset);
  return result;
}
@vertex fn vertexAffine(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(4) position: vec3<f32>,
  @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>,
  @location(${packedTintAttributes.instanceColor}) controls: vec4f) -> Vertex {
  return buildAffineVertex(point, uv, normal, tint, position, row0, row1, row2, vec4(0.0), controls.w);
}
@vertex fn vertexAffineNormal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(4) position: vec3<f32>,
  @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>,
  @location(8) tangent: vec4<f32>, @location(${packedTintAttributes.instanceColor}) controls: vec4f) -> Vertex {
  return buildAffineVertex(point, uv, normal, tint, position, row0, row1, row2, tangent, controls.w);
}
fn applyPackedTint(vertex: Vertex, instanceColor: vec4<f32>, weights: vec2<f32>) -> Vertex {
  var result = vertex;
  let controls = u32(instanceColor.w);
  let layeredWord = controls >= ${nativeWoodyInstanceLayout.batchStrengthFlag}u;
  let layeredStrength = f32(controls & ${nativeWoodyInstanceLayout.batchStrengthMask}u)
    / ${nativeWoodyInstanceLayout.batchStrengthMask}.0;
  if (vertex.material == ${nativeLayeredBatchMaterial}.0) {
    // The default for each layer is encoded by 255. Interpolating 1.0
    // can round just below it and toggle that default across a triangle.
    // Keep both bytes flat. The low bits still carry the vertex flags.
    result.flags |= controls & ${nativeWoodyInstanceLayout.layerControlMask}u;
    result.material = ${nativeBatchTintMaterial}.0;
    result.tint = vec4f(instanceColor.rgb, layeredStrength);
    result.layerUvs = vec4f(weights, vertex.tint.r, 0.);
  } else if (vertex.material == ${nativeBatchTintMaterial}.0) {
    let packed = surfaceMaterial.vegetation.z == ${plantLevels.packedFadeMode}.0 || instanceColor.w == ${nativePackedTintInstanceTag}.0;
    let affine = select(saturate(instanceColor.w - ${nativeBatchTintInstanceTag}.0), layeredStrength, layeredWord);
    let strength = select(affine, 1., packed);
    result.tint = vec4f(instanceColor.rgb * weights.x, weights.y * strength);
  } else if (vertex.material == ${nativePackedTintMaterial}.0) {
    result.tint = vec4(1.0, 1.0, 1.0, 0.0);
    if (surfaceMaterial.vegetation.z == ${plantLevels.packedFadeMode}.0 || instanceColor.w == ${nativePackedTintInstanceTag}.0) {
      result.tint = vec4(mix(vec3(1.0), instanceColor.rgb * instanceColor.rgb, weights.x), weights.y);
    }
  } else if (vertex.material == ${nativeRegionTintMaterial}.0 &&
      (instanceColor.w == ${nativeRegionTintInstanceTag}.0 || layeredWord)) {
    result.tint = vec4(instanceColor.rgb, 1.0);
  }
  return result;
}
@vertex fn vertexPackedTint(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(4) position: vec3<f32>,
  @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>,
  @location(${packedTintAttributes.instanceColor}) instanceColor: vec4<f32>, @location(${packedTintAttributes.vertexTint}) weights: vec2<f32>) -> Vertex {
  return applyPackedTint(buildAffineVertex(point, uv, normal, tint, position, row0, row1, row2, vec4(0.0), instanceColor.w), instanceColor, weights);
}
@vertex fn vertexPackedTintNormal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(4) position: vec3<f32>,
  @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>, @location(8) tangent: vec4<f32>,
  @location(${packedTintAttributes.instanceColor}) instanceColor: vec4<f32>, @location(${packedTintAttributes.vertexTint}) weights: vec2<f32>) -> Vertex {
  return applyPackedTint(buildAffineVertex(point, uv, normal, tint, position, row0, row1, row2, tangent, instanceColor.w), instanceColor, weights);
}
fn layeredPlacementVertex(vertex: Vertex, tint: vec4<f32>, secondaryUv: vec2<f32>, blend: f32) -> Vertex {
  var result = vertex;
  if (result.material != ${standardPaletteMaterial}.0 && result.material != ${nativePaletteMaterial}.0) {
    result.tint = vec4(linearColor(tint.rgb),tint.a);
  }
  result.decalBlendAndPlantLight.x = blend;
  result.layerUvs = vec4f(secondaryUv, 0., 0.);
  return result;
}
@vertex fn vertexCompactDecal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(${layeredPlacement.secondaryUv}) secondaryUv: vec2<f32>, @location(${layeredPlacement.blend}) blend: vec4<f32>) -> Vertex {
  return layeredPlacementVertex(buildVertex(point,uv,normal,tint,0u),tint,secondaryUv,blend.x);
}
@vertex fn vertexRigidLayeredDecal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(${layeredPlacement.secondaryUv}) secondaryUv: vec2<f32>, @location(${layeredPlacement.blend}) blend: vec4<f32>,
  @location(${layeredPlacement.position}) position: vec3<f32>, @location(${layeredPlacement.rotationOrRow0}) rotation: vec4<f32>,
  @location(${layeredPlacement.scaleOrRow1}) scale: vec2<f32>) -> Vertex {
  return layeredPlacementVertex(buildRigidVertex(point,uv,normal,tint,position,rotation,scale),tint,secondaryUv,blend.x);
}
@vertex fn vertexAffineLayeredDecal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(${layeredPlacement.secondaryUv}) secondaryUv: vec2<f32>, @location(${layeredPlacement.blend}) blend: vec4<f32>,
  @location(${layeredPlacement.position}) position: vec3<f32>, @location(${layeredPlacement.rotationOrRow0}) row0: vec3<f32>,
  @location(${layeredPlacement.scaleOrRow1}) row1: vec3<f32>, @location(${layeredPlacement.row2}) row2: vec3<f32>) -> Vertex {
  let vertex = buildAffineVertex(point,uv,normal,tint,position,row0,row1,row2,vec4(0.0),0.);
  return layeredPlacementVertex(vertex,tint,secondaryUv,blend.x);
}
@vertex fn vertexRoad(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(4) secondaryUv: vec2<f32>, @location(5) thirdUv: vec2<f32>, @location(6) weights: vec4<f32>,
  @location(7) tangent: vec4<f32>, @location(8) secondTangent: vec4<f32>, @location(9) blend: vec4<f32>,
  @builtin(instance_index) atlasIndex: u32) -> Vertex {
  return buildRoadVertex(point,uv,normal,tint,secondaryUv,thirdUv,weights,tangent,secondTangent,blend,atlasIndex,road);
}
fn buildRoadVertex(point: vec4f, uv: vec2f, normal: vec4f, tint: vec4f, secondaryUv: vec2f,
  thirdUv: vec2f, weights: vec4f, tangent: vec4f, secondTangent: vec4f, blend: vec4f,
  atlasIndex: u32, road: RoadMaterial) -> Vertex {
  var result = buildVertex(point, uv, normal, tint, atlasIndex);
  if (layeredVertexTint && road.staticFlags.w == ${streetStaticLayerMode.authoredProp}.0) {
    result.tint = vec4(linearColor(weights.rgb), weights.a);
  } else if (layeredVertexTint && point.w != ${standardPaletteMaterial}.0 && point.w != ${nativePaletteMaterial}.0) {
    result.tint = vec4(linearColor(tint.rgb),tint.a);
  }
  result.decalBlendAndPlantLight.x = blend.x;
  result.uv = uv;
  result.layerUvs = vec4f(secondaryUv, thirdUv);
  result.roadWeights = weights;
  result.roadTangent = tangent;
  result.secondaryTangent = secondTangent;
  let projectedSpx = road.terrainFlags.z == ${terrainProjection.spxProjected}.0;
  let localSpx = road.terrainFlags.z == ${terrainProjection.spxLocal}.0;
  if (road.terrainFlags.z == ${terrainProjection.spxStatic}.0 || projectedSpx || (localSpx && road.terrainVertexFlags.w == 0.)) {
    let n = safeNormalize(normal.xyz);
    let primary = cross(tangent.xyz,n)*(-tangent.w);
    result.secondaryBitangent = cross(secondTangent.xyz,n)*secondTangent.w;
    result.bitangentAndOpacity = vec4(primary,1.);
    result.secondaryTangent.w = blend.z;
    let radial = length(point.xyz-frame.eye.xyz);
    let fade = clamp((${spxLayout.displacementEndMeters}.0-radial)/${spxLayout.displacementEndMeters - spxLayout.displacementStartMeters}.0,0.0,1.0);
    result.decalBlendAndPlantLight.x = select(blend.x * fade, blend.x, projectedSpx || localSpx);
  }
  if (road.terrainVertexFlags.w != 0.0) {
    let n = safeNormalize(normal.xyz);
    let t = tangent.xyz;
    // Both parallax paths export the primary bitangent per vertex. The
    // packed tangent stream stores +1 when the negative sign bit is set.
    let b = cross(t,n)*(-tangent.w);
    let d = point.xyz-frame.eye.xyz;
    let distanceRamp = clamp((length(d)-${pxm.fadeStartMeters}.0)/${pxm.fadeSpanMeters}.0,0.0,1.0);
    let fade = (1.0-result.bitangentAndOpacity.w)*(1.0-distanceRamp);
    result.decalBlendAndPlantLight.z = result.bitangentAndOpacity.w;
    result.decalBlendAndPlantLight.w = blend.y;
    result.bitangentAndOpacity = vec4(b,fade);
    result.atlasUvOrParallax = vec4(dot(t,d),dot(b,d),dot(n,d),
      ${pxm.baseStepControl}+${pxm.distanceStepControl}*distanceRamp);
    result.secondaryTangent.w = blend.z;
    if (any(road.uvLanes != vec4f(0.0)) || road.staticDetail1.x != 0.) {
      // The primary sign is already in b. Use its old lane and the unused
      // foliage multiplier for the alternate frame's view XY.
      let otherB = cross(secondTangent.xyz,n)*secondTangent.w;
      result.secondaryBitangent = otherB;
      result.roadTangent.w = dot(secondTangent.xyz,d);
      result.decalBlendAndPlantLight.y = dot(otherB,d);
    }
  } else if (road.featureFlags.w != 0.0) {
    let n = safeNormalize(normal.xyz);
    let tangent = secondTangent.xyz;
    let bitangent = cross(tangent, n)*secondTangent.w;
    let d = point.xyz - frame.eye.xyz;
    let fade = (1.0-result.bitangentAndOpacity.w)*clamp(1.0-(length(d)-${roadParallaxFadeStartMeters}.0)/${roadParallaxFadeSpanMeters}.0, 0.0, 1.0);
    result.secondaryTangent = vec4(dot(tangent,d), dot(bitangent,d), dot(n,d), fade);
  }
  return result;
}
fn surfaceNormalOf(v: Vertex) -> vec3<f32> {
  let face = cross(dpdx(v.world), -dpdy(v.world));
  return safeNormalize(select(face, v.normal, dot(v.normal, v.normal) > .001));
}
${visibilityShader(receiveShadows, bindless ? streetWebgpuBindless.shadowBindGroup : undefined, localShadows, overheadOcclusion, terrainLipShadows)}
${contactShadowDetail ? streetWebgpuSoftContactShadowShader : ""}
${directionalAmbient ? streetDirectionalAmbientShader() : ""}
fn filteredRoughness(n: vec3f, roughness: f32) -> f32 {
  let dx=dpdx(n);
  let dy=dpdy(n);
  let variance=min(${streetSpecularAa.maxVariance},(dot(dx,dx)+dot(dy,dy))*${streetSpecularAa.varianceScale});
  return saturate(roughness+sqrt(variance));
}

${terrainWaterLightShader}
struct GroundResponse {
  roughness: f32,
  water: SurfaceWater,
  transmission: f32,
  resolved: bool,
  height: f32,
  hasRelief: bool,
}
const dryGround = GroundResponse(${streetGroundSunReflection.perceptualRoughness},drySurface,0.,false,0.,false);

${environmentBrdfShader}
${foliageLightingShader}
${materialDaylightShader}

// GGX with height-correlated Smith visibility. The diffuse light packet already
// includes the Lambert normalization, so the distribution omits its matching pi.
fn sunReflection(n: vec3f, view: vec3f, sun: vec3f, nl: f32, f0: f32, alpha2: f32) -> f32 {
  let nv = saturate(dot(n, view));
  if (nv <= 0.0 || nl <= 0.0) { return 0.0; }
  let h = safeNormalize(view + sun);
  let nh = saturate(dot(n, h));
  let d = 1.0 + (alpha2 - 1.0) * nh * nh;
  let distribution = alpha2 / (d * d);
  let gv = nl * sqrt(alpha2 + (1.0 - alpha2) * nv * nv);
  let gl = nv * sqrt(alpha2 + (1.0 - alpha2) * nl * nl);
  let fresnel = mix(f0, 1.0, pow(1.0 - saturate(dot(view, h)), 5.0));
  return distribution * fresnel * (0.5 * nl / (gv + gl));
}
struct PaneLight {
  albedo: vec3f,
  emission: vec3f,
  roughness: f32,
  resolved: bool,
}
const noPane = PaneLight(vec3f(0.),vec3f(0.),0.,false);
fn shadeSurfaceWithRoom(v: Vertex, sampled: vec4<f32>, textured: bool, layered: bool, normalOverride: vec3<f32>,
    useNormalForShade: bool, interior: vec4<f32>, rasterFacingNormal: bool, plant: PlantMaterial, response: GroundResponse) -> vec4<f32> {
  return shadeSurfaceLight(v,sampled,textured,layered,normalOverride,useNormalForShade,interior,rasterFacingNormal,plant,response,noPane);
}
fn shadeSurfaceLight(v: Vertex, sampled: vec4<f32>, textured: bool, layered: bool, normalOverride: vec3<f32>,
    useNormalForShade: bool, interior: vec4<f32>, rasterFacingNormal: bool, plant: PlantMaterial, response: GroundResponse, pane: PaneLight) -> vec4<f32> {
  var n = surfaceNormalOf(v);
  ${directionalAmbient && rendererReview.groundCones ? "let coneFootprint = fwidth(v.position.z);" : ""}
  ${terrainLipShadows ? "let geometricFace = cross(dpdx(v.world), -dpdy(v.world));" : ""}
  if (useNormalForShade && dot(normalOverride,normalOverride)>0.0) { n = normalOverride; }
  let eyeDelta = frame.eye.xyz - v.world;
  let distance = length(eyeDelta);
  let toward = safeNormalize(eyeDelta);
  let farMaterial = v.material >= 64.0;
  var fog = select(smoothstep(35.0, 190.0, distance), smoothstep(220.0, 3600.0, distance), farMaterial);
  var fogColor = vec3(.54, .67, .75);
  var shade = .36 + .29 * abs(dot(n, normalize(vec3(-.4, .5, .8)))) + .31 * abs(dot(n, toward)) / (1.0 + distance * .05);
  if (!farMaterial) {
    shade += (grain(floor(v.world * vec3(13, 13, 8))) - .5) * .09 * (1.0 - smoothstep(3.0, 25.0, distance));
  }
  let coated = packedVegetationTint && v.material == ${nativeLayeredBatchMaterial}.0;
  let batch = coated || (packedVegetationTint && v.material == ${nativeBatchTintMaterial}.0);
  var base = fallbackColor(v, n, distance);
  if (textured) {
    base = sampled.rgb;
    if (!layered && surfaceMaterial.flags.y != 0u) {
      let tint = mix(vec3(1.0), linearColor(surfaceMaterial.alternate.rgb), surfaceMaterial.alternate.a);
      base = srgbColor(linearColor(base) * tint);
    } else if (!layered && (fullDecalTint || surfaceMaterial.flags.z != 0u)) {
      base = srgbColor(linearColor(base) * v.tint.rgb);
    }
    if (!layered && v.material == ${standardPaletteMaterial}.0) {
      base = srgbColor(linearColor(base) * mix(vec3(1.0), v.tint.rgb, sampled.a));
    }
    if (packedVegetationTint && v.material == ${nativePackedTintMaterial}.0 && v.tint.a > 0.0) {
      base = grassTint(base, v.tint, plant);
    } else if (batch && v.tint.a > 0.) {
      // Packed batch RGB is already linear. Until the mask is resident
      // use the authored instance strength over the full diffuse texture.
      let diffuse = linearColor(base);
      let tint = dot(diffuse,vec3f(.2125,.7154,.0721))*v.tint.rgb;
      base = srgbColor(mix(diffuse,tint,saturate(v.tint.a)));
    }
    shade = mix(1.0, shade, .55);
  }
  var shaded = base * shade;
  if (frame.eye.w != 0.0) {
    n = select(n, normalOverride, dot(normalOverride, normalOverride) > 0.0);
    // A resolved tangent-space normal can point away from the camera on
    // steep bumps. Keep its signed incidence for the two sunlight lobes.
    let resolvedGround = (groundSurface && layered && response.resolved) || batch;
    n = select(n, -n, !resolvedGround && !rasterFacingNormal && dot(n, toward) < 0.0);
    let skyWeight = n.z * .5 + .5;
    var skyTransmission = 1.0;
    ${
      directFoliageRays
        ? `
    if (frame.viewport.w==${foliageRayConstants.skyMaterialMode}.0 && layered && !alphaCutout && !alphaBlend && interior.a<=0.0) {
      skyTransmission*=1.0-${foliageRayConstants.terrainSkyStrength}*foliageRayObscurance(v.position,frame.viewport.xy,true);
    }`
        : ""
    }
    var hemisphere = vec2(skyWeight,1.0-skyWeight);
    ${directionalAmbient ? "hemisphere = directionalAmbientWeights(v.position,skyWeight);" : ""}
    var ambient = ambientIrradiance(n,hemisphere,skyTransmission);
    let incidence = dot(n, frame.sunDirection.xyz);
    var shadowPoint = v.world;
    var resolvedPeak = 0.;
    ${
      rendererReview.groundContacts
        ? `
    var shadeColor = vec3f(0.);
    let linearDepth = 1. / v.position.w;
    let nearGround = resolvedGround && response.hasRelief && !alphaBlend && interior.a<=0. && frame.sunDirection.z>0.
      && linearDepth < ${relief.fadeEndMeters}.;
    var viewShift = 0.;
    if (nearGround) {
      let mesh = safeNormalize(v.normal);
      viewShift = reliefOffset(response.height, dot(mesh,toward), linearDepth);
      shadowPoint += eyeDelta * (viewShift * v.position.w);
      if (layered) {
        groundContact = vec4f(0.,0.,0.,reliefCode(viewShift,false));
      }
    }
    `
        : ""
    }
    var cascade = shadowVisibility(shadowPoint,n,frame.sunDirection.xyz);
    ${
      contactShadowDetail
        ? `
    let contactMode = u32(frame.viewport.z) & ${streetWebgpuFrameQuality.softContact | streetWebgpuFrameQuality.depthContact}u;
    if (contactMode != 0u && incidence > 0.0 && !alphaBlend && !interiorPortalEnabled && interior.a <= 0.0) {
      let depthAware = (contactMode & ${streetWebgpuFrameQuality.depthContact}u) != 0u;
      let softGround = resolvedGround && layered && !depthAware;
      let receiver = select(n,safeNormalize(v.normal),softGround);
      let contact = softContactVisibility(shadowPoint,receiver,cascade,depthAware,softGround);
      cascade = contact.x;
      ${
        rendererReview.groundContacts
          ? `
      if (softGround && nearGround) {
        let peak = smoothstep(0.,${relief.peakHeightMeters}, response.height*${streetWetGround.nearRelief});
        resolvedPeak = contact.y * peak * reliefWeight(linearDepth);
      }`
          : ""
      }
    }`
        : ""
    }
    ${
      terrainLipShadows
        ? `
    // Hard fragments and the cutout pieces in the same batch can
    // lie behind a ridge even when the broad map misses that ridge.
    if (shadows.detailActive.y != 0.0 && !alphaBlend && (batch || (layered && !alphaCutout))) {
      let oriented = select(geometricFace, -geometricFace, dot(geometricFace, toward) < 0.0);
      if (resolvedGround || dot(oriented, frame.sunDirection.xyz) <= 0.0) {
        // Receiver-plane bias must follow the triangle, not a normal-map texel.
        let face = safeNormalize(oriented);
        cascade = terrainLipsShadowVisibility(shadowPoint, face, saturate(dot(face,frame.sunDirection.xyz)), cascade);
      }
    }`
        : ""
    }
    cascade = fadeSunShadow(cascade,frame.sunDirection.z);
    let cloudVisibility = cloudSunVisibility(v.world);
    var sunlit = cascade * cloudVisibility;
    ${
      directFoliageRays
        ? `
    if (frame.viewport.w == ${foliageRayConstants.directMaterialMode}.0 && !alphaCutout && !alphaBlend && interior.a <= 0.0) {
      sunlit *= 1.0-${foliageRayConstants.directStrength}*foliageRayObscurance(v.position,frame.viewport.xy,false);
    }`
        : ""
    }
    let incidentSunlight = surfaceSunlight(v.world.z);
    // Approximate diffuse light scattered into cast shadows from the sunlit
    // surroundings. Cloud cover attenuates the source, and the same local
    // occlusion as skylight keeps sheltered surfaces dark.
    if (!alphaCutout && !interiorPortalEnabled && interior.a <= 0.0) {
      let openShade = (1.0 - saturate(cascade)) * cloudVisibility * max(0.0, n.z) * hemisphere.x * skyTransmission;
      let scatter = min(frame.groundLight.xyz, vec3f(max(0.0, incidence)));
      // The layered ground probe already includes sky fill. Fade
      // additional ground bounce with the sun's elevation.
      let elevation = smoothstep(${outdoor.lowSun},${outdoor.highSun},frame.sunDirection.z);
      ambient += scatter * min(incidentSunlight, vec3f(1.0)) * openShade * select(1.,elevation,resolvedGround);
    }
    ${foliageCoverage ? `if ((u32(frame.viewport.z) & ${streetWebgpuFrameQuality.foliageCoverage}u) != 0u && !alphaCutout && interior.a <= 0.0) { ambient *= 1.0 - groundFoliageObscurance(v.world, n); }` : ""}
    ${overheadOcclusion ? "if (!alphaBlend && !interiorPortalEnabled && interior.a <= 0.0) { ambient *= overheadAmbientMultiplier(v.world, n, eyeDelta.xy); }" : ""}
    let hasPlant = plant.resolved;
    let f0 = select(${streetGroundSunReflection.reflectanceAtNormal},
      ${streetWebgpuPlantSurface.reflectanceAtNormal}, hasPlant);
    let material = select(vec2f(response.transmission, response.roughness),
      vec2f(leafTransmission(plant.transmission), plant.roughness), hasPlant);
    var reflected = vec3f(0.);
    if ((hasPlant || resolvedGround) && interior.a <= 0.) {
      let weights = environmentBrdf(dot(n, toward), material.y, f0);
      let sky = unoccludedAmbientIrradiance(reflect(-toward, n));
      let probeGain = ${streetEnvironmentBrdf.irradianceGain};
      ambient *= weights.x * probeGain;
      reflected = sky * (weights.y * probeGain * skyTransmission);
      ${
        directionalAmbient && rendererReview.groundCones
          ? `
      if (resolvedGround && !hasPlant && !alphaBlend) {
        let gain = groundReflectionVisibility(v.position, coneFootprint, n, material.y);
        reflected *= gain;
      }`
          : ""
      }
    }
    let sun = frame.sunDirection.xyz;
    var albedo = select(linearColor(base), v.tint.rgb,
      v.material == ${nativePaletteMaterial}.0 || v.material == ${nativeRegionTintMaterial}.0);
    if (resolvedGround && interior.a <= 0. && response.water.depth > 0.) {
      albedo = wetAlbedo(albedo, response.water);
    }
    var lit: vec3f;
    if (hasPlant || resolvedGround) {
      let lobes = directSunResponse(n, toward, sun, material, f0);
      if (resolvedGround && interior.a <= 0.) {
        let meshNormal = safeNormalize(v.normal);
        lit = groundDaylight(albedo, ambient, reflected, incidentSunlight, lobes, material.x,
          dot(meshNormal, sun), incidence, dot(meshNormal, n), sun.z, sunlit,
          dot(toward, sun), layered, coated, resolvedPeak);
        ${
          rendererReview.groundContacts
            ? `
        if (nearGround && batch && sunlit>0.) {
          // Evaluate the shadowed endpoint with the same sky and material inputs.
          let shade = groundDaylight(albedo, ambient, reflected, incidentSunlight, lobes, material.x,
            dot(meshNormal,sun),incidence,dot(meshNormal,n),sun.z,0.,dot(toward,sun),false,coated,0.);
          let normalDepth = (frame.camera*vec4f(meshNormal,0.)).w;
          let bias = normalDepth * (linearDepth-viewShift) * ${relief.normalBiasPerMeter};
          groundContact.a = reliefCode(viewShift-bias,true);
          shadeColor = displaySceneRadiance(shade);
        }
        `
            : ""
        }
      } else {
        lit = albedo * ambient + incidentSunlight * sunlit * (albedo * lobes.x + lobes.y);
      }
    } else {
      var light = ambient + incidentSunlight * (max(0.0, incidence) * sunlit);
      if (alphaCutout && surfaceMaterial.vegetation.w != 0.0) {
        let backlight = max(0.0, -incidence) * smoothstep(${streetLeafBacklight.start}, ${streetLeafBacklight.end}, dot(-toward, sun));
        // Thin leaves transmit diffuse light from the opposite hemisphere
        // even when the direct sun is occluded.
        let transmitted = unoccludedAmbientIrradiance(-n) + incidentSunlight * (backlight * sunlit);
        light += transmitted * vec3(${streetLeafBacklight.red}, 1.0, ${streetLeafBacklight.blue}) * ${streetLeafBacklight.strength};
      }
      lit = albedo * light;
    }
    if (hasPlant && interior.a <= 0.0) {
      let grass = surfaceMaterial.normal.z == ${streetWebgpuSurfaceCutout.grassCoverage}.0;
      let nearby = incidentSunlight * cloudVisibility;
      lit = foliageRadiance(lit, albedo, ambient, incidentSunlight * sunlit, nearby,
        v.decalBlendAndPlantLight.y, grass, sun.z, plant.transmission, reflected);
    }
    if (groundSurface && !resolvedGround && textured && !alphaCutout && sunlit > 0.0) {
      let alpha=max(${streetGroundSunReflection.minimumAlpha},response.roughness*response.roughness);
      lit += incidentSunlight * sunlit * sunReflection(n, toward, frame.sunDirection.xyz, incidence, ${streetGroundSunReflection.reflectanceAtNormal}, alpha*alpha);
    }
    if (v.material == ${exteriorGlassMaterial}.0) {
      let bounce = reflect(-toward, n);
      let sky = linearColor(mix(frame.horizon.xyz, frame.zenith.xyz, sqrt(saturate(bounce.z))));
      let skyWeight = smoothstep(${streetWindowReflection.horizonStart}, ${streetWindowReflection.horizonEnd}, bounce.z);
      let environment = mix(unoccludedAmbientIrradiance(bounce), sky, skyWeight);
      let glassF0 = ${streetWindowReflection.reflectanceAtNormal};
      if (pane.resolved) {
        // Only the diffuse and specular lobes receive facade lighting. The
        // room emission is already filtered through the pane on the way out.
        let brdf = environmentBrdf(dot(n,toward),pane.roughness,glassF0);
        let lobes = directSunResponse(n,toward,sun,vec2f(0.,pane.roughness),glassF0);
        let indirect = mix(environment,unoccludedAmbientIrradiance(n),pane.roughness*pane.roughness);
        lit = pane.albedo*ambient*brdf.x+indirect*brdf.y
          +incidentSunlight*sunlit*(pane.albedo*lobes.x+lobes.y)+pane.emission;
      } else {
        if (interior.a > 0.) { lit = mix(lit, interior.rgb, interior.a); }
        let fresnel = glassF0
          + ${streetWindowReflection.grazingGain} * pow(1.0 - saturate(dot(n, toward)), 5.0);
        // Both faces of a thin pane reflect. Sum the internal bounces.
        lit = mix(lit, environment, 2.0 * fresnel / (1.0 + fresnel));
      }
    }
    if (v.material == 78.0 && textured && !layered) {
      let night = 1.0 - smoothstep(-.14, .22, frame.sunDirection.z);
      lit += linearColor(base) * (.16 + night * 1.12);
    }
    let ground = groundSurface && textured && !alphaCutout;
    let foliage = alphaCutout && surfaceMaterial.vegetation.w != 0.0 && !hasPlant && !resolvedGround;
    if (interior.a <= 0.0 && sun.z > 0.0 && ((ground && !resolvedGround) || foliage)) {
      let daylight = smoothstep(0.0, ${outdoor.sunriseEnd}, sun.z);
      let highSun = smoothstep(${outdoor.lowSun}, ${outdoor.highSun}, sun.z);
      let luminance = dot(lit, vec3f(.2126, .7152, .0722));
      let response = pow(clamp(luminance, ${outdoor.luminanceFloor}, 1.0), ${outdoor.contrastExponent});
      var scale = mix(${outdoor.lowSunLeafScale}, response * v.decalBlendAndPlantLight.y, highSun);
      if (ground) {
        // Only deepen detail where the sampled normal turns away from
        // the sun relative to the mesh. Leave cast shadows out of this term.
        let meshIncidence = dot(safeNormalize(v.normal), sun);
        let cavity = saturate((meshIncidence - incidence) / ${outdoor.cavityIncidenceRange});
        let occlusion = 1.0 - ${outdoor.cavityStrength} * cavity * highSun * sunlit;
        let gain = 1.0 + ${outdoor.lowSunGroundGain} * (1.0 - highSun) * sunlit;
        scale = mix(1.0, response, highSun) * gain * occlusion;
      }
      // The canopy contrast curve describes sunlit detail. Applying it to
      // shaded ambient light as well crushes the dark side of the crown.
      let indirect = select(vec3f(0.), albedo * ambient, foliage);
      lit = indirect + (lit - indirect) * mix(1.0, scale, daylight);
      if (foliage) {
        let luma = vec3f(.2126, .7152, .0722);
        let transmission = dot(albedo, luma);
        let scattered = albedo * transmission * transmission * incidentSunlight * sunlit * ${outdoor.leafScatter};
        let diffuse = mix(lit, vec3f(dot(lit,luma)), ${outdoor.leafDesaturation});
        lit = mix(lit, (diffuse + scattered) * vec3f(${outdoor.leafDaylight.join(", ")}), highSun);
      }
    }
    if (ground && interior.a <= 0. && (response.water.film > 0. || response.water.damp > 0.)) {
      lit = wetReflections(lit, response.water, safeNormalize(v.normal), n, response.roughness,
        toward, sun, incidentSunlight * sunlit);
    }
    shaded = displaySceneRadiance(lit);
    fogColor = mix(frame.horizon.xyz, frame.zenith.xyz, .15 * max(0.0, -toward.z));
    if (farMaterial) { fog = atmosphereHaze(distance, v.world.z); }
    ${
      rendererReview.groundContacts
        ? `
    if (nearGround && batch && groundContact.a > 0.) {
      groundContact = vec4f(max(shaded-shadeColor,vec3f(0.))*(1.-fog)*reliefWeight(linearDepth),groundContact.a);
    }
    `
        : ""
    }
  } else if (interior.a > 0.) {
    shaded = mix(shaded, srgbColor(interior.rgb), interior.a);
  }
  if(interiorPortalEnabled&&!insideInteriorPortal(v.position.xy,frame.viewport.xy)){discard;}
  let opacity = sampled.a * v.bitangentAndOpacity.w * (1.0 - surfaceMaterial.normal.w);
  let color = vec4(mix(shaded, fogColor, fog), select(1.0, opacity, alphaBlend));
  // The foliage edge fragment applies its coverage after shading.
  if (foliageEdgePass == ${streetWebgpuFoliageEdgePass.edge}u) { return color; }
  return inspectionOutput(color);
}
fn shadeSurface(v: Vertex, sampled: vec4<f32>, textured: bool, layered: bool, normalOverride: vec3<f32>, useNormalForShade: bool) -> vec4<f32> {
  return shadeSurfaceWithRoom(v,sampled,textured,layered,normalOverride,useNormalForShade,vec4(0.0),false,unresolvedPlant,dryGround);
}
fn rejectVegetation(v: Vertex) -> bool {
  if (v.vegetationCoverage >= 1.0) { return false; }
  if (alphaCutout && foliageEdgePass != ${streetWebgpuFoliageEdgePass.cutout}u &&
      surfaceMaterial.normal.z == ${streetWebgpuSurfaceCutout.grassCoverage}.0) { return false; }
  let pixel = vec2(v.position.x, frame.viewport.y - v.position.y);
  let threshold = fract(${streetVegetationDither.scale} * fract(dot(pixel, vec2(${streetVegetationDither.x}, ${streetVegetationDither.y}))));
  return v.vegetationCoverage <= threshold;
}
@fragment fn fragmentNavigation(v: Vertex) -> SceneFragment {
  if(interiorPortalEnabled&&!insideInteriorPortal(v.position.xy,frame.viewport.xy)){discard;}
  return sceneFragment(vec4(${streetNavigationStyle.color.join(",")},1.0));
}
fn coveredOverviewCell(world: vec2<f32>, origin: vec2<f32>, mask: u32) -> bool {
  let relative = vec2<i32>(floor((world - origin) / ${CELL}.0));
  let cell = relative & vec2(${overviewTerrainTileSize / CELL - 1});
  let slot = u32(cell.y * ${overviewTerrainTileSize / CELL} + cell.x);
  return (mask & (1u << slot)) != 0u;
}
@fragment fn fragmentOverview(v: Vertex) -> SceneFragment {
  // The overview uniform puts the surface mask and tile origin in the
  // tint words, which this untextured entry point never reads as tint.
  if (coveredOverviewCell(v.world.xy, surfaceMaterial.alternate.xy, surfaceMaterial.flags.y)) { discard; }
  return sceneFragment(shadeSurface(v, vec4(1.0), false, false, vec3(0.0), false));
}
@fragment fn fragmentMain(v: Vertex) -> SceneFragment {
${
  bindless
    ? `  let color = getResource<texture_2d<f32>>(v.flags);
  let colorSampler = getResource<sampler>(${streetWebgpuBindless.samplerSlot}u);
  let sampled = textureSample(color, colorSampler, v.uv);`
    : `  let uv = select(v.uv, clamp(v.uv, vec2(0.0), vec2(1.0)), projectedVertex(v));
  let sampled = grassCoverageAlpha(textureSample(diffuse, baseSampler, uv), uv, diffuse, v.vegetationCoverage);`
}
  return sceneFragment(shadeOrdinarySurface(v, sampled));
}
fn shadeOrdinarySurface(v: Vertex, sampled: vec4<f32>) -> vec4<f32> {
  let rejectedAlpha = rejectsDiffuse(sampled.a, v);
  let offset=abs(v.world.xy-frame.eye.xy);
  if ((v.material==${streetSkylineMaterial.distant}.0&&max(offset.x,offset.y)<${streetHorizon}.0) ||
      rejectedAlpha || rejectVegetation(v)) { discard; }
  return foliageEdgeColor(shadeSurface(v, sampled, surfaceMaterial.flags.x != 0u, false, vec3(0.0), false),sampled.a,v.position);
}
${
  bindless
    ? ""
    : `
@group(${terrainBatchLayout.bindGroup}) @binding(${terrainBatchLayout.primaryBinding}) var cellArray0: texture_2d_array<f32>;
@group(${terrainBatchLayout.bindGroup}) @binding(${terrainBatchLayout.secondaryBinding}) var cellArray1: texture_2d_array<f32>;
@vertex fn vertexTerrainCells(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
  @location(${terrainBatchLayout.materialLocation}) indices: vec2<u32>) -> Vertex {
  var v = buildVertex(point, uv, normal, tint, indices.x);
  v.flags |= indices.y;
  return v;
}
fn sampleTerrainCell(flags: u32, uv: vec2<f32>) -> vec4<f32> {
  let layer = i32((flags & ${2 ** unifiedTerrain.materialShift - 1}u) >> ${terrainBatchLayout.layerShift}u);
  // Keep the same implicit LOD operation as the unbatched terrain.
  let primary = textureSample(cellArray0, baseSampler, uv, layer);
  let secondary = textureSample(cellArray1, baseSampler, uv, layer);
  return select(primary, secondary, (flags & ${terrainBatchLayout.arrayFlag}u) != 0u);
}
@fragment fn fragmentTerrainCells(v: Vertex) -> SceneFragment {
  return sceneFragment(shadeTerrainCell(v));
}
fn shadeTerrainCell(v: Vertex) -> vec4<f32> {
  let uv = select(v.uv, clamp(v.uv, vec2(0.0), vec2(1.0)), projectedVertex(v));
  return shadeOrdinarySurface(v, sampleTerrainCell(v.flags, uv));
}
`
}
fn propNormal(v: Vertex, front: bool) -> vec3<f32> {
  var normal = vec3(0.0);
  if (surfaceMaterial.flags.w != ${streetWebgpuPropNormalMode.none}u) {
    let tree = surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authoredTree}u;
    // Trees use the diffuse footprint for bump, grass uses the material footprint.
    var rg: vec2f;
    if (tree) {
      rg = textureSample(detailNormal, baseSampler, v.uv, ${batchDetail.normal}).rg;
    } else {
      rg = textureSample(detailNormal, detailNormalSampler, v.uv, ${batchDetail.normal}).rg;
    }
    let vehiclePaint = surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.vehiclePaint}u;
    let grass = surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authoredGrass}u;
    let authored = tree || grass || vehiclePaint || surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authored}u;
    let channels = select(rg,clamp(rg-${vehiclePropPaintNormal.unormCenterOffset},vec2(0.0),vec2(1.0)),vehiclePaint);
    let xy = select((rg*255.0-128.0)/127.0,2.0*channels-1.0,authored);
    let n = surfaceNormalOf(v);
    let axis = select(v.roadTangent.xyz-n*dot(v.roadTangent.xyz,n),v.roadTangent.xyz,grass || tree);
    if (dot(axis,axis)>.000001 && v.roadTangent.w!=0.0) {
      let tangent = safeNormalize(axis);
      // The packed wind basis stores the reverse sign of the streamed tangent.
      let handedness = sign(v.roadTangent.w)*select(1.0,-1.0,tree || grass);
      var bitangent = cross(tangent,n)*handedness;
      if (tree && dot(v.bitangentAndOpacity.xyz,v.bitangentAndOpacity.xyz)>.000001) {
        bitangent = safeNormalize(v.bitangentAndOpacity.xyz);
      }
      let scaled = xy*select(1.0,surfaceMaterial.normal.x,authored);
      let slope = select(xy,scaled,vehiclePaint);
      let z = sqrt(max(.0001,1.0-dot(slope,slope)));
      let facing = select(1.0,-1.0,(tree || grass) && !front);
      let bumped = tangent*scaled.x+bitangent*scaled.y+n*(z*facing);
      // Only the Z contribution changes on back faces. Keep the bend
      // independent of the terrain axis used to light short grass.
      normal = safeNormalize(select(bumped,mix(bumped,v.secondaryTangent.xyz,surfaceMaterial.alternate.y),grass));
    }
  }
  return normal;
}
@fragment fn fragmentPropNormal(v: Vertex, @builtin(front_facing) front: bool) -> SceneFragment {
  var sampled = grassCoverageAlpha(textureSample(diffuse, baseSampler, v.uv), v.uv, diffuse, v.vegetationCoverage);
  var normal = propNormal(v, front);
  var plant = unresolvedPlant;
  var ground = dryGround;
  var surface = v;
  if (surfaceMaterial.normal.y>0. && (alphaCutout || packedVegetationTint)) {
    let primary = textureSample(plantSpec, detailNormalSampler, v.uv, ${batchMasks.tint});
    var spec = primary.rgb;
    if (packedVegetationTint && textureNumLayers(plantSpec) == ${batchMasks.count}u && textureNumLayers(detailNormal) == ${batchDetail.count}u) {
      let layers = layeredBatchSurface(v, sampled.rgb, normal, primary.a);
      sampled = vec4f(srgbColor(layers.base), sampled.a);
      normal = layers.normal;
      spec.g = layers.roughness;
      // Instance tint was applied before the dirt layer.
      surface.material = ${nativeLayeredBatchMaterial}.0;
      surface.tint.a = 0.;
    }
    let view=safeNormalize(frame.eye.xyz-v.world);
    let material=foliageMaterial(spec,normal,view,surfaceMaterial.alternate.w);
    if (packedVegetationTint && v.material == ${nativeBatchTintMaterial}.0) {
      surface.tint.a *= spec.r;
      let relief = (primary.b-${terrainAuxiliaryBlend.heightMidpoint})*surfaceMaterial.alternate.x
        + surfaceMaterial.alternate.y;
      ground=GroundResponse(material.roughness,drySurface,0.,true,relief,true);
    } else {plant=material;}
  }
  if (rejectsDiffuse(sampled.a, v) || rejectVegetation(v)) { discard; }
  let rasterFacingNormal = (surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authoredTree}u
    || surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authoredGrass}u) && dot(normal,normal)>0.0;
  return sceneFragment(foliageEdgeColor(shadeSurfaceWithRoom(surface, sampled, surfaceMaterial.flags.x != 0u, false, normal, true, vec4(0.0), rasterFacingNormal,plant,ground),sampled.a,v.position));
}
${streetWebgpuInstancePaletteShader}
${streetWebgpuRoadShader}
${terrainSurfaceNormalShader(terrainSurfaceNormals)}
${streetWebgpuTerrainShader(terrainParallaxDetail)}
${streetWebgpuSurfaceLayersShader}
${streetWebgpuRoomShader}
`;

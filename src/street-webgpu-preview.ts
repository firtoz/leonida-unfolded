import { StreetWebgpuPipelineTimer } from "./street-webgpu-pipeline-timer";
import { streetGpuTrace, streetRendererTrace } from "./street-pipeline-trace";
import {
  planTerrainTable,
  reuseTerrainTableBanks,
  terrainTableMatches,
  uploadTerrainTable,
  updateTerrainTableIndices,
  type TerrainTableAllocation,
  type TerrainTableInput,
  type TerrainTableMaterial,
  type TerrainTableTexture,
} from "./street-webgpu-terrain-table";
import { emptyStreetSceneDraws, type StreetSceneDraws } from "./street-draw-chart";
import type { Bounds } from "./native-spatial";
import {
  batchTextureFormat,
  copyTerrainArrayLayer,
  packTerrainBatchIndices,
  packOverviewTerrainIndices,
  packOverviewTerrainCoverage,
  terrainArrayLayerBytes,
  planTerrainCellBatch,
  planSeabedGeometryBatch,
  residentTerrainBlock,
  terrainBatchMatches,
  uploadTerrainCellBatch,
  type StreetTerrainBatchInput,
  type StreetTerrainCellBatch,
  type StreetTerrainIndexRange,
  type StreetTerrainRoadRow,
} from "./street-webgpu-terrain-batch";
import {
  StreetFrameInspector,
  type StreetInspectionRegion,
  type StreetInspectionView,
  type StreetStreamingTints,
} from "./street-frame-inspector";
import { StreetFrameInspectorTextureReader } from "./street-frame-inspector-texture";
import { StreetWebgpuMeshMap, type StreetMeshMapItem } from "./street-webgpu-mesh-map";
import {
  streetImposterBandGeometry as canopyBand,
  streetImposterExtentLayout as canopyExtent,
  streetImposterShapeMode,
} from "./street-imposter-constants";
import { rendererReview } from "./street-renderer-review";
import { withinGarageSideOfExit } from "./street-garage-streaming";
import type { StreetWaterHeightCoverage } from "./street-inland-water";
import { StreetWebgpuVertexPacker } from "./street-webgpu-vertex-packing";
import {
  mayPrepareStreetInstanceRanges,
  sameStreetInstanceRanges,
  StreetVisibleInstances,
  type StreetInstanceMotionSample,
} from "./street-visible-instances";
import {
  StreetWebgpuTextureAdmission,
  StreetWebgpuTextureRecoveryLeases,
} from "./street-webgpu-texture-admission";
import {
  StreetWebgpuBlockUntile,
  streetBlockUntileTransientBytes,
} from "./street-webgpu-block-untile";
import {
  createStreetGpuResourceTable,
  StreetWebgpuTextureTable,
  type StreetGpuResourceTable,
} from "./street-webgpu-bindless";
import { streetWebgpuInstancePaletteShader } from "./street-webgpu-instance-palette";
import type { StreetTextureHandle } from "./street-texture-handle";
import { nativeCanopyAtlasPrefix, type StreetCanopyShadowMip } from "./street-canopy-atlas";
import { StreetWebgpuAntialiasingPass } from "./street-webgpu-antialiasing";
import {
  streetDetailAtDistance,
  streetModelDistanceScale,
  streetTextureFirstMip,
} from "./street-webgpu-quality";
import { streetDistance } from "./street-priority";
import type { StreetWebgpuAntialiasing, StreetWebgpuQualityOptions } from "./street-webgpu-quality";
import {
  StreetWebgpuDirectionalAmbient,
  streetDirectionalAmbientShader,
} from "./street-webgpu-directional-ambient";
import { StreetWebgpuContactShadows } from "./street-webgpu-contact-shadows";
import { streetFoliageCoverage } from "./street-foliage-coverage-constants";
import {
  StreetWebgpuFoliageCoverage,
  streetFoliageCoverageShader,
} from "./street-webgpu-foliage-coverage";
import {
  StreetWebgpuFoliageRays,
  streetWebgpuFoliageDirectShader,
  type StreetFoliageRaySource,
} from "./street-webgpu-foliage-rays";
import type { StreetCanopyFocusShape } from "./street-canopy-focus";
import { streetWebgpuFoliageRays as foliageRayConstants } from "./street-webgpu-foliage-ray-constants";
import {
  sameStreetOcclusionView,
  StreetWebgpuOcclusion,
  StreetWebgpuSolidDepth,
  type StreetDepthTiles,
  type StreetSolidDepthDraw,
} from "./street-webgpu-occlusion";
import { StreetWebgpuCompactMip, supportsStreetCompactMip } from "./street-webgpu-compact-mip";
import {
  StreetWebgpuInteriorClips,
  streetWebgpuInteriorBinding,
  streetWebgpuInteriorShader,
} from "./street-webgpu-interior";
import { streetCubeFaceCount, type StreetCubeTexture } from "./street-cube-texture";
import {
  streetWebgpuRoomParameterFloats,
  streetWebgpuRoomShader,
} from "./street-webgpu-room-material";
import {
  streetCanopyExtentBytes,
  streetCanopyParameterBytes,
  streetWebgpuCanopyShader,
  type StreetWebgpuCanopyEnvironment,
} from "./street-webgpu-canopy";
import {
  StreetWebgpuWaterReflection,
  streetWebgpuReflectionShader,
  type StreetWebgpuReflectionRequest,
} from "./street-webgpu-water-reflection";
import type { StreetOceanPhase, StreetOceanWave } from "./street-ocean-waves";
import { streetAffineInstanceLayout, streetRigidInstanceLayout } from "./street-instance-layout";
import {
  StreetWebgpuShadows,
  streetWebgpuAffineVertexBuffer,
  streetWebgpuCanopyShapeBuffer,
  streetWebgpuInstanceTransformShader,
  streetWebgpuRigidVertexBuffer,
  streetWebgpuRedShadowMaskFlag,
  streetWebgpuShadowBindGroup,
  streetWebgpuLocalShadowMapTextureCount,
  streetWebgpuShadowMapTextureCount,
  streetWebgpuShadowSamplingShader,
  streetWebgpuSoftContactShadowShader,
  type StreetNearShadowOmission,
  type StreetWebgpuShadowCaster,
} from "./street-webgpu-shadows";
import type { StreetShadowSample, StreetShadowTarget } from "./street-shadows";
import {
  streetDirectionalAmbient,
  streetLocalShadow,
  streetPackedCanopyShadowInputFlag,
  streetWebgpuShadowMasks,
} from "./street-shadow-constants";
import { streetCloudShadow } from "./street-sky-constants";
import { StreetWebgpuSky, type StreetWebgpuSkyMotion } from "./street-webgpu-sky";
import { StreetWebgpuWater, type StreetWebgpuWaterPacket } from "./street-webgpu-water";
import { StreetOceanDrawBatch } from "./street-ocean-draw-batch";
import { streetWebgpuWaterShader } from "./street-webgpu-water-shader";
import type { StreetWaterMaterials } from "./street-water-materials";
import type { StreetWaterOptics } from "./street-water-optics";
import type { StreetCloudAssets } from "./street-cloud-assets";
import {
  streetWebgpuSurfaceLayersShader,
  type StreetWebgpuStaticInputs,
} from "./street-webgpu-surface-layers";
import {
  streetWebgpuTerrainTableShader,
  terrainTableArrayBindings,
  streetWebgpuTerrainShader,
  type StreetWebgpuTerrainInputs,
} from "./street-webgpu-terrain";
import {
  streetWebgpuRoadBatchShader,
  streetWebgpuRoadShader,
  type StreetWebgpuRoadInputs,
} from "./street-webgpu-road";
import {
  roadParallaxFadeStartMeters,
  roadParallaxFadeSpanMeters,
  roadWearDecalTextures,
  smootherAsphaltDiffuseMipBias,
  subtleRoadWearOpacityScale,
  type RoadHeightMip,
} from "./street-road-material";
import { CELL } from "./recover";
import {
  groundReceiver,
  objectReceiver,
  surfaceReceiver,
  surfaceStencil,
  terrainCoverage,
  terrainReceiver,
  streetSkylineDepthBias,
  type StreetSkylineStencil,
} from "./street-stencil-constants";
import { streetWebgpuProjection } from "./street-camera-projection";
import { overviewTerrainTileSize, terrainSectorMeters } from "./street-grid";
import {
  unresolvedVehiclePaintMaterial,
  unresolvedVehiclePaintSrgb,
  vehiclePropPaintNormal,
} from "./street-material-constants";
import type { StreetLighting } from "./street-lighting";
import {
  streetDecalDepthBias,
  streetDiffuseCutoutAlpha,
  streetFrontDecalNormalOffsetMeters,
  streetLeafBacklight,
  streetNavigationStyle,
  streetStaticLayerPowerFloor,
  streetStaticDirtMode,
  streetStaticLayerMode,
  streetSkylineMaterial,
  streetOverviewLandMaterial,
  streetOverviewSeabedMaterial,
  streetVegetationDither,
  treeWindCoverageViewGain,
} from "./street-material-constants";
import type {
  InstanceTile,
  StreetChunk,
  StreetDiffuseCutout,
  StreetRoomMaterial,
  SurfaceInstancePalette,
} from "./street-mesh";
import { streetHorizon, type StreetStreamView } from "./street-priority";
import {
  standardPaletteMaterial,
  terrainNormalPrefix,
  dynamicTerrainPrefix,
  terrainTexturePrefix,
  type StreetBlockTexture,
  type StreetTextureImage,
  type StreetSectorReliefImage,
} from "./street-terrain-material";
import {
  nativePackedTintInstanceTag,
  nativePackedTintMaterial,
  nativePaletteMaterial,
} from "./street-vegetation";
import {
  streetWebgpuBindless,
  streetWebgpuDecalVertexLayout,
  streetWebgpuDepthFormat,
  streetWebgpuOcclusion,
  streetWebgpuEarlyUncompressedSurfaceBytes,
  streetWebgpuGeometryUploadBytesPerFrame,
  streetWebgpuPlacedDecalGeometryHeadroomBytes,
  streetWebgpuMaxFramesInFlight,
  streetWebgpuMeshRecovery,
  streetWebgpuCanopyResidency,
  streetWebgpuSkylineAtlas,
  streetWebgpuRoomRecovery,
  streetWebgpuCompactMip,
  streetWebgpuCoarseProps,
  streetWebgpuResidency,
  type StreetWebgpuResidency,
  streetWebgpuAtlasOriginFloats,
  streetWebgpuForegroundTextureHeadroomBytes,
  streetWebgpuFrameFloats,
  streetWebgpuFrameQuality,
  streetWebgpuOpacityByteScale,
  streetWebgpuOpacitySnormDecode,
  streetWebgpuTextureAdmission,
  streetWebgpuTextureSourceBudgetBytes,
  streetWebgpuTextureUploadBytesPerFrame,
  streetWebgpuTextureReturnHeadroomBytes,
  streetWebgpuTextureReturnReclaimBytes,
  streetWebgpuInstancePaletteLayout,
  streetWebgpuMaskedPaletteUniform,
  streetWebgpuLayeredMaterialFloats,
  streetWebgpuTerrainSectorPageUniform,
  streetWebgpuTerrainSectorPageMode,
  streetWebgpuTerrainReliefTextureSlot,
  streetWebgpuLayeredPlacementAttributes,
  streetWebgpuStaticMaterialFloats,
  streetWebgpuStaticDirtTextureSlot,
  streetWebgpuTerrainMaterialFloats,
  streetWebgpuDetailNormalStrengthWord,
  streetWebgpuRoadDetailArrayBinding,
  streetWebgpuRoadSurfaceAnisotropy,
  streetWebgpuRoadSurfaceSamplerBinding,
  streetWebgpuRoadTextureBindings,
  streetWebgpuRoadTintSamplerBinding,
  streetWebgpuTerrainMaskSamplerBinding,
  streetWebgpuRoadVertexLayout,
  streetWebgpuSurfaceMaterialBytes,
  streetWebgpuTerrainTable as terrainTable,
  streetWebgpuOverviewBatch as overviewBatch,
  streetWebgpuOrderedMeshBatch as orderedMesh,
  streetWebgpuSurfaceCutout,
  streetWebgpuGrassCoveragePhasePixels,
  streetWebgpuSurfaceDecalOpacityReductionWord,
  streetWebgpuPropNormalMode,
  streetWebgpuPropTangentStrideBytes,
  streetWebgpuVertexFlags,
  streetWebgpuTerrainCellBatch as terrainBatchLayout,
  streetWebgpuTerrainBatchStreaming as terrainStreaming,
  streetWebgpuUnifiedTerrain as unifiedTerrain,
  streetWebgpuVertexLayout,
  streetWebgpuPackedTintAttributes as packedTintAttributes,
  streetWebgpuVegetationColorAnisotropy,
  streetWebgpuFoliageEdgeAlpha,
  streetWebgpuFoliageEdgePass,
} from "./street-webgpu-constants";

const layeredPlacement = streetWebgpuLayeredPlacementAttributes;
const frameShader = `
struct Frame {
  camera: mat4x4<f32>,
  eye: vec4<f32>,
  sunDirection: vec4<f32>,
  sunlight: vec4<f32>,
  skyLight: vec4<f32>,
  groundLight: vec4<f32>,
  horizon: vec4<f32>,
  zenith: vec4<f32>,
  fog: vec4<f32>,
  viewport: vec4<f32>,
  cloudRegion: vec4<f32>,
  cloudSpace: vec4<f32>,
}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> atlasOrigins: array<vec2<f32>>;
@group(0) @binding(2) var<storage, read> cloudMask: array<f32>;
`;
const colorShader = `
fn linearColor(c: vec3<f32>) -> vec3<f32> {
  return select(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), c >= vec3(.04045));
}
fn srgbColor(c: vec3<f32>) -> vec3<f32> {
  return select(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - .055, c >= vec3(.0031308));
}
fn safeNormalize(v: vec3<f32>) -> vec3<f32> {
  return v * inverseSqrt(max(dot(v, v), 1e-12));
}
fn grain(point: vec3<f32>) -> f32 {
  var p = fract(point * .1031);
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
`;
const atmosphereShader = `
fn cloudMaskAt(pixel: vec2<i32>) -> f32 {
  let cell=clamp(pixel,vec2(0),vec2(${streetCloudShadow.side - 1}));
  return cloudMask[u32(cell.y)*${streetCloudShadow.side}u+u32(cell.x)];
}
fn cloudSunVisibility(position: vec3<f32>) -> f32 {
  if(frame.cloudRegion.w<=0.0) { return 1.0; }
  let altitude=frame.fog.w+position.z-frame.eye.z;
  let projected=(position.xy+frame.cloudSpace.xy-frame.sunDirection.xy*altitude/max(${streetCloudShadow.minimumSunElevation},frame.sunDirection.z))*.001;
  let uv=(projected-frame.cloudRegion.xy)/frame.cloudRegion.z;
  let edge=min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y));
  if(edge<=0.0) { return 1.0; }
  let pixel=uv*${streetCloudShadow.side}.0-.5;
  let i=vec2<i32>(floor(pixel));
  let f=fract(pixel);
  let a=mix(cloudMaskAt(i),cloudMaskAt(i+vec2(1,0)),f.x);
  let b=mix(cloudMaskAt(i+vec2(0,1)),cloudMaskAt(i+vec2(1,1)),f.x);
  let fade=smoothstep(0.0,${streetCloudShadow.fadeUv},edge)*(1.0-smoothstep(frame.cloudSpace.z,frame.cloudSpace.w,altitude*.001));
  return mix(1.0,mix(a,b,f.y),frame.cloudRegion.w*fade);
}
fn atmosphereHaze(distance:f32,worldZ:f32) -> f32 {
  let altitude=max(0.0,frame.fog.w+(worldZ-frame.eye.z)*.5-max(0.0,frame.fog.y))/max(1.0,frame.fog.z);
  let density=frame.fog.x*exp(-altitude);
  return 1.0-exp(-(distance*(density+.000105)+distance*distance*.000000062));
}
`;
const visibilityShader = (
  receiveShadows: boolean,
  shadowGroup?: number,
  localShadows = false,
  overheadOcclusion = false,
  terrainLipShadows = false,
) => `
${atmosphereShader}
${
  receiveShadows
    ? streetWebgpuShadowSamplingShader(
        shadowGroup,
        localShadows,
        overheadOcclusion,
        terrainLipShadows,
      )
    : `
fn shadowVisibility(position: vec3<f32>, normal: vec3<f32>, light: vec3<f32>) -> f32 { return 1.0; }
`
}
`;
const waterShader = (receiveShadows: boolean, localShadows: boolean) => `
${frameShader}
${streetWebgpuInteriorShader}
${colorShader}
${streetWebgpuInstanceTransformShader}
${visibilityShader(receiveShadows, undefined, localShadows)}
${streetWebgpuWaterShader(rendererReview.waterHeightCoverage)}
`;

const shader = (
  receiveShadows: boolean,
  bindless = false,
  foliageCoverage = false,
  localShadows = false,
  directionalAmbient = false,
  overheadOcclusion = false,
  contactShadowDetail = false,
  directFoliageRays = false,
  terrainLipShadows = false,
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
  alternate: vec4<f32>, // Authored cutout parameters on foliage.
  normal: vec4<f32>, // x: normal strength; z: authored cutoff; w: decal opacity reduction
  vegetation: vec4<f32>,
}
${
  bindless
    ? "const surfaceMaterial = SurfaceMaterial(vec4<u32>(1u,0u,0u,0u),vec4f(0.0),vec4f(0.0),vec4f(0.0));"
    : "@group(1) @binding(2) var<uniform> surfaceMaterial: SurfaceMaterial;"
}
@group(${bindless ? streetWebgpuShadowBindGroup : 1}) @binding(3) var detailNormal: texture_2d<f32>;
@group(${bindless ? streetWebgpuShadowBindGroup : 1}) @binding(4) var detailNormalSampler: sampler;
override alphaCutout: bool = false;
override foliageEdgePass: u32 = 0u;
override inspectionPremultiply: bool = false;
fn inspectionOutput(color: vec4f) -> vec4f {
  if (inspectionPremultiply) { return vec4f(color.rgb * color.a, color.a); }
  return color;
}
fn foliageEdgeColor(color: vec4f, alpha: f32) -> vec4f {
  if (foliageEdgePass != ${streetWebgpuFoliageEdgePass.edge}u) { return color; }
  let coverage = smoothstep(${streetWebgpuFoliageEdgeAlpha.start},${streetWebgpuFoliageEdgeAlpha.end},alpha);
  return inspectionOutput(vec4f(color.rgb,coverage));
}
fn rejectsDiffuse(alpha: f32, v: Vertex) -> bool {
  if (!alphaCutout) { return false; }
  if (foliageEdgePass == ${streetWebgpuFoliageEdgePass.core}u) {
    return alpha < ${streetWebgpuFoliageEdgeAlpha.end};
  }
  if (foliageEdgePass == ${streetWebgpuFoliageEdgePass.edge}u) {
    return alpha <= ${streetWebgpuFoliageEdgeAlpha.start} || alpha >= ${streetWebgpuFoliageEdgeAlpha.end};
  }
  if (surfaceMaterial.normal.z == 0.0) { return alpha < ${streetDiffuseCutoutAlpha}; }
  let parameters = surfaceMaterial.alternate.xyz;
  let treeCoverage = surfaceMaterial.normal.z == ${streetWebgpuSurfaceCutout.treeCoverage}.0;
  if (treeCoverage || surfaceMaterial.normal.z == ${streetWebgpuSurfaceCutout.grassCoverage}.0) {
    let pixel = v.position.xy + vec2f(${streetWebgpuGrassCoveragePhasePixels});
    let threshold = fract(${streetVegetationDither.scale} * fract(dot(pixel,
      vec2f(${streetVegetationDither.x}, ${streetVegetationDither.y}))));
    let coverage = clamp(alpha * parameters.x, 0.0, 1.0);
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
override alphaBlend: bool = false;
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
  @location(6) decalOpacity: f32,
  @location(7) secondaryUv: vec2<f32>,
  @location(8) thirdUv: vec2<f32>,
  @location(9) roadWeights: vec4<f32>,
  @location(10) atlasUv: vec2<f32>,
  @location(11) roadTangent: vec4<f32>,
  @location(12) secondaryTangent: vec4<f32>,
  @location(13) decalBlend: f32,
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
    case ${streetOverviewLandMaterial}: { return mix(vec3(.53, .49, .39), vec3(.43, .49, .34), abs(n.z)); }
    case ${streetOverviewSeabedMaterial}: {
      let weight = 1.0 - smoothstep(8.0, 65.0, distance);
      return vec3(.53, .51, .39) + (grain(floor(v.world * 5.0)) - .5) * .12 * weight;
    }
    case 77: { return vec3(.17, .22, .24); }
    case 78: { return vec3(.48, .46, .43); }
    case ${nativePaletteMaterial}: { return srgbColor(v.tint.rgb); }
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
fn buildVertex(point: vec4<f32>, uv: vec2<f32>,
  normal: vec4<f32>, tint: vec4<f32>, atlasIndex: u32) -> Vertex {
  var color = tint;
  if (fullDecalTint || surfaceMaterial.flags.z != 0u || point.w == ${standardPaletteMaterial}.0 || point.w == ${nativePaletteMaterial}.0) {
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
  return Vertex(frame.camera * vec4(clipPoint, 1.0), materialUv, point.xyz, normal.xyz, color, point.w, u32(atlasIndex != 0u) * ${streetWebgpuVertexFlags.projected}u, normal.w * ${streetWebgpuOpacitySnormDecode}, vec2(0.0), vec2(0.0), vec4(0.0), materialUv, vec4(0.0), vec4(0.0), 0.0, 1.0);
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
fn vegetationCoverage(position: vec3<f32>) -> f32 {
  let range = surfaceMaterial.vegetation.xyz;
  if (range.y <= 0.0) { return 1.0; }
  let distance = length(position - frame.eye.xyz);
  if (range.x >= range.y) { return select(0.0, 1.0, distance <= range.y); }
  if (range.z > 0.0) { return clamp((range.y - distance) / (range.y - range.x), 0.0, 1.0); }
  return 1.0 - smoothstep(range.x, range.y, distance);
}
fn buildRigidVertex(point: vec4<f32>, uv: vec2<f32>, normal: vec4<f32>, tint: vec4<f32>,
  position: vec3<f32>, rotation: vec4<f32>, scale: vec2<f32>) -> Vertex {
  let world = rotateRigid(point.xyz*scale.xxy,rotation)+position;
  let transformed = safeNormalize(rotateRigid(normal.xyz/scale.xxy,rotation));
  var result = buildVertex(vec4(world,point.w),uv,vec4(transformed,normal.w),tint,0u);
  result.vegetationCoverage = vegetationCoverage(position);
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
fn buildAffineVertex(point: vec4<f32>, uv: vec2<f32>, normal: vec4<f32>, tint: vec4<f32>,
  position: vec3<f32>, row0: vec3<f32>, row1: vec3<f32>, row2: vec3<f32>, tangent: vec4<f32>) -> Vertex {
  let transform = transpose(mat3x3(row0, row1, row2));
  let cx = cross(row1, row2);
  let cy = cross(row2, row0);
  let cz = cross(row0, row1);
  let determinant = dot(row0, cx);
  let world = transform * point.xyz + position;
  let transformed = safeNormalize(transpose(mat3x3(cx, cy, cz)) * normal.xyz * sign(determinant));
  var result = buildVertex(vec4(world, point.w), uv, vec4(transformed, normal.w), tint, 0u);
  result.roadTangent = vec4(transform * tangent.xyz, tangent.w * select(1.0, -1.0, determinant < 0.0));
  result.flags |= u32(determinant < 0.0)*${streetWebgpuVertexFlags.mirrored}u;
  result.vegetationCoverage = vegetationCoverage(position);
  return result;
}
@vertex fn vertexAffine(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(4) position: vec3<f32>,
  @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>) -> Vertex {
  return buildAffineVertex(point, uv, normal, tint, position, row0, row1, row2, vec4(0.0));
}
@vertex fn vertexAffineNormal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(4) position: vec3<f32>,
  @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>,
  @location(8) tangent: vec4<f32>) -> Vertex {
  return buildAffineVertex(point, uv, normal, tint, position, row0, row1, row2, tangent);
}
fn applyPackedTint(vertex: Vertex, instanceColor: vec4<f32>, weights: vec2<f32>) -> Vertex {
  var result = vertex;
  if (vertex.material == ${nativePackedTintMaterial}.0) {
    result.tint = vec4(1.0, 1.0, 1.0, 0.0);
    if (instanceColor.w == ${nativePackedTintInstanceTag}.0) {
      result.tint = vec4(mix(vec3(1.0), instanceColor.rgb * instanceColor.rgb, weights.x), weights.y);
    }
  }
  return result;
}
@vertex fn vertexPackedTint(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(4) position: vec3<f32>,
  @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>,
  @location(${packedTintAttributes.instanceColor}) instanceColor: vec4<f32>, @location(${packedTintAttributes.vertexTint}) weights: vec2<f32>) -> Vertex {
  return applyPackedTint(buildAffineVertex(point, uv, normal, tint, position, row0, row1, row2, vec4(0.0)), instanceColor, weights);
}
@vertex fn vertexPackedTintNormal(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>, @location(4) position: vec3<f32>,
  @location(5) row0: vec3<f32>, @location(6) row1: vec3<f32>, @location(7) row2: vec3<f32>, @location(8) tangent: vec4<f32>,
  @location(${packedTintAttributes.instanceColor}) instanceColor: vec4<f32>, @location(${packedTintAttributes.vertexTint}) weights: vec2<f32>) -> Vertex {
  return applyPackedTint(buildAffineVertex(point, uv, normal, tint, position, row0, row1, row2, tangent), instanceColor, weights);
}
fn layeredPlacementVertex(vertex: Vertex, tint: vec4<f32>, secondaryUv: vec2<f32>, blend: f32) -> Vertex {
  var result = vertex;
  if (result.material != ${standardPaletteMaterial}.0 && result.material != ${nativePaletteMaterial}.0) {
    result.tint = vec4(linearColor(tint.rgb),tint.a);
  }
  result.decalBlend = blend;
  result.secondaryUv = secondaryUv;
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
  let vertex = buildAffineVertex(point,uv,normal,tint,position,row0,row1,row2,vec4(0.0));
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
  result.decalBlend = blend.x;
  result.uv = uv;
  result.secondaryUv = secondaryUv;
  result.thirdUv = thirdUv;
  result.roadWeights = weights;
  result.roadTangent = tangent;
  result.secondaryTangent = secondTangent;
  if (road.featureFlags.w != 0.0) {
    let n = safeNormalize(normal.xyz);
    let tangent = secondTangent.xyz;
    let bitangent = cross(tangent, n)*secondTangent.w;
    let d = point.xyz - frame.eye.xyz;
    let fade = (1.0-result.decalOpacity)*clamp(1.0-(length(d)-${roadParallaxFadeStartMeters}.0)/${roadParallaxFadeSpanMeters}.0, 0.0, 1.0);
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
${directionalAmbient ? streetDirectionalAmbientShader : ""}
fn shadeSurfaceWithRoom(v: Vertex, sampled: vec4<f32>, textured: bool, layered: bool, normalOverride: vec3<f32>,
    useNormalForShade: bool, interior: vec4<f32>, rasterFacingNormal: bool) -> vec4<f32> {
  var n = surfaceNormalOf(v);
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
      base = srgbColor(linearColor(base) * mix(vec3(1.0), v.tint.rgb, v.tint.a));
    }
    shade = mix(1.0, shade, .55);
  }
  if(interior.a>0.0){base=srgbColor(interior.rgb);}
  var shaded = base * shade;
  if (frame.eye.w != 0.0) {
    n = select(n, normalOverride, dot(normalOverride, normalOverride) > 0.0);
    n = select(n, -n, !rasterFacingNormal && dot(n, toward) < 0.0);
    let skyWeight = n.z * .5 + .5;
    var localSky = frame.skyLight.xyz;
    ${
      directFoliageRays
        ? `
    if (frame.viewport.w==${foliageRayConstants.skyMaterialMode}.0 && layered && !alphaCutout && !alphaBlend && interior.a<=0.0) {
      localSky*=1.0-${foliageRayConstants.terrainSkyStrength}*foliageRayObscurance(v.position,frame.viewport.xy,true);
    }`
        : ""
    }
    var ambient = mix(frame.groundLight.xyz, localSky, skyWeight);
    ${
      directionalAmbient
        ? "let hemisphere = directionalAmbientWeights(v.position,skyWeight); ambient = localSky * hemisphere.x + frame.groundLight.xyz * hemisphere.y;"
        : ""
    }
    ${foliageCoverage ? `if ((u32(frame.viewport.z) & ${streetWebgpuFrameQuality.foliageCoverage}u) != 0u && !alphaCutout && interior.a <= 0.0) { ambient *= 1.0 - groundFoliageObscurance(v.world, n); }` : ""}
    ${overheadOcclusion ? "if (!alphaBlend && !interiorPortalEnabled && interior.a <= 0.0) { ambient *= overheadAmbientMultiplier(v.world, n); }" : ""}
    let incidence = dot(n, frame.sunDirection.xyz);
    var cascade = shadowVisibility(v.world,n,frame.sunDirection.xyz);
    ${
      contactShadowDetail
        ? `
    let contactMode = u32(frame.viewport.z) & ${streetWebgpuFrameQuality.softContact | streetWebgpuFrameQuality.depthContact}u;
    if (contactMode != 0u && incidence > 0.0 && !alphaBlend && !interiorPortalEnabled && interior.a <= 0.0) {
      cascade = softContactVisibility(v.world, n, cascade, (contactMode & ${streetWebgpuFrameQuality.depthContact}u) != 0u);
    }`
        : ""
    }
    ${
      terrainLipShadows
        ? `
    if (shadows.detailActive.y != 0.0 && !alphaCutout && !alphaBlend && layered) {
      let oriented = select(geometricFace, -geometricFace, dot(geometricFace, toward) < 0.0);
      if (dot(oriented, frame.sunDirection.xyz) <= 0.0) {
        cascade = terrainLipsShadowVisibility(v.world, n, max(0.0, incidence), cascade);
      }
    }`
        : ""
    }
    var sunlit = cascade*cloudSunVisibility(v.world);
    ${
      directFoliageRays
        ? `
    if (frame.viewport.w == ${foliageRayConstants.directMaterialMode}.0 && !alphaCutout && !alphaBlend && interior.a <= 0.0) {
      sunlit *= 1.0-${foliageRayConstants.directStrength}*foliageRayObscurance(v.position,frame.viewport.xy,false);
    }`
        : ""
    }
    var light = ambient + frame.sunlight.xyz * (max(0.0, incidence) * sunlit);
    if (alphaCutout && surfaceMaterial.vegetation.w != 0.0) {
      let backlight = max(0.0, -incidence) * smoothstep(${streetLeafBacklight.start}, ${streetLeafBacklight.end}, dot(-toward, frame.sunDirection.xyz));
      light += frame.sunlight.xyz * vec3(${streetLeafBacklight.red}, 1.0, ${streetLeafBacklight.blue}) * (${streetLeafBacklight.strength} * backlight * sunlit);
    }
    var lit = select(linearColor(base), v.tint.rgb, v.material == ${nativePaletteMaterial}.0) * light;
    if (v.material == 78.0 && textured && !layered) {
      let night = 1.0 - smoothstep(-.14, .22, frame.sunDirection.z);
      lit += linearColor(base) * (.16 + night * 1.12);
    }
    shaded = srgbColor(lit / (1.0 + .24 * lit));
    fogColor = mix(frame.horizon.xyz, frame.zenith.xyz, .15 * max(0.0, -toward.z));
    if (farMaterial) {
      let altitude = max(0.0, frame.fog.w - eyeDelta.z * .5 - max(0.0, frame.fog.y)) / max(1.0, frame.fog.z);
      let localDensity = frame.fog.x * exp(-altitude);
      fog = 1.0 - exp(-(distance * (localDensity + .000105) + distance * distance * .000000062));
    }
  }
  if(interiorPortalEnabled&&!insideInteriorPortal(v.position.xy,frame.viewport.xy)){discard;}
  let opacity = sampled.a * v.decalOpacity * (1.0 - surfaceMaterial.normal.w);
  let color = vec4(mix(shaded, fogColor, fog), select(1.0, opacity, alphaBlend));
  // The foliage edge fragment applies its coverage after shading.
  if (foliageEdgePass == ${streetWebgpuFoliageEdgePass.edge}u) { return color; }
  return inspectionOutput(color);
}
fn shadeSurface(v: Vertex, sampled: vec4<f32>, textured: bool, layered: bool, normalOverride: vec3<f32>, useNormalForShade: bool) -> vec4<f32> {
  return shadeSurfaceWithRoom(v,sampled,textured,layered,normalOverride,useNormalForShade,vec4(0.0),false);
}
fn rejectVegetation(v: Vertex) -> bool {
  if (v.vegetationCoverage >= 1.0) { return false; }
  let pixel = vec2(v.position.x, frame.viewport.y - v.position.y);
  let threshold = fract(${streetVegetationDither.scale} * fract(dot(pixel, vec2(${streetVegetationDither.x}, ${streetVegetationDither.y}))));
  return v.vegetationCoverage <= threshold;
}
@fragment fn fragmentNavigation(v: Vertex) -> @location(0) vec4<f32> {
  if(interiorPortalEnabled&&!insideInteriorPortal(v.position.xy,frame.viewport.xy)){discard;}
  return vec4(${streetNavigationStyle.color.join(",")},1.0);
}
fn coveredOverviewCell(world: vec2<f32>, origin: vec2<f32>, mask: u32) -> bool {
  let relative = vec2<i32>(floor((world - origin) / ${CELL}.0));
  let cell = relative & vec2(${overviewTerrainTileSize / CELL - 1});
  let slot = u32(cell.y * ${overviewTerrainTileSize / CELL} + cell.x);
  return (mask & (1u << slot)) != 0u;
}
@fragment fn fragmentOverview(v: Vertex) -> @location(0) vec4<f32> {
  // The overview uniform puts the surface mask and tile origin in the
  // tint words, which this untextured entry point never reads as tint.
  if (coveredOverviewCell(v.world.xy, surfaceMaterial.alternate.xy, surfaceMaterial.flags.y)) { discard; }
  return shadeSurface(v, vec4(1.0), false, false, vec3(0.0), false);
}
@fragment fn fragmentMain(v: Vertex) -> @location(0) vec4<f32> {
${
  bindless
    ? `  let color = getResource<texture_2d<f32>>(v.flags);
  let colorSampler = getResource<sampler>(${streetWebgpuBindless.samplerSlot}u);
  let sampled = textureSample(color, colorSampler, v.uv);`
    : `  let uv = select(v.uv, clamp(v.uv, vec2(0.0), vec2(1.0)), projectedVertex(v));
  let sampled = textureSample(diffuse, baseSampler, uv);`
}
  return shadeOrdinarySurface(v, sampled);
}
fn shadeOrdinarySurface(v: Vertex, sampled: vec4<f32>) -> vec4<f32> {
  let rejectedAlpha = rejectsDiffuse(sampled.a, v);
  let offset=abs(v.world.xy-frame.eye.xy);
  if ((v.material==${streetSkylineMaterial.distant}.0&&max(offset.x,offset.y)<${streetHorizon}.0) ||
      rejectedAlpha || rejectVegetation(v)) { discard; }
  return foliageEdgeColor(shadeSurface(v, sampled, surfaceMaterial.flags.x != 0u, false, vec3(0.0), false),sampled.a);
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
@fragment fn fragmentTerrainCells(v: Vertex) -> @location(0) vec4<f32> {
  return shadeTerrainCell(v);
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
    let rg = textureSample(detailNormal,detailNormalSampler,v.uv).rg;
    let tree = surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authoredTree}u;
    let vehiclePaint = surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.vehiclePaint}u;
    let authored = tree || vehiclePaint || surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authored}u;
    let channels = select(rg,clamp(rg-${vehiclePropPaintNormal.unormCenterOffset},vec2(0.0),vec2(1.0)),vehiclePaint);
    let xy = select((rg*255.0-128.0)/127.0,2.0*channels-1.0,authored);
    let n = surfaceNormalOf(v);
    let axis = v.roadTangent.xyz-n*dot(v.roadTangent.xyz,n);
    if (dot(axis,axis)>.000001 && v.roadTangent.w!=0.0) {
      let tangent = safeNormalize(axis);
      // Tree wind materials interpret the packed tangent sign opposite to ordinary prop maps.
      let handedness = sign(v.roadTangent.w)*select(1.0,-1.0,tree);
      let bitangent = cross(tangent,n)*handedness;
      let scaled = xy*select(1.0,surfaceMaterial.normal.x,authored);
      let slope = select(xy,scaled,vehiclePaint);
      let z = sqrt(max(.0001,1.0-dot(slope,slope)));
      let facing = select(1.0,-1.0,tree && !front);
      normal = safeNormalize(tangent*scaled.x+bitangent*scaled.y+n*(z*facing));
    }
  }
  return normal;
}
@fragment fn fragmentPropNormal(v: Vertex, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
  let sampled = textureSample(diffuse, baseSampler, v.uv);
  let normal = propNormal(v, front);
  if (rejectsDiffuse(sampled.a, v) || rejectVegetation(v)) { discard; }
  let rasterFacingNormal = surfaceMaterial.flags.w == ${streetWebgpuPropNormalMode.authoredTree}u
    && dot(normal,normal)>0.0;
  return foliageEdgeColor(shadeSurfaceWithRoom(v, sampled, surfaceMaterial.flags.x != 0u, false, normal, true, vec4(0.0), rasterFacingNormal),sampled.a);
}
${streetWebgpuInstancePaletteShader}
${streetWebgpuRoadShader}
${streetWebgpuTerrainShader}
${streetWebgpuSurfaceLayersShader}
${streetWebgpuRoomShader}
`;
const mipShader = `
struct Vertex {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
}
@group(0) @binding(0) var previousLevel: texture_2d<f32>;
@group(0) @binding(1) var mipSampler: sampler;
@vertex fn vertexMain(@builtin(vertex_index) index: u32) -> Vertex {
  let points = array(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  let clip = points[index];
  return Vertex(vec4(clip, 0.0, 1.0), clip * vec2(.5, -.5) + .5);
}
@fragment fn fragmentMain(v: Vertex) -> @location(0) vec4<f32> {
  return textureSampleLevel(previousLevel, mipSampler, v.uv, 0.0);
}
`;
type SurfaceState = {
  overviewCoverage?: true;
  reference: number;
  writeMask: number;
  readMask?: number;
  compare?: GPUCompareFunction;
  passOp?: GPUStencilOperation;
  blend?: boolean;
  tint?: boolean;
  frontOnlyDecal?: boolean;
  topology?: GPUPrimitiveTopology;
};
const surfacesByKind = {
  object: { reference: objectReceiver, writeMask: surfaceReceiver },
  navigation: { reference: 0, writeMask: 0, topology: "line-list" },
  road: { reference: groundReceiver, writeMask: surfaceReceiver },
  terrain: { reference: terrainReceiver, writeMask: surfaceStencil },
  terrainFallback: {
    reference: terrainReceiver,
    readMask: terrainCoverage,
    writeMask: surfaceStencil,
    compare: "not-equal",
  },
  fill: {
    reference: 0,
    readMask: surfaceStencil,
    writeMask: terrainReceiver,
    compare: "equal",
    passOp: "invert",
  },
  overview: {
    reference: 0,
    readMask: surfaceStencil,
    writeMask: terrainReceiver,
    compare: "equal",
    passOp: "invert",
    overviewCoverage: true,
  },
  groundDecal: {
    reference: groundReceiver,
    readMask: groundReceiver,
    writeMask: 0,
    compare: "equal",
    blend: true,
  },
  decal: { reference: 0, writeMask: 0, blend: true },
  groundPaletteDecal: {
    reference: groundReceiver,
    readMask: groundReceiver,
    writeMask: 0,
    compare: "equal",
    blend: true,
    tint: true,
  },
  paletteDecal: { reference: 0, writeMask: 0, blend: true, tint: true },
  frontDecal: { reference: 0, writeMask: 0, blend: true, frontOnlyDecal: true },
  frontPaletteDecal: { reference: 0, writeMask: 0, blend: true, tint: true, frontOnlyDecal: true },
} as const satisfies Record<string, SurfaceState>;
export type StreetWebgpuSurface = keyof typeof surfacesByKind;
const decalBlend: GPUBlendState = {
  color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
  alpha: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
};
type LayeredPipeline = "road" | "terrain" | "static" | "decal" | "compactDecal" | "room";
type SkylinePipeline = (
  state: StreetSkylineStencil,
  singleSided: boolean,
  cutout: boolean,
) => GPURenderPipeline;
type FoliageEdgePass =
  (typeof streetWebgpuFoliageEdgePass)[keyof typeof streetWebgpuFoliageEdgePass];
type FoliageEdgePipeline = (base: GPURenderPipeline, pass: FoliageEdgePass) => GPURenderPipeline;
type SurfacePipeline = GPURenderPipeline | (() => GPURenderPipeline);
type SurfacePipelines = ReadonlyMap<StreetWebgpuSurface, SurfacePipeline[]>;
type BindlessOpaque = {
  textures: StreetWebgpuTextureTable;
  pipelines: readonly [GPURenderPipeline, GPURenderPipeline];
};
type PendingTerrain = StreetTerrainBatchInput & { handle: StreetTextureHandle };
type OrderedMeshSurface = "object" | "terrain" | "groundDecal" | "groundPaletteDecal";
type OrderedMeshInput = StreetTerrainBatchInput & {
  surface: OrderedMeshSurface;
  geometry: GpuGeometry;
  pipeline: GPURenderPipeline;
  material: GpuDiffuse;
  textureShape: string;
  cutout: boolean;
};
type OrderedMeshResident = StreetTerrainCellBatch & {
  inputs: readonly OrderedMeshInput[];
  group: GPUBindGroup;
  geometryBytes: number;
  pages: readonly OrderedMeshPage[];
  count: number;
  frame: number;
};
type OrderedMeshArray = NonNullable<ReturnType<typeof planTerrainCellBatch>>["arrays"][number];
type OrderedMeshPage = {
  texture: GPUTexture;
  shape: string;
  bytes: number;
  capacity: number;
  sources: OrderedMeshArray["sources"];
  references: number;
};
type PendingTerrainDraw = PendingTerrain & { kind: "batch"; fallback?: () => void };
type LayeredTerrainBindings = {
  views: readonly GPUTextureView[];
  words: Uint32Array;
  matches?: WeakMap<LayeredTerrainBindings, boolean>;
  tableRows?: WeakMap<GPUTexture, TerrainTableMaterial>;
  tintSampler: GPUSampler;
  maskSampler: GPUSampler;
  surfaceSampler: GPUSampler;
  sectorPage: boolean;
  roadMaterial: boolean;
};
type PreparedLayeredTerrain = {
  kind: "layered";
  mesh: StreetChunk;
  geometry: GpuGeometry;
  first: number;
  count: number;
  spans: number;
  singleSided: boolean;
  atlasIndex: number;
  pipeline: GPURenderPipeline;
  road: GPUBindGroup;
  material: GpuDiffuse;
  diffuse?: GPUTexture;
  bindings: LayeredTerrainBindings;
};
type PendingTerrainEntry =
  | PendingTerrainDraw
  | PreparedLayeredTerrain
  | { kind: "fallback"; paint: () => void };

type ResidentTerrainTable = TerrainTableAllocation & {
  frame: number;
  inputs: readonly TerrainTableInput[];
  origin: readonly [number, number, number];
  surfaceSampler: GPUSampler;
  indexCount: number;
  indexRevision: number;
  indexScratch?: Uint32Array<ArrayBuffer>;
  geometryBytes: number;
  group: GPUBindGroup;
  camera?: { live: GPUBindGroup; batch: GPUBindGroup };
};
type ResidentTerrainBatch = StreetTerrainCellBatch & {
  inputs: readonly StreetTerrainBatchInput[];
  group: GPUBindGroup;
  surface: GPUBindGroup;
  indexCount: number;
  geometryBytes: number;
  textureBytes: number;
  texturesForInspection: readonly GPUTexture[];
  roadViews: (GPUTextureView | undefined)[];
  roadTextures: Set<GPUTexture>;
  roadBindingsDirty?: true;
  indexInputsDirty?: true;
  origin: readonly [number, number, number];
  atlasOrigins: GPUBuffer;
  camera?: { live: GPUBindGroup; batch: GPUBindGroup };
  indexScratch?: Uint32Array<ArrayBuffer>;
  indexRevision: number;
  vertexCount: number;
  atlasOriginCount: number;
  arraySources: { texture: GPUTexture; mip: number }[][];
  lastFrame?: number;
  invalid?: true;
};

type GpuGeometry = {
  vertices: GPUBuffer;
  mutableVertices?: Float32Array<ArrayBuffer>;
  overview?: { mask: number; x: number; y: number; buffer: GPUBuffer; group: GPUBindGroup };
  palettePlacements?: GPUBuffer;
  paletteGroups?: Map<SurfaceInstancePalette, GpuInstancePalette>;
  packedVegetationTint?: GPUBuffer;
  road?: GPUBuffer;
  decal?: GPUBuffer;
  bands?: { points: GPUBuffer; shape: GPUBuffer };
  poses?: GPUBuffer;
  visiblePoses?: {
    buffer: GPUBuffer;
    source: Float32Array<ArrayBuffer>;
    stride: number;
    ranges: NonNullable<StreetWebgpuPropInputs["ranges"]>;
    count: number;
    frame: number;
    revision: number;
  };
  canopyRemap?: {
    buffer: GPUBuffer;
    group: GPUBindGroup;
    ranges: NonNullable<StreetWebgpuPropInputs["ranges"]>;
    count: number;
    frame: number;
  };
  tangents?: GPUBuffer;
  indices: GPUBuffer;
  terrainIndices?: { buffer: GPUBuffer; ranges: readonly StreetTerrainIndexRange[]; frame: number };
  fillIndices?: GpuGeometry["terrainIndices"];
  indexFormat: GPUIndexFormat;
  bytes: number;
  frame: number;
  placedDecalBytes?: number;
};
type GpuInstancePalette = { table: GPUBuffer; mask: GPUTextureView; group: GPUBindGroup };
type AlternateTint = readonly [number, number, number, number];
const untintedWear = [0, 0, 0, 0] as const satisfies AlternateTint;
type GpuDiffuse = {
  texture: GPUTexture;
  view: GPUTextureView;
  group: GPUBindGroup;
  bytes: number;
  frame: number;
  sourceKey?: string;
  objectFrame?: number;
  surfaceFrame?: number;
  coarseProp?: true;
  ordinaryDirect?: true;
  alternateGroups?: WeakMap<AlternateTint, GPUBindGroup>;
  subtleWearGroups?: WeakMap<AlternateTint, GPUBindGroup>;
  propGroups?: WeakMap<GPUTextureView, Map<string, GPUBindGroup>>;
};
export type ResolvedOpaqueDraw = {
  mesh: StreetChunk;
  first: number;
  count: number;
  geometry: GpuGeometry;
  pipeline: GPURenderPipeline;
  group: GPUBindGroup;
  texture: StreetTextureHandle | null;
  diffuse: GpuDiffuse;
  material: GpuDiffuse;
  normalHandle?: StreetTextureHandle;
  normal?: GpuDiffuse;
  prop?: StreetWebgpuPropInputs;
  tangents?: GPUBuffer;
  mip: number;
  singleSided: boolean;
  cutout: boolean;
  qualityRevision: number;
};
type ColorMip = { firstMip: number; slots: readonly number[] };
const fourLayerColorSlots = [1, 2, 3, 4] as const;
const sectorColorSlots = [1] as const;
const pairedColorSlots = [0, 1] as const;
type PropVertexMode =
  | "ordinary"
  | "rigid"
  | "normal"
  | "rigidNormal"
  | "rigidPalette"
  | "rigidPaletteNormal"
  | "maskedPalette"
  | "maskedPaletteNormal"
  | "affine"
  | "affineNormal"
  | "packedTint"
  | "packedTintNormal";
export type StreetFocusCutoutDraw = {
  canopy?: StreetCanopyFocusShape;
  first: number;
  count: number;
  ranges?: StreetWebgpuPropInputs["ranges"];
};

export type StreetMeshDebugDraw = {
  color: GPUTextureView;
  cutout?: true;
  instanced?: true;
  first: number;
  count: number;
  ranges?: StreetWebgpuPropInputs["ranges"];
};

export type StreetWebgpuPropInputs = {
  ranges?: readonly Pick<InstanceTile, "first" | "count">[];
  fullPalette?: boolean;
  maskedPalette?: {
    mask: StreetTextureHandle;
    maskScale: number;
    backBlend: number;
  };
  normal?: StreetTextureHandle;
  strength?: number;
  vehiclePaintNormal?: boolean;
  instancePalette?: {
    source: SurfaceInstancePalette;
    mask?: StreetTextureHandle;
    maskScale: number;
    backBlend: number;
  };
  vegetationFade?: readonly [near: number, far: number, linear: number];
  foliageLighting?: boolean;
  diffuseCutout?: StreetDiffuseCutout;
  grassCoverageGain?: number;
};
const nativeCanopySource = (key: string | undefined) =>
  Boolean(key?.startsWith(nativeCanopyAtlasPrefix));
const atlasMinimumMipSide = 16;
type GpuDetailArray = {
  texture: GPUTexture;
  view: GPUTextureView;
  bytes: number;
  frame: number;
  sourceIds: readonly number[];
};
type ShadowMaskInput = { shadowOf: StreetTextureHandle };
type SkylineAtlasInput = { skylineOf: StreetTextureHandle };
type DetailedCanopyInput = { canopyDetailOf: StreetTextureHandle };
type NativeTextureInput =
  | StreetTextureHandle
  | ShadowMaskInput
  | SkylineAtlasInput
  | DetailedCanopyInput;
type GpuTextureSource = {
  screenUpgrade?: true;
  format: GPUTextureFormat;
  levels: {
    width: number;
    height: number;
    bytes: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>;
  }[];
  blockSide: number;
  blockBytes: number;
  sourceBytes: number;
  sourceKey?: string;
  bytes: number;
  mipLevelCount: number;
  frame: number;
  firstGroundUploadFrame?: number;
  cube?: true;
  tileLayout?: StreetBlockTexture["tileLayout"];
  expandRgbaMips?: true;
};

function isDirectMaterialTexture(source: GpuTextureSource) {
  return (
    source.sourceKey?.startsWith("0x") === true &&
    !source.cube &&
    !source.tileLayout &&
    !source.expandRgbaMips &&
    source.levels.length === source.mipLevelCount &&
    source.bytes <= streetWebgpuTextureAdmission.maximumDirectTextureBytes
  );
}

export class StreetWebgpuPreview {
  private orderedSurfacePipelines?: ReadonlyMap<
    OrderedMeshSurface,
    NonNullable<StreetWebgpuPreview["terrainCellBatchPipeline"]>
  >;
  private pendingOrderedMeshes?: OrderedMeshInput[];
  private readonly orderedMeshCache = new Map<StreetChunk, Map<number, OrderedMeshResident>>();
  private readonly orderedMeshPages = new Set<OrderedMeshPage>();
  private orderedMeshTextureBytes = 0;
  private orderedMeshBuilds = 0;
  private terrainCellBatchPipeline?: {
    layout: GPUBindGroupLayout;
    variants: readonly GPURenderPipeline[];
  };
  private unifiedTerrainPipeline?: {
    layout: GPUBindGroupLayout;
    variants: readonly GPURenderPipeline[];
  };
  private readonly layeredTerrainBindings = new WeakMap<GPUBindGroup, LayeredTerrainBindings>();
  private readonly terrainRoadRows = new WeakMap<GPUBindGroup, StreetTerrainRoadRow>();
  private readonly layeredViewTextures = new WeakMap<GPUTextureView, GPUTexture>();
  private pendingTerrain?: { draws: PendingTerrainEntry[]; allowBuild: boolean };
  private terrainBatchesMayBuild = false;
  private terrainCellBatch?: ResidentTerrainBatch;
  private seabedBatch?: {
    meshes: readonly StreetChunk[];
    vertices: GPUBuffer;
    indices: GPUBuffer;
    indexCount: number;
    geometryBytes: number;
    frame: number;
  };
  private overviewBatchPipeline?: { layout: GPUBindGroupLayout; pipeline: GPURenderPipeline };
  private overviewBatch?: {
    frame: number;
    origin: readonly [number, number, number];
    blocks: Map<StreetChunk, { base: number; row: number }>;
    vertices: GPUBuffer;
    tileIds: GPUBuffer;
    indices: GPUBuffer;
    coverage: GPUBuffer;
    group: GPUBindGroup;
    vertexCount: number;
    geometryBytes: number;
    draw?: { meshes: readonly StreetChunk[]; masks: readonly number[]; count: number };
  };
  private readonly terrainTableBatches = new Set<ResidentTerrainTable>();
  private terrainTableTextureBytes = 0;
  private readonly terrainTableTextures = new Map<
    GPUTexture,
    { references: number; bytes: number }
  >();
  private terrainTableSurface?: GPUBindGroup;
  private readonly ordinaryTerrainTableRows = new WeakMap<
    GPUTexture,
    Map<number, TerrainTableMaterial>
  >();
  private readonly projectedRoadTableRows = new WeakMap<
    StreetTerrainRoadRow,
    WeakMap<GPUTexture, Map<number, TerrainTableMaterial>>
  >();
  private readonly terrainTableSources = new WeakMap<GPUTextureView, TerrainTableTexture>();
  private readonly terrainTableDetailSources = new WeakMap<GPUTextureView, GPUTexture>();
  private terrainTablePipeline?: {
    layout: GPUBindGroupLayout;
    variants: readonly GPURenderPipeline[];
    arrayBindings: readonly number[];
  };
  private retiredTerrainTextures?: GPUTexture[];
  private canopyAtlasKeys: ReadonlySet<string> = new Set();
  private visibleCanopyAtlasRank = new Map<string, number>();
  private canopyAtlasSourceBytes = 0;
  private readonly rejectedCanopySources = new WeakMap<
    NativeTextureInput,
    { sourceKey: string; bytes: number }
  >();
  private canopyAtlasTextureBytes = 0;
  private reclaimCanopyAtlasBytes = 0;
  private readonly canopyAtlasReclaims = new Map<
    NativeTextureInput,
    { key: string; bytes: number }
  >();
  private skyMotion?: StreetWebgpuSkyMotion;
  private canopyBandIndices?: GPUBuffer;
  private canopyRemapScratch = new Uint32Array(0);
  private instancePreparation?: StreetVisibleInstances<GpuGeometry>;
  private prepareInstancesThisFrame = false;
  private garageInstancePreparation = false;
  private instanceMotionSample?: StreetInstanceMotionSample;
  private previousInstanceView?: { camera: StreetStreamView; time: number };
  private instancePreparationWake?: () => void;
  private visiblePoseRevision = 0;
  private readonly instanceDrawStats = { uploadedBytes: 0, uploads: 0, hits: 0, savedDraws: 0 };
  private canopyEnvironment?: StreetWebgpuCanopyEnvironment;
  private readonly canopyParameters = new WeakMap<
    StreetChunk,
    {
      buffer: GPUBuffer;
      group: GPUBindGroup;
      signature: string;
      hasExtents: boolean;
    }
  >();
  private nearShadow?: StreetShadowSample;
  private detailShadow?: StreetShadowSample;
  private overheadOcclusion?: StreetShadowSample;
  private distantShadow?: StreetShadowSample;
  private readonly geometry = new Map<StreetChunk, GpuGeometry>();
  private staticSpanQualityRevision = 0;
  private staticSpanCapture?: { mesh: StreetChunk; draw?: ResolvedOpaqueDraw };
  private readonly oceanDrawBatch = new StreetOceanDrawBatch();
  private readonly textures = new Map<NativeTextureInput, GpuDiffuse>();
  private readonly textureAdmission?: StreetWebgpuTextureAdmission<NativeTextureInput, GpuDiffuse>;
  private readonly textureRecoveryLeases = new StreetWebgpuTextureRecoveryLeases<
    StreetTextureHandle,
    GpuTextureSource
  >();
  private readonly ordinaryTextureDraws = new WeakSet<StreetTextureHandle>();
  private textureAdmissionWake?: () => void;
  private textureReloadRecipe?: (handle: StreetTextureHandle) => object | undefined;
  private geometryEvictionListener?: (owner: string) => void;
  private readonly detailArrays = new Map<string, GpuDetailArray>();
  private readonly parallaxControlViews = new WeakMap<GPUTexture, GPUTextureView>();
  private readonly detailIds = new WeakMap<StreetTextureHandle, number>();
  private nextDetailId = 0;
  private geometryBytes = 0;
  private placedDecalGeometryBytes = 0;
  private placedDecalSources: ReadonlySet<string> = new Set();
  private textureBytes = 0;
  private readonly textureSources = new Map<NativeTextureInput, GpuTextureSource>();
  private readonly skylineAtlasInputs = new Map<StreetTextureHandle, SkylineAtlasInput>();
  private readonly missingSkylineAtlasInputs = new Set<StreetTextureHandle>();
  private readonly detailedCanopyInputs = new WeakMap<StreetTextureHandle, DetailedCanopyInput>();
  private readonly missingDetailedCanopyInputs = new Set<StreetTextureHandle>();
  private skylineAtlasKeys: ReadonlyMap<string, number> = new Map();
  private skylineAtlasSourceBytes = 0;
  private skylineAtlasTextureBytes = 0;
  private reclaimSkylineAtlasBytes = 0;
  private readonly shadowMaskInputs = new Map<StreetTextureHandle, ShadowMaskInput>();
  private nearShadowMasks: ReadonlySet<StreetTextureHandle> = new Set();
  private nearCanopyShadows: ReadonlySet<StreetTextureHandle> = new Set();
  private packedCanopyWanted = new Set<StreetTextureHandle>();
  private packedCanopyWantedBytes = 0;
  private packedCanopyBytes = 0;
  private packedCanopyUniform?: GPUBuffer;
  private readonly packedCanopyCosts = new WeakMap<StreetTextureHandle, number>();
  private readonly packedCanopies = new Map<
    StreetTextureHandle,
    { texture: GPUTexture; group: GPUBindGroup; bytes: number }
  >();
  private distantCanopyShadows: ReadonlySet<StreetTextureHandle> = new Set();
  private distantShadowMasks: ReadonlySet<StreetTextureHandle> = new Set();
  private shadowMaskSourceBytes = 0;
  private shadowMaskTextureBytes = 0;
  private reclaimShadowMaskBytes = 0;
  private shadowMaskDeferred = false;
  private drawingShadowGeometry = false;
  private shadowGeometryReclaimPending = false;
  private shadowGeometryUploadDeferred = false;
  private shadowRetry = false;
  private readonly missingShadowTextures = new WeakSet<NativeTextureInput>();
  private textureSourceBytes = 0;
  private surfaceSourceKeys: ReadonlySet<string> = new Set();
  private compactMaterialSides: ReadonlyMap<string, number> = new Map();
  private coarsePropKeys: ReadonlySet<string> = new Set();
  private coarsePropBytes = 0;
  private earlySurfaceSourceKeys: ReadonlySet<string> = new Set();
  private foregroundSourceKeys: ReadonlySet<string> = new Set();
  private foregroundTerrainPages: readonly StreetTextureHandle[] = [];
  private foregroundTerrainPage?: StreetTextureHandle;
  private groundSourceKeys: ReadonlySet<string> = new Set();
  private meshSourceKeys: ReadonlySet<string> = new Set();
  private frame = 0;
  private framesInFlight = 0;
  private wakeFrame?: () => void;
  private worldOrigin: readonly [number, number, number] = [0, 0, 0];
  private readonly atlasIndices = new Map<StreetChunk, number>();
  private atlasOrigins?: GPUBuffer;
  private atlasData = new Float32Array(0);
  private cameraGroup?: GPUBindGroup;
  private readonly interiorClips: StreetWebgpuInteriorClips;
  private readonly cameraGroups: GPUBindGroup[] = [];
  private foliageRayMask?: GPUTexture;
  private foliageRayMaskView?: GPUTextureView;
  private foliageRayViewKey?: string;
  private foliageRaySampleKey?: string;
  private foliageRaySampleApplied = false;
  private foliageRayWarmup = false;
  private portalIndex = 0;
  private boundPortalIndex = 0;
  private geometryUploadBytes = 0;
  private initialSceneReady = false;
  private textureUploadBytes = 0;
  private deferredUpload = false;
  private reclaimGeometryBytes = 0;
  private sceneDraws?: StreetSceneDraws;
  private onSceneDraws?: (counts: Readonly<StreetSceneDraws>) => void;
  private terrainDebugDraws?: { encoding: Set<StreetChunk>; submitted: Set<StreetChunk> };
  private meshMap?: StreetWebgpuMeshMap;
  private meshDebugDraws?: {
    encoding: Map<StreetChunk, StreetMeshDebugDraw[]>;
    submitted: Map<StreetChunk, StreetMeshDebugDraw[]>;
  };
  private reclaimTextureBytes = 0;
  private reclaimReloadedTextureBytes = 0;
  private reclaimForegroundTextureBytes = 0;
  private pendingPriorityTextures = new Set<NativeTextureInput>();
  private readonly missingTextureInputs = new Set<StreetTextureHandle>();
  private readonly missingVisibleColorInputs = new Set<StreetTextureHandle>();
  private readonly reloadedTextureInputs = new WeakSet<NativeTextureInput>();
  private residentEarlyTextures = new Set<NativeTextureInput>();
  private depth?: GPUTexture;
  private depthView?: GPUTextureView;
  private opaqueOcclusion?: StreetWebgpuOcclusion;
  private recordFocusCutout?: (mesh: StreetChunk, draw: StreetFocusCutoutDraw) => void;
  private solidOcclusion?: { sampler: StreetWebgpuOcclusion; target: StreetWebgpuSolidDepth };
  private solidFrame?: {
    eye: [number, number, number];
    draws: StreetSolidDepthDraw[];
    nearby: WeakMap<StreetChunk, boolean>;
    shell?: readonly StreetChunk[];
  };
  private waterFrame?: {
    color: GPUTexture;
    camera: StreetStreamView;
    lighting?: StreetLighting;
    shadowGroup?: GPUBindGroup;
  };
  private waterTime = 0;
  private drewWater = false;
  private encoder?: GPUCommandEncoder;
  private mipEncoder?: GPUCommandEncoder;
  private pass?: GPURenderPassEncoder;
  private pipeline?: GPURenderPipeline;
  private boundGeometry?: GpuGeometry;
  private auxiliaryVertexPass?: GPURenderPassEncoder;
  private readonly auxiliaryVertexBuffers: GPUBuffer[] = [];
  private roadGroup?: GPUBindGroup;
  private readonly layeredMaterials = new WeakMap<
    object,
    {
      views: GPUTextureView[];
      mode: string;
      tintSampler: GPUSampler;
      maskSampler: GPUSampler;
      surfaceSampler: GPUSampler;
      group: GPUBindGroup;
    }[]
  >();
  private readonly roomMaterials = new WeakMap<
    StreetRoomMaterial,
    { views: GPUTextureView[]; projection: boolean; glass: boolean; group: GPUBindGroup }
  >();
  private diffuse?: GPUBindGroup;
  private stencilReference?: number;
  private bridgeCoverage?: ReadonlyMap<StreetChunk, number>;
  private readonly frameUniform = new Float32Array(streetWebgpuFrameFloats);
  private ready = false;
  private disposed = false;
  private quality: StreetWebgpuQualityOptions = {};
  private readonly colorMipMaterials = new WeakMap<GpuDiffuse, Map<number, GpuDiffuse>>();
  private readonly distanceMipSelections = new WeakMap<
    StreetChunk,
    { frame: number; mip: number }
  >();
  private inspection?: StreetFrameInspector;
  private inspectionImageReaders?: ((value: Blob | null) => void)[];
  private inspectionReader?: StreetFrameInspectorTextureReader;
  private readonly maskedPaletteGroups = new WeakMap<GPUTextureView, GPUBindGroup>();
  private inspectionDescriptors?: WeakMap<GPURenderPipeline, GPURenderPipelineDescriptor>;
  private readonly inspectionLayers = new WeakMap<GPUBindGroup, readonly GPUTexture[]>();

  private frameInspection() {
    return (this.inspection ??= new StreetFrameInspector(
      this.device,
      (pipeline) =>
        this.inspectionDescriptors?.get(pipeline) ?? this.water.inspectionDescriptor(pipeline),
      (pipeline) => {
        const waterTint = this.water.tintDescriptor(pipeline);
        if (waterTint) return waterTint;
        const original = this.inspectionDescriptors?.get(pipeline);
        const fragment = original?.fragment;
        if (!original || !fragment) return;
        const targets = Array.from(fragment.targets);
        const target = targets[0];
        if (targets.length !== 1 || target?.blend !== decalBlend) return;
        return {
          ...original,
          label: "Explore blended priority tint",
          fragment: {
            ...fragment,
            constants: { ...fragment.constants, inspectionPremultiply: 1 },
            targets: [
              {
                ...target,
                blend: {
                  color: { ...decalBlend.color, srcFactor: "constant" },
                  alpha: decalBlend.alpha,
                },
              },
            ],
          },
        };
      },
    ));
  }

  captureFrameInspection(listener: Parameters<StreetFrameInspector["capture"]>[0]) {
    this.frameInspection().capture(listener);
  }

  setFrameInspectionView(view: StreetInspectionView, onUnavailable?: () => void) {
    this.frameInspection().setView(view, onUnavailable);
  }

  setStreamingTints(tints?: StreetStreamingTints) {
    if (tints) this.frameInspection().setStreamingTints(tints);
    else this.inspection?.setStreamingTints();
  }

  frameInspectionBounds() {
    return "getBoundingClientRect" in this.canvas
      ? this.canvas.getBoundingClientRect()
      : new DOMRect(0, 0, this.canvas.width, this.canvas.height);
  }

  captureFrameInspectionImage() {
    const canvas = this.canvas;
    return "toBlob" in canvas
      ? new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"))
      : canvas.convertToBlob({ type: "image/png" });
  }

  captureNextFrameInspectionImage(redraw: () => void) {
    if (this.disposed) return Promise.resolve(null);
    return new Promise<Blob | null>((resolve) => {
      (this.inspectionImageReaders ??= []).push(resolve);
      redraw();
    });
  }

  pickFrameInspectionRegion(region: StreetInspectionRegion, redraw: () => void) {
    return this.frameInspection().pick(region, redraw);
  }

  cancelFrameInspectionPick() {
    this.inspection?.cancelProbe();
  }

  clearFrameInspection() {
    this.inspection?.clear();
  }

  async previewFrameTexture(
    id: string,
    layer: number,
    mip: number,
    aspect: "color" | "alpha" = "color",
  ) {
    const texture = this.inspection?.source(id);
    if (!texture || this.disposed)
      throw Error("Texture is no longer resident. Capture the frame again.");
    this.inspectionReader ??= new StreetFrameInspectorTextureReader(this.device);
    return this.inspectionReader.read(texture, { layer, mip, aspect });
  }

  private antialiasingPass?: StreetWebgpuAntialiasingPass;
  private workerFrameListener?: (time: number) => void;
  private antialiasingFrame?: {
    destination: GPUTexture;
    mode: Exclude<StreetWebgpuAntialiasing, "off">;
  };

  private constructor(
    private readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    private readonly context: GPUCanvasContext,
    private readonly device: GPUDevice,
    private readonly camera: GPUBuffer,
    private readonly cameraLayout: GPUBindGroupLayout,
    private readonly foliageCoverage: StreetWebgpuFoliageCoverage | undefined,
    private readonly directionalAmbient: StreetWebgpuDirectionalAmbient | undefined,
    private readonly textureLayout: GPUBindGroupLayout,
    private readonly propTextureLayout: GPUBindGroupLayout,
    private readonly propPaletteLayout: GPUBindGroupLayout,
    private readonly maskedPaletteLayout: GPUBindGroupLayout,
    private readonly sampler: GPUSampler,
    private readonly clampSampler: GPUSampler,
    private readonly roadSurfaceSampler: GPUSampler,
    private readonly vegetationColorSampler: GPUSampler,
    private readonly hasDiffuse: GPUBuffer,
    private readonly redShadowMask: GPUBuffer | undefined,
    private readonly pipelines: SurfacePipelines,
    private readonly bindless: BindlessOpaque | undefined,
    private readonly skylinePipeline: SkylinePipeline,
    private readonly bridgeCoveragePipeline: (
      base: GPURenderPipeline,
      mask: number,
    ) => GPURenderPipeline,
    private readonly propPipelines: ReadonlyMap<PropVertexMode, SurfacePipeline[]>,
    private readonly foliageEdgePipeline: FoliageEdgePipeline,
    private readonly rigidDecalPipelines: SurfacePipelines,
    private readonly roadPipelines: SurfacePipelines,
    private readonly terrainPipelines: SurfacePipelines,
    private readonly staticPipelines: SurfacePipelines,
    private readonly layeredDecalPipelines: SurfacePipelines,
    private readonly compactDecalPipelines: SurfacePipelines,
    private readonly placedLayeredDecals: ReadonlyMap<"rigid" | "affine", SurfacePipelines>,
    private readonly roadLayout: GPUBindGroupLayout,
    private readonly roomPipelines: SurfacePipelines,
    private readonly roomLayout: GPUBindGroupLayout,
    private readonly mipPipelines: ReadonlyMap<GPUTextureFormat, GPURenderPipeline>,
    private readonly mipSampler: GPUSampler,
    private readonly compactMip: StreetWebgpuCompactMip,
    private readonly blockUntile: StreetWebgpuBlockUntile,
    private readonly vertexPacker: StreetWebgpuVertexPacker,
    private readonly fallback: GpuDiffuse,
    private readonly emptyDetailArray: GPUTextureView,
    private readonly canopyPipeline: GPURenderPipeline,
    private readonly canopyLayout: GPUBindGroupLayout,
    private readonly canopyRemap:
      | { layout: GPUBindGroupLayout; pipeline: GPURenderPipeline }
      | undefined,
    private readonly shadows: StreetWebgpuShadows | undefined,
    readonly supportsLocalShadowDetail: boolean,
    readonly supportsOverheadOcclusion: boolean,
    readonly supportsDirectFoliageRays: boolean,
    private readonly sky: StreetWebgpuSky,
    private readonly water: StreetWebgpuWater,
    private readonly waterReflection: StreetWebgpuWaterReflection,
    private readonly contactShadows: StreetWebgpuContactShadows,
    private readonly foliageRays: StreetWebgpuFoliageRays | undefined,
    private readonly portalPipeline: (base: GPURenderPipeline) => GPURenderPipeline,
    private readonly residency: (typeof streetWebgpuResidency)[StreetWebgpuResidency],
    private readonly onError: (message: string) => void,
  ) {
    this.interiorClips = new StreetWebgpuInteriorClips(device);
    // Finite presets retain their existing synchronous admission accounting.
    if (!Number.isFinite(residency.textureBytes)) {
      this.textureAdmission = new StreetWebgpuTextureAdmission(
        device,
        (bytes) => this.reclaimTextureAdmission(bytes),
        () => this.textureAdmissionWake?.(),
        (error) =>
          this.fail(
            error && typeof error === "object" && "message" in error
              ? String(error.message)
              : String(error),
          ),
      );
    }
    device.addEventListener("uncapturederror", (event) => {
      event.preventDefault();
      this.fail(event.error.message);
    });
    void device.lost.then((info) => this.fail(info.message || "The WebGPU device was lost."));
  }

  static async requestCompatibleAdapter() {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter || adapter.info.isFallbackAdapter)
      throw Error("A hardware WebGPU adapter is unavailable.");
    if (!adapter.features.has("texture-compression-bc"))
      throw Error("The WebGPU adapter lacks BC texture compression.");
    return adapter;
  }

  static async create(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    onError: (message: string) => void,
    residency: StreetWebgpuResidency,
    adapter: GPUAdapter,
    enableBindless: boolean,
    quality?: StreetWebgpuQualityOptions,
  ) {
    const context = canvas.getContext("webgpu");
    if (!context) throw Error("The WebGPU canvas is unavailable.");
    const shadowTextureSlots =
      streetWebgpuRoadTextureBindings + 1 + streetWebgpuShadowMapTextureCount;
    const maxTextureSlots = adapter.limits.maxSampledTexturesPerShaderStage;
    const localShadowTextureSlots = shadowTextureSlots + streetWebgpuLocalShadowMapTextureCount;
    const supportsLocalShadowDetail =
      maxTextureSlots >= localShadowTextureSlots &&
      adapter.limits.maxTextureDimension2D >= streetLocalShadow.textureSize;
    const localShadows = supportsLocalShadowDetail;
    const supportsOverheadOcclusion =
      supportsLocalShadowDetail &&
      maxTextureSlots >= localShadowTextureSlots + streetWebgpuLocalShadowMapTextureCount;
    const overheadOcclusion = supportsOverheadOcclusion;
    const receiveShadows = maxTextureSlots >= shadowTextureSlots;
    const activeShadowTextureSlots =
      shadowTextureSlots +
      (Number(localShadows) + Number(overheadOcclusion)) * streetWebgpuLocalShadowMapTextureCount;
    const supportsDirectFoliageRays =
      !rendererReview.ambientOcclusion && maxTextureSlots > activeShadowTextureSlots;
    const supportsTerrainLipShadows =
      localShadows &&
      maxTextureSlots >=
        activeShadowTextureSlots +
          Number(supportsDirectFoliageRays) +
          streetWebgpuLocalShadowMapTextureCount;
    const bindlessFeature = streetWebgpuBindless.feature as GPUFeatureName;
    const useBindless = enableBindless && adapter.features.has(bindlessFeature);
    const requiredFeatures: GPUFeatureName[] = ["texture-compression-bc"];
    if (useBindless) requiredFeatures.push(bindlessFeature);
    if (adapter.features.has("timestamp-query")) requiredFeatures.push("timestamp-query");
    const otherTerrainTextures =
      1 +
      Number(supportsDirectFoliageRays) +
      (receiveShadows ? streetWebgpuShadowMapTextureCount : 0) +
      (Number(localShadows) + Number(overheadOcclusion) + Number(supportsTerrainLipShadows)) *
        streetWebgpuLocalShadowMapTextureCount;
    const device = await adapter.requestDevice({
      requiredFeatures,
      requiredLimits:
        receiveShadows || rendererReview.layeredTerrainTable
          ? {
              maxSampledTexturesPerShaderStage: rendererReview.layeredTerrainTable
                ? maxTextureSlots
                : streetWebgpuRoadTextureBindings + otherTerrainTextures,
            }
          : undefined,
    });
    let opaqueModule: GPUShaderModule | undefined;
    try {
      const format = navigator.gpu.getPreferredCanvasFormat();
      const sky = await StreetWebgpuSky.create(device, format, quality);
      const foliageCoverage = new StreetWebgpuFoliageCoverage(device);
      const directionalAmbient = new StreetWebgpuDirectionalAmbient(
        device,
        quality?.directionalGroundOcclusion === true,
      );
      const opaqueCode = shader(
        receiveShadows,
        false,
        !!foliageCoverage,
        localShadows,
        !!directionalAmbient,
        overheadOcclusion,
        localShadows,
        supportsDirectFoliageRays,
        supportsTerrainLipShadows,
      );
      const module = (opaqueModule = device.createShaderModule({
        label: "Explore opaque preview",
        code: opaqueCode,
      }));
      const camera = device.createBuffer({
        size: streetWebgpuFrameFloats * Float32Array.BYTES_PER_ELEMENT,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const cameraLayout = device.createBindGroupLayout({
        entries: [
          {
            binding: 0,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform" },
          },
          { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
          ...(supportsDirectFoliageRays
            ? [
                {
                  binding: foliageRayConstants.materialMaskBinding,
                  visibility: GPUShaderStage.FRAGMENT,
                  texture: { sampleType: "float" as const },
                },
              ]
            : []),
          {
            binding: 2,
            visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage" },
          },
          {
            binding: streetWebgpuInteriorBinding,
            visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform" },
          },
          ...(foliageCoverage
            ? [
                {
                  binding: streetFoliageCoverage.frameBinding,
                  visibility: GPUShaderStage.FRAGMENT,
                  buffer: { type: "read-only-storage" as const },
                },
              ]
            : []),
          ...(directionalAmbient
            ? [
                {
                  binding: streetDirectionalAmbient.fieldBinding,
                  visibility: GPUShaderStage.FRAGMENT,
                  buffer: { type: "read-only-storage" as const },
                },
                {
                  binding: streetDirectionalAmbient.controlBinding,
                  visibility: GPUShaderStage.FRAGMENT,
                  buffer: { type: "uniform" as const },
                },
              ]
            : []),
        ],
      });
      const surfaceBindings: GPUBindGroupLayoutEntry[] = [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        {
          binding: 2,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
      ];
      const textureLayout = device.createBindGroupLayout({ entries: surfaceBindings });
      const propTextureLayout = device.createBindGroupLayout({
        entries: [
          ...surfaceBindings,
          { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
          { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        ],
      });
      const shadows = receiveShadows
        ? await StreetWebgpuShadows.create(
            device,
            textureLayout,
            localShadows,
            overheadOcclusion,
            supportsTerrainLipShadows,
          )
        : undefined;
      const emptyLayout = shadows ? device.createBindGroupLayout({ entries: [] }) : undefined;
      const canopyParamsBinding = {
        binding: 0,
        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
        buffer: { type: "uniform" },
      } as const;
      const canopyLayout = device.createBindGroupLayout({ entries: [canopyParamsBinding] });
      const vertexStorageBuffers =
        device.limits.maxStorageBuffersInVertexStage ??
        device.limits.maxStorageBuffersPerShaderStage;
      const canopyRemapLayout =
        rendererReview.canopyInstanceRemap && vertexStorageBuffers > 0
          ? device.createBindGroupLayout({
              entries: [
                canopyParamsBinding,
                {
                  binding: 1,
                  visibility: GPUShaderStage.VERTEX,
                  buffer: { type: "read-only-storage" },
                },
              ],
            })
          : undefined;
      const canopyModule = device.createShaderModule({
        label: "Explore canopy atlas",
        code:
          frameShader +
          streetWebgpuInteriorShader +
          colorShader +
          visibilityShader(receiveShadows, undefined, localShadows) +
          streetWebgpuCanopyShader,
      });
      const canopyPipelineLayout = (parameters: GPUBindGroupLayout) =>
        device.createPipelineLayout({
          bindGroupLayouts: shadows
            ? [cameraLayout, textureLayout, parameters, shadows.samplingLayout]
            : [cameraLayout, textureLayout, parameters],
        });
      const layout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, emptyLayout!, shadows.samplingLayout]
          : [cameraLayout, textureLayout],
      });
      const propNormalLayout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, propTextureLayout, emptyLayout!, shadows.samplingLayout]
          : [cameraLayout, propTextureLayout],
      });
      const { paletteBinding, placementBinding, maskBinding } = streetWebgpuInstancePaletteLayout;
      const propPaletteLayout = device.createBindGroupLayout({
        entries: [
          {
            binding: paletteBinding,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage" },
          },
          {
            binding: placementBinding,
            visibility: GPUShaderStage.VERTEX,
            buffer: { type: "read-only-storage" },
          },
          {
            binding: maskBinding,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "float" },
          },
        ],
      });
      const palettePipelineLayouts = [textureLayout, propTextureLayout].map((materialLayout) =>
        device.createPipelineLayout({
          bindGroupLayouts: shadows
            ? [cameraLayout, materialLayout, propPaletteLayout, shadows.samplingLayout]
            : [cameraLayout, materialLayout, propPaletteLayout],
        }),
      );
      const maskedPaletteLayout = device.createBindGroupLayout({
        entries: [
          {
            binding: maskBinding,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { sampleType: "float" },
          },
        ],
      });
      const maskedPalettePipelineLayouts = [textureLayout, propTextureLayout].map(
        (materialLayout) =>
          device.createPipelineLayout({
            bindGroupLayouts: shadows
              ? [cameraLayout, materialLayout, maskedPaletteLayout, shadows.samplingLayout]
              : [cameraLayout, materialLayout, maskedPaletteLayout],
          }),
      );
      const roadLayout = device.createBindGroupLayout({
        entries: [
          {
            binding: 0,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            buffer: { type: "uniform" },
          },
          ...Array.from({ length: streetWebgpuRoadTextureBindings }, (_, i) => ({
            binding: i + 1,
            visibility: GPUShaderStage.FRAGMENT,
            texture: {
              sampleType: "float" as const,
              viewDimension:
                i + 1 === streetWebgpuRoadDetailArrayBinding
                  ? ("2d-array" as const)
                  : ("2d" as const),
            },
          })),
          {
            binding: streetWebgpuRoadTintSamplerBinding,
            visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: "filtering" },
          },
          {
            binding: streetWebgpuTerrainMaskSamplerBinding,
            visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: "filtering" },
          },
          {
            binding: streetWebgpuRoadSurfaceSamplerBinding,
            visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: "filtering" },
          },
        ],
      });
      const roadPipelineLayout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, roadLayout, shadows.samplingLayout]
          : [cameraLayout, textureLayout, roadLayout],
      });
      const roomLayout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: "cube" } },
          ...Array.from({ length: 6 }, (_, i) => ({
            binding: i + 2,
            visibility: GPUShaderStage.FRAGMENT,
            texture: {},
          })),
          { binding: 8, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
        ],
      });
      const roomPipelineLayout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, roomLayout, shadows.samplingLayout]
          : [cameraLayout, textureLayout, roomLayout],
      });
      const propVertexEntry = {
        ordinary: "vertexMain",
        rigid: "vertexRigid",
        normal: "vertexPropNormal",
        rigidNormal: "vertexRigidNormal",
        rigidPalette: "vertexRigidPalette",
        rigidPaletteNormal: "vertexRigidPaletteNormal",
        maskedPalette: "vertexMain",
        maskedPaletteNormal: "vertexPropNormal",
        affine: "vertexAffine",
        affineNormal: "vertexAffineNormal",
        packedTint: "vertexPackedTint",
        packedTintNormal: "vertexPackedTintNormal",
      } as const;
      const propTangentBuffer: GPUVertexBufferLayout = {
        arrayStride: streetWebgpuPropTangentStrideBytes,
        attributes: [{ shaderLocation: 8, format: "snorm16x4", offset: 0 }],
      };
      const packedTintInstanceBuffer: GPUVertexBufferLayout = {
        ...streetWebgpuAffineVertexBuffer,
        attributes: [
          ...streetWebgpuAffineVertexBuffer.attributes,
          {
            shaderLocation: packedTintAttributes.instanceColor,
            format: "float32x4",
            offset: streetAffineInstanceLayout.extrasOffsetBytes,
          },
        ],
      };
      const packedTintVertexBuffer: GPUVertexBufferLayout = {
        arrayStride: packedTintAttributes.vertexStrideBytes,
        attributes: [
          { shaderLocation: packedTintAttributes.vertexTint, format: "float32x2", offset: 0 },
        ],
      };
      const pipelineDescriptor = (
        state: Omit<SurfaceState, "reference">,
        singleSided: boolean,
        cutout: boolean,
        layered?: LayeredPipeline,
        prop?: PropVertexMode,
        offsetSkyline = false,
      ): GPURenderPipelineDescriptor => {
        const hasPropNormal =
          prop === "normal" ||
          prop === "rigidNormal" ||
          prop === "rigidPaletteNormal" ||
          prop === "maskedPaletteNormal" ||
          prop === "affineNormal" ||
          prop === "packedTintNormal";
        const hasPackedTint = prop === "packedTint" || prop === "packedTintNormal";
        const hasPalette = prop === "rigidPalette" || prop === "rigidPaletteNormal";
        const hasMaskedPalette = prop === "maskedPalette" || prop === "maskedPaletteNormal";
        const instances = hasPackedTint
          ? packedTintInstanceBuffer
          : prop === "affine" || prop === "affineNormal"
            ? streetWebgpuAffineVertexBuffer
            : prop === "rigid" || prop === "rigidNormal" || hasPalette
              ? streetWebgpuRigidVertexBuffer
              : undefined;
        const compactDecal = layered === "compactDecal";
        const placedDecal = compactDecal && (prop === "rigid" || prop === "affine");
        const vertexEntry = placedDecal
          ? prop === "rigid"
            ? "vertexRigidLayeredDecal"
            : "vertexAffineLayeredDecal"
          : compactDecal
            ? "vertexCompactDecal"
            : layered === "room"
              ? "vertexRoom"
              : layered
                ? "vertexRoad"
                : prop
                  ? propVertexEntry[prop]
                  : "vertexMain";
        const placementLocations = [
          layeredPlacement.position,
          layeredPlacement.rotationOrRow0,
          layeredPlacement.scaleOrRow1,
          layeredPlacement.row2,
        ];
        const poseLayout =
          placedDecal && instances
            ? {
                ...instances,
                attributes: Array.from(instances.attributes, (attribute, index) => ({
                  ...attribute,
                  shaderLocation: placementLocations[index],
                })),
              }
            : instances;
        const decalAttributes = [
          {
            shaderLocation: layeredPlacement.secondaryUv,
            format: "float32x2" as const,
            offset: streetWebgpuDecalVertexLayout.uvOffsetBytes,
          },
          {
            shaderLocation: layeredPlacement.blend,
            format: "unorm8x4" as const,
            offset: streetWebgpuDecalVertexLayout.blendOffsetBytes,
          },
        ];
        const stencilFace = {
          compare: state.compare ?? "always",
          passOp: state.passOp ?? "replace",
        } as const;
        return {
          layout:
            layered === "room"
              ? roomPipelineLayout
              : layered
                ? roadPipelineLayout
                : hasPalette
                  ? palettePipelineLayouts[Number(hasPropNormal)]
                  : hasMaskedPalette
                    ? maskedPalettePipelineLayouts[Number(hasPropNormal)]
                    : hasPropNormal
                      ? propNormalLayout
                      : layout,
          vertex: {
            module,
            entryPoint: vertexEntry,
            constants: {
              fullDecalTint: Number(Boolean(state.tint)),
              ...(state.frontOnlyDecal ? { frontOnlyDecal: 1 } : undefined),
              ...(layered && layered !== "room" && !compactDecal
                ? { layeredVertexTint: Number(layered === "static" || layered === "decal") }
                : undefined),
            },
            buffers: [
              {
                arrayStride: streetWebgpuVertexLayout.strideBytes,
                attributes: [
                  {
                    shaderLocation: 0,
                    format: "float32x4",
                    offset: streetWebgpuVertexLayout.pointOffsetBytes,
                  },
                  {
                    shaderLocation: 1,
                    format: "float32x2",
                    offset: streetWebgpuVertexLayout.uvOffsetBytes,
                  },
                  {
                    shaderLocation: 2,
                    format: "snorm16x4",
                    offset: streetWebgpuVertexLayout.normalOffsetBytes,
                  },
                  {
                    shaderLocation: 3,
                    format: "unorm8x4",
                    offset: streetWebgpuVertexLayout.tintOffsetBytes,
                  },
                ],
              },
              ...(layered
                ? [
                    {
                      arrayStride: compactDecal
                        ? streetWebgpuDecalVertexLayout.strideBytes
                        : streetWebgpuRoadVertexLayout.strideBytes,
                      attributes: compactDecal
                        ? decalAttributes
                        : [
                            {
                              shaderLocation: 4,
                              format: "float32x2" as const,
                              offset: streetWebgpuRoadVertexLayout.secondaryUvOffsetBytes,
                            },
                            {
                              shaderLocation: 5,
                              format: "float32x2" as const,
                              offset: streetWebgpuRoadVertexLayout.thirdUvOffsetBytes,
                            },
                            {
                              shaderLocation: 6,
                              format: "unorm8x4" as const,
                              offset: streetWebgpuRoadVertexLayout.weightsOffsetBytes,
                            },
                            {
                              shaderLocation: 7,
                              format: "snorm16x4" as const,
                              offset: streetWebgpuRoadVertexLayout.tangentOffsetBytes,
                            },
                            {
                              shaderLocation: 8,
                              format: "snorm16x4" as const,
                              offset: streetWebgpuRoadVertexLayout.secondaryTangentOffsetBytes,
                            },
                            {
                              shaderLocation: 9,
                              format: "unorm8x4" as const,
                              offset: streetWebgpuRoadVertexLayout.decalBlendOffsetBytes,
                            },
                          ],
                    },
                  ]
                : []),
              ...(poseLayout ? [poseLayout] : []),
              ...(hasPropNormal ? [propTangentBuffer] : []),
              ...(hasPackedTint ? [packedTintVertexBuffer] : []),
            ],
          },
          fragment: {
            module,
            entryPoint: layered
              ? (
                  {
                    terrain: "fragmentTerrain",
                    road: "fragmentRoad",
                    static: "fragmentStaticLayers",
                    decal: "fragmentLayeredDecal",
                    compactDecal: "fragmentLayeredDecal",
                    room: "fragmentRoom",
                  } as const
                )[layered]
              : state.overviewCoverage
                ? "fragmentOverview"
                : state.topology === "line-list"
                  ? "fragmentNavigation"
                  : hasPalette
                    ? hasPropNormal
                      ? "fragmentInstancePaletteNormal"
                      : "fragmentInstancePalette"
                    : hasMaskedPalette
                      ? hasPropNormal
                        ? "fragmentMaskedPaletteNormal"
                        : "fragmentMaskedPalette"
                      : hasPropNormal
                        ? "fragmentPropNormal"
                        : "fragmentMain",
            targets: [{ format, blend: state.blend ? decalBlend : undefined }],
            constants: {
              alphaCutout: Number(cutout),
              alphaBlend: Number(Boolean(state.blend)),
              fullDecalTint: Number(Boolean(state.tint)),
              ...(hasPackedTint ? { packedVegetationTint: 1 } : undefined),
              ...((layered === "decal" || compactDecal) && state.frontOnlyDecal
                ? { frontOnlyDecal: 1 }
                : undefined),
            },
          },
          primitive: {
            topology: state.topology ?? "triangle-list",
            cullMode: singleSided ? "back" : "none",
          },
          depthStencil: {
            format: streetWebgpuDepthFormat,
            depthWriteEnabled: !state.blend,
            depthCompare: "less",
            depthBias: state.blend
              ? streetDecalDepthBias.constant
              : offsetSkyline
                ? streetSkylineDepthBias.constant
                : 0,
            depthBiasSlopeScale: state.blend
              ? streetDecalDepthBias.slope
              : offsetSkyline
                ? streetSkylineDepthBias.slope
                : 0,
            stencilFront: stencilFace,
            stencilBack: stencilFace,
            stencilReadMask: state.readMask ?? 0,
            stencilWriteMask: state.writeMask,
          },
        };
      };
      const descriptors = new WeakMap<GPURenderPipeline, GPURenderPipelineDescriptor>();
      let overviewBatchPipeline: StreetWebgpuPreview["overviewBatchPipeline"];
      if (rendererReview.terrainFillBatch) {
        const coverageLayout = device.createBindGroupLayout({
          entries: [
            {
              binding: overviewBatch.coverageBinding,
              visibility: GPUShaderStage.FRAGMENT,
              buffer: { type: "read-only-storage" },
            },
          ],
        });
        const coveragePipelineLayout = device.createPipelineLayout({
          bindGroupLayouts: shadows
            ? [cameraLayout, textureLayout, coverageLayout, shadows.samplingLayout]
            : [cameraLayout, textureLayout, coverageLayout],
        });
        const coverageModule = device.createShaderModule({
          label: "Explore overview terrain batch",
          code:
            opaqueCode +
            `
            struct OverviewTile {
              origin: vec2<f32>,
              mask: u32,
              padding: u32,
            }
            @group(${overviewBatch.coverageGroup}) @binding(${overviewBatch.coverageBinding})
            var<storage, read> overviewTiles: array<OverviewTile>;

            @vertex fn vertexOverviewBatch(
              @location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
              @location(2) normal: vec4<f32>, @location(3) tint: vec4<f32>,
              @location(${overviewBatch.tileLocation}) tile: u32,
            ) -> Vertex {
              var v = buildVertex(point, uv, normal, tint, 0u);
              v.flags = tile;
              return v;
            }

            @fragment fn fragmentOverviewBatch(v: Vertex) -> @location(0) vec4<f32> {
              let tile = overviewTiles[v.flags];
              if (coveredOverviewCell(v.world.xy, tile.origin, tile.mask)) { discard; }
              return shadeSurface(v, vec4(1.0), false, false, vec3(0.0), false);
            }`,
        });
        const base = pipelineDescriptor(surfacesByKind.overview, true, false);
        const descriptor: GPURenderPipelineDescriptor = {
          ...base,
          layout: coveragePipelineLayout,
          vertex: {
            ...base.vertex,
            module: coverageModule,
            entryPoint: "vertexOverviewBatch",
            buffers: [
              ...(base.vertex.buffers ?? []),
              {
                arrayStride: overviewBatch.vertexStrideBytes,
                attributes: [
                  { shaderLocation: overviewBatch.tileLocation, format: "uint32", offset: 0 },
                ],
              },
            ],
          },
          fragment: {
            ...base.fragment!,
            module: coverageModule,
            entryPoint: "fragmentOverviewBatch",
          },
        };
        const pipeline = await device.createRenderPipelineAsync(descriptor).catch(() => undefined);
        if (pipeline) {
          descriptors.set(pipeline, descriptor);
          overviewBatchPipeline = { layout: coverageLayout, pipeline };
        }
      }
      let terrainTablePipeline: StreetWebgpuPreview["terrainTablePipeline"];
      if (rendererReview.layeredTerrainTable) {
        device.pushErrorScope("validation");
        const arrayBindings = terrainTableArrayBindings(
          device.limits.maxSampledTexturesPerShaderStage - otherTerrainTextures,
        );
        const array = { sampleType: "float", viewDimension: "2d-array" } as const;
        const tableLayout = device.createBindGroupLayout({
          entries: [
            {
              binding: terrainTable.tableBinding,
              visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
              buffer: { type: "read-only-storage" },
            },
            ...arrayBindings.map((binding) => ({
              binding,
              visibility: GPUShaderStage.FRAGMENT,
              texture: array,
            })),
            ...[streetWebgpuRoadTintSamplerBinding, streetWebgpuRoadSurfaceSamplerBinding].map(
              (binding) => ({
                binding,
                visibility: GPUShaderStage.FRAGMENT,
                sampler: { type: "filtering" as const },
              }),
            ),
          ],
        });
        const layout = device.createPipelineLayout({
          bindGroupLayouts: shadows
            ? [cameraLayout, textureLayout, tableLayout, shadows.samplingLayout]
            : [cameraLayout, textureLayout, tableLayout],
        });
        const tableModule = device.createShaderModule({
          label: "Explore layered terrain table",
          code:
            "diagnostic(off, derivative_uniformity);\n" +
            opaqueCode +
            streetWebgpuTerrainTableShader(arrayBindings),
        });
        const variants = await Promise.all(
          [false, true].map(async (singleSided) => {
            const base = pipelineDescriptor(surfacesByKind.terrain, singleSided, false, "terrain");
            const descriptor: GPURenderPipelineDescriptor = {
              ...base,
              layout,
              vertex: {
                ...base.vertex,
                module: tableModule,
                entryPoint: "vertexTerrainTable",
                buffers: [
                  ...(base.vertex.buffers ?? []),
                  {
                    arrayStride: terrainTable.metadataStrideBytes,
                    attributes: [
                      {
                        shaderLocation: terrainTable.metadataLocation,
                        format: "uint32x2",
                        offset: 0,
                      },
                    ],
                  },
                ],
              },
              fragment: {
                ...base.fragment!,
                module: tableModule,
                entryPoint: "fragmentTerrainTable",
                constants: {
                  ...base.fragment!.constants,
                  terrainTableCullBackFaces: Number(!singleSided),
                },
              },
            };
            const pipeline = await device
              .createRenderPipelineAsync(descriptor)
              .catch(() => undefined);
            if (pipeline) descriptors.set(pipeline, descriptor);
            return pipeline;
          }),
        );
        const error = await device.popErrorScope();
        if (!error && variants.every((pipeline) => pipeline !== undefined))
          terrainTablePipeline = { layout: tableLayout, variants, arrayBindings };
        else
          console.warn(
            "Explore terrain table unavailable",
            error,
            (await tableModule.getCompilationInfo()).messages.map((message) => message.message),
          );
      }
      const arrayLayout = device.createBindGroupLayout({
        entries: [terrainBatchLayout.primaryBinding, terrainBatchLayout.secondaryBinding].map(
          (binding) => ({
            binding,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { viewDimension: "2d-array" },
          }),
        ),
      });
      const arrayPipelineLayout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, arrayLayout, shadows.samplingLayout]
          : [cameraLayout, textureLayout, arrayLayout],
      });
      const makeCellVariants = (
        surface: OrderedMeshSurface,
        layout: GPUPipelineLayout,
        cellModule = module,
        fragmentEntry = "fragmentTerrainCells",
      ) =>
        Promise.all(
          (surface === "object" ? [false, true] : [false]).flatMap((cutout) =>
            [false, true].map(async (singleSided) => {
              const base = pipelineDescriptor(surfacesByKind[surface], singleSided, cutout);
              const descriptor: GPURenderPipelineDescriptor = {
                ...base,
                label: `Explore ${surface} batch`,
                layout,
                vertex: {
                  ...base.vertex,
                  module: cellModule,
                  entryPoint: "vertexTerrainCells",
                  buffers: [
                    ...Array.from(base.vertex.buffers ?? []),
                    {
                      arrayStride: terrainBatchLayout.materialStrideBytes,
                      attributes: [
                        {
                          shaderLocation: terrainBatchLayout.materialLocation,
                          format: "uint32x2",
                          offset: 0,
                        },
                      ],
                    },
                  ],
                },
                fragment: {
                  ...base.fragment!,
                  module: cellModule,
                  entryPoint: fragmentEntry,
                },
              };
              const pipeline = await device.createRenderPipelineAsync(descriptor);
              descriptors.set(pipeline, descriptor);
              return pipeline;
            }),
          ),
        );
      const terrainCellVariants = await makeCellVariants("terrain", arrayPipelineLayout);
      let orderedSurfacePipelines: StreetWebgpuPreview["orderedSurfacePipelines"];
      if (
        rendererReview.orderedMeshBatch ||
        rendererReview.terrainDecalBatch ||
        rendererReview.terrainOpaqueBatch
      ) {
        device.pushErrorScope("validation");
        const bindings = Array.from({ length: orderedMesh.textureBanks }, (_, i) => i);
        const layout = device.createBindGroupLayout({
          entries: bindings.map((binding) => ({
            binding,
            visibility: GPUShaderStage.FRAGMENT,
            texture: { viewDimension: "2d-array" },
          })),
        });
        const pipelineLayout = device.createPipelineLayout({
          bindGroupLayouts: shadows
            ? [cameraLayout, textureLayout, layout, shadows.samplingLayout]
            : [cameraLayout, textureLayout, layout],
        });
        const meshModule = device.createShaderModule({
          label: "Explore ordered opaque meshes",
          code:
            "diagnostic(off, derivative_uniformity);\n" +
            opaqueCode +
            `
${bindings
  .slice(2)
  .map(
    (binding) =>
      `@group(${terrainBatchLayout.bindGroup}) @binding(${binding}) var cellArray${binding}: texture_2d_array<f32>;`,
  )
  .join("\n")}
@fragment fn fragmentOrderedMesh(v: Vertex) -> @location(0) vec4f {
  let layer = i32(v.flags >> ${terrainBatchLayout.layerShift}u);
  var color = vec4f(0.0);
  switch (v.flags >> ${orderedMesh.bankShift}u) & ${orderedMesh.bankMask}u {
    ${bindings.map((binding) => `case ${binding}u: { color = textureSample(cellArray${binding}, baseSampler, v.uv, layer); }`).join("\n")}
    default: {}
  }
  return shadeOrdinarySurface(v, color);
}`,
        });
        const surfaces: OrderedMeshSurface[] = [];
        if (rendererReview.orderedMeshBatch) surfaces.push("object");
        if (rendererReview.terrainOpaqueBatch) surfaces.push("terrain");
        if (rendererReview.terrainDecalBatch) surfaces.push("groundDecal", "groundPaletteDecal");
        const pipelines = await Promise.all(
          surfaces.map(async (surface) => {
            const variants = await makeCellVariants(
              surface,
              pipelineLayout,
              meshModule,
              "fragmentOrderedMesh",
            );
            return [surface, { layout, variants }] as const;
          }),
        ).catch(() => undefined);
        const error = await device.popErrorScope();
        if (!error && pipelines) orderedSurfacePipelines = new Map(pipelines);
        else console.warn("Explore ordered surface batches unavailable", error);
      }
      device.pushErrorScope("validation");
      const unifiedLayout = device.createBindGroupLayout({
        entries: [
          ...[terrainBatchLayout.primaryBinding, terrainBatchLayout.secondaryBinding].map(
            (binding) => ({
              binding,
              visibility: GPUShaderStage.FRAGMENT,
              texture: { viewDimension: "2d-array" as const },
            }),
          ),
          {
            binding: unifiedTerrain.tableBinding,
            visibility: GPUShaderStage.FRAGMENT,
            buffer: { type: "read-only-storage" },
          },
          {
            binding: unifiedTerrain.samplerBinding,
            visibility: GPUShaderStage.FRAGMENT,
            sampler: { type: "filtering" },
          },
          ...Array.from({ length: unifiedTerrain.textureSlots }, (_, i) => ({
            binding: unifiedTerrain.textureBindingStart + i,
            visibility: GPUShaderStage.FRAGMENT,
            texture: {},
          })),
        ],
      });
      const unifiedPipelineLayout = device.createPipelineLayout({
        bindGroupLayouts: shadows
          ? [cameraLayout, textureLayout, unifiedLayout, shadows.samplingLayout]
          : [cameraLayout, textureLayout, unifiedLayout],
      });
      const unifiedModule = device.createShaderModule({
        label: "Explore unified terrain",
        // The row ID is flat per triangle and the texture accesses use the
        // original implicit gradients. Only this pipeline uses the row switch.
        code:
          "diagnostic(off, derivative_uniformity);\n" +
          opaqueCode +
          streetWebgpuRoadBatchShader +
          `
@vertex fn vertexUnifiedTerrain(@location(0) point: vec4f, @location(1) uv: vec2f,
    @location(2) normal: vec4f, @location(3) tint: vec4f,
    @location(${terrainBatchLayout.materialLocation}) indices: vec2u,
    @location(${unifiedTerrain.secondaryUvLocation}) secondary: vec2f,
    @location(${unifiedTerrain.thirdUvLocation}) third: vec2f,
    @location(${unifiedTerrain.weightsLocation}) weights: vec4f) -> Vertex {
  var v = buildVertex(point, uv, normal, tint, indices.x);
  v.flags |= indices.y;
  if ((indices.y >> ${unifiedTerrain.materialShift}u) != 0u) {
    v.uv = uv;
    v.secondaryUv = secondary;
    v.thirdUv = third;
    v.roadWeights = weights;
  }
  return v;
}
@fragment fn fragmentUnifiedTerrain(v: Vertex) -> @location(0) vec4f {
  let row = v.flags >> ${unifiedTerrain.materialShift}u;
  if (row == 0u) {
    return shadeTerrainCell(v);
  }
  let material = roadBatchRows[row - 1u];
  return shadeProjectedRoadBatch(v, material.material, material.slots);
}
`,
      });
      const unifiedVariants = await Promise.all(
        terrainCellVariants.map(async (pipeline) => {
          const base = descriptors.get(pipeline)!;
          const descriptor: GPURenderPipelineDescriptor = {
            ...base,
            label: "Explore unified terrain",
            layout: unifiedPipelineLayout,
            vertex: {
              ...base.vertex,
              module: unifiedModule,
              entryPoint: "vertexUnifiedTerrain",
              buffers: [
                Array.from(base.vertex.buffers ?? [])[0],
                {
                  arrayStride: unifiedTerrain.vertexStrideBytes,
                  attributes: [
                    {
                      shaderLocation: terrainBatchLayout.materialLocation,
                      format: "uint32x2",
                      offset: 0,
                    },
                    {
                      shaderLocation: unifiedTerrain.secondaryUvLocation,
                      format: "float32x2",
                      offset: unifiedTerrain.secondaryUvOffsetBytes,
                    },
                    {
                      shaderLocation: unifiedTerrain.thirdUvLocation,
                      format: "float32x2",
                      offset: unifiedTerrain.thirdUvOffsetBytes,
                    },
                    {
                      shaderLocation: unifiedTerrain.weightsLocation,
                      format: "unorm8x4",
                      offset: unifiedTerrain.weightsOffsetBytes,
                    },
                  ],
                },
              ],
            },
            fragment: {
              ...base.fragment!,
              module: unifiedModule,
              entryPoint: "fragmentUnifiedTerrain",
            },
          };
          const variant = await device.createRenderPipelineAsync(descriptor);
          descriptors.set(variant, descriptor);
          return variant;
        }),
      ).catch(() => undefined);
      const unifiedValidation = await device.popErrorScope();
      const bridgeCoverageVariants = new WeakMap<
        GPURenderPipeline,
        Map<number, GPURenderPipeline>
      >();
      const bridgeCoveragePipeline = (base: GPURenderPipeline, mask: number) => {
        let variants = bridgeCoverageVariants.get(base);
        if (!variants) bridgeCoverageVariants.set(base, (variants = new Map()));
        let variant = variants.get(mask);
        if (!variant) {
          const original = descriptors.get(base)!;
          const depthStencil = original.depthStencil!;
          const descriptor = {
            ...original,
            depthStencil: {
              ...depthStencil,
              stencilWriteMask: (depthStencil.stencilWriteMask ?? 0) | mask,
            },
          };
          variant = device.createRenderPipeline(descriptor);
          descriptors.set(variant, descriptor);
          variants.set(mask, variant);
        }
        return variant;
      };
      const foliageVariants = new WeakMap<
        GPURenderPipeline,
        Map<FoliageEdgePass, GPURenderPipeline>
      >();
      const foliageEdgePipeline: FoliageEdgePipeline = (base, foliageEdgePass) => {
        let variants = foliageVariants.get(base);
        if (!variants) {
          variants = new Map();
          foliageVariants.set(base, variants);
        }
        const resident = variants.get(foliageEdgePass);
        if (resident) return resident;
        const descriptor = descriptors.get(base)!;
        const fragment = descriptor.fragment!;
        const edge = foliageEdgePass === streetWebgpuFoliageEdgePass.edge;
        const variantDescriptor: GPURenderPipelineDescriptor = {
          ...descriptor,
          fragment: {
            ...fragment,
            constants: { ...fragment.constants, foliageEdgePass },
            targets: edge
              ? Array.from(fragment.targets, (target) => target && { ...target, blend: decalBlend })
              : fragment.targets,
          },
          depthStencil: edge
            ? { ...descriptor.depthStencil!, depthWriteEnabled: false, stencilWriteMask: 0 }
            : descriptor.depthStencil,
        };
        const variant = device.createRenderPipeline(variantDescriptor);
        descriptors.set(variant, variantDescriptor);
        variants.set(foliageEdgePass, variant);
        return variant;
      };
      const portalVariants = new WeakMap<GPURenderPipeline, GPURenderPipeline>();
      const portalPipeline = (base: GPURenderPipeline) => {
        let variant = portalVariants.get(base);
        if (!variant) {
          const descriptor = descriptors.get(base)!,
            fragment = descriptor.fragment!;
          variant = device.createRenderPipeline({
            ...descriptor,
            fragment: {
              ...fragment,
              constants: { ...fragment.constants, interiorPortalEnabled: 1 },
            },
          });
          portalVariants.set(base, variant);
        }
        return variant;
      };
      const compileSurface = async (descriptor: GPURenderPipelineDescriptor) => {
        const result = await device.createRenderPipelineAsync(descriptor);
        descriptors.set(result, descriptor);
        return result;
      };
      // The stencil reference is set per draw, outside the pipeline.
      const surfacePipelineKey = (
        state: Omit<SurfaceState, "reference">,
        singleSided: boolean,
        cutout: boolean,
        layered?: LayeredPipeline,
        prop?: PropVertexMode,
      ) => JSON.stringify([state, singleSided, cutout, layered, prop]);
      const surfacePipelines = new Map<string, Promise<GPURenderPipeline>>();
      const pipeline = (
        surface: StreetWebgpuSurface,
        singleSided: boolean,
        cutout: boolean,
        layered?: LayeredPipeline,
        prop?: PropVertexMode,
      ) => {
        const { reference: _, ...state } = surfacesByKind[surface];
        const key = surfacePipelineKey(state, singleSided, cutout, layered, prop);
        let compiled = surfacePipelines.get(key);
        if (!compiled) {
          compiled = compileSurface(pipelineDescriptor(state, singleSided, cutout, layered, prop));
          surfacePipelines.set(key, compiled);
        }
        return compiled;
      };
      const deferredPipelines = new Map<string, () => GPURenderPipeline>();
      const deferredVariants = (
        surface: StreetWebgpuSurface,
        withCutout: boolean,
        layered?: LayeredPipeline,
        prop?: PropVertexMode,
      ) => {
        const { reference: _, ...state } = surfacesByKind[surface];
        const variant = (singleSided: boolean, cutout: boolean) => {
          const key = surfacePipelineKey(state, singleSided, cutout, layered, prop);
          let resolve = deferredPipelines.get(key);
          if (!resolve) {
            const descriptor = pipelineDescriptor(state, singleSided, cutout, layered, prop);
            let compiled: GPURenderPipeline | undefined;
            resolve = () => {
              if (!compiled) {
                compiled = device.createRenderPipeline(descriptor);
                descriptors.set(compiled, descriptor);
              }
              return compiled;
            };
            deferredPipelines.set(key, resolve);
          }
          return resolve;
        };
        const variants = [variant(false, false), variant(true, false)];
        if (withCutout) variants.push(variant(false, true), variant(true, true));
        return variants;
      };
      const skylineVariants = new Map<string, GPURenderPipeline>();
      const skylinePipeline: SkylinePipeline = (state, singleSided, cutout) => {
        const key = `${state.compare}:${state.readMask}:${state.writeMask}:${state.offset}:${singleSided}:${cutout}`;
        let variant = skylineVariants.get(key);
        if (!variant) {
          const descriptor = pipelineDescriptor(
            state,
            singleSided,
            cutout,
            undefined,
            undefined,
            state.offset,
          );
          variant = device.createRenderPipeline(descriptor);
          descriptors.set(variant, descriptor);
          skylineVariants.set(key, variant);
        }
        return variant;
      };
      const mipModule = device.createShaderModule({
        label: "Explore RGBA mip generation",
        code: mipShader,
      });
      const surfaces = Object.keys(surfacesByKind) as StreetWebgpuSurface[];
      const surfacePromises = surfaces.map(async (surface) => {
        if (surface === "overview") return [surface, deferredVariants(surface, false)] as const;
        const variants = [pipeline(surface, false, false), pipeline(surface, true, false)];
        if (surface === "object" || surface === "road")
          variants.push(pipeline(surface, false, true), pipeline(surface, true, true));
        return [surface, await Promise.all(variants)] as const;
      });
      const roadSurfaces = ["terrain", "terrainFallback", "road"] as const;
      const mipFormats = [
        "rgba8unorm",
        "rgba8unorm-srgb",
        "rg8unorm",
        "rg16float",
        ...(shadows ? ["r8unorm" as const] : []),
      ] as const;
      const layeredPipelines = (kinds: readonly StreetWebgpuSurface[], mode: LayeredPipeline) =>
        Promise.all(
          kinds.map(
            async (surface) =>
              [
                surface,
                await Promise.all([
                  pipeline(surface, false, false, mode),
                  pipeline(surface, true, false, mode),
                ]),
              ] as const,
          ),
        );
      // These variants depend on streamed material or placement data. Resolve
      // the exact descriptor on the first draw that selects it.
      const props = (
        [
          "rigid",
          "normal",
          "rigidNormal",
          "rigidPalette",
          "rigidPaletteNormal",
          "maskedPalette",
          "maskedPaletteNormal",
          "affine",
          "affineNormal",
          "packedTint",
          "packedTintNormal",
        ] as const
      ).map((mode) => [mode, deferredVariants("object", true, undefined, mode)] as const);
      const rigidDecals = (
        ["decal", "frontDecal", "paletteDecal", "frontPaletteDecal"] as const
      ).map((surface) => [surface, deferredVariants(surface, false, undefined, "rigid")] as const);
      const placedDecals = ["decal", "frontDecal"] as const;
      const placedLayeredDecals = (["rigid", "affine"] as const).map(
        (mode) =>
          [
            mode,
            new Map(
              placedDecals.map(
                (surface) =>
                  [surface, deferredVariants(surface, false, "compactDecal", mode)] as const,
              ),
            ),
          ] as const,
      );
      const roomEntries = ([...roadSurfaces, "object"] as const).map(
        (surface) => [surface, deferredVariants(surface, false, "room")] as const,
      );
      const canopyDescriptor = (remap: boolean): GPURenderPipelineDescriptor => ({
        label: "Explore canopy view reprojection",
        layout: canopyPipelineLayout(remap ? canopyRemapLayout! : canopyLayout),
        vertex: {
          module: canopyModule,
          entryPoint: remap ? "vertexCanopyRemap" : "vertexCanopy",
          buffers: [
            {
              arrayStride: streetWebgpuVertexLayout.strideBytes,
              attributes: [
                {
                  shaderLocation: 0,
                  format: "float32x4",
                  offset: streetWebgpuVertexLayout.pointOffsetBytes,
                },
                {
                  shaderLocation: 1,
                  format: "float32x2",
                  offset: streetWebgpuVertexLayout.uvOffsetBytes,
                },
              ],
            },
            remap
              ? {
                  arrayStride: Uint32Array.BYTES_PER_ELEMENT,
                  stepMode: "instance",
                  attributes: [{ shaderLocation: 4, format: "uint32", offset: 0 }],
                }
              : {
                  ...streetWebgpuAffineVertexBuffer,
                  attributes: [
                    ...streetWebgpuAffineVertexBuffer.attributes,
                    {
                      shaderLocation: 9,
                      format: "float32x4",
                      offset: streetAffineInstanceLayout.extrasOffsetBytes,
                    },
                  ],
                },
            streetWebgpuCanopyShapeBuffer,
          ],
        },
        fragment: { module: canopyModule, entryPoint: "fragmentCanopy", targets: [{ format }] },
        primitive: { topology: "triangle-list" },
        depthStencil: {
          format: streetWebgpuDepthFormat,
          depthCompare: "less",
          depthWriteEnabled: true,
          stencilWriteMask: 0,
        },
      });
      const [
        entries,
        roadEntries,
        terrainEntries,
        staticEntries,
        decalEntries,
        compactDecalEntries,
        mipEntries,
        water,
        waterReflection,
        canopyPipeline,
        canopyRemapPipeline,
        contactShadows,
        foliageRays,
        compactMip,
        blockUntile,
        vertexPacker,
      ] = await Promise.all([
        Promise.all(surfacePromises),
        layeredPipelines([...roadSurfaces, "object"], "road"),
        layeredPipelines(roadSurfaces, "terrain"),
        layeredPipelines([...roadSurfaces, "object"], "static"),
        layeredPipelines(["groundDecal", "decal", "frontDecal"], "decal"),
        layeredPipelines(["decal", "frontDecal"], "compactDecal"),
        Promise.all(
          mipFormats.map(
            async (format) =>
              [
                format,
                await device.createRenderPipelineAsync({
                  layout: "auto",
                  vertex: { module: mipModule, entryPoint: "vertexMain" },
                  fragment: {
                    module: mipModule,
                    entryPoint: "fragmentMain",
                    targets: [{ format }],
                  },
                }),
              ] as const,
          ),
        ),
        StreetWebgpuWater.create(
          device,
          format,
          device.createShaderModule({
            label: "Explore water",
            code: waterShader(receiveShadows, localShadows),
          }),
          cameraLayout,
          shadows?.samplingLayout,
          rendererReview.waterHeightCoverage,
        ),
        StreetWebgpuWaterReflection.create(
          device,
          device.createShaderModule({
            label: "Explore reflection",
            code: frameShader + colorShader + atmosphereShader + streetWebgpuReflectionShader,
          }),
          cameraLayout,
          textureLayout,
        ),
        compileSurface(canopyDescriptor(false)),
        canopyRemapLayout
          ? compileSurface(canopyDescriptor(true)).catch(() => undefined)
          : undefined,
        StreetWebgpuContactShadows.create(device, format),
        // The existing URL AO diagnostic takes precedence over the quality preference.
        !rendererReview.ambientOcclusion
          ? StreetWebgpuFoliageRays.create(device, format)
          : undefined,
        StreetWebgpuCompactMip.create(device),
        StreetWebgpuBlockUntile.create(device),
        StreetWebgpuVertexPacker.create(device),
      ]);
      const pipelines = new Map<StreetWebgpuSurface, SurfacePipeline[]>(entries);
      const propPipelines = new Map<PropVertexMode, SurfacePipeline[]>([
        ["ordinary", pipelines.get("object")!],
        ...props,
      ]);
      const mipSampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
      context.configure({
        device,
        format,
        alphaMode: "opaque",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      });
      const repeatSampler = {
        addressModeU: "repeat",
        addressModeV: "repeat",
        magFilter: "linear",
        minFilter: "linear",
        mipmapFilter: "linear",
      } as const;
      const sampler = device.createSampler(repeatSampler);
      let bindless: BindlessOpaque | undefined;
      if (useBindless) {
        let table: StreetGpuResourceTable | undefined;
        device.pushErrorScope("validation");
        try {
          table = createStreetGpuResourceTable(device);
          if (!table) throw Error("The WebGPU texture table is unavailable.");
          const bindlessModule = device.createShaderModule({
            label: "Explore bindless opaque",
            code: shader(
              receiveShadows,
              true,
              !!foliageCoverage,
              localShadows,
              !!directionalAmbient,
              overheadOcclusion,
              localShadows,
              supportsDirectFoliageRays,
              supportsTerrainLipShadows,
            ),
          });
          const bindlessLayoutDescriptor = {
            bindGroupLayouts: shadows ? [cameraLayout, shadows.samplingLayout] : [cameraLayout],
            usesResourceTable: true,
          };
          const bindlessLayout = device.createPipelineLayout(bindlessLayoutDescriptor);
          const compile = (singleSided: boolean) => {
            const descriptor = pipelineDescriptor(surfacesByKind.object, singleSided, false);
            return device.createRenderPipelineAsync({
              ...descriptor,
              label: "Explore bindless opaque",
              layout: bindlessLayout,
              vertex: { ...descriptor.vertex, module: bindlessModule },
              fragment: { ...descriptor.fragment!, module: bindlessModule },
            });
          };
          const pipelines = await Promise.all([compile(false), compile(true)]);
          bindless = { pipelines, textures: new StreetWebgpuTextureTable(table, sampler) };
        } catch (error) {
          table?.destroy();
          await device.popErrorScope();
          throw error;
        }
        const problem = await device.popErrorScope();
        if (problem) {
          table.destroy();
          throw Error(problem.message);
        }
      }
      const roadSurfaceSampler = rendererReview.roadTrilinear
        ? sampler
        : device.createSampler({
            ...repeatSampler,
            label: "Explore tiled road surface",
            maxAnisotropy: streetWebgpuRoadSurfaceAnisotropy,
          });
      const vegetationColorSampler = device.createSampler({
        ...repeatSampler,
        label: "Explore mesh vegetation color",
        maxAnisotropy: streetWebgpuVegetationColorAnisotropy,
      });
      const clampSampler = device.createSampler({
        magFilter: "linear",
        minFilter: "linear",
        mipmapFilter: "linear",
      });
      const texture = device.createTexture({
        size: [1, 1],
        format: "rgba8unorm",
        usage:
          GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING,
      });
      const hasDiffuse = device.createBuffer({
        size: streetWebgpuSurfaceMaterialBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const redShadowMask = shadows
        ? device.createBuffer({
            size: streetWebgpuSurfaceMaterialBytes,
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
          })
        : undefined;
      const noDiffuse = device.createBuffer({
        size: streetWebgpuSurfaceMaterialBytes,
        usage: GPUBufferUsage.UNIFORM,
      });
      device.queue.writeBuffer(hasDiffuse, 0, new Uint32Array([1]));
      if (redShadowMask)
        device.queue.writeBuffer(
          redShadowMask,
          0,
          new Uint32Array([streetWebgpuRedShadowMaskFlag]),
        );
      const view = texture.createView();
      const fallback = {
        texture,
        view,
        bytes: 4,
        frame: 0,
        group: device.createBindGroup({
          layout: textureLayout,
          entries: [
            { binding: 0, resource: view },
            { binding: 1, resource: sampler },
            { binding: 2, resource: { buffer: noDiffuse } },
          ],
        }),
      };
      const preview = new StreetWebgpuPreview(
        canvas,
        context,
        device,
        camera,
        cameraLayout,
        foliageCoverage,
        directionalAmbient,
        textureLayout,
        propTextureLayout,
        propPaletteLayout,
        maskedPaletteLayout,
        sampler,
        clampSampler,
        roadSurfaceSampler,
        vegetationColorSampler,
        hasDiffuse,
        redShadowMask,
        pipelines,
        bindless,
        skylinePipeline,
        bridgeCoveragePipeline,
        propPipelines,
        foliageEdgePipeline,
        new Map(rigidDecals),
        new Map(roadEntries),
        new Map(terrainEntries),
        new Map(staticEntries),
        new Map(decalEntries),
        new Map(compactDecalEntries),
        new Map(placedLayeredDecals),
        roadLayout,
        new Map(roomEntries),
        roomLayout,
        new Map(mipEntries),
        mipSampler,
        compactMip,
        blockUntile,
        vertexPacker,
        fallback,
        texture.createView({ dimension: "2d-array" }),
        canopyPipeline,
        canopyLayout,
        canopyRemapLayout && canopyRemapPipeline
          ? { layout: canopyRemapLayout, pipeline: canopyRemapPipeline }
          : undefined,
        shadows,
        supportsLocalShadowDetail,
        supportsOverheadOcclusion,
        supportsDirectFoliageRays,
        sky,
        water,
        waterReflection,
        contactShadows,
        foliageRays,
        portalPipeline,
        streetWebgpuResidency[residency],
        onError,
      );
      preview.inspectionDescriptors = descriptors;
      preview.terrainTablePipeline = terrainTablePipeline;
      preview.overviewBatchPipeline = overviewBatchPipeline;
      preview.terrainCellBatchPipeline = { layout: arrayLayout, variants: terrainCellVariants };
      preview.orderedSurfacePipelines = orderedSurfacePipelines;
      if (unifiedVariants && !unifiedValidation)
        preview.unifiedTerrainPipeline = { layout: unifiedLayout, variants: unifiedVariants };
      preview.setLiveQuality(quality ?? {});
      return preview;
    } catch (error) {
      const compilation = await opaqueModule?.getCompilationInfo().catch(() => undefined);
      const problem = compilation?.messages.find((message) => message.type === "error");
      device.destroy();
      if (problem)
        throw Error(`${opaqueModule?.label} WGSL line ${problem.lineNum}: ${problem.message}`, {
          cause: error,
        });
      throw error;
    }
  }

  setLiveQuality(quality: StreetWebgpuQualityOptions) {
    this.staticSpanQualityRevision++;
    this.quality = quality;
    this.directionalAmbient?.setGroundOcclusion(quality.directionalGroundOcclusion === true);
    this.sky.setAtmosphereQuality(
      quality.highContrastClouds === true,
      quality.fullSkyScattering === true,
    );
  }

  get meshLodScale() {
    return streetModelDistanceScale[this.quality.meshLod ?? "standard"];
  }

  get foliageLodScale() {
    return streetModelDistanceScale[this.quality.foliageLod ?? "standard"];
  }

  get distanceQuality() {
    return this.quality.distanceQuality;
  }

  modelLodScaleAt(distanceSquared: number, foliage = false) {
    const bands = this.distanceQuality;
    const maximum = (foliage ? this.quality.foliageLod : this.quality.meshLod) ?? "standard";
    return bands
      ? streetModelDistanceScale[streetDetailAtDistance(distanceSquared, bands, maximum)]
      : streetModelDistanceScale[maximum];
  }

  get decalsEnabled() {
    return this.quality.decals !== false;
  }

  private textureFirstMip(mesh: StreetChunk) {
    const bands = this.distanceQuality;
    const resident = bands && this.distanceMipSelections.get(mesh);
    if (resident?.frame === this.frame) return resident.mip;
    const master = this.quality.textureQuality ?? "high";
    const level =
      mesh.kind === "foliage" || mesh.vegetation !== undefined || mesh.modelName?.startsWith("veg_")
        ? (this.quality.foliageTextureQuality ?? master)
        : mesh.kind === "terrain" || mesh.kind === "road"
          ? master
          : (this.quality.meshTextureQuality ?? master);
    if (!bands) return streetTextureFirstMip[level];
    const selected =
      level === "low"
        ? level
        : streetDetailAtDistance(
            streetDistance(mesh.bounds, [
              this.frameUniform[16] + (this.worldOrigin[0] - mesh.origin[0]),
              this.frameUniform[17] + (this.worldOrigin[1] - mesh.origin[1]),
              this.frameUniform[18] + (this.worldOrigin[2] - mesh.origin[2]),
            ]),
            bands,
            level,
          );
    const mip = streetTextureFirstMip[selected];
    if (resident) {
      resident.frame = this.frame;
      resident.mip = mip;
    } else this.distanceMipSelections.set(mesh, { frame: this.frame, mip });
    return mip;
  }

  private colorMipMaterial(material: GpuDiffuse, requestedMip: number, preserveAtlas = false) {
    const baseMipLevel = Math.min(requestedMip, material.texture.mipLevelCount - 1);
    if (!baseMipLevel) return material;
    const key = preserveAtlas ? -baseMipLevel : baseMipLevel;
    let variants = this.colorMipMaterials.get(material);
    if (!variants) this.colorMipMaterials.set(material, (variants = new Map()));
    let variant = variants.get(key);
    if (!variant) {
      // Impostors compute tile coordinates from the atlas's original dimensions.
      const view = preserveAtlas ? material.view : material.texture.createView({ baseMipLevel });
      const sampler = preserveAtlas
        ? this.device.createSampler({
            addressModeU: "repeat",
            addressModeV: "repeat",
            minFilter: "linear",
            magFilter: "linear",
            mipmapFilter: "linear",
            lodMinClamp: baseMipLevel,
          })
        : this.sampler;
      variant = {
        texture: material.texture,
        view,
        group: this.device.createBindGroup({
          layout: this.textureLayout,
          entries: [
            { binding: 0, resource: view },
            { binding: 1, resource: sampler },
            { binding: 2, resource: { buffer: this.hasDiffuse } },
          ],
        }),
        bytes: 0,
        frame: this.frame,
        sourceKey: material.sourceKey,
      };
      variants.set(key, variant);
    }
    return variant;
  }

  hasResidentModel(mesh: StreetChunk, textures: readonly StreetTextureHandle[]) {
    return this.geometry.has(mesh) && textures.every((texture) => this.textures.has(texture));
  }

  get authoredTerrainDetail() {
    return (
      this.quality.authoredTerrainDetail === true ||
      (this.quality.meshLod === "high" &&
        this.quality.textureQuality === "high" &&
        !this.quality.distanceQuality)
    );
  }

  get usesFoliageShadowHandoff() {
    return this.quality.foliageShadowHandoff === true;
  }

  get stableGrassCoverage() {
    return this.quality.stableGrassCoverage === true;
  }

  get authoredPavementDetail() {
    return this.quality.authoredPavementDetail === true;
  }

  get authoredGroundNormals() {
    return this.quality.authoredGroundNormals === true;
  }

  get authoredPropMaterials() {
    return this.quality.authoredPropMaterials === true;
  }

  get authoredBridgeMaterials() {
    return this.quality.authoredBridgeMaterials === true;
  }

  get preciseBridgeCoverage() {
    return this.quality.preciseBridgeCoverage === true;
  }

  setBridgeCoverage(coverage: ReadonlyMap<StreetChunk, number> | undefined) {
    this.bridgeCoverage = coverage;
  }

  get authoredTreeNormals() {
    return this.quality.authoredTreeNormals === true;
  }

  get usesFoliageCoverage() {
    return this.quality.foliageCoverage === true;
  }

  private pipelineTimer?: StreetWebgpuPipelineTimer;

  stopPipelineTiming() {
    this.pipelineTimer?.dispose();
    this.pipelineTimer = undefined;
  }

  begin(
    camera: StreetStreamView,
    width: number,
    height: number,
    lighting: StreetLighting | undefined,
    origin: readonly [number, number, number],
    atlasCapacity = 1,
    interiorClips?: Iterable<Float32Array>,
    sceneReady = false,
    stationary = true,
    collectSolidOcclusion: boolean | readonly StreetChunk[] = false,
    nearShadowProof?: StreetNearShadowOmission & {
      camera: StreetStreamView;
      origin: StreetStreamView["eye"];
      width: number;
      height: number;
    },
  ) {
    const [x, y, z] = camera.eye;
    this.solidFrame =
      collectSolidOcclusion &&
      (typeof collectSolidOcclusion !== "boolean" ||
        rendererReview.solidDepthOcclusion ||
        rendererReview.solidDepthStreaming ||
        rendererReview.spanDepthOcclusion)
        ? {
            eye: [origin[0] + x, origin[1] + y, origin[2] + z],
            draws: [],
            nearby: new WeakMap(),
            shell: typeof collectSolidOcclusion === "boolean" ? undefined : collectSolidOcclusion,
          }
        : undefined;
    this.ready = false;
    this.foliageEdgeDraws.length = 0;
    this.drewWater = false;
    this.missingTextureInputs.clear();
    this.missingVisibleColorInputs.clear();
    this.missingSkylineAtlasInputs.clear();
    this.missingDetailedCanopyInputs.clear();
    const drawable = !this.disposed && Boolean(width && height) && camera.farPlane !== undefined;
    if (
      rendererReview.garageInstanceRanges ||
      this.garageInstancePreparation ||
      (this.previousInstanceView && !rendererReview.asyncInstanceRanges)
    )
      this.updateInstancePreparationScope(camera, origin, drawable);
    if (!drawable) return;
    this.frame++;
    this.orderedMeshBuilds = 0;
    if (this.overviewBatch && this.frame - this.overviewBatch.frame >= overviewBatch.idleFrames)
      this.releaseOverviewBatch();
    for (const batch of this.terrainTableBatches)
      if (this.frame - batch.frame >= terrainTable.idleFrames) this.releaseTerrainTable(batch);
    if (this.orderedMeshCache.size && this.frame % orderedMesh.idleFrames === 0)
      this.releaseOrderedMeshBatches(this.frame - orderedMesh.idleFrames);
    if (this.seabedBatch && this.frame - this.seabedBatch.frame >= orderedMesh.idleFrames)
      this.releaseSeabedBatch();
    this.initialSceneReady ||= sceneReady;
    if (this.usesAsyncInstancePreparation) {
      this.instancePreparation ??= new StreetVisibleInstances(() =>
        this.instancePreparationWake?.(),
      );
      const time = performance.now();
      const prepareWhileMoving =
        rendererReview.stableAsyncInstanceRanges || this.garageInstancePreparation;
      const requestPreparation =
        this.initialSceneReady &&
        !this.inspection?.filtersScene &&
        !this.inspection?.capturing &&
        (stationary || prepareWhileMoving);
      this.prepareInstancesThisFrame =
        requestPreparation &&
        mayPrepareStreetInstanceRanges(camera, stationary, this.previousInstanceView, time);
      // A settled camera may need one more frame after a resize or zoom.
      if (requestPreparation && stationary && !this.prepareInstancesThisFrame)
        this.instancePreparationWake?.();
      this.instanceMotionSample =
        prepareWhileMoving && !stationary ? { frame: this.frame, time } : undefined;
      this.previousInstanceView = { camera, time };
    }
    this.worldOrigin = origin;
    this.atlasIndices.clear();
    this.reserveAtlasOrigins(atlasCapacity);
    if (this.interiorClips.prepare(interiorClips)) this.cameraGroups.length = 0;
    const rayMask = this.foliageRayMaterialMode ? this.foliageRays?.materialMask : undefined;
    const mask =
      rayMask?.width === Math.ceil(width / foliageRayConstants.divisor) &&
      rayMask.height === Math.ceil(height / foliageRayConstants.divisor)
        ? rayMask
        : undefined;
    if (mask !== this.foliageRayMask) {
      this.foliageRayMask = mask;
      this.foliageRayMaskView = mask?.createView();
      this.cameraGroups.length = 0;
    }
    this.cameraGroup = this.cameraBindings(0);
    this.portalIndex = 0;
    this.boundPortalIndex = 0;
    this.geometryUploadBytes = 0;
    this.textureUploadBytes = 0;
    this.deferredUpload = false;
    this.reclaimGeometryBytes = 0;
    this.reclaimTextureBytes = Math.max(
      0,
      this.textureBytes +
        this.packedCanopyWantedBytes -
        this.packedCanopyBytes -
        this.residency.textureBytes,
    );
    this.reclaimReloadedTextureBytes = 0;
    this.reclaimForegroundTextureBytes = 0;
    this.reclaimShadowMaskBytes = 0;
    this.reclaimSkylineAtlasBytes = 0;
    this.reclaimCanopyAtlasBytes = 0;
    this.canopyAtlasReclaims.clear();
    this.shadowMaskDeferred = false;
    this.shadowGeometryReclaimPending = false;
    this.shadowGeometryUploadDeferred = false;
    const { canvas, device, context } = this;
    if (!this.depth || canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      this.depth?.destroy();
      this.depth = device.createTexture({
        size: [width, height],
        format: streetWebgpuDepthFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.depthView = this.depth.createView();
    }
    const uniform = this.frameUniform;
    uniform.set(streetWebgpuProjection(camera));
    uniform.set(camera.eye, 16);
    uniform[19] = Number(Boolean(lighting));
    if (lighting) {
      uniform.set(lighting.sunDirection, 20);
      uniform.set(lighting.sunlight, 24);
      uniform.set(
        lighting.skyLight.map((value, i) => value * lighting.ambientSkyGain[i]),
        28,
      );
      uniform.set(lighting.groundLight, 32);
      uniform.set(lighting.horizonColor, 36);
      uniform.set(lighting.zenithColor, 40);
      uniform.set(lighting.fogProfile, 44);
      uniform[47] = camera.eye[2] + origin[2];
    }
    uniform.set([width, height], 48);
    this.foliageRayViewKey =
      this.foliageRayMaterialMode && stationary && sceneReady && lighting
        ? [
            this.foliageRayMaterialMode,
            width,
            height,
            ...uniform.subarray(0, 16),
            ...origin,
            ...lighting.sunDirection,
          ].join(",")
        : undefined;
    if (!this.foliageRayViewKey) this.foliageRaySampleKey = undefined;
    this.foliageRayWarmup = false;
    this.foliageRaySampleApplied =
      mask !== undefined &&
      this.foliageRayViewKey !== undefined &&
      this.foliageRayViewKey === this.foliageRaySampleKey;
    const quality = streetWebgpuFrameQuality;
    uniform[quality.word] =
      (this.usesFoliageCoverage ? quality.foliageCoverage : 0) |
      (this.quality.shadowDetail === "soft-contact" ? quality.softContact : 0) |
      (this.quality.shadowDetail === "depth-contact" ? quality.depthContact : 0);
    uniform[quality.directFoliageRaysWord] = this.foliageRaySampleApplied
      ? this.foliageRayMaterialMode
      : 0;
    const inspection = this.inspection?.active ? this.inspection : undefined;
    if (inspection) {
      inspection.begin(width, height);
      for (const [mesh, geometry] of this.geometry) inspection.registerMesh(geometry.indices, mesh);
      if (inspection.capturing) {
        for (const entry of this.textures.values())
          inspection.registerTexture(entry.texture, entry.sourceKey);
        for (const entry of this.detailArrays.values())
          inspection.registerTexture(entry.texture, "Material detail atlas");
        for (const entry of this.packedCanopies.values())
          inspection.registerTexture(entry.texture, "Packed canopy coverage");
      }
    }
    const sceneEncoder = device.createCommandEncoder();
    const encoder = inspection?.wrap(sceneEncoder) ?? sceneEncoder;
    this.directionalAmbient?.prepare(
      this.depth,
      camera,
      Boolean(this.quality.directionalAmbientOcclusion && lighting && sceneReady && stationary),
    );
    if (lighting && this.usesFoliageCoverage) this.foliageCoverage?.prepare(encoder, camera.eye);
    this.sky.prepare(encoder, camera, lighting, origin, this.skyMotion);
    uniform[55] = 0;
    if (this.sky.cloudShadowSample && lighting) {
      uniform.set(this.sky.cloudShadowSample, 52);
      uniform.set([origin[0], origin[1], lighting.cloudLayer[0], lighting.cloudLayer[1]], 56);
    }
    device.queue.writeBuffer(this.camera, 0, uniform);
    if (lighting && this.shadows) {
      this.drawingShadowGeometry = true;
      try {
        this.shadows.paint(
          encoder,
          (caster) => this.shadowCaster(caster),
          this.usesFoliageShadowHandoff,
          stationary &&
            sceneReady &&
            !this.inspection?.filtersScene &&
            nearShadowProof?.width === width &&
            nearShadowProof.height === height &&
            nearShadowProof.origin.every((value, axis) => value === origin[axis]) &&
            sameStreetOcclusionView(camera, nearShadowProof.camera)
            ? nearShadowProof
            : undefined,
        );
      } finally {
        this.drawingShadowGeometry = false;
      }
    }
    const destination = context.getCurrentTexture();
    const mode = this.quality.antialiasing ?? "off";
    let color = destination;
    if (mode !== "off") {
      this.antialiasingPass ??= new StreetWebgpuAntialiasingPass(device, destination.format);
      color = this.antialiasingPass.target(width, height);
      this.antialiasingFrame = { destination, mode };
    } else this.antialiasingPass?.releaseTarget();
    const shadowGroup = this.shadows?.bindings(
      this.nearShadow,
      this.distantShadow,
      this.detailShadow,
      this.overheadOcclusion,
      this.usesTerrainLipShadows,
      this.usesLocalShadowDetail,
    );
    this.waterFrame = { color, camera, lighting, shadowGroup };
    const attachments: GPURenderPassDescriptor & { resourceTable?: StreetGpuResourceTable } = {
      label: "Scene · Opaque and decals",
      resourceTable: this.activeBindless?.textures.table,
      colorAttachments: [
        {
          view: color.createView(),
          clearValue: [0.11, 0.13, 0.17, 1],
          loadOp: "clear",
          storeOp: "store",
        },
      ],
      depthStencilAttachment: {
        view: this.depthView!,
        depthClearValue: 1,
        depthLoadOp: "clear",
        depthStoreOp: "store",
        stencilClearValue: 0,
        stencilLoadOp: "clear",
        stencilStoreOp: "store",
      },
    };
    const pass = encoder.beginRenderPass(attachments);
    pass.setBindGroup(0, this.cameraGroup!);
    if (shadowGroup) pass.setBindGroup(streetWebgpuShadowBindGroup, shadowGroup);
    this.encoder = encoder;
    this.pass = pass;
    if (this.onSceneDraws) this.sceneDraws = emptyStreetSceneDraws();
    this.terrainDebugDraws?.encoding.clear();
    this.meshDebugDraws?.encoding.clear();
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.diffuse = undefined;
    this.roadGroup = undefined;
    this.stencilReference = undefined;
    // Residency can change between texture plans. Skip pages already uploaded
    // and handles whose backing source is still waiting to be staged.
    const terrainPage = this.foregroundTerrainPages.find((handle) => {
      const source = this.textureSources.get(handle);
      return (
        source &&
        !this.textures.has(handle) &&
        source.bytes <= this.residentTextureLimit(true, true)
      );
    });
    this.foregroundTerrainPage = terrainPage;
    // Keep the compact inputs of a planned close surface until its other maps arrive.
    for (const handle of this.residentEarlyTextures) {
      const key = this.textures.get(handle)?.sourceKey;
      if (!key || !this.earlySurfaceSourceKeys.has(key)) this.residentEarlyTextures.delete(handle);
      else this.textureForDraw(handle);
    }
    if (terrainPage || this.pendingPriorityTextures.size) {
      const pending = this.pendingPriorityTextures;
      this.pendingPriorityTextures = new Set();
      // Foreground props have their own headroom, including on the frame
      // after a streaming reply competes with the layered surface queue.
      for (const handle of pending) {
        const source = this.textureSources.get(handle);
        if (!source?.sourceKey || !this.foregroundSourceKeys.has(source.sourceKey)) continue;
        pending.delete(handle);
        this.textureForDraw(handle);
      }
      if (terrainPage) {
        pending.delete(terrainPage);
        this.textureForDraw(terrainPage);
      }
      const canopy: { handle: NativeTextureInput; rank: number }[] = [];
      for (const handle of pending) {
        const key = this.textureSources.get(handle)?.sourceKey;
        const rank = key === undefined ? undefined : this.visibleCanopyAtlasRank.get(key);
        if (rank === undefined) continue;
        canopy.push({ handle, rank });
        pending.delete(handle);
      }
      canopy.sort((a, b) => a.rank - b.rank);
      for (const { handle } of canopy) this.textureForDraw(handle);
      for (const handle of pending) {
        const key = this.textureSources.get(handle)?.sourceKey;
        if (key && this.surfaceSourceKeys.has(key)) this.textureForDraw(handle);
      }
      // Give waiting meshes the space reclaimed for them before ordinary draws
      // refill it. Process visible layered surfaces and foreground props first.
      for (const handle of pending) {
        const source = this.textureSources.get(handle);
        if (
          source &&
          (this.compactMeshSource(source.sourceKey, source.bytes) ||
            (source.sourceKey && this.coarsePropKeys.has(source.sourceKey)))
        )
          this.textureForDraw(handle);
      }
    }
  }

  updateFoliageCoverage(
    mesh: StreetChunk,
    bounds: readonly [number, number, number, number, number, number],
  ) {
    if (this.usesFoliageCoverage) this.foliageCoverage?.install(mesh, bounds);
  }

  removeFoliageCoverage(id: string) {
    this.foliageCoverage?.remove(id);
  }

  get acceptsShadows() {
    return Boolean(this.shadows) && !this.disposed;
  }
  get maxTextureDimension2D() {
    return this.device.limits.maxTextureDimension2D;
  }

  setCloudNoise(noise: Uint8Array<ArrayBuffer>) {
    return !this.disposed && this.sky.setCloudNoise(noise);
  }
  setNativeClouds(assets: StreetCloudAssets) {
    return !this.disposed && this.sky.setNativeClouds(assets);
  }
  setSkyMotion(motion: StreetWebgpuSkyMotion) {
    this.skyMotion = motion;
  }

  get hasNativeWaterFrame() {
    return this.drewWater && !this.disposed;
  }

  setWaterMaterials(source: StreetWaterMaterials) {
    return !this.disposed && this.water.setMaterials(source);
  }
  setWaterOptics(source?: StreetWaterOptics, tile = false) {
    return !this.disposed && this.water.setOptics(source, tile);
  }
  setWaterTime(time: number) {
    this.waterTime = time;
  }

  uploadOceanPhase(slot: 0 | 1, wave: StreetOceanWave) {
    if (!this.disposed) this.water.uploadOceanPhase(slot, wave);
  }

  private finishScenePass(pass: GPURenderPassEncoder) {
    // Pending surface draws belong to this pass, before effects sample its attachments.
    if (this.pendingOrderedMeshes?.length) this.flushOrderedMeshBatch();
    pass.end();
  }

  drawContactShadows(revision: number, moving: boolean, loading: boolean, depthChanged: boolean) {
    const frame = this.waterFrame;
    if (!this.pass || !this.encoder || !this.depth || !frame?.lighting || !this.ready || loading) {
      this.contactShadows.invalidate();
      return false;
    }
    const parameters = this.contactShadows.prepare(
      this.depth,
      frame.camera,
      frame.lighting,
      revision,
      moving,
      depthChanged || this.geometryUploadBytes > 0 || this.textureUploadBytes > 0,
      this.quality.ambientOcclusion,
    );
    const directionalAmbient = this.directionalAmbient;
    const gather = directionalAmbient?.shouldGather(
      revision,
      depthChanged || this.geometryUploadBytes > 0 || this.textureUploadBytes > 0,
    );
    if (!parameters && !gather) return false;
    this.finishScenePass(this.pass);
    if (gather && directionalAmbient) directionalAmbient.gather(this.encoder, this.depth, revision);
    this.pass = parameters
      ? this.contactShadows.paint(this.encoder, frame.color, parameters)
      : this.encoder.beginRenderPass({
          label: "Scene · After ambient occlusion",
          colorAttachments: [{ view: frame.color.createView(), loadOp: "load", storeOp: "store" }],
        });
    return true;
  }

  get needsDirectionalAmbientFrame() {
    return this.foliageRayWarmup || this.directionalAmbient?.needsFrame === true;
  }

  get directionalAmbientApplied() {
    return this.directionalAmbient?.applied === true;
  }

  get usesFoliageRayShadows() {
    return (
      this.foliageRays !== undefined &&
      (this.quality.foliageRayShadows === true || this.foliageRayMaterialMode !== 0)
    );
  }

  private get foliageRayMaterialMode() {
    if (!this.supportsDirectFoliageRays) return 0;
    if (this.quality.skyFoliageRayOcclusion) return foliageRayConstants.skyMaterialMode;
    return this.quality.directFoliageRayShadows ? foliageRayConstants.directMaterialMode : 0;
  }

  drawFoliageRayShadows(
    revision: number,
    moving: boolean,
    sources: () => Iterable<StreetFoliageRaySource>,
  ) {
    const frame = this.waterFrame;
    const materialMaskOnly = this.foliageRayMaterialMode !== 0;
    if (
      !this.foliageRays ||
      !this.pass ||
      !this.encoder ||
      !this.depth ||
      !frame?.lighting ||
      !this.ready ||
      (materialMaskOnly && !this.foliageRayViewKey)
    )
      return;
    const parameters = this.foliageRays.prepare(
      this.depth,
      frame.camera,
      frame.lighting,
      this.worldOrigin,
      revision,
      moving,
      sources,
      materialMaskOnly,
      this.foliageRayMaterialMode === foliageRayConstants.skyMaterialMode,
    );
    if (!parameters) {
      this.foliageRaySampleKey = undefined;
      return;
    }
    this.finishScenePass(this.pass);
    this.pass = this.foliageRays.paint(this.encoder, frame.color, parameters, !materialMaskOnly);
    if (materialMaskOnly) {
      this.foliageRayWarmup = !this.foliageRaySampleApplied;
      this.foliageRaySampleKey = this.foliageRayViewKey;
    }
  }

  invalidateWaterReflection() {
    this.waterReflection.invalidate();
  }

  drawWater(
    packets: readonly StreetWebgpuWaterPacket[],
    refraction: boolean,
    requireBottom: boolean,
    oceanPhase?: StreetOceanPhase,
    reflectionRequest?: StreetWebgpuReflectionRequest,
  ) {
    const frame = this.waterFrame;
    if (!frame || !this.pass || !this.encoder) return;
    const ocean = this.oceanDrawBatch.prepare(packets, this.worldOrigin, performance.now());
    if (ocean?.retired) this.deleteGeometry(ocean.retired);
    let mergedUntil = 0;
    const draws = packets.flatMap((packet, index) => {
      if (index < mergedUntil || packet.ranges?.length === 0) return [];
      const packed = ocean?.first === index ? this.mesh(ocean.packet.mesh, true) : undefined;
      if (packed && ocean) {
        mergedUntil = ocean.end;
        return [{ packet: ocean.packet, geometry: packed }];
      }
      const geometry = this.mesh(packet.mesh, true),
        poses = packet.mesh.instances?.poses;
      if (!geometry || (poses && !this.ensurePropGeometry(geometry, poses, undefined))) return [];
      const portal = this.interiorClips.index(packet.clip);
      const coverage =
        packet.coverage && this.useTextureInput(packet.coverage)
          ? this.textureForDraw(packet.coverage)?.view
          : undefined;
      return [
        {
          packet,
          geometry,
          coverage,
          cameraGroup: portal ? this.cameraBindings(portal) : undefined,
        },
      ];
    });
    if (!draws.length) return;
    this.finishScenePass(this.pass);
    const encoder = this.encoder,
      cameraGroup = this.cameraGroup!;
    const reflection =
      reflectionRequest && frame.lighting
        ? this.waterReflection.draw(
            encoder,
            reflectionRequest,
            frame.camera,
            frame.lighting,
            cameraGroup,
            () => streetWebgpuProjection(frame.camera),
            (packet) => {
              const geometry = this.mesh(packet.mesh, true);
              if (!geometry) return;
              const primary =
                packet.texture && this.useTextureInput(packet.texture)
                  ? this.textureForDraw(packet.texture)
                  : undefined;
              const material =
                primary ??
                (packet.texture && packet.mesh.kind === "skyline"
                  ? this.skylineAtlas(packet.texture)
                  : undefined);
              if (packet.cutout && !material) return;
              return {
                first: packet.first,
                count: packet.count,
                cutout: packet.cutout,
                geometry,
                material: (material ?? this.fallback).group,
              };
            },
            (texture, count) => this.encodeTextureMips(texture, count, 0, encoder),
          )
        : undefined;
    this.pass = this.water.draw(
      encoder,
      {
        ...frame,
        origin: this.worldOrigin,
        time: this.waterTime,
        depth: this.depth!,
        depthView: this.depthView!,
        cameraGroup: this.cameraGroup!,
        sky: this.sky.waterEnvironment,
        refraction,
        requireBottom,
        oceanPhase,
        reflection,
      },
      draws,
      (texture, count, layer) => this.encodeTextureMips(texture, count, layer),
    );
    if (this.sceneDraws)
      for (const { packet } of draws)
        this.sceneDraws.water += packet.mesh.instances && packet.ranges ? packet.ranges.length : 1;
    this.drewWater = true;
    this.ready = true;
  }

  get filtersInspectedScene() {
    return this.inspection?.filtersScene ?? false;
  }

  submittedSolidOccluders() {
    return this.solidFrame?.draws ?? [];
  }

  retainsSolidGeometry(
    draws: readonly StreetSolidDepthDraw[],
    meshForOwner: (owner: string) => StreetChunk | undefined,
  ) {
    let owner: string | undefined;
    let resident: GpuGeometry | undefined;
    for (const draw of draws) {
      if (owner !== draw.owner) {
        owner = draw.owner;
        const mesh = meshForOwner(owner);
        resident = mesh && this.geometry.get(mesh);
      }
      if (!resident || resident.vertices !== draw.vertices || resident.indices !== draw.indices)
        return false;
    }
    return true;
  }

  retainsGarageShell(shell: readonly StreetChunk[], draws: readonly StreetSolidDepthDraw[]) {
    let retained = 0;
    for (const mesh of shell) {
      const geometry = this.geometry.get(mesh);
      if (!geometry) return false;
      let owner = false;
      for (const draw of draws) {
        if (draw.owner !== mesh.id) continue;
        if (draw.vertices !== geometry.vertices || draw.indices !== geometry.indices) return false;
        owner = true;
        retained++;
      }
      if (!owner) return false;
    }
    return retained === draws.length && retained > 0;
  }

  canSampleOpaqueDepth(focusOnly: boolean) {
    if (this.disposed) return false;
    const sampler = this.opaqueOcclusion;
    return !sampler || (focusOnly ? sampler.focusAvailable : sampler.available);
  }

  captureFocusCutouts(record?: (mesh: StreetChunk, draw: StreetFocusCutoutDraw) => void) {
    this.recordFocusCutout = record;
  }

  sampleOpaqueOcclusion(
    receive: (tiles: StreetDepthTiles, draws?: readonly StreetSolidDepthDraw[]) => void,
    focusOnly = false,
  ) {
    const { pass, encoder, depth, depthView, waterFrame } = this;
    if (!pass || !encoder || !depth || !depthView || !waterFrame || this.disposed) return;
    this.opaqueOcclusion ??= new StreetWebgpuOcclusion(this.device);
    if (!this.canSampleOpaqueDepth(focusOnly)) return;
    this.finishScenePass(pass);
    const draws = focusOnly ? undefined : this.solidFrame?.draws;
    const original = (tiles?: StreetDepthTiles) => {
      if (tiles && !this.disposed && !this.inspection?.filtersScene)
        receive(tiles, tiles.solid ? draws : undefined);
    };
    if (draws?.length) {
      this.solidOcclusion ??= {
        sampler: new StreetWebgpuOcclusion(this.device),
        target: new StreetWebgpuSolidDepth(this.device, this.camera),
      };
    }
    const solid =
      draws?.length && this.solidOcclusion?.sampler.available ? this.solidOcclusion : undefined;
    if (solid) {
      const target = solid.target.draw(encoder, depth.width, depth.height, draws!);
      let base: StreetDepthTiles | undefined;
      let cached: StreetDepthTiles | undefined;
      let pending = 2;
      const complete = () => {
        if (--pending === 0 && base) original({ ...base, solid: cached?.values });
      };
      this.opaqueOcclusion.sample(encoder, depth, (tiles) => {
        base = tiles;
        complete();
      });
      solid.sampler.sample(encoder, target, (tiles) => {
        cached = tiles;
        complete();
      });
    } else this.opaqueOcclusion.sample(encoder, depth, original, focusOnly);
    const attachments: GPURenderPassDescriptor & { resourceTable?: StreetGpuResourceTable } = {
      label: "Scene · After depth sampling",
      resourceTable: this.activeBindless?.textures.table,
      colorAttachments: [{ view: waterFrame.color.createView(), loadOp: "load", storeOp: "store" }],
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: "load",
        depthStoreOp: "store",
        stencilLoadOp: "load",
        stencilStoreOp: "store",
      },
    };
    this.pass = encoder.beginRenderPass(attachments);
    this.pass.setBindGroup(0, this.cameraGroup!);
    if (waterFrame.shadowGroup)
      this.pass.setBindGroup(streetWebgpuShadowBindGroup, waterFrame.shadowGroup);
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.diffuse = undefined;
    this.roadGroup = undefined;
    this.stencilReference = undefined;
    this.boundPortalIndex = 0;
  }

  drawSky() {
    const pass = this.pass;
    if (!pass || !this.sky.draw(pass)) return;
    if (this.sceneDraws) this.sceneDraws.sky++;
    pass.setBindGroup(0, this.cameraGroup!);
    this.boundPortalIndex = 0;
    this.pipeline = undefined;
    this.ready = true;
  }

  get usesLocalShadowDetail() {
    return (
      this.quality.shadowDetail !== undefined &&
      this.quality.shadowDetail !== "standard" &&
      (this.shadows?.usesLocalDetail ?? false)
    );
  }

  get usesTerrainLipShadows() {
    return (
      this.quality.terrainLipShadows === true && this.shadows?.supportsTerrainLipShadows === true
    );
  }

  get needsLocalShadowSchedule() {
    return this.usesLocalShadowDetail || this.usesTerrainLipShadows;
  }

  get usesOverheadOcclusion() {
    return (
      this.quality.overheadOcclusion === true && (this.shadows?.usesOverheadOcclusion ?? false)
    );
  }

  setShadowSampling(
    near: StreetShadowSample | undefined,
    distant: StreetShadowSample | undefined,
    detail?: StreetShadowSample,
    overhead?: StreetShadowSample,
  ) {
    this.overheadOcclusion = overhead;
    this.nearShadow = near;
    this.detailShadow = detail;
    this.distantShadow = distant;
    if (!near && this.packedCanopyWanted.size) this.selectPackedCanopyShadows([]);
  }

  queueShadowCascade(
    target: StreetShadowTarget,
    axes: number[][],
    eye: StreetStreamView["eye"],
    casters: StreetWebgpuShadowCaster[],
  ) {
    if (!this.acceptsShadows) return;
    if (target.detail) {
      if (target.terrainLips ? this.usesTerrainLipShadows : this.usesLocalShadowDetail)
        this.shadows?.queue({ target, axes, eye, casters });
      return;
    }
    const distances = new Map<StreetTextureHandle, number>(),
      canopyDistances = new Map<StreetTextureHandle, number>();
    for (const { mask, maskDistance, canopy } of casters) {
      const selected = canopy ? canopyDistances : distances;
      if (mask && maskDistance !== undefined && maskDistance < (selected.get(mask) ?? Infinity))
        selected.set(mask, maskDistance);
    }
    const canopyLimit = target.distant
      ? streetWebgpuShadowMasks.distantCanopyAtlases
      : streetWebgpuShadowMasks.nearCanopyAtlases;
    const canopy = new Set(
      [...canopyDistances]
        .sort((a, b) => a[1] - b[1])
        .slice(0, canopyLimit)
        .map(([handle]) => handle),
    );
    if (target.distant) this.distantCanopyShadows = canopy;
    else {
      this.nearCanopyShadows = canopy;
      if (rendererReview.canopyShadowMips) this.selectPackedCanopyShadows(casters);
    }
    const limit = target.distant
      ? streetWebgpuShadowMasks.distantInputs
      : streetWebgpuShadowMasks.nearInputs;
    const requested = new Set(
      [...distances]
        .sort((a, b) => a[1] - b[1])
        .slice(0, limit)
        .map(([handle]) => handle),
    );
    if (target.distant) this.distantShadowMasks = requested;
    else this.nearShadowMasks = requested;
    this.shadows?.queue({ target, axes, eye, casters });
  }

  *requestedShadowMaskInputs() {
    if (this.nearShadow)
      for (const handle of this.nearShadowMasks) if (this.wantsShadowMask(handle)) yield handle;
    if (this.distantShadow)
      for (const handle of this.distantShadowMasks)
        if ((!this.nearShadow || !this.nearShadowMasks.has(handle)) && this.wantsShadowMask(handle))
          yield handle;
  }

  *requestedCanopyShadowInputs() {
    if (this.nearShadow)
      for (const handle of this.nearCanopyShadows) if (!this.hasTextureInput(handle)) yield handle;
    if (this.distantShadow)
      for (const handle of this.distantCanopyShadows)
        if (
          (!this.nearShadow || !this.nearCanopyShadows.has(handle)) &&
          !this.hasTextureInput(handle)
        )
          yield handle;
  }

  private selectPackedCanopyShadows(casters: readonly StreetWebgpuShadowCaster[]) {
    const impacts = new Map<StreetTextureHandle, number>();
    for (const { mask, shadowFootprint } of casters) {
      if (mask && shadowFootprint && this.packedCanopyCosts.has(mask))
        impacts.set(mask, Math.max(impacts.get(mask) ?? 0, shadowFootprint));
    }
    const selected = new Set<StreetTextureHandle>();
    const budget = streetWebgpuShadowMasks.packedCanopyTextureBudgetBytes;
    let bytes = 0;
    for (const [handle] of [...impacts].sort((a, b) => b[1] - a[1])) {
      const cost = this.packedCanopyCosts.get(handle)!;
      if (bytes + cost > budget) continue;
      selected.add(handle);
      bytes += cost;
    }
    this.packedCanopyWanted = selected;
    this.packedCanopyWantedBytes = bytes;
    for (const handle of this.packedCanopies.keys())
      if (!selected.has(handle)) this.releasePackedCanopy(handle);
  }

  *requestedPackedCanopyShadowInputs() {
    if (!this.nearShadow) return;
    for (const handle of this.packedCanopyWanted) {
      const bytes = this.packedCanopyCosts.get(handle);
      if (
        bytes !== undefined &&
        !this.packedCanopies.has(handle) &&
        this.textureBytes + bytes <= this.residency.textureBytes
      )
        yield handle;
    }
  }

  installPackedCanopyShadow(handle: StreetTextureHandle, levels: readonly StreetCanopyShadowMip[]) {
    if (!this.packedCanopyWanted.has(handle) || this.packedCanopies.has(handle)) return false;
    const [base] = levels;
    const bytes = levels.reduce((size, level) => size + level.channels.byteLength, 0);
    if (
      !base ||
      bytes !== this.packedCanopyCosts.get(handle) ||
      this.packedCanopyBytes + bytes > streetWebgpuShadowMasks.packedCanopyTextureBudgetBytes ||
      this.textureBytes + bytes > this.residency.textureBytes
    )
      return false;
    if (
      levels.some(
        ({ width, height, channels }, mip) =>
          width < 1 ||
          height < 1 ||
          width !== base.width >> mip ||
          height !== base.height >> mip ||
          channels.length !== width * height * 2,
      )
    )
      return false;
    const device = this.device;
    const texture = device.createTexture({
      size: [base.width, base.height],
      format: "rg8unorm",
      mipLevelCount: levels.length,
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING,
    });
    for (const [mipLevel, { width, height, channels }] of levels.entries())
      device.queue.writeTexture(
        { texture, mipLevel },
        channels,
        { bytesPerRow: width * 2, rowsPerImage: height },
        [width, height],
      );
    if (!this.packedCanopyUniform) {
      this.packedCanopyUniform = device.createBuffer({
        size: streetWebgpuSurfaceMaterialBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      device.queue.writeBuffer(
        this.packedCanopyUniform,
        0,
        new Uint32Array([streetPackedCanopyShadowInputFlag]),
      );
    }
    const group = device.createBindGroup({
      layout: this.textureLayout,
      entries: [
        { binding: 0, resource: texture.createView() },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.packedCanopyUniform } },
      ],
    });
    this.packedCanopies.set(handle, { texture, group, bytes });
    this.packedCanopyBytes += bytes;
    this.textureBytes += bytes;
    return true;
  }

  private releasePackedCanopy(handle: StreetTextureHandle) {
    const packed = this.packedCanopies.get(handle);
    if (!packed) return;
    this.inspection?.removeTexture(packed.texture);
    packed.texture.destroy();
    this.packedCanopies.delete(handle);
    this.packedCanopyBytes -= packed.bytes;
    this.textureBytes -= packed.bytes;
  }

  wantsShadowMask(handle: StreetTextureHandle) {
    if (!this.acceptsShadows || !this.selectedShadowMask(handle)) return false;
    const compact = this.shadowMaskInputs.get(handle);
    return !this.hasTextureInput(handle) && !(compact && this.hasTextureInput(compact));
  }

  private selectedShadowMask(handle: StreetTextureHandle) {
    return Boolean(
      (this.nearShadow && this.nearShadowMasks.has(handle)) ||
      (this.distantShadow && this.distantShadowMasks.has(handle)),
    );
  }

  takeShadowRetry() {
    const retry = this.shadowRetry;
    this.shadowRetry = false;
    return retry;
  }

  private scheduleShadowRetry(geometryReclaimed: boolean, textureReclaimed: boolean) {
    // Ordinary frame retries do not invalidate cached cascades. Retry a
    // shadow geometry miss when its resource budget can make progress.
    if (
      (this.shadowGeometryReclaimPending && geometryReclaimed) ||
      this.shadowGeometryUploadDeferred ||
      (this.shadowMaskDeferred && (textureReclaimed || this.deferredUpload))
    )
      this.shadowRetry = true;
  }

  private shadowTextureReady(handle: NativeTextureInput) {
    // An upload may finish after the cascade that needed this coverage.
    if (this.missingShadowTextures.delete(handle)) this.shadowRetry = true;
  }

  isCanopyShadowInput(handle: StreetTextureHandle) {
    return (
      this.acceptsShadows &&
      Boolean(
        (this.nearShadow && this.nearCanopyShadows.has(handle)) ||
        (this.distantShadow && this.distantCanopyShadows.has(handle)),
      )
    );
  }

  private retainCanopyAtlas(handle: NativeTextureInput, key: string | undefined) {
    return (
      nativeCanopySource(key) &&
      (this.canopyAtlasKeys.has(key!) || ("webgl" in handle && this.isCanopyShadowInput(handle)))
    );
  }

  private shadowCaster({ mesh, mask, canopy }: StreetWebgpuShadowCaster) {
    if (canopy) {
      // A coverage-only mask cannot reproduce directional canopy depth.
      if (!mask || !mesh.instances?.affine) return;
      const material = this.packedCanopies.get(mask) ?? this.textureForDraw(mask);
      const geometry = material && this.mesh(mesh, false);
      if (
        !material ||
        !geometry ||
        !this.ensurePropGeometry(geometry, mesh.instances.poses, this.canopyShape(mesh, geometry))
      ) {
        this.shadowMaskDeferred = true;
        return;
      }
      return { geometry, mask: material.group };
    }
    const compact = mask ? this.shadowMaskInputs.get(mask) : undefined;
    const input =
      mask && this.textures.has(mask)
        ? mask
        : compact && this.hasTextureInput(compact)
          ? compact
          : mask;
    if (input && !this.hasTextureInput(input)) {
      this.missingShadowTextures.add(input);
      return;
    }
    const geometry = this.mesh(mesh, !mask);
    if (
      !geometry ||
      (mesh.instances && !this.ensurePropGeometry(geometry, mesh.instances.poses, undefined))
    )
      return;
    const texture = input ? this.textureForDraw(input) : undefined;
    if (input && !texture) {
      this.missingShadowTextures.add(input);
      return;
    }
    return { geometry, mask: texture?.group };
  }

  private reserveAtlasOrigins(requested: number) {
    const bytesPerOrigin = streetWebgpuAtlasOriginFloats * Float32Array.BYTES_PER_ELEMENT;
    const limit = Math.floor(this.device.limits.maxStorageBufferBindingSize / bytesPerOrigin);
    const count = Math.min(limit, 2 ** Math.ceil(Math.log2(Math.max(1, requested))));
    if (this.atlasData.length >= count * streetWebgpuAtlasOriginFloats) return;
    this.atlasOrigins?.destroy();
    this.atlasData = new Float32Array(count * streetWebgpuAtlasOriginFloats);
    const buffer = this.device.createBuffer({
      size: this.atlasData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.atlasOrigins = buffer;
    this.cameraGroups.length = 0;
  }

  private cameraBindings(index: number) {
    return (this.cameraGroups[index] ??= this.createCameraBindings(index, this.atlasOrigins!));
  }

  private createCameraBindings(index: number, origins: GPUBuffer) {
    return this.device.createBindGroup({
      layout: this.cameraLayout,
      entries: [
        { binding: 0, resource: { buffer: this.camera } },
        { binding: 1, resource: { buffer: origins } },
        { binding: 2, resource: { buffer: this.sky.cloudShadowBuffer } },
        ...(this.supportsDirectFoliageRays
          ? [
              {
                binding: foliageRayConstants.materialMaskBinding,
                resource: this.foliageRayMaskView ?? this.fallback.view,
              },
            ]
          : []),
        this.interiorClips.binding(index),
        ...(this.foliageCoverage
          ? [
              {
                binding: streetFoliageCoverage.frameBinding,
                resource: { buffer: this.foliageCoverage.field },
              },
            ]
          : []),
        ...(this.directionalAmbient
          ? [
              {
                binding: streetDirectionalAmbient.fieldBinding,
                resource: { buffer: this.directionalAmbient.field },
              },
              {
                binding: streetDirectionalAmbient.controlBinding,
                resource: { buffer: this.directionalAmbient.control },
              },
            ]
          : []),
      ],
    });
  }

  setInteriorClip(edges?: Float32Array) {
    this.portalIndex = this.interiorClips.index(edges);
  }

  private bindInteriorClip(pass: GPURenderPassEncoder, index: number) {
    if (this.pendingOrderedMeshes?.length) this.flushOrderedMeshBatch();
    if (this.boundPortalIndex === index) return;
    pass.setBindGroup(0, this.cameraBindings(index));
    this.boundPortalIndex = index;
  }

  private atlasIndex(mesh: StreetChunk) {
    const cached = this.atlasIndices.get(mesh);
    if (cached !== undefined) return cached;
    const offset = this.atlasIndices.size * streetWebgpuAtlasOriginFloats;
    if (offset >= this.atlasData.length) return 0;
    const index = this.atlasIndices.size + 1;
    this.atlasData[offset] = mesh.origin[0] - this.worldOrigin[0];
    this.atlasData[offset + 1] = mesh.origin[1] - this.worldOrigin[1];
    this.atlasIndices.set(mesh, index);
    return index;
  }

  setPlacedDecalSources(sources: ReadonlySet<string>) {
    this.placedDecalSources = sources;
  }

  private geometryRoom(bytes: number, placedDecal = false) {
    const reserved =
      !placedDecal && this.placedDecalSources.size
        ? Math.max(0, streetWebgpuPlacedDecalGeometryHeadroomBytes - this.placedDecalGeometryBytes)
        : 0;
    const needed = this.geometryBytes + bytes + reserved - this.residency.geometryBytes;
    if (needed > 0) {
      this.reclaimGeometryBytes = Math.max(this.reclaimGeometryBytes, needed);
      if (this.drawingShadowGeometry) this.shadowGeometryReclaimPending = true;
      return false;
    }
    if (
      this.geometryUploadBytes &&
      this.geometryUploadBytes + bytes > streetWebgpuGeometryUploadBytesPerFrame
    ) {
      this.deferredUpload = true;
      if (this.drawingShadowGeometry) this.shadowGeometryUploadDeferred = true;
      return false;
    }
    return true;
  }

  private accountGeometryUpload(geometry: GpuGeometry, bytes: number, placedDecal = false) {
    geometry.bytes += bytes;
    this.geometryBytes += bytes;
    this.geometryUploadBytes += bytes;
    if (placedDecal) {
      geometry.placedDecalBytes = (geometry.placedDecalBytes ?? 0) + bytes;
      this.placedDecalGeometryBytes += bytes;
    }
  }

  private mesh(mesh: StreetChunk, allowMissingUv: boolean, placedDecal = false) {
    const resident = this.geometry.get(mesh);
    if (resident) {
      if (resident.frame !== this.frame) {
        resident.frame = this.frame;
        this.geometry.delete(mesh);
        this.geometry.set(mesh, resident);
      }
      return resident;
    }
    const uv =
      (rendererReview.waterHeightCoverage ? mesh.inlandWater?.uv : undefined) ??
      mesh.appearance?.uv;
    if (!uv && !allowMissingUv) return;
    const vertexCount = mesh.vertices.length / 4;
    const vertexBytes = vertexCount * streetWebgpuVertexLayout.strideBytes;
    const bytes = vertexBytes + Math.ceil(mesh.indices.byteLength / 4) * 4;
    if (bytes > this.residency.geometryBytes) return;
    if (!this.geometryRoom(bytes, placedDecal)) return;
    const endMesh = streetRendererTrace?.("Pack and upload mesh", mesh.id);
    const { device } = this;
    const computeVertices = this.vertexPacker.encodeBase(
      () => (this.mipEncoder ??= device.createCommandEncoder({ label: "Explore uploads" })),
      mesh,
      vertexCount,
      uv,
    );
    const { vertices, mutableVertices } = computeVertices
      ? { vertices: computeVertices, mutableVertices: undefined }
      : this.uploadBaseVertices(mesh, uv, vertexCount, vertexBytes);
    const indexData = new Uint8Array(
      mesh.indices.buffer,
      mesh.indices.byteOffset,
      mesh.indices.byteLength,
    );
    const indexBytes = bytes - vertexBytes;
    // Keep the cold-load path and map odd Uint16 counts, which cannot be queue-written.
    const writeIndices = this.initialSceneReady && indexData.byteLength === indexBytes;
    const indices = device.createBuffer({
      size: indexBytes,
      usage: GPUBufferUsage.INDEX | (writeIndices ? GPUBufferUsage.COPY_DST : 0),
      mappedAtCreation: !writeIndices,
    });
    if (writeIndices) device.queue.writeBuffer(indices, 0, indexData);
    else {
      new Uint8Array(indices.getMappedRange()).set(indexData);
      indices.unmap();
    }
    const geometry: GpuGeometry = {
      vertices,
      indices,
      indexFormat: mesh.indices instanceof Uint16Array ? "uint16" : "uint32",
      bytes: 0,
      frame: this.frame,
      mutableVertices,
    };
    this.geometry.set(mesh, geometry);
    if (this.inspection?.active) this.inspection.registerMesh(indices, mesh);
    this.accountGeometryUpload(geometry, bytes, placedDecal);
    endMesh?.();
    return geometry;
  }

  private uploadBaseVertices(
    mesh: StreetChunk,
    uv: Float32Array<ArrayBuffer> | undefined,
    vertexCount: number,
    vertexBytes: number,
  ) {
    const { strideBytes, uvOffsetBytes, normalOffsetBytes, tintOffsetBytes } =
      streetWebgpuVertexLayout;
    const packed = new ArrayBuffer(vertexBytes);
    const floats = new Float32Array(packed),
      normals = new Int16Array(packed),
      tint = new Uint8Array(packed);
    for (let i = 0; i < vertexCount; i++) {
      const offset = i * strideBytes,
        floatOffset = offset / 4,
        point = i * 4,
        tex = i * 2;
      floats[floatOffset] = mesh.vertices[point];
      floats[floatOffset + 1] = mesh.vertices[point + 1];
      floats[floatOffset + 2] = mesh.vertices[point + 2];
      floats[floatOffset + 3] = mesh.vertices[point + 3];
      if (uv) {
        floats[floatOffset + uvOffsetBytes / 4] = uv[tex];
        floats[floatOffset + uvOffsetBytes / 4 + 1] = uv[tex + 1];
      }
      const normal = (offset + normalOffsetBytes) / 2;
      if (mesh.normals) {
        normals[normal] = mesh.normals[i * 3];
        normals[normal + 1] = mesh.normals[i * 3 + 1];
        normals[normal + 2] = mesh.normals[i * 3 + 2];
      }
      normals[normal + 3] = (mesh.decalOpacity?.[i] ?? 255) * streetWebgpuOpacityByteScale;
      if (mesh.terrainColors) {
        const color = offset + tintOffsetBytes;
        tint[color] = mesh.terrainColors[point];
        tint[color + 1] = mesh.terrainColors[point + 1];
        tint[color + 2] = mesh.terrainColors[point + 2];
        tint[color + 3] = mesh.terrainColors[point + 3];
      } else tint[offset + tintOffsetBytes + 3] = 255;
    }
    const vertices = this.device.createBuffer({
      size: vertexBytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.device.queue.writeBuffer(vertices, 0, packed);
    return { vertices, mutableVertices: mesh.roller ? floats : undefined };
  }

  updateRollerGeometry(mesh: StreetChunk) {
    const geometry = this.geometry.get(mesh),
      packed = geometry?.mutableVertices;
    if (!geometry || !packed) return;
    const { vertices } = mesh;
    const stride = streetWebgpuVertexLayout.strideBytes / Float32Array.BYTES_PER_ELEMENT;
    for (let point = 0, offset = 0; point < vertices.length; point += 4, offset += stride) {
      packed[offset] = vertices[point];
      packed[offset + 1] = vertices[point + 1];
      packed[offset + 2] = vertices[point + 2];
    }
    this.device.queue.writeBuffer(geometry.vertices, 0, packed);
  }

  get usesBindlessTextures() {
    return this.bindless !== undefined;
  }

  beginTerrainCellBatch(allowBuild: boolean) {
    this.terrainBatchesMayBuild = allowBuild;
    if (this.inspection?.capturing) {
      if (!this.terrainTablePipeline)
        this.inspection.terrainTable("Layered table pipeline unavailable");
      else if (!allowBuild && !this.terrainTableBatches.size)
        this.inspection.terrainTable("Table build paused during movement or loading");
    }
    if (
      this.pass &&
      this.terrainCellBatchPipeline &&
      (allowBuild || this.terrainCellBatch || this.terrainTableBatches.size)
    )
      this.pendingTerrain = { draws: [], allowBuild };
  }

  endTerrainCellBatch() {
    const pending = this.pendingTerrain;
    this.pendingTerrain = undefined;
    if (!pending?.draws.length) return;
    const { draws, allowBuild } = pending;
    const candidates = draws.filter((draw) => draw.kind === "batch");
    const resident = this.terrainCellBatch;
    if (resident && this.canReuseTerrainCellBatch(resident)) {
      let admitted = 0;
      for (const draw of candidates) {
        if (admitted === terrainStreaming.admissionsPerFrame) break;
        if (!draw.road && !residentTerrainBlock(resident.vertexBlocks, draw))
          admitted += Number(this.appendTerrainCellBlock(resident, draw));
      }
    }
    const base = candidates.filter((draw) => !draw.road);
    const roads = candidates.filter((draw) => draw.road);
    const unified =
      this.unifiedTerrainPipeline &&
      roads.length > 0 &&
      base.length > 0 &&
      candidates.length === draws.length
        ? this.readyTerrainCellBatch([...roads, ...base], allowBuild)
        : undefined;
    const batch = unified || (base.length > 1 && this.readyTerrainCellBatch(base, allowBuild));
    if (!batch || !this.pass) {
      return this.drawPartialTerrainCellBatch(draws, allowBuild);
    }
    // Layered materials retain their original order with each other. The
    // batch preserves the simple range order and fills the base ground after.
    const residual = draws.filter((draw) => draw.kind !== "batch" || (draw.road && !unified));
    if (
      this.terrainTablePipeline &&
      !roads.length &&
      residual.length &&
      residual.every((draw) => draw.kind === "layered")
    ) {
      const combined = this.drawTerrainTableRun([...residual, ...base], 0, allowBuild, true);
      if (combined) return { ground: combined.ground, roads: 0, layered: combined.layered };
    }
    let layered = 0;
    let layeredGround = 0;
    let tableRoads = 0;
    for (let i = 0; i < residual.length;) {
      const table = this.drawTerrainTableRun(residual, i, allowBuild);
      if (table) {
        layered += table.layered;
        layeredGround += table.ground;
        tableRoads += table.roads;
        i += table.length;
      } else {
        const draw = residual[i++];
        const saved = this.drawSeparateTerrain(draw);
        layered += saved;
        if (saved && this.layeredCountsAsGround(draw)) layeredGround += saved;
      }
    }
    this.submitTerrainCellBatch(batch);
    return {
      ground: base.length - 1 + layeredGround,
      roads: (unified ? roads.length : 0) + tableRoads,
      layered,
    };
  }

  private layeredCountsAsGround(draw: PendingTerrainEntry) {
    return draw.kind === "layered" && (draw.atlasIndex !== 0 || draw.bindings.sectorPage);
  }

  private drawSeparateTerrain(input: PendingTerrainEntry): number {
    if (input.kind === "fallback") {
      input.paint();
      return 0;
    }
    if (input.kind === "layered") {
      this.submitPreparedLayeredTerrain(input);
      return input.spans - 1;
    }
    if (input.fallback) {
      input.fallback();
      return 0;
    }
    const { mesh, ranges, handle, singleSided, atlasIndex } = input;
    if (
      ranges.length > 1 &&
      this.drawTerrainRanges(mesh, ranges, handle, singleSided, !!atlasIndex)
    )
      return 0;
    for (const { first, count } of ranges)
      this.draw(mesh, first, count, handle, singleSided, false, "terrain", !!atlasIndex);
    return 0;
  }

  private sameLayeredTerrainBindings(a: LayeredTerrainBindings, b: LayeredTerrainBindings) {
    if (a === b) return true;
    const known = a.matches?.get(b);
    if (known !== undefined) return known;
    const same =
      a.roadMaterial === b.roadMaterial &&
      a.tintSampler === b.tintSampler &&
      a.maskSampler === b.maskSampler &&
      a.surfaceSampler === b.surfaceSampler &&
      a.views.length === b.views.length &&
      a.views.every((view, slot) => view === b.views[slot]) &&
      a.words.every((word, offset) => word === b.words[offset]);
    (a.matches ??= new WeakMap()).set(b, same);
    return same;
  }

  private drawPartialTerrainCellBatch(draws: readonly PendingTerrainEntry[], allowBuild: boolean) {
    const resident = this.terrainCellBatch;
    let start = 0;
    let length = 0;
    if (resident && this.canReuseTerrainCellBatch(resident)) {
      // Keep unmatched submissions in order around one contiguous batched run.
      let runStart = 0;
      let indexCount = 0;
      for (const [i, draw] of draws.entries()) {
        const source = draw.kind === "batch" && residentTerrainBlock(resident.vertexBlocks, draw);
        const count =
          draw.kind === "batch" ? draw.ranges.reduce((sum, range) => sum + range.count, 0) : 0;
        if (
          !source ||
          (indexCount + count) * Uint32Array.BYTES_PER_ELEMENT > resident.indices.size
        ) {
          runStart = i;
          indexCount = 0;
        }
        if (
          source &&
          draw.kind === "batch" &&
          count * Uint32Array.BYTES_PER_ELEMENT <= resident.indices.size
        ) {
          indexCount += count;
          if (i - runStart + 1 > length) {
            length = i - runStart + 1;
            start = runStart;
          }
        } else runStart = i + 1;
      }
    }
    const best = draws.slice(start, start + length).filter((draw) => draw.kind === "batch");
    const partial =
      resident && best.length > 1 && this.updateTerrainCellBatchIndices(resident, best);
    let submitted = false;
    let layered = 0;
    let layeredGround = 0;
    let tableRoads = 0;
    for (let i = 0; i < draws.length; i++) {
      if (partial && !partial.invalid && i === start) {
        this.submitTerrainCellBatch(partial);
        submitted = true;
        i += best.length - 1;
      } else {
        const table = this.drawTerrainTableRun(draws, i, allowBuild);
        if (table) {
          layered += table.layered;
          layeredGround += table.ground;
          tableRoads += table.roads;
          i += table.length - 1;
          continue;
        }
        const draw = draws[i];
        const saved = this.drawSeparateTerrain(draw);
        layered += saved;
        if (saved && this.layeredCountsAsGround(draw)) layeredGround += saved;
      }
    }
    if (!submitted && !layered && !tableRoads) return;
    const roads = submitted
      ? best.reduce((count, draw) => count + Number(Boolean(draw.road)), 0)
      : 0;
    return {
      ground: (submitted ? best.length - roads - 1 : 0) + layeredGround,
      roads: roads + tableRoads,
      layered,
    };
  }

  private drawTerrainTableRun(
    draws: readonly PendingTerrainEntry[],
    start: number,
    allowBuild: boolean,
    includeBase = false,
  ): { length: number; layered: number; ground: number; roads: number } | undefined {
    const report = (reason: string) => {
      this.inspection?.terrainTable(reason);
      return undefined;
    };
    const setup = this.terrainTablePipeline;
    const first = draws[start];
    const pass = this.pass;
    if (
      !setup ||
      !pass ||
      !first ||
      first.kind === "fallback" ||
      (first.kind === "batch" && !first.road)
    )
      return;
    if (first.kind === "layered" && first.bindings.sectorPage)
      return report("Sector-page material needs a separate draw");
    if (!allowBuild && !this.terrainTableBatches.size)
      return report("No resident table during movement or loading");
    const compatible: (PreparedLayeredTerrain | PendingTerrainDraw)[] = [];
    const detailIndex = streetWebgpuRoadDetailArrayBinding - 1;
    let boundSurfaceSampler: GPUSampler | undefined;
    let hasProjectedRoad = false;
    for (let i = start; i < draws.length; i++) {
      const input = draws[i];
      if (input.kind === "fallback") break;
      if (input.kind === "batch") {
        if (
          (!includeBase && !input.road) ||
          !(input.vertices.usage & GPUBufferUsage.COPY_SRC) ||
          input.ranges.some((range) => range.count % 3)
        )
          break;
        if (input.road) {
          const vertices = this.geometry.get(input.mesh)?.road;
          if (
            !vertices ||
            !(vertices.usage & GPUBufferUsage.COPY_SRC) ||
            (boundSurfaceSampler && boundSurfaceSampler !== this.roadSurfaceSampler)
          )
            break;
          hasProjectedRoad = true;
        }
      } else {
        const next = input.bindings;
        const nextDetail = next.views[detailIndex];
        if (
          next.sectorPage ||
          input.count % 3 ||
          !(input.geometry.road!.usage & GPUBufferUsage.COPY_SRC) ||
          !(input.geometry.vertices.usage & GPUBufferUsage.COPY_SRC) ||
          (hasProjectedRoad && next.surfaceSampler !== this.roadSurfaceSampler) ||
          (boundSurfaceSampler && next.surfaceSampler !== boundSurfaceSampler) ||
          (nextDetail !== this.emptyDetailArray && !this.terrainTableDetailSources.has(nextDetail))
        )
          break;
        boundSurfaceSampler ??= next.surfaceSampler;
      }
      compatible.push(input);
    }
    const surfaceSampler = boundSurfaceSampler ?? this.roadSurfaceSampler;
    if (compatible.length < 2 || (includeBase && compatible.length !== draws.length - start))
      return report("No contiguous compatible terrain run");
    const inputs: TerrainTableInput[] = [];
    const inputEnds: number[] = [];
    const materialRows: {
      bindings: LayeredTerrainBindings;
      texture: GPUTexture;
      row: TerrainTableMaterial;
    }[] = [];
    for (const draw of compatible) {
      if (draw.kind === "batch") {
        let rows = this.ordinaryTerrainTableRows;
        if (draw.road) {
          let projected = this.projectedRoadTableRows.get(draw.road);
          if (!projected) this.projectedRoadTableRows.set(draw.road, (projected = new WeakMap()));
          rows = projected;
        }
        let mips = rows.get(draw.texture);
        if (!mips) rows.set(draw.texture, (mips = new Map()));
        let row = mips.get(draw.mip);
        if (!row) {
          const source = { texture: draw.texture, mip: draw.mip };
          if (draw.road) {
            const textures = draw.road.views.map((view) => this.terrainTableSources.get(view));
            if (!textures.every((texture) => texture !== undefined))
              return report("A road texture has no table-compatible source");
            textures.splice(terrainTable.projectedColor, 0, source);
            row = {
              words: new Uint32Array(
                draw.road.values.buffer,
                draw.road.values.byteOffset,
                draw.road.values.length,
              ),
              mode: terrainTable.roadMode,
              textures,
            };
          } else {
            row = {
              words: new Uint32Array(streetWebgpuLayeredMaterialFloats),
              mode: terrainTable.ordinaryMode,
              textures: Array.from({ length: terrainTable.projectedColor + 1 }, () => source),
            };
          }
          mips.set(draw.mip, row);
        }
        for (const range of draw.ranges)
          inputs.push({
            ...range,
            mesh: draw.mesh,
            vertices: draw.vertices,
            road: draw.road ? this.geometry.get(draw.mesh)!.road : undefined,
            material: row,
            projected: draw.atlasIndex !== 0,
            singleSided: draw.singleSided,
          });
        inputEnds.push(inputs.length);
        continue;
      }
      const texture = draw.material.texture;
      let row = draw.bindings.tableRows?.get(texture);
      if (!row) {
        row = materialRows.find(
          (entry) =>
            entry.texture === texture &&
            this.sameLayeredTerrainBindings(entry.bindings, draw.bindings),
        )?.row;
        if (!row) {
          const textures = draw.bindings.views.map((view, i) =>
            i === detailIndex ? { texture, mip: 0 } : this.terrainTableSources.get(view),
          );
          if (!textures.every((source) => source !== undefined))
            return report("A texture has no table-compatible source");
          const samplerFlags =
            (draw.bindings.tintSampler === this.clampSampler ? terrainTable.clampTintBit : 0) |
            (draw.bindings.maskSampler === this.clampSampler ? terrainTable.clampMaskBit : 0);
          const words = draw.bindings.words;
          const detailTexture = this.terrainTableDetailSources.get(
            draw.bindings.views[detailIndex],
          );
          const detailLayers = new Float32Array(words.buffer, words.byteOffset, words.length);
          const details = detailTexture
            ? Array.from({ length: terrainTable.detailLayerCount }, (_, lane) => ({
                texture: detailTexture,
                mip: 0,
                layer: detailLayers[terrainTable.detailLayerUniformWord + lane],
              }))
            : undefined;
          row = {
            words,
            details,
            mode: draw.bindings.roadMaterial ? terrainTable.roadMode : undefined,
            samplerFlags,
            textures,
          };
        }
        (draw.bindings.tableRows ??= new WeakMap()).set(texture, row);
      }
      if (!materialRows.some((entry) => entry.row === row))
        materialRows.push({ bindings: draw.bindings, texture, row });
      inputs.push({
        mesh: draw.mesh,
        first: draw.first,
        count: draw.count,
        vertices: draw.geometry.vertices,
        road: draw.geometry.road!,
        material: row,
        projected: draw.atlasIndex !== 0,
        singleSided: draw.singleSided,
      });
      inputEnds.push(inputs.length);
    }
    // Each run keeps its own index buffer until submission. Queue writes to an
    // earlier run's buffer would be visible to both draws in this command buffer.
    const reusable = [...this.terrainTableBatches].filter(
      (batch) =>
        batch.frame !== this.frame &&
        batch.origin.every((value, i) => value === this.worldOrigin[i]) &&
        batch.surfaceSampler === surfaceSampler,
    );
    let batch =
      reusable.find((entry) => terrainTableMatches(entry.inputs, inputs)) ??
      reusable.find(
        (entry) =>
          entry.blocks.some(({ input }) => input.vertices === inputs[0].vertices) &&
          this.updateTerrainTableDraw(entry, inputs),
      );
    if (!batch && !includeBase) {
      // Keep the largest resident prefix. Cells beyond it can stream in and
      // use their own run without replanning an oversized allocation every frame.
      let prefixLength = 1;
      for (const entry of reusable) {
        if (entry.inputs.length >= inputs.length) continue;
        const drawCount = inputEnds.indexOf(entry.inputs.length) + 1;
        if (
          drawCount <= prefixLength ||
          !terrainTableMatches(entry.inputs, inputs.slice(0, entry.inputs.length))
        )
          continue;
        batch = entry;
        prefixLength = drawCount;
      }
      if (batch) compatible.length = prefixLength;
    }
    const retryPrefix = (reason: string) => {
      this.inspection?.terrainTable(reason);
      if (includeBase || compatible.length <= 2) return;
      const length = Math.max(2, Math.floor(compatible.length / 2));
      return this.drawTerrainTableRun(draws.slice(0, start + length), start, allowBuild);
    };
    if (!batch) {
      if (!allowBuild) return report("Rebuild paused during movement or loading");
      if (this.textureUploadBytes)
        return report("Table build deferred while scene textures upload");
      // An obsolete allocation for this same run can be replaced without
      // disturbing any of the draws that already referenced a table.
      const firstInput = inputs[0];
      const replace = reusable.find((entry) => {
        const previous = entry.inputs[0];
        return previous.mesh === firstInput.mesh && previous.first === firstInput.first;
      });
      const limits = this.device.limits;
      const plan = planTerrainTable(inputs, {
        banks: setup.arrayBindings.length,
        layersPerBank: Math.min(limits.maxTextureArrayLayers, terrainTable.layerMask + 1),
      });
      if (!plan) return retryPrefix("Material table exceeds array limits");
      if (
        Object.values(plan.sizes).some((bytes) => bytes > limits.maxBufferSize) ||
        Math.max(plan.sizes.table, plan.sizes.origins) > limits.maxStorageBufferBindingSize
      )
        return retryPrefix("Material table exceeds device buffer limits");
      const shareableBanks = [...this.terrainTableBatches].flatMap((entry) => entry.banks);
      // Texture banks are immutable after uploading. Multiple ordered draws can
      // therefore share a bank without sharing their mutable draw indices.
      reuseTerrainTableBanks(plan, shareableBanks, Infinity);
      const retained = new Set(plan.banks.map((bank) => bank.resident));
      const allocatedBytes = plan.banks.reduce(
        (sum, bank) => sum + (bank.resident ? 0 : bank.bytes),
        0,
      );
      const retire = new Set<ResidentTerrainTable>();
      const releasedReferences = new Map<GPUTexture, number>();
      let releasedBytes = 0;
      let releasedGeometryBytes = 0;
      const planRetirement = (entry: ResidentTerrainTable) => {
        retire.add(entry);
        releasedGeometryBytes += entry.geometryBytes;
        for (const texture of new Set(entry.textures)) {
          if (retained.has(texture)) continue;
          const count = (releasedReferences.get(texture) ?? 0) + 1;
          releasedReferences.set(texture, count);
          const resident = this.terrainTableTextures.get(texture)!;
          if (count === resident.references) releasedBytes += resident.bytes;
        }
      };
      if (replace) planRetirement(replace);
      const textureHeadroom = this.residentTextureLimit() - this.textureBytes;
      for (const entry of this.terrainTableBatches) {
        if (allocatedBytes - releasedBytes <= textureHeadroom) break;
        // Give visible runs a chance to reclaim their existing allocations.
        // Older, off-screen batches can otherwise pin the texture budget.
        if (entry.frame < this.frame - 1 && !retire.has(entry)) planRetirement(entry);
      }
      if (allocatedBytes - releasedBytes > textureHeadroom)
        return retryPrefix("Material table exceeds the renderer texture budget");
      const uploadLimit =
        includeBase && !this.geometryUploadBytes
          ? terrainTable.maxGeometryBuildBytes
          : streetWebgpuGeometryUploadBytesPerFrame;
      if (this.geometryUploadBytes + plan.geometryBytes > uploadLimit)
        return retryPrefix("Material table exceeds the frame geometry upload budget");
      if (
        this.geometryBytes - releasedGeometryBytes + plan.geometryBytes >
        this.residency.geometryBytes
      )
        return retryPrefix("Material table exceeds the resident geometry budget");
      const spareBytes = Math.min(terrainStreaming.spareIndexBytes, plan.sizes.indices);
      if (
        plan.sizes.indices + spareBytes <= limits.maxBufferSize &&
        this.geometryUploadBytes + plan.geometryBytes + spareBytes <= uploadLimit &&
        this.geometryBytes - releasedGeometryBytes + plan.geometryBytes + spareBytes <=
          this.residency.geometryBytes
      ) {
        plan.sizes.indices += spareBytes;
        plan.geometryBytes += spareBytes;
      }
      const uploads = () =>
        (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
      this.vertexPacker.flushBaseBatch(uploads);
      const resources = uploadTerrainTable(this.device, uploads(), plan, this.worldOrigin);
      const views = resources.textures.map((texture) =>
        texture.createView({ dimension: "2d-array" }),
      );
      const group = this.device.createBindGroup({
        layout: setup.layout,
        entries: [
          { binding: terrainTable.tableBinding, resource: { buffer: resources.table } },
          ...setup.arrayBindings.map((binding, i) => ({
            binding,
            resource: views[i] ?? views[0],
          })),
          { binding: streetWebgpuRoadTintSamplerBinding, resource: this.clampSampler },
          { binding: streetWebgpuRoadSurfaceSamplerBinding, resource: surfaceSampler },
        ],
      });
      for (const [texture, bytes] of new Map(
        resources.banks.map((bank) => [bank.texture, bank.bytes]),
      )) {
        const resident = this.terrainTableTextures.get(texture);
        if (resident) resident.references++;
        else {
          this.terrainTableTextures.set(texture, { references: 1, bytes });
          this.terrainTableTextureBytes += bytes;
          this.textureBytes += bytes;
        }
      }
      for (const entry of retire) this.releaseTerrainTable(entry);
      this.geometryBytes += plan.geometryBytes;
      this.geometryUploadBytes += plan.geometryBytes;
      batch = {
        frame: this.frame,
        ...resources,
        origin: [...this.worldOrigin],
        group,
        inputs,
        indexCount: plan.indexCount,
        indexRevision: 0,
        surfaceSampler,
        geometryBytes: plan.geometryBytes,
      };
    }
    // Reinsert at the end so reclamation prefers the least recently used table.
    batch.frame = this.frame;
    this.terrainTableBatches.delete(batch);
    this.terrainTableBatches.add(batch);
    this.inspection?.terrainTable("Table submitted");
    this.bindInteriorClip(pass, 0);
    const live = this.cameraBindings(0);
    if (batch.camera?.live !== live)
      batch.camera = { live, batch: this.createCameraBindings(0, batch.origins) };
    pass.setBindGroup(0, batch.camera.batch);
    // Preserve hardware culling when every span is single-sided. Mixed
    // runs carry the original culling mode in flat vertex metadata.
    pass.setPipeline(setup.variants[Number(compatible.every((draw) => draw.singleSided))]);
    pass.setVertexBuffer(0, batch.vertices);
    this.bindAuxiliaryVertexBuffer(pass, 1, batch.road);
    this.bindAuxiliaryVertexBuffer(pass, 2, batch.metadata);
    pass.setIndexBuffer(batch.indices, "uint32");
    this.terrainTableSurface ??= this.device.createBindGroup({
      layout: this.textureLayout,
      entries: [
        { binding: 0, resource: this.fallback.view },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.hasDiffuse } },
      ],
    });
    pass.setBindGroup(1, this.terrainTableSurface);
    pass.setBindGroup(2, batch.group);
    pass.setStencilReference(surfacesByKind.terrain.reference);
    this.inspection?.describe(
      { kind: "terrain", id: "layered material table" },
      "terrain",
      batch.textures,
      batch.indexRevision,
    );
    pass.drawIndexed(batch.indexCount);
    // The terrain table can replace indices in place during this draw. It
    // contributes to main depth but cannot support a retained solid proof.
    this.inspection?.endDraw();
    if (this.sceneDraws) this.sceneDraws.terrain++;
    pass.setBindGroup(0, live);
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.diffuse = undefined;
    this.roadGroup = undefined;
    this.stencilReference = surfacesByKind.terrain.reference;
    let layered = 0;
    let ground = 0;
    let roads = 0;
    for (const draw of compatible) {
      this.terrainDebugDraws?.encoding.add(draw.mesh);
      if (draw.kind === "batch") {
        if (draw.road) roads++;
        else ground++;
      } else if (draw.bindings.roadMaterial) {
        roads += draw.spans;
      } else {
        layered += draw.spans;
        if (this.layeredCountsAsGround(draw)) ground += draw.spans;
      }
    }
    return {
      length: compatible.length,
      layered: Math.max(0, layered - 1),
      ground: Math.max(0, ground - 1),
      roads: layered || ground ? roads : Math.max(0, roads - 1),
    };
  }

  private updateTerrainTableDraw(
    batch: ResidentTerrainTable,
    inputs: readonly TerrainTableInput[],
  ) {
    const words = inputs.reduce((sum, input) => sum + input.count, 0);
    const bytes = words * Uint32Array.BYTES_PER_ELEMENT;
    if (
      bytes > batch.indices.size ||
      this.geometryUploadBytes + bytes > streetWebgpuGeometryUploadBytesPerFrame
    )
      return;
    batch.indexScratch ??= new Uint32Array(batch.indices.size / Uint32Array.BYTES_PER_ELEMENT);
    const count = updateTerrainTableIndices(batch.indexScratch, batch.blocks, inputs);
    if (count === undefined) return;
    this.device.queue.writeBuffer(batch.indices, 0, batch.indexScratch, 0, count);
    this.geometryUploadBytes += bytes;
    batch.inputs = inputs;
    batch.indexCount = count;
    batch.indexRevision++;
    return true;
  }

  private releaseTerrainTable(batch: ResidentTerrainTable) {
    this.terrainTableBatches.delete(batch);
    for (const buffer of [
      batch.vertices,
      batch.road,
      batch.metadata,
      batch.indices,
      batch.table,
      batch.origins,
    ])
      buffer.destroy();
    for (const texture of new Set(batch.textures)) {
      const resident = this.terrainTableTextures.get(texture)!;
      if (--resident.references) continue;
      this.terrainTableTextures.delete(texture);
      this.inspection?.removeTexture(texture);
      texture.destroy();
      this.textureBytes -= resident.bytes;
      this.terrainTableTextureBytes -= resident.bytes;
    }
    this.geometryBytes -= batch.geometryBytes;
  }

  private submitPreparedLayeredTerrain(input: PreparedLayeredTerrain) {
    const pass = this.pass!;
    const { mesh, geometry, first, count, atlasIndex, pipeline, road, material, diffuse } = input;
    this.bindInteriorClip(pass, 0);
    this.bindDrawGeometry(pass, pipeline, geometry);
    this.bindAuxiliaryVertexBuffer(pass, 1, geometry.road!);
    if (road !== this.roadGroup) {
      pass.setBindGroup(2, road);
      this.roadGroup = road;
    }
    this.bindDrawSurface(pass, material.group, surfacesByKind.terrain.reference);
    if (this.inspection?.active) {
      const layers = this.inspectionLayers.get(road);
      this.inspection.describe(mesh, "terrain", layers ? [...layers, diffuse] : [diffuse]);
    }
    pass.drawIndexed(count, 1, first, 0, atlasIndex);
    this.inspection?.endDraw();
    if (this.sceneDraws) this.sceneDraws.terrain++;
    if (count) this.terrainDebugDraws?.encoding.add(mesh);
  }

  private submitTerrainCellBatch(batch: ResidentTerrainBatch) {
    const pass = this.pass!;
    this.bindInteriorClip(pass, 0);
    const liveCamera = this.cameraBindings(0);
    if (batch.camera?.live !== liveCamera)
      batch.camera = { live: liveCamera, batch: this.createCameraBindings(0, batch.atlasOrigins) };
    pass.setBindGroup(0, batch.camera.batch);
    const pipeline = batch.roadTable ? this.unifiedTerrainPipeline : this.terrainCellBatchPipeline;
    pass.setPipeline(pipeline!.variants[Number(batch.inputs[0].singleSided)]);
    pass.setVertexBuffer(0, batch.vertices);
    this.bindAuxiliaryVertexBuffer(pass, 1, batch.materials);
    pass.setIndexBuffer(batch.indices, "uint32");
    pass.setBindGroup(1, batch.surface);
    if (batch.roadBindingsDirty) {
      batch.group = this.terrainCellBindings(batch, batch.roadViews);
      batch.roadBindingsDirty = undefined;
    }
    pass.setBindGroup(terrainBatchLayout.bindGroup, batch.group);
    pass.setStencilReference(surfacesByKind.terrain.reference);
    if (this.inspection?.active)
      this.inspection.describe(
        { kind: "terrain", id: batch.roadTable ? "unified batch" : "cell batch" },
        "terrain",
        batch.texturesForInspection,
        batch.indexRevision,
      );
    pass.drawIndexed(batch.indexCount);
    if (this.sceneDraws) this.sceneDraws.terrain++;
    this.inspection?.endDraw();
    pass.setBindGroup(0, liveCamera);
    batch.lastFrame = this.frame;
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.diffuse = undefined;
    this.roadGroup = undefined;
    this.stencilReference = surfacesByKind.terrain.reference;
    for (const { mesh } of batch.inputs) this.terrainDebugDraws?.encoding.add(mesh);
  }

  private canReuseTerrainCellBatch(batch: ResidentTerrainBatch) {
    return !batch.invalid && batch.origin.every((value, axis) => value === this.worldOrigin[axis]);
  }

  private updateTerrainCellBatchIndices(
    batch: ResidentTerrainBatch,
    inputs: readonly StreetTerrainBatchInput[],
  ) {
    if (!batch.indexInputsDirty && terrainBatchMatches(batch.inputs, inputs)) return batch;
    const remap: { base: number; input: StreetTerrainBatchInput }[] = [];
    let indexCount = 0;
    for (const input of inputs) {
      const block = residentTerrainBlock(batch.vertexBlocks, input);
      if (!block) return;
      remap.push({ base: block.offset - block.first, input });
      for (const range of input.ranges) indexCount += range.count;
    }
    const bytes = indexCount * Uint32Array.BYTES_PER_ELEMENT;
    if (
      bytes > batch.indices.size ||
      this.geometryUploadBytes + bytes > streetWebgpuGeometryUploadBytesPerFrame
    )
      return;
    batch.indexScratch ??= new Uint32Array(batch.indices.size / Uint32Array.BYTES_PER_ELEMENT);
    packTerrainBatchIndices(batch.indexScratch, remap);
    this.device.queue.writeBuffer(batch.indices, 0, batch.indexScratch, 0, indexCount);
    this.geometryUploadBytes += bytes;
    batch.inputs = inputs;
    batch.indexCount = indexCount;
    batch.indexRevision++;
    batch.indexInputsDirty = undefined;
    return batch;
  }

  private appendTerrainCellBlock(batch: ResidentTerrainBatch, input: PendingTerrain) {
    const { vertices, texture, mip } = input;
    if (
      input.singleSided !== batch.inputs[0].singleSided ||
      !(vertices.usage & GPUBufferUsage.COPY_SRC) ||
      !(texture.usage & GPUTextureUsage.COPY_SRC)
    )
      return false;
    const group = batch.textures.findIndex(
      (array) =>
        array.format === texture.format &&
        array.width === Math.max(1, texture.width >> mip) &&
        array.height === Math.max(1, texture.height >> mip) &&
        array.mipLevelCount === texture.mipLevelCount - mip,
    );
    if (group < 0) return false;
    const array = batch.textures[group];
    const sources = batch.arraySources[group];
    const existing = sources.findIndex(
      (source) => source.texture === texture && source.mip === mip,
    );
    const layer = existing < 0 ? sources.length : existing;
    if (layer >= array.depthOrArrayLayers) return false;
    const vertexStride = streetWebgpuVertexLayout.strideBytes;
    const materialStride = batch.roadTable
      ? unifiedTerrain.vertexStrideBytes
      : terrainBatchLayout.materialStrideBytes;
    const count = vertices.size / vertexStride;
    const offset = batch.vertexCount;
    const atlasOffset = batch.atlasOriginCount * streetWebgpuAtlasOriginFloats;
    const atlasByteOffset = atlasOffset * Float32Array.BYTES_PER_ELEMENT;
    const atlasBytes = input.atlasIndex
      ? streetWebgpuAtlasOriginFloats * Float32Array.BYTES_PER_ELEMENT
      : 0;
    const geometryBytes = vertices.size + count * materialStride + atlasBytes;
    if (
      (offset + count) * vertexStride > batch.vertices.size ||
      atlasByteOffset + atlasBytes > batch.atlasOrigins.size ||
      this.geometryUploadBytes + geometryBytes > streetWebgpuGeometryUploadBytesPerFrame ||
      (existing < 0 &&
        this.textureUploadBytes +
          terrainArrayLayerBytes({
            width: array.width,
            height: array.height,
            mips: array.mipLevelCount,
            format: array.format,
          }) >
          streetWebgpuTextureUploadBytesPerFrame)
    )
      return false;

    const uploads = () =>
      (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
    this.vertexPacker.flushBaseBatch(uploads);
    const encoder = uploads();
    if (existing < 0) {
      const source = { texture, mip };
      copyTerrainArrayLayer(encoder, array, layer, source);
      sources.push(source);
      this.textureUploadBytes += terrainArrayLayerBytes({
        width: array.width,
        height: array.height,
        mips: array.mipLevelCount,
        format: array.format,
      });
    }
    let atlasIndex = 0;
    if (input.atlasIndex) {
      this.device.queue.writeBuffer(
        batch.atlasOrigins,
        atlasByteOffset,
        this.atlasData,
        (input.atlasIndex - 1) * streetWebgpuAtlasOriginFloats,
        streetWebgpuAtlasOriginFloats,
      );
      atlasIndex = ++batch.atlasOriginCount;
    }
    const material =
      (layer << terrainBatchLayout.layerShift) | (group ? terrainBatchLayout.arrayFlag : 0);
    const stride = materialStride / Uint32Array.BYTES_PER_ELEMENT;
    const metadata = new Uint32Array(count * stride);
    for (let i = 0; i < metadata.length; i += stride) {
      metadata[i] = atlasIndex;
      metadata[i + 1] = material;
    }
    this.device.queue.writeBuffer(batch.materials, offset * materialStride, metadata);
    encoder.copyBufferToBuffer(vertices, 0, batch.vertices, offset * vertexStride, vertices.size);
    batch.vertexBlocks.push({ input, material, offset, first: 0, count });
    batch.vertexCount += count;
    this.geometryUploadBytes += geometryBytes;
    return true;
  }

  private readyTerrainCellBatch(inputs: readonly PendingTerrain[], allowBuild: boolean) {
    const previous = this.terrainCellBatch;
    if (previous && this.canReuseTerrainCellBatch(previous)) {
      const updated = this.updateTerrainCellBatchIndices(previous, inputs);
      if (updated) return updated;
    }
    if (!allowBuild || this.textureUploadBytes || this.geometryUploadBytes) return;
    const plan = planTerrainCellBatch(inputs);
    if (!plan) return;
    const originCount = Math.max(1, this.atlasIndices.size) * streetWebgpuAtlasOriginFloats;
    const baseGeometryBytes =
      plan.vertexBytes +
      plan.indexBytes +
      plan.materialBytes +
      originCount * Float32Array.BYTES_PER_ELEMENT +
      plan.roadRows.size *
        (streetWebgpuLayeredMaterialFloats + unifiedTerrain.tableSlotWords) *
        Float32Array.BYTES_PER_ELEMENT;
    const maxBuffer = this.device.limits.maxBufferSize;
    if (
      Math.max(plan.vertexBytes, plan.indexBytes, plan.materialBytes) > maxBuffer ||
      plan.arrays.some(
        (array) => array.sources.length > this.device.limits.maxTextureArrayLayers,
      ) ||
      this.textureBytes - (previous?.textureBytes ?? 0) + plan.textureBytes >
        this.residentTextureLimit() ||
      this.geometryBytes - (previous?.geometryBytes ?? 0) + baseGeometryBytes >
        this.residency.geometryBytes
    )
      return;
    // Leave bounded space for newly resident cells without rebuilding existing array layers.
    const stride = streetWebgpuVertexLayout.strideBytes;
    const materialStride = plan.roadRows.size
      ? unifiedTerrain.vertexStrideBytes
      : terrainBatchLayout.materialStrideBytes;
    const extraVertices = Math.floor(terrainStreaming.spareVertexBytes / stride);
    const extraAtlasFloats = terrainStreaming.spareAtlasOrigins * streetWebgpuAtlasOriginFloats;
    const extraGeometry =
      extraVertices * (stride + materialStride) +
      terrainStreaming.spareIndexBytes +
      extraAtlasFloats * Float32Array.BYTES_PER_ELEMENT;
    const reserveGeometry =
      Math.max(
        plan.vertexBytes + extraVertices * stride,
        plan.materialBytes + extraVertices * materialStride,
        plan.indexBytes + terrainStreaming.spareIndexBytes,
      ) <= maxBuffer &&
      (originCount + extraAtlasFloats) * Float32Array.BYTES_PER_ELEMENT <=
        this.device.limits.maxStorageBufferBindingSize &&
      this.geometryBytes - (previous?.geometryBytes ?? 0) + baseGeometryBytes + extraGeometry <=
        this.residency.geometryBytes;
    const geometryBytes = baseGeometryBytes + (reserveGeometry ? extraGeometry : 0);
    let textureBytes = plan.textureBytes;
    let remainingTextureReserve = Math.min(
      terrainStreaming.spareTextureBytes,
      this.residentTextureLimit() -
        (this.textureBytes - (previous?.textureBytes ?? 0)) -
        textureBytes,
    );
    const layers = plan.arrays.map((array) => {
      if (!reserveGeometry) return 0;
      const bytes = terrainArrayLayerBytes(array);
      const count = Math.min(
        terrainStreaming.spareLayersPerArray,
        this.device.limits.maxTextureArrayLayers - array.sources.length,
        Math.floor(remainingTextureReserve / bytes),
      );
      textureBytes += count * bytes;
      remainingTextureReserve -= count * bytes;
      return count;
    });
    const uploads = () =>
      (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
    this.vertexPacker.flushBaseBatch(uploads);
    const batch = uploadTerrainCellBatch(this.device, uploads(), plan, {
      vertexBytes: reserveGeometry ? extraVertices * stride : 0,
      materialBytes: reserveGeometry ? extraVertices * materialStride : 0,
      indexBytes: reserveGeometry ? terrainStreaming.spareIndexBytes : 0,
      layers,
    });
    const atlasOrigins = this.device.createBuffer({
      size:
        (originCount + (reserveGeometry ? extraAtlasFloats : 0)) * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(atlasOrigins, 0, this.atlasData, 0, originCount);
    const group = this.terrainCellBindings(batch, plan.roadViews);
    const surface = this.device.createBindGroup({
      layout: this.textureLayout,
      entries: [
        {
          binding: 0,
          resource: batch.textures[0].createView({ dimension: "2d", arrayLayerCount: 1 }),
        },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.hasDiffuse } },
      ],
    });
    this.releaseTerrainCellBatch();
    this.textureBytes += textureBytes;
    this.geometryBytes += geometryBytes;
    const roadTextures = new Set(
      plan.roadViews.flatMap((view) => this.layeredViewTextures.get(view) ?? []),
    );
    return (this.terrainCellBatch = {
      ...batch,
      group,
      surface,
      inputs,
      indexCount: plan.indexCount,
      indexRevision: 0,
      geometryBytes,
      textureBytes,
      vertexCount: plan.vertexBytes / stride,
      atlasOriginCount: originCount / streetWebgpuAtlasOriginFloats,
      arraySources: plan.arrays.map((array) => array.sources),
      origin: [...this.worldOrigin],
      atlasOrigins,
      roadViews: plan.roadViews,
      roadTextures,
      texturesForInspection: [...batch.textures, ...roadTextures],
    });
  }

  private terrainCellBindings(
    batch: StreetTerrainCellBatch,
    roadViews: readonly (GPUTextureView | undefined)[],
  ) {
    const primary = batch.textures[0].createView({ dimension: "2d-array" });
    return this.device.createBindGroup({
      layout: (batch.roadTable ? this.unifiedTerrainPipeline : this.terrainCellBatchPipeline)!
        .layout,
      entries: [
        { binding: terrainBatchLayout.primaryBinding, resource: primary },
        {
          binding: terrainBatchLayout.secondaryBinding,
          resource: batch.textures[1]?.createView({ dimension: "2d-array" }) ?? primary,
        },
        ...(batch.roadTable
          ? [
              { binding: unifiedTerrain.tableBinding, resource: { buffer: batch.roadTable } },
              { binding: unifiedTerrain.samplerBinding, resource: this.roadSurfaceSampler },
              ...Array.from({ length: unifiedTerrain.textureSlots }, (_, i) => ({
                binding: unifiedTerrain.textureBindingStart + i,
                resource: roadViews[i] ?? this.fallback.view,
              })),
            ]
          : []),
      ],
    });
  }

  private discardTerrainRoadBindings(batch: ResidentTerrainBatch, texture: GPUTexture) {
    const retired = new Set<GPUTextureView>();
    for (const [slot, view] of batch.roadViews.entries()) {
      if (!view || this.layeredViewTextures.get(view) !== texture) continue;
      retired.add(view);
      batch.roadViews[slot] = undefined;
    }
    if (!retired.size) {
      batch.invalid = true;
      return;
    }
    // Retired layers only invalidate their own spans. Keep the buffers, array
    // and stable road slot numbers for the terrain that is still on screen.
    batch.vertexBlocks = batch.vertexBlocks.filter(
      ({ input }) => !input.road?.views.some((view) => retired.has(view)),
    );
    batch.roadTextures = new Set(
      batch.roadViews.flatMap((view) => (view ? (this.layeredViewTextures.get(view) ?? []) : [])),
    );
    batch.texturesForInspection = [...batch.textures, ...batch.roadTextures];
    batch.roadBindingsDirty = true;
    batch.indexInputsDirty = true;
  }

  private releaseTerrainCellBatch() {
    const batch = this.terrainCellBatch;
    if (!batch) return;
    batch.vertices.destroy();
    batch.materials.destroy();
    batch.indices.destroy();
    batch.roadTable?.destroy();
    batch.atlasOrigins.destroy();
    for (const texture of batch.textures) {
      this.inspection?.removeTexture(texture);
      texture.destroy();
    }
    this.textureBytes -= batch.textureBytes;
    this.geometryBytes -= batch.geometryBytes;
    this.terrainCellBatch = undefined;
  }

  drawTerrainRanges(
    mesh: StreetChunk,
    ranges: readonly StreetTerrainIndexRange[],
    texture: StreetTextureHandle,
    singleSided: boolean,
    projected: boolean,
    surface: "terrain" | "fill" = "terrain",
  ) {
    return this.draw(
      mesh,
      ranges[0].first,
      ranges.reduce((total, range) => total + range.count, 0),
      texture,
      singleSided,
      false,
      surface,
      projected,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ranges,
    );
  }

  private packTerrainIndices(
    geometry: GpuGeometry,
    mesh: StreetChunk,
    ranges: readonly StreetTerrainIndexRange[],
    count: number,
    slot: "terrainIndices" | "fillIndices",
  ) {
    const previous = geometry[slot];
    if (
      previous &&
      previous.ranges.length === ranges.length &&
      ranges.every(
        ({ first, count }, i) =>
          first === previous.ranges[i].first && count === previous.ranges[i].count,
      )
    ) {
      previous.frame = this.frame;
      return previous.buffer;
    }
    // A submitted range can keep using the original index buffer. Avoid
    // rewriting packed indices once another draw in this frame uses them.
    const fill = slot === "fillIndices";
    if (previous?.frame === this.frame || (fill && !this.terrainBatchesMayBuild)) return;
    const indexBytes = mesh.indices.BYTES_PER_ELEMENT;
    const bytes = Math.ceil((count * indexBytes) / 4) * 4;
    const uploadBytes = this.geometryUploadBytes + bytes;
    if (fill && uploadBytes > streetWebgpuGeometryUploadBytesPerFrame) return;
    let buffer = previous?.buffer;
    if (!buffer || buffer.size < bytes) {
      // This buffer is optional. Do not evict scene geometry to make room.
      if (
        this.geometryBytes + bytes > this.residency.geometryBytes ||
        uploadBytes > streetWebgpuGeometryUploadBytesPerFrame
      )
        return;
      buffer = this.device.createBuffer({
        size: bytes,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      });
      this.accountGeometryUpload(geometry, bytes);
      if (previous) {
        previous.buffer.destroy();
        geometry.bytes -= previous.buffer.size;
        this.geometryBytes -= previous.buffer.size;
      }
    } else if (fill) this.geometryUploadBytes = uploadBytes;
    const indices = new Uint8Array(bytes);
    let offset = 0;
    for (const range of ranges) {
      const size = range.count * indexBytes;
      indices.set(
        new Uint8Array(
          mesh.indices.buffer,
          mesh.indices.byteOffset + range.first * indexBytes,
          size,
        ),
        offset,
      );
      offset += size;
    }
    this.device.queue.writeBuffer(buffer, 0, indices);
    geometry[slot] = { buffer, ranges, frame: this.frame };
    return buffer;
  }

  private get activeBindless() {
    return this.bindless;
  }

  private bindDrawGeometry(
    pass: GPURenderPassEncoder,
    pipeline: GPURenderPipeline,
    geometry: GpuGeometry,
  ) {
    if (pipeline !== this.pipeline) {
      pass.setPipeline(pipeline);
      this.pipeline = pipeline;
    }
    if (geometry !== this.boundGeometry) {
      pass.setVertexBuffer(0, geometry.vertices);
      pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
      this.boundGeometry = geometry;
    }
  }

  private bindAuxiliaryVertexBuffer(pass: GPURenderPassEncoder, slot: number, buffer: GPUBuffer) {
    // Material spans often share instance or tangent data. The binding can
    // carry across those draws, but each new pass starts with empty slots.
    if (this.auxiliaryVertexPass !== pass) {
      this.auxiliaryVertexPass = pass;
      this.auxiliaryVertexBuffers.length = 0;
    }
    if (this.auxiliaryVertexBuffers[slot] === buffer) return;
    pass.setVertexBuffer(slot, buffer);
    this.auxiliaryVertexBuffers[slot] = buffer;
  }

  private recordSolidOccluder(
    frame: NonNullable<StreetWebgpuPreview["solidFrame"]>,
    mesh: StreetChunk,
    geometry: GpuGeometry,
    first: number,
    count: number,
    singleSided: boolean,
    pipeline: GPURenderPipeline,
    material: GPUBindGroup | undefined,
    opaqueObjectDepth?: true,
  ) {
    if (frame.shell && !frame.shell.includes(mesh)) return;
    if (frame.draws.length >= streetWebgpuOcclusion.maximumSolidDraws) return;
    let nearby = frame.nearby.get(mesh);
    if (nearby === undefined) {
      const [x, y, z] = frame.eye;
      const [ox, oy, oz] = mesh.origin;
      nearby =
        streetDistance(mesh.bounds, [x - ox, y - oy, z - oz]) <=
        streetWebgpuOcclusion.solidObjectDepthMeters ** 2;
      frame.nearby.set(mesh, nearby);
    }
    if (nearby)
      frame.draws.push({
        owner: mesh.id,
        pipeline,
        material,
        opaqueObjectDepth,
        vertices: geometry.vertices,
        indices: geometry.indices,
        format: geometry.indexFormat,
        first,
        count,
        singleSided,
      });
  }

  private bindDrawSurface(
    pass: GPURenderPassEncoder,
    group: GPUBindGroup | undefined,
    reference: number,
  ) {
    if (group && group !== this.diffuse) {
      pass.setBindGroup(1, group);
      this.diffuse = group;
    }
    if (reference !== this.stencilReference) {
      pass.setStencilReference(reference);
      this.stencilReference = reference;
    }
  }

  private queueOrderedMesh(input: OrderedMeshInput) {
    const run = this.pendingOrderedMeshes ?? [];
    if (
      run.length &&
      (run[0].pipeline !== input.pipeline ||
        run.length >= orderedMesh.spansPerDraw ||
        (!run.some((draw) => draw.textureShape === input.textureShape) &&
          new Set(run.map((draw) => draw.textureShape)).size >= orderedMesh.textureBanks))
    )
      this.flushOrderedMeshBatch();
    (this.pendingOrderedMeshes ??= []).push(input);
  }

  flushOrderedMeshBatch() {
    const inputs = this.pendingOrderedMeshes;
    if (!inputs?.length) return;
    this.pendingOrderedMeshes = undefined;
    const pass = this.pass;
    if (!pass) return;
    this.bindInteriorClip(pass, 0);
    const first = inputs[0];
    const { surface } = first;
    const setup = this.orderedSurfacePipelines?.get(surface);
    const batch =
      setup && inputs.length > 1 ? this.prepareOrderedMeshBatch(inputs, setup.layout) : undefined;
    const reference = surfacesByKind[surface].reference;
    const category = surface === "object" ? "meshes" : "terrain";
    if (!batch) {
      for (const input of inputs) {
        const range = input.ranges[0];
        this.bindDrawGeometry(pass, input.pipeline, input.geometry);
        this.bindDrawSurface(pass, input.material.group, reference);
        if (this.inspection?.active)
          this.inspection.describe(input.mesh, input.cutout ? "object / cutout" : surface, [
            input.texture,
          ]);
        pass.drawIndexed(range.count, 1, range.first);
        this.inspection?.endDraw();
      }
      if (this.sceneDraws) this.sceneDraws[category] += inputs.length;
      this.recordOrderedTerrainDepth(inputs);
      return;
    }
    pass.setPipeline(setup!.variants[Number(first.singleSided) + 2 * Number(first.cutout)]);
    pass.setVertexBuffer(0, batch.vertices);
    this.bindAuxiliaryVertexBuffer(pass, 1, batch.materials);
    pass.setIndexBuffer(batch.indices, "uint32");
    this.bindDrawSurface(pass, first.material.group, reference);
    pass.setBindGroup(2, batch.group);
    if (this.inspection?.active)
      this.inspection.describe(
        {
          kind: first.mesh.kind,
          id:
            surface === "object"
              ? "ordered mesh batch"
              : surface === "terrain"
                ? "ordered terrain batch"
                : "ordered decal batch",
        },
        surface,
        batch.textures,
      );
    pass.drawIndexed(batch.count);
    this.recordOrderedTerrainDepth(inputs);
    this.inspection?.endDraw();
    if (this.sceneDraws) this.sceneDraws[category]++;
    this.pipeline = undefined;
    this.boundGeometry = undefined;
    this.roadGroup = undefined;
  }

  private recordOrderedTerrainDepth(inputs: readonly OrderedMeshInput[]) {
    const frame = this.solidFrame;
    if (!frame || inputs[0].surface !== "terrain") return;
    for (const { mesh, geometry, ranges, singleSided, pipeline, material } of inputs) {
      if (mesh.interior) continue;
      const { first, count } = ranges[0];
      this.recordSolidOccluder(
        frame,
        mesh,
        geometry,
        first,
        count,
        singleSided,
        pipeline,
        material.group,
      );
    }
  }

  private prepareOrderedMeshBatch(inputs: readonly OrderedMeshInput[], layout: GPUBindGroupLayout) {
    const { mesh, ranges, surface } = inputs[0];
    const key = ranges[0].first;
    let cached = this.orderedMeshCache.get(mesh);
    const previous = cached?.get(key);
    if (
      previous?.inputs[0].pipeline === inputs[0].pipeline &&
      terrainBatchMatches(previous.inputs, inputs)
    ) {
      previous.frame = this.frame;
      return previous;
    }
    if (
      previous?.frame === this.frame ||
      (surface !== "object" && !this.terrainBatchesMayBuild) ||
      this.orderedMeshBuilds >= orderedMesh.buildsPerFrame ||
      this.textureUploadBytes
    )
      return;
    this.orderedMeshBuilds++;
    const plan = planTerrainCellBatch(inputs, "orderedMesh");
    if (!plan) return;
    const geometryBytes = plan.vertexBytes + plan.materialBytes + plan.indexBytes;
    if (
      geometryBytes > orderedMesh.geometryBytesPerBatch ||
      this.geometryUploadBytes + geometryBytes > streetWebgpuGeometryUploadBytesPerFrame ||
      this.geometryBytes + geometryBytes > this.residency.geometryBytes
    )
      return;
    const uploads = () =>
      (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
    const pages = this.prepareOrderedMeshPages(plan, uploads);
    if (!pages) return;
    this.vertexPacker.flushBaseBatch(uploads);
    const buffers = uploadTerrainCellBatch(
      this.device,
      uploads(),
      plan,
      { vertexBytes: 0, materialBytes: 0, indexBytes: 0, layers: [] },
      pages.map((page) => page.texture),
    );
    const group = this.device.createBindGroup({
      layout,
      entries: Array.from({ length: orderedMesh.textureBanks }, (_, binding) => ({
        binding,
        resource: (buffers.textures[binding] ?? buffers.textures[0]).createView({
          dimension: "2d-array",
        }),
      })),
    });
    if (previous) this.releaseOrderedMeshBatch(previous);
    if (!cached) this.orderedMeshCache.set(mesh, (cached = new Map()));
    const resident = {
      ...buffers,
      group,
      inputs,
      geometryBytes,
      pages,
      count: plan.indexCount,
      frame: this.frame,
    };
    cached.set(key, resident);
    this.geometryBytes += geometryBytes;
    this.geometryUploadBytes += geometryBytes;
    return resident;
  }

  private prepareOrderedMeshPages(
    plan: NonNullable<ReturnType<typeof planTerrainCellBatch>>,
    uploads: () => GPUCommandEncoder,
  ) {
    const sourceIndex = (
      sources: OrderedMeshArray["sources"],
      source: OrderedMeshArray["sources"][number],
    ) => sources.findIndex(({ texture, mip }) => texture === source.texture && mip === source.mip);
    let allocationBytes = 0;
    let copyBytes = 0;
    const assignments = plan.arrays.map((array) => {
      const { width, height, mips, format } = array;
      const shape = [format, width, height, mips].join("/");
      const layerBytes = terrainArrayLayerBytes(array);
      const capacity = Math.max(
        array.sources.length,
        Math.min(
          orderedMesh.layersPerPage,
          Math.floor(orderedMesh.textureBytesPerBatch / layerBytes),
        ),
      );
      let candidate: OrderedMeshPage | undefined;
      let missing = array.sources;
      for (const page of this.orderedMeshPages) {
        if (page.shape !== shape) continue;
        const absent = array.sources.filter((source) => sourceIndex(page.sources, source) < 0);
        if (page.sources.length + absent.length > page.capacity) continue;
        if (!candidate || absent.length < missing.length) {
          candidate = page;
          missing = absent;
          if (!missing.length) break;
        }
      }
      if (!candidate) allocationBytes += capacity * layerBytes;
      copyBytes += missing.length * layerBytes;
      return { array, shape, layerBytes, capacity, candidate, missing };
    });
    if (
      copyBytes > orderedMesh.textureBytesPerBatch ||
      this.orderedMeshTextureBytes + allocationBytes > orderedMesh.textureBytesTotal ||
      this.textureBytes + allocationBytes > this.residentTextureLimit()
    )
      return;
    const pages = assignments.map(({ array, shape, candidate, capacity, layerBytes, missing }) => {
      let page = candidate;
      if (!page) {
        const texture = this.device.createTexture({
          label: "Explore opaque mesh array page",
          size: [array.width, array.height, capacity],
          mipLevelCount: array.mips,
          format: array.format,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        page = {
          texture,
          shape,
          capacity,
          bytes: capacity * layerBytes,
          sources: [],
          references: 0,
        };
        this.orderedMeshPages.add(page);
        this.textureBytes += page.bytes;
        this.orderedMeshTextureBytes += page.bytes;
      }
      for (const source of missing) {
        copyTerrainArrayLayer(uploads(), page.texture, page.sources.length, source);
        page.sources.push(source);
      }
      page.references++;
      return page;
    });
    for (const block of plan.vertexBlocks) {
      const bank = (block.material >> orderedMesh.bankShift) & orderedMesh.bankMask;
      const source = plan.arrays[bank].sources[block.material >> terrainBatchLayout.layerShift];
      const layer = sourceIndex(pages[bank].sources, source);
      block.material = (layer << terrainBatchLayout.layerShift) | (bank << orderedMesh.bankShift);
    }
    return pages;
  }

  private releaseOrderedMeshBatch(batch: OrderedMeshResident) {
    batch.vertices.destroy();
    batch.indices.destroy();
    batch.materials.destroy();
    for (const page of batch.pages) {
      if (--page.references) continue;
      this.orderedMeshPages.delete(page);
      this.inspection?.removeTexture(page.texture);
      page.texture.destroy();
      this.textureBytes -= page.bytes;
      this.orderedMeshTextureBytes -= page.bytes;
    }
    this.geometryBytes -= batch.geometryBytes;
  }

  private releaseOrderedMeshBatches(through = Infinity) {
    for (const [mesh, batches] of this.orderedMeshCache) {
      for (const [key, batch] of batches)
        if (batch.frame <= through) {
          this.releaseOrderedMeshBatch(batch);
          batches.delete(key);
        }
      if (!batches.size) this.orderedMeshCache.delete(mesh);
    }
  }

  private staticSpanPass() {
    return (
      rendererReview.staticSpanCache &&
      !rendererReview.orderedMeshBatch &&
      !this.activeBindless &&
      !this.portalIndex &&
      !this.solidFrame &&
      !this.inspection?.active &&
      !this.meshDebugDraws &&
      !this.drewWater &&
      this.pass
    );
  }

  beginResolvedOpaqueDrawCapture(mesh: StreetChunk) {
    if (!this.staticSpanPass()) return false;
    this.staticSpanCapture = { mesh };
    return true;
  }

  finishResolvedOpaqueDrawCapture() {
    const draw = this.staticSpanCapture?.draw;
    this.staticSpanCapture = undefined;
    return draw;
  }

  private currentStaticSpanTexture(handle: StreetTextureHandle, expected: GpuDiffuse) {
    return (
      this.textures.get(handle) === expected &&
      !this.needsCoarsePromotion(expected) &&
      !this.needsScreenMipPromotion(expected, this.textureSources.get(handle))
    );
  }

  canReplayResolvedOpaqueDraw(draw: ResolvedOpaqueDraw) {
    return Boolean(
      this.staticSpanPass() &&
      draw.qualityRevision === this.staticSpanQualityRevision &&
      this.geometry.get(draw.mesh) === draw.geometry &&
      (!draw.tangents || draw.geometry.tangents === draw.tangents) &&
      (!draw.texture || this.currentStaticSpanTexture(draw.texture, draw.diffuse)) &&
      (!draw.normalHandle ||
        (draw.normal && this.currentStaticSpanTexture(draw.normalHandle, draw.normal))),
    );
  }

  private touchResolvedOpaqueDraw(draw: ResolvedOpaqueDraw) {
    this.mesh(draw.mesh, false);
    if (draw.texture) {
      this.textureForDraw(draw.texture)!.objectFrame = this.frame;
      this.ordinaryTextureDraws.add(draw.texture);
    } else draw.diffuse.objectFrame = this.frame;
    if (draw.normalHandle) this.textureForDraw(draw.normalHandle)!.objectFrame = this.frame;
    if (draw.cutout && draw.texture)
      this.recordFocusCutout?.(draw.mesh, {
        first: draw.first,
        count: draw.count,
        ranges: undefined,
      });
    this.ready = true;
  }

  submitResolvedOpaqueDraw(draw: ResolvedOpaqueDraw) {
    this.touchResolvedOpaqueDraw(draw);
    this.drawResolvedOpaqueDirect(draw);
  }

  private drawResolvedOpaqueDirect(draw: ResolvedOpaqueDraw) {
    const pass = this.pass!;
    this.bindInteriorClip(pass, 0);
    this.bindDrawGeometry(pass, draw.pipeline, draw.geometry);
    if (draw.tangents) this.bindAuxiliaryVertexBuffer(pass, 1, draw.tangents);
    this.bindDrawSurface(pass, draw.group, surfacesByKind.object.reference);
    pass.drawIndexed(draw.count, 1, draw.first);
    if (this.sceneDraws) this.sceneDraws.meshes++;
  }

  draw(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    surface: StreetWebgpuSurface = "object",
    projected = false,
    road?: GPUBindGroup,
    alternate?: AlternateTint,
    terrain = false,
    surfaceLayer?: "static" | "decal" | "compactDecal" | "room",
    prop?: StreetWebgpuPropInputs,
    skyline?: StreetSkylineStencil,
    skylineCoarse?: StreetTextureHandle,
    foliagePass: FoliageEdgePass = streetWebgpuFoliageEdgePass.cutout,
    terrainRanges?: readonly StreetTerrainIndexRange[],
  ) {
    const instances = prop && mesh.instances,
      poses = instances?.poses,
      tangents = prop?.normal ? mesh.terrainTangents : undefined;
    if (prop?.normal && !tangents) return false;
    const usesPackedTint = surface === "object" && prop && mesh.packedVegetationTint;
    const packedTint = usesPackedTint ? mesh.terrainTintUV : undefined;
    if (
      usesPackedTint &&
      (!instances?.affine ||
        packedTint?.byteLength !==
          (mesh.vertices.length / 4) * packedTintAttributes.vertexStrideBytes)
    )
      return false;
    const palette = prop?.instancePalette;
    const maskedPalette = prop?.maskedPalette;
    if (palette && (!instances || instances.affine)) return false;
    if (maskedPalette && (instances || !texture)) return false;
    const propMode = packedTint
      ? tangents
        ? "packedTintNormal"
        : "packedTint"
      : palette
        ? tangents
          ? "rigidPaletteNormal"
          : "rigidPalette"
        : maskedPalette
          ? tangents
            ? "maskedPaletteNormal"
            : "maskedPalette"
          : instances?.affine
            ? tangents
              ? "affineNormal"
              : "affine"
            : poses
              ? tangents
                ? "rigidNormal"
                : "rigid"
              : tangents
                ? "normal"
                : "ordinary";
    const compactDecal = surfaceLayer === "compactDecal";
    const pipelines = compactDecal
      ? this.compactDecalPipelines
      : surfaceLayer === "static"
        ? this.staticPipelines
        : surfaceLayer === "decal"
          ? this.layeredDecalPipelines
          : surfaceLayer === "room"
            ? this.roomPipelines
            : terrain
              ? this.terrainPipelines
              : road
                ? this.roadPipelines
                : this.pipelines;
    const decals =
      compactDecal && instances
        ? this.placedLayeredDecals.get(instances.affine ? "affine" : "rigid")?.get(surface)
        : propMode === "rigid"
          ? this.rigidDecalPipelines.get(surface)
          : undefined;
    const variants = decals ?? (prop ? this.propPipelines.get(propMode) : pipelines.get(surface));
    const pass = this.pass;
    if (!pass) return false;
    let base = skyline
      ? this.skylinePipeline(skyline, singleSided, cutout)
      : this.surfacePipeline(variants, singleSided, cutout);
    if (!base) return false;
    const coverageWrite = (surface === "road" && this.bridgeCoverage?.get(mesh)) || 0;
    const ordinaryColor =
      texture &&
      surface === "object" &&
      !skyline &&
      !surfaceLayer &&
      !terrain &&
      !road &&
      ((mesh.kind === "structure" && !mesh.instances) || mesh.kind === "prop")
        ? texture
        : undefined;
    const diffuseReady = this.useTextureInput(texture);
    const visibleGroundColor =
      !road &&
      !surfaceLayer &&
      (surface === "terrain" ||
        surface === "terrainFallback" ||
        surface === "road" ||
        surface === "fill");
    if (!diffuseReady && texture && (ordinaryColor || visibleGroundColor))
      this.missingVisibleColorInputs.add(texture);
    const normalReady = this.useTextureInput(prop?.normal);
    if (!normalReady || (!diffuseReady && !skyline)) return false;
    const atlasIndex = projected ? this.atlasIndex(mesh) : 0;
    if (projected && !atlasIndex) return false;
    const source =
      compactDecal &&
      instances &&
      texture &&
      (this.textures.get(texture)?.sourceKey ?? this.textureSources.get(texture)?.sourceKey);
    const placedDecal = Boolean(source && this.placedDecalSources.has(source));
    const untexturedInstance = Boolean(instances && !texture && !prop?.normal);
    const geometry = this.mesh(
      mesh,
      projected || Boolean(skyline) || surface === "navigation" || untexturedInstance,
      placedDecal,
    );
    if (
      !geometry ||
      (road &&
        !(compactDecal
          ? this.ensureDecalGeometry(geometry, mesh, placedDecal)
          : this.ensureRoadGeometry(geometry, mesh))) ||
      ((poses || tangents) &&
        !this.ensurePropGeometry(geometry, poses, tangents, placedDecal, packedTint))
    )
      return false;
    const primary = texture && diffuseReady ? this.textureForDraw(texture) : undefined;
    const coarse =
      !primary && skylineCoarse && this.useTextureInput(skylineCoarse)
        ? this.textureForDraw(skylineCoarse)
        : undefined;
    const atlas =
      !primary && !coarse && skyline && texture
        ? this.skylineAtlas(skylineCoarse ?? texture)
        : undefined;
    const sourceMaterial =
      primary ?? coarse ?? atlas ?? (!texture || (skyline && !cutout) ? this.fallback : undefined);
    if (!sourceMaterial) return false;
    const normal = prop?.normal ? this.textureForDraw(prop.normal) : undefined;
    if (prop?.normal && !normal) return false;
    const mask =
      maskedPalette && this.useTextureInput(maskedPalette.mask)
        ? this.textureForDraw(maskedPalette.mask)
        : undefined;
    if (maskedPalette && !mask) return false;
    const paletteGroup = mask
      ? this.maskedPaletteGroup(mask.view)
      : palette && this.instancePaletteGroup(geometry, mesh, palette);
    if (palette && !paletteGroup) return false;
    if (surface === "object") {
      sourceMaterial.objectFrame = this.frame;
      if (normal) normal.objectFrame = this.frame;
    } else sourceMaterial.surfaceFrame = this.frame;
    const firstMip =
      sourceMaterial.texture.mipLevelCount > 1 &&
      (!road || surfaceLayer === "decal" || surfaceLayer === "compactDecal")
        ? this.textureFirstMip(mesh)
        : 0;
    const material =
      sourceMaterial.texture.mipLevelCount > 1 &&
      (!road || surfaceLayer === "decal" || surfaceLayer === "compactDecal")
        ? this.colorMipMaterial(sourceMaterial, firstMip)
        : sourceMaterial;
    if (
      this.pendingTerrain &&
      mesh.kind === "terrain" &&
      surface === "terrain" &&
      !this.portalIndex
    ) {
      const projectedRoad = road && this.terrainRoadRows.get(road);
      const bindings = road && !projectedRoad && this.layeredTerrainBindings.get(road);
      if (
        bindings &&
        road &&
        !cutout &&
        !surfaceLayer &&
        !prop &&
        !skyline &&
        !alternate &&
        !terrainRanges
      ) {
        const prior = this.pendingTerrain.draws.at(-1);
        // The original triangle order and all shader inputs stay the same.
        if (
          prior?.kind === "layered" &&
          !bindings.roadMaterial &&
          prior.mesh === mesh &&
          prior.geometry === geometry &&
          prior.first + prior.count === first &&
          prior.count % 3 === 0 &&
          count % 3 === 0 &&
          prior.pipeline === base &&
          prior.atlasIndex === atlasIndex &&
          prior.material.group === material.group &&
          this.sameLayeredTerrainBindings(prior.bindings, bindings)
        ) {
          prior.count += count;
          prior.spans++;
          return true;
        }
        this.pendingTerrain.draws.push({
          kind: "layered",
          mesh,
          geometry,
          first,
          count,
          spans: 1,
          singleSided,
          atlasIndex,
          pipeline: base,
          road,
          material,
          diffuse: texture ? sourceMaterial.texture : undefined,
          bindings,
        });
        this.ready = true;
        return true;
      }
      const fallback = () =>
        void this.draw(
          mesh,
          first,
          count,
          texture,
          singleSided,
          cutout,
          surface,
          projected,
          road,
          alternate,
          terrain,
          surfaceLayer,
          prop,
          skyline,
          skylineCoarse,
          foliagePass,
          terrainRanges,
        );
      if (
        primary &&
        texture &&
        !cutout &&
        (!road || projectedRoad) &&
        !terrain &&
        !surfaceLayer &&
        !prop &&
        !skyline &&
        !alternate &&
        !instances
      ) {
        this.pendingTerrain.draws.push({
          kind: "batch",
          mesh,
          handle: texture,
          texture: material.texture,
          vertices: geometry.vertices,
          mip: Math.min(firstMip, material.texture.mipLevelCount - 1),
          singleSided,
          atlasIndex,
          ranges: terrainRanges ?? [{ first, count }],
          road: projectedRoad,
          fallback: projectedRoad ? fallback : undefined,
        });
      } else {
        this.pendingTerrain.draws.push({ kind: "fallback", paint: fallback });
      }
      this.ready = true;
      return true;
    }
    const filterVegetation = Boolean(usesPackedTint || (mesh.kind === "foliage" && cutout));
    const customProp =
      prop &&
      (filterVegetation ||
        prop.fullPalette ||
        maskedPalette ||
        normal ||
        prop.vegetationFade ||
        prop.diffuseCutout ||
        prop.grassCoverageGain !== undefined ||
        prop.foliageLighting);
    const bindless = this.activeBindless;
    const slot =
      bindless &&
      ordinaryColor &&
      primary &&
      material === primary &&
      !mesh.instances &&
      !poses &&
      !tangents &&
      !packedTint &&
      !cutout &&
      !alternate &&
      !projected &&
      !this.portalIndex &&
      !customProp &&
      !palette &&
      !decals
        ? bindless.textures.slot(material.texture, this.frame)
        : undefined;
    const usesTable = slot !== undefined;
    const subtleWear =
      this.quality.subtleRoadWear === true &&
      (surface === "groundDecal" || surface === "groundPaletteDecal") &&
      !!material.sourceKey &&
      roadWearDecalTextures.has(material.sourceKey);
    const group = usesTable
      ? this.waterFrame?.shadowGroup
      : customProp
        ? this.propGroup(
            material,
            normal,
            prop!,
            filterVegetation,
            this.authoredTreeNormals && mesh.kind === "foliage" && cutout,
          )
        : alternate || subtleWear
          ? this.decalColorGroup(material, alternate, subtleWear)
          : material.group;
    if (coverageWrite) base = this.bridgeCoveragePipeline(base, coverageWrite);
    const pipeline = usesTable
      ? bindless!.pipelines[Number(singleSided)]
      : this.portalIndex
        ? this.portalPipeline(base)
        : foliagePass !== streetWebgpuFoliageEdgePass.cutout
          ? this.foliageEdgePipeline(base, foliagePass)
          : base;
    const packedIndices =
      terrainRanges &&
      this.packTerrainIndices(
        geometry,
        mesh,
        terrainRanges,
        count,
        surface === "fill" ? "fillIndices" : "terrainIndices",
      );
    if (terrainRanges && !packedIndices) return false;
    const orderedSurface = ordinaryColor
      ? "object"
      : mesh.kind === "terrain" &&
          !surfaceLayer &&
          !terrain &&
          (surface === "terrain" || surface === "groundDecal" || surface === "groundPaletteDecal")
        ? surface
        : undefined;
    if (
      orderedSurface &&
      this.orderedSurfacePipelines?.has(orderedSurface) &&
      !this.drewWater &&
      (orderedSurface === "object" || !cutout) &&
      primary &&
      pipeline === base &&
      material.group === group &&
      !instances &&
      !mesh.instances &&
      !mesh.roller &&
      !prop &&
      !this.portalIndex &&
      !this.meshDebugDraws &&
      !road &&
      !coverageWrite &&
      !alternate &&
      !projected &&
      !terrainRanges &&
      count > 0 &&
      count % 3 === 0 &&
      batchTextureFormat(material.texture.format, true) &&
      material.texture.usage & GPUTextureUsage.COPY_SRC &&
      geometry.vertices.usage & GPUBufferUsage.COPY_SRC
    ) {
      const texture = material.texture;
      const mip = Math.min(firstMip, texture.mipLevelCount - 1);
      this.queueOrderedMesh({
        surface: orderedSurface,
        mesh,
        geometry,
        pipeline,
        material,
        texture,
        mip,
        singleSided,
        cutout,
        vertices: geometry.vertices,
        atlasIndex: 0,
        ranges: [{ first, count }],
        textureShape: [
          texture.format,
          texture.width >> mip,
          texture.height >> mip,
          texture.mipLevelCount - mip,
        ].join("/"),
      });
      if (ordinaryColor) this.ordinaryTextureDraws.add(ordinaryColor);
      if (mesh.kind === "terrain") this.terrainDebugDraws?.encoding.add(mesh);
      this.ready = true;
      return true;
    }
    this.bindInteriorClip(pass, this.portalIndex);
    this.bindDrawGeometry(pass, pipeline, geometry);
    if (road) {
      this.bindAuxiliaryVertexBuffer(pass, 1, compactDecal ? geometry.decal! : geometry.road!);
      if (road !== this.roadGroup) {
        pass.setBindGroup(2, road);
        this.roadGroup = road;
      }
    }
    if (paletteGroup) {
      pass.setBindGroup(2, paletteGroup);
      this.roadGroup = undefined;
    }
    const packedPoses =
      poses && !palette && (rendererReview.instanceRangeBatch || this.usesAsyncInstancePreparation)
        ? this.packVisiblePoses(
            geometry,
            poses,
            (instances.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
              .strideFloats,
            prop?.ranges,
          )
        : undefined;
    if (poses)
      this.bindAuxiliaryVertexBuffer(pass, road ? 2 : 1, packedPoses?.buffer ?? geometry.poses!);
    if (tangents) this.bindAuxiliaryVertexBuffer(pass, poses ? 2 : 1, geometry.tangents!);
    if (packedTint)
      this.bindAuxiliaryVertexBuffer(pass, tangents ? 3 : 2, geometry.packedVegetationTint!);
    const reference = (skyline?.reference ?? surfacesByKind[surface].reference) | coverageWrite;
    this.bindDrawSurface(pass, group, reference);
    if (this.inspection?.active) {
      const layers = road && this.inspectionLayers.get(road);
      this.inspection.describe(
        mesh,
        [surfaceLayer ?? surface, prop && propMode, cutout && "cutout"].filter(Boolean).join(" / "),
        layers
          ? [...layers, texture ? sourceMaterial.texture : undefined, normal?.texture]
          : [texture ? sourceMaterial.texture : undefined, normal?.texture, mask?.texture],
        packedPoses?.revision,
        packedPoses?.ranges,
      );
    }
    if (this.sceneDraws) {
      const category =
        decals || surfaceLayer === "decal" || surfaceLayer === "compactDecal"
          ? "decals"
          : mesh.kind === "terrain"
            ? "terrain"
            : mesh.kind === "foliage"
              ? "foliage"
              : "meshes";
      this.sceneDraws[category] += poses && prop?.ranges && !packedPoses ? prop.ranges.length : 1;
    }
    if (poses) {
      if (packedPoses) pass.drawIndexed(count, packedPoses.count, first);
      else if (prop?.ranges)
        for (const range of prop.ranges)
          pass.drawIndexed(count, range.count, first, 0, range.first);
      else
        pass.drawIndexed(
          count,
          poses.length /
            (instances.affine ? streetAffineInstanceLayout : streetRigidInstanceLayout)
              .strideFloats,
          first,
        );
    } else if (packedIndices) {
      if (this.inspection?.active) this.inspection.registerMesh(packedIndices, mesh);
      pass.setIndexBuffer(packedIndices, geometry.indexFormat);
      pass.drawIndexed(count, 1, 0, 0, atlasIndex);
      pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
    } else {
      pass.drawIndexed(count, 1, first, 0, slot ?? atlasIndex);
      if (
        this.solidFrame &&
        !mesh.instances &&
        !mesh.roller &&
        !mesh.interior &&
        !this.portalIndex &&
        !cutout &&
        !decals &&
        (!surfaceLayer || surfaceLayer === "static") &&
        ((surface === "object" && (mesh.kind === "structure" || mesh.kind === "prop")) ||
          (surface === "terrain" && mesh.kind === "terrain") ||
          (surface === "road" && mesh.kind === "road")) &&
        (!road || surfaceLayer === "static") &&
        !skyline &&
        !coverageWrite &&
        foliagePass === streetWebgpuFoliageEdgePass.cutout
      ) {
        // On the ordinary opaque route the bound diffuse texture changes color
        // only. This code is reached after cutout, portal and projected coverage checks.
        const plainOpaque =
          surface === "object" &&
          !road &&
          !surfaceLayer &&
          !prop &&
          !alternate &&
          !projected &&
          !terrain &&
          mesh.kind === "structure";
        // Uninstanced object shaders use the same clip position and write
        // ordinary opaque depth with or without the optional normal map.
        // The distant-material discard belongs to skyline geometry.
        const opaqueObjectDepth =
          surface === "object" &&
          !road &&
          !surfaceLayer &&
          !alternate &&
          !projected &&
          !terrain &&
          !usesTable &&
          !mesh.packedSlodCenter &&
          !prop?.vegetationFade &&
          !prop?.diffuseCutout &&
          prop?.grassCoverageGain === undefined &&
          (propMode === "ordinary" || propMode === "normal");
        // The static-layer fragment always outputs raster depth and opaque alpha.
        // Parallax moves UVs only. Blended decals and portal draws were excluded
        // by the enclosing eligibility check.
        const staticLayers =
          surfaceLayer === "static" &&
          Boolean(road) &&
          (surface === "object" || surface === "terrain" || surface === "road");
        if (!this.solidFrame.shell || plainOpaque) {
          const materialStamp = plainOpaque || staticLayers ? undefined : (road ?? material.group);
          this.recordSolidOccluder(
            this.solidFrame,
            mesh,
            geometry,
            first,
            count,
            singleSided,
            pipeline,
            materialStamp,
            opaqueObjectDepth ? true : undefined,
          );
        }
      }
    }
    this.inspection?.endDraw();
    if (mesh.kind === "terrain" && count) this.terrainDebugDraws?.encoding.add(mesh);
    if (this.meshDebugDraws && mesh.kind !== "terrain" && count)
      this.recordMeshDebugDraw(mesh, {
        first,
        count,
        color: material.view,
        cutout: cutout ? true : undefined,
        instanced: poses ? true : undefined,
        ranges: poses ? prop?.ranges : undefined,
      });
    if (
      this.recordFocusCutout &&
      cutout &&
      texture &&
      count &&
      !projected &&
      !skyline &&
      !packedIndices &&
      !decals &&
      Boolean(mesh.instances) === Boolean(poses) &&
      foliagePass !== streetWebgpuFoliageEdgePass.edge
    )
      this.recordFocusCutout(mesh, { first, count, ranges: poses ? prop?.ranges : undefined });
    if (ordinaryColor && primary) this.ordinaryTextureDraws.add(ordinaryColor);
    if (
      this.staticSpanCapture?.mesh === mesh &&
      surface === "object" &&
      !mesh.instances &&
      !skyline &&
      !road &&
      !terrain &&
      !surfaceLayer &&
      !alternate &&
      !projected &&
      !usesTable &&
      !packedIndices &&
      !coverageWrite &&
      !instances &&
      !packedTint &&
      !palette &&
      !maskedPalette &&
      !prop?.ranges?.length &&
      !prop?.fullPalette &&
      !prop?.foliageLighting &&
      !prop?.vegetationFade &&
      prop?.grassCoverageGain === undefined &&
      !prop?.vehiclePaintNormal &&
      foliagePass === streetWebgpuFoliageEdgePass.cutout &&
      (!normal || (prop?.normal && geometry.tangents)) &&
      group &&
      pipeline === base &&
      (texture ? sourceMaterial === primary : sourceMaterial === this.fallback)
    ) {
      this.staticSpanCapture.draw = {
        mesh,
        first,
        count,
        geometry,
        pipeline,
        group,
        texture,
        diffuse: sourceMaterial,
        material,
        normalHandle: prop?.normal,
        normal,
        prop,
        tangents: tangents ? geometry.tangents : undefined,
        mip: Math.min(firstMip, material.texture.mipLevelCount - 1),
        singleSided,
        cutout,
        qualityRevision: this.staticSpanQualityRevision,
      };
    }
    this.ready = true;
    return true;
  }

  drawSkyline(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    projected: boolean,
    state: StreetSkylineStencil,
    coarse?: StreetTextureHandle,
  ) {
    return this.draw(
      mesh,
      first,
      count,
      texture,
      singleSided,
      cutout,
      "object",
      projected,
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      state,
      coarse,
    );
  }

  private canopyShape(mesh: StreetChunk, geometry: GpuGeometry) {
    return geometry.tangents
      ? undefined
      : (mesh.terrainTangents ?? new Int16Array(mesh.vertices.length));
  }

  private ensureCanopyBands(geometry: GpuGeometry, mesh: StreetChunk) {
    if (geometry.bands) return geometry.bands;
    const count = canopyExtent.bands * canopyBand.verticesPerBand;
    const stride = streetWebgpuVertexLayout.strideBytes;
    const shapeStride = streetWebgpuPropTangentStrideBytes;
    const bytes = count * (stride + shapeStride);
    if (!this.geometryRoom(bytes)) return;
    const data = new Float32Array((count * stride) / Float32Array.BYTES_PER_ELEMENT);
    const shape = new Int16Array((count * shapeStride) / Int16Array.BYTES_PER_ELEMENT);
    const point = mesh.vertices.subarray(0, 4),
      uv = mesh.appearance!.uv.subarray(0, 2),
      crop = mesh.terrainTangents?.subarray(0, 4);
    for (let i = 0; i < count; i++) {
      const offset = (i * stride) / Float32Array.BYTES_PER_ELEMENT;
      data.set(point, offset);
      data.set(
        uv,
        offset + streetWebgpuVertexLayout.uvOffsetBytes / Float32Array.BYTES_PER_ELEMENT,
      );
      if (crop) shape.set(crop, (i * shapeStride) / Int16Array.BYTES_PER_ELEMENT);
    }
    const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
    const points = this.device.createBuffer({ size: data.byteLength, usage });
    const shapeBuffer = this.device.createBuffer({ size: shape.byteLength, usage });
    this.device.queue.writeBuffer(points, 0, data);
    this.device.queue.writeBuffer(shapeBuffer, 0, shape);
    if (!this.canopyBandIndices) {
      const indices = new Uint16Array(canopyExtent.bands * canopyBand.indicesPerBand);
      for (let band = 0; band < canopyExtent.bands; band++) {
        const a = band * canopyBand.verticesPerBand;
        indices.set([a, a + 1, a + 2, a, a + 2, a + 3], band * canopyBand.indicesPerBand);
      }
      this.canopyBandIndices = this.device.createBuffer({
        size: indices.byteLength,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(this.canopyBandIndices, 0, indices);
    }
    geometry.bands = { points, shape: shapeBuffer };
    this.accountGeometryUpload(geometry, bytes);
    return geometry.bands;
  }

  setCanopyEnvironment(environment: StreetWebgpuCanopyEnvironment | undefined) {
    this.canopyEnvironment = environment;
  }

  hasDetailedCanopyInput(texture: StreetTextureHandle) {
    return this.detailedCanopyInputs.has(texture);
  }

  drawCanopy(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle,
    ranges: StreetWebgpuPropInputs["ranges"],
    fade: StreetWebgpuPropInputs["vegetationFade"],
    cropStart: number,
    cropEnd: number,
    trimEligible = false,
    detailed = false,
  ) {
    if (this.pendingOrderedMeshes?.length) this.flushOrderedMeshBatch();
    const pass = this.pass,
      poses = mesh.instances?.affine ? mesh.instances.poses : undefined;
    if (!pass || !poses || ranges?.length === 0) return false;
    const detailInput = detailed ? this.detailedCanopyInputs.get(texture) : undefined;
    if (detailInput && !this.hasTextureInput(detailInput))
      this.missingDetailedCanopyInputs.add(texture);
    const detail = detailInput && this.textureForDraw(detailInput);
    const material =
      detail ?? (this.useTextureInput(texture) ? this.textureForDraw(texture) : undefined);
    const geometry = material && this.mesh(mesh, true);
    if (
      !material ||
      !geometry ||
      !this.ensurePropGeometry(geometry, poses, this.canopyShape(mesh, geometry))
    )
      return false;
    const extents =
      trimEligible &&
      !mesh.packedSlodCenter &&
      first === 0 &&
      count === canopyBand.indicesPerBand &&
      mesh.canopyExtents?.byteLength === streetCanopyExtentBytes
        ? mesh.canopyExtents
        : undefined;
    const bands =
      extents && rendererReview.canopyBands ? this.ensureCanopyBands(geometry, mesh) : undefined;
    const mode = bands
      ? streetImposterShapeMode.bands
      : extents && (rendererReview.canopyCrop || rendererReview.canopyBands)
        ? streetImposterShapeMode.crop
        : streetImposterShapeMode.full;
    const environment = this.canopyEnvironment;
    const tint = this.waterFrame?.lighting ? environment?.octaDiffuseTint : undefined;
    const values = [
      ...(mesh.packedSlodCenter ?? [0, 0, 0]),
      Number(Boolean(mesh.packedSlodCenter)),
      ...(fade ?? [0, 0, 0]),
      0,
      cropStart,
      cropEnd,
      mode,
      Number(Boolean(detail)),
      ...(environment?.octaViewWeights ?? [0, 0, 0, 0]),
      ...(tint?.rgb ?? [1, 1, 1]),
      0,
      tint?.start ?? 0,
      tint ? 1 / tint.range : 0,
      0,
      0,
    ];
    const signature = values.join(",");
    let parameters = this.canopyParameters.get(mesh);
    if (!parameters) {
      const buffer = this.device.createBuffer({
        size: streetCanopyParameterBytes + streetCanopyExtentBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      parameters = {
        buffer,
        group: this.device.createBindGroup({
          layout: this.canopyLayout,
          entries: [{ binding: 0, resource: { buffer } }],
        }),
        signature: "",
        hasExtents: false,
      };
      this.canopyParameters.set(mesh, parameters);
    }
    if (extents && !parameters.hasExtents) {
      this.device.queue.writeBuffer(parameters.buffer, streetCanopyParameterBytes, extents);
      parameters.hasExtents = true;
    }
    if (parameters.signature !== signature) {
      this.device.queue.writeBuffer(parameters.buffer, 0, new Float32Array(values));
      parameters.signature = signature;
    }
    const remap =
      mesh.packedSlodCenter && this.canopyRemap
        ? this.packCanopyRemap(geometry, parameters.buffer, ranges)
        : undefined;
    const basePipeline = remap ? this.canopyRemap!.pipeline : this.canopyPipeline;
    const pipeline = this.portalIndex ? this.portalPipeline(basePipeline) : basePipeline;
    if (this.pipeline !== pipeline) {
      pass.setPipeline(pipeline);
      this.pipeline = pipeline;
    }
    this.bindInteriorClip(pass, this.portalIndex);
    if (bands) {
      pass.setVertexBuffer(0, bands.points);
      pass.setIndexBuffer(this.canopyBandIndices!, "uint16");
      this.boundGeometry = undefined;
    } else if (this.boundGeometry !== geometry) {
      pass.setVertexBuffer(0, geometry.vertices);
      pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
      this.boundGeometry = geometry;
    }
    const packedPoses =
      !remap && (rendererReview.instanceRangeBatch || this.usesAsyncInstancePreparation)
        ? this.packVisiblePoses(geometry, poses, streetAffineInstanceLayout.strideFloats, ranges)
        : undefined;
    this.bindAuxiliaryVertexBuffer(
      pass,
      1,
      remap?.buffer ?? packedPoses?.buffer ?? geometry.poses!,
    );
    this.bindAuxiliaryVertexBuffer(pass, 2, bands?.shape ?? geometry.tangents!);
    const color = this.colorMipMaterial(material, this.textureFirstMip(mesh), true);
    if (this.diffuse !== color.group) {
      pass.setBindGroup(1, color.group);
      this.diffuse = color.group;
    }
    pass.setBindGroup(2, remap?.group ?? parameters.group);
    this.roadGroup = undefined;
    material.objectFrame = this.frame;
    const indexCount = bands ? canopyExtent.bands * canopyBand.indicesPerBand : count;
    if (this.inspection?.active)
      this.inspection.describe(
        mesh,
        "Canopy atlas",
        [material.texture],
        packedPoses?.revision,
        packedPoses?.ranges,
      );
    const compact = remap ?? packedPoses;
    if (this.sceneDraws) this.sceneDraws.foliage += compact ? 1 : (ranges?.length ?? 1);
    if (compact) pass.drawIndexed(indexCount, compact.count, first);
    else if (ranges)
      for (const range of ranges) pass.drawIndexed(indexCount, range.count, first, 0, range.first);
    else
      pass.drawIndexed(indexCount, poses.length / streetAffineInstanceLayout.strideFloats, first);
    this.inspection?.endDraw();
    if (indexCount && (!compact || compact.count))
      this.recordFocusCutout?.(mesh, { first, count, ranges, canopy: { mode, fade } });
    if (this.meshDebugDraws && indexCount)
      this.recordMeshDebugDraw(mesh, {
        first,
        count,
        color: material.view,
        cutout: true,
        instanced: true,
        ranges,
      });
    this.ready = true;
    return true;
  }

  drawExteriorDecal(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle,
    singleSided: boolean,
    frontOnly: boolean,
    fullTint: boolean,
    alternateTint: AlternateTint | undefined,
    ranges: StreetWebgpuPropInputs["ranges"],
  ) {
    if (mesh.instances?.affine || ranges?.length === 0) return false;
    if (!this.hasTextureInput(texture)) this.missingVisibleColorInputs.add(texture);
    const surface = frontOnly
      ? fullTint
        ? "frontPaletteDecal"
        : "frontDecal"
      : fullTint
        ? "paletteDecal"
        : "decal";
    return this.draw(
      mesh,
      first,
      count,
      texture,
      singleSided || frontOnly,
      false,
      surface,
      false,
      undefined,
      alternateTint,
      false,
      undefined,
      mesh.instances ? { ranges } : undefined,
    );
  }

  prepareLodHandoffColor(handle: StreetTextureHandle) {
    if (this.useTextureInput(handle)) return Boolean(this.textureForDraw(handle));
    this.missingVisibleColorInputs.add(handle);
    return false;
  }

  preferRefinedColor(base: StreetTextureHandle, refined: StreetTextureHandle) {
    if (!this.textures.has(base)) return refined;
    if (this.useTextureInput(refined)) {
      if (this.textureForDraw(refined)) return refined;
    } else this.missingVisibleColorInputs.add(refined);
    return base;
  }

  private readonly foliageEdgeDraws: { distance: number; paint: () => void }[] = [];

  drawFoliageEdges() {
    if (!this.foliageEdgeDraws.length) return;
    this.foliageEdgeDraws.sort((a, b) => b.distance - a.distance);
    for (const { paint } of this.foliageEdgeDraws) paint();
    this.foliageEdgeDraws.length = 0;
  }

  drawProp(
    mesh: StreetChunk,
    first: number,
    count: number,
    texture: StreetTextureHandle | null,
    singleSided: boolean,
    cutout: boolean,
    inputs: StreetWebgpuPropInputs,
  ) {
    if (mesh.packedSlodCenter || inputs.ranges?.length === 0 || (cutout && !texture)) return false;
    // Keep the opaque fallback or authored diffuse while the optional normal streams.
    if (
      (mesh.kind === "prop" ||
        mesh.kind === "foliage" ||
        (mesh.kind === "structure" && !mesh.instances)) &&
      mesh.terrainTangents &&
      inputs.normal &&
      (!texture || this.hasTextureInput(texture)) &&
      !this.useTextureInput(inputs.normal)
    )
      inputs = { ...inputs, normal: undefined };
    const frame = this.waterFrame;
    const soften =
      this.quality.softFoliageEdges &&
      inputs.grassCoverageGain === undefined &&
      frame &&
      cutout &&
      mesh.kind === "foliage" &&
      !this.portalIndex &&
      !inputs.instancePalette &&
      mesh.appearance?.spans.some(
        (span) => span.softFoliageEdges && span.first === first && span.count === count,
      );
    if (!soften) {
      return this.draw(
        mesh,
        first,
        count,
        texture,
        singleSided,
        cutout,
        "object",
        false,
        undefined,
        undefined,
        false,
        undefined,
        inputs,
      );
    }

    const paint = (pass: FoliageEdgePass) =>
      this.draw(
        mesh,
        first,
        count,
        texture,
        singleSided,
        cutout,
        "object",
        false,
        undefined,
        undefined,
        false,
        undefined,
        inputs,
        undefined,
        undefined,
        pass,
      );
    if (!paint(streetWebgpuFoliageEdgePass.core)) return false;

    const { bounds, origin } = mesh;
    const eye = frame.camera.eye;
    const distance = Math.hypot(
      origin[0] - this.worldOrigin[0] + (bounds[0] + bounds[3]) * 0.5 - eye[0],
      origin[1] - this.worldOrigin[1] + (bounds[1] + bounds[4]) * 0.5 - eye[1],
      origin[2] - this.worldOrigin[2] + (bounds[2] + bounds[5]) * 0.5 - eye[2],
    );
    // Blended edges use the opaque depth buffer and compose after the background.
    this.foliageEdgeDraws.push({ distance, paint: () => paint(streetWebgpuFoliageEdgePass.edge) });
    return true;
  }

  private packCanopyRemap(
    geometry: GpuGeometry,
    parameters: GPUBuffer,
    ranges: StreetWebgpuPropInputs["ranges"],
  ) {
    const poseBuffer = geometry.poses!;
    if (
      !ranges ||
      ranges.length < 2 ||
      poseBuffer.size > this.device.limits.maxStorageBufferBindingSize
    )
      return;
    const resident = geometry.canopyRemap;
    if (
      resident &&
      resident.ranges.length === ranges.length &&
      ranges.every(
        ({ first, count }, i) =>
          first === resident.ranges[i].first && count === resident.ranges[i].count,
      )
    ) {
      resident.frame = this.frame;
      return resident;
    }
    // A second draw may use a different selection. Never overwrite one already encoded.
    if (resident?.frame === this.frame) return;
    const count = ranges.reduce((total, range) => total + range.count, 0);
    const bytes = count * Uint32Array.BYTES_PER_ELEMENT;
    const additional = Math.max(0, bytes - (resident?.buffer.size ?? 0));
    if (
      !count ||
      this.geometryUploadBytes + bytes > streetWebgpuGeometryUploadBytesPerFrame ||
      this.geometryBytes + additional > this.residency.geometryBytes
    )
      return;
    if (this.canopyRemapScratch.length < count) this.canopyRemapScratch = new Uint32Array(count);
    let index = 0;
    for (const range of ranges) {
      const end = range.first + range.count;
      for (let pose = range.first; pose < end; pose++) this.canopyRemapScratch[index++] = pose;
    }
    let buffer = resident?.buffer;
    if (!buffer || additional) {
      buffer?.destroy();
      buffer = this.device.createBuffer({
        label: "Explore canopy pose indices",
        size: bytes,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      geometry.bytes += additional;
      this.geometryBytes += additional;
    }
    const group =
      resident?.group ??
      this.device.createBindGroup({
        layout: this.canopyRemap!.layout,
        entries: [
          { binding: 0, resource: { buffer: parameters } },
          { binding: 1, resource: { buffer: poseBuffer } },
        ],
      });
    this.device.queue.writeBuffer(buffer, 0, this.canopyRemapScratch, 0, count);
    this.geometryUploadBytes += bytes;
    return (geometry.canopyRemap = {
      buffer,
      group,
      ranges: ranges.map(({ first, count }) => ({ first, count })),
      count,
      frame: this.frame,
    });
  }

  private get usesAsyncInstancePreparation() {
    return rendererReview.asyncInstanceRanges || this.garageInstancePreparation;
  }

  private updateInstancePreparationScope(
    camera: StreetStreamView,
    origin: readonly [number, number, number],
    drawable: boolean,
  ) {
    const inside =
      drawable &&
      rendererReview.garageInstanceRanges &&
      !rendererReview.asyncInstanceRanges &&
      withinGarageSideOfExit(camera, origin);
    if (
      !inside &&
      !rendererReview.asyncInstanceRanges &&
      (this.garageInstancePreparation || this.previousInstanceView)
    ) {
      this.instancePreparation?.stop();
      this.prepareInstancesThisFrame = false;
      this.previousInstanceView = undefined;
      this.instanceMotionSample = undefined;
    }
    this.garageInstancePreparation = inside;
  }

  private packVisiblePoses(
    geometry: GpuGeometry,
    poses: Float32Array<ArrayBuffer>,
    stride: number,
    ranges: StreetWebgpuPropInputs["ranges"],
  ) {
    if (!ranges || ranges.length < 2) return;
    const resident = geometry.visiblePoses;
    if (
      resident?.source === poses &&
      resident.stride === stride &&
      sameStreetInstanceRanges(resident.ranges, ranges)
    ) {
      resident.frame = this.frame;
      this.instanceDrawStats.hits++;
      this.instanceDrawStats.savedDraws += ranges.length - 1;
      return resident;
    }
    // A later span may use another selection. Keep the earlier draw's buffer intact.
    if (resident?.frame === this.frame) return;
    const count = ranges.reduce((total, range) => total + range.count, 0);
    const bytes = count * stride * Float32Array.BYTES_PER_ELEMENT;
    const additional = Math.max(0, bytes - (resident?.buffer.size ?? 0));
    if (!count || this.geometryBytes + additional > this.residency.geometryBytes) return;
    const canUpload = this.geometryUploadBytes + bytes <= streetWebgpuGeometryUploadBytesPerFrame;
    let data: Float32Array<ArrayBuffer>;
    if (this.usesAsyncInstancePreparation) {
      const preparation = this.instancePreparation;
      if (!this.prepareInstancesThisFrame || !preparation) return;
      const packet = preparation.get(geometry, poses, stride, ranges);
      if (!packet) {
        // CPU preparation can overlap a frame that used its upload allowance
        // on scene geometry. Keep drawing the original ranges in that frame.
        preparation.stage(geometry, poses, stride, ranges, this.instanceMotionSample);
        return;
      }
      if (packet.data.byteLength !== bytes) {
        preparation.consume(geometry);
        return;
      }
      if (!canUpload) {
        this.instancePreparationWake?.();
        return;
      }
      data = packet.data;
      preparation.consume(geometry);
    } else {
      if (!canUpload) return;
      data = new Float32Array(count * stride);
      let at = 0;
      for (const range of ranges) {
        const start = range.first * stride;
        const length = range.count * stride;
        data.set(poses.subarray(start, start + length), at);
        at += length;
      }
    }
    let buffer = resident?.buffer;
    if (!buffer || additional) {
      buffer?.destroy();
      buffer = this.device.createBuffer({
        label: "Explore visible instances",
        size: bytes,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      geometry.bytes += additional;
      this.geometryBytes += additional;
    }
    this.device.queue.writeBuffer(buffer, 0, data);
    this.geometryUploadBytes += bytes;
    this.instanceDrawStats.uploads++;
    this.instanceDrawStats.uploadedBytes += bytes;
    this.instanceDrawStats.savedDraws += ranges.length - 1;
    return (geometry.visiblePoses = {
      buffer,
      source: poses,
      stride,
      ranges: ranges.map(({ first, count }) => ({ first, count })),
      count,
      frame: this.frame,
      revision: ++this.visiblePoseRevision,
    });
  }

  private ensurePropGeometry(
    geometry: GpuGeometry,
    poses: Float32Array<ArrayBuffer> | undefined,
    tangents: Int16Array<ArrayBuffer> | undefined,
    placedDecal = false,
    packedTint?: Float32Array<ArrayBuffer>,
  ) {
    const pendingPoses = geometry.poses ? undefined : poses;
    const pendingTangents = geometry.tangents ? undefined : tangents;
    const pendingTint = geometry.packedVegetationTint ? undefined : packedTint;
    const bytes =
      (pendingPoses?.byteLength ?? 0) +
      (pendingTangents?.byteLength ?? 0) +
      (pendingTint?.byteLength ?? 0);
    if (!bytes) return true;
    if (!this.geometryRoom(bytes, placedDecal)) return false;
    const upload = (data: Float32Array<ArrayBuffer> | Int16Array<ArrayBuffer>, storage = false) => {
      const buffer = this.device.createBuffer({
        size: data.byteLength,
        usage:
          GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | (storage ? GPUBufferUsage.STORAGE : 0),
      });
      this.device.queue.writeBuffer(buffer, 0, data);
      return buffer;
    };
    if (pendingPoses) geometry.poses = upload(pendingPoses, Boolean(this.canopyRemap));
    if (pendingTangents) geometry.tangents = upload(pendingTangents);
    if (pendingTint) geometry.packedVegetationTint = upload(pendingTint);
    this.accountGeometryUpload(geometry, bytes, placedDecal);
    return true;
  }

  private maskedPaletteGroup(view: GPUTextureView) {
    let group = this.maskedPaletteGroups.get(view);
    if (!group) {
      group = this.device.createBindGroup({
        layout: this.maskedPaletteLayout,
        entries: [{ binding: streetWebgpuInstancePaletteLayout.maskBinding, resource: view }],
      });
      this.maskedPaletteGroups.set(view, group);
    }
    return group;
  }

  private instancePaletteGroup(
    geometry: GpuGeometry,
    mesh: StreetChunk,
    { source, mask, maskScale, backBlend }: NonNullable<StreetWebgpuPropInputs["instancePalette"]>,
  ) {
    const { tintSelectors, propDirtControls, poses } = mesh.instances!;
    const count = poses.length / streetRigidInstanceLayout.strideFloats;
    const width = source.palette.length / 4;
    if (
      tintSelectors?.length !== count ||
      propDirtControls?.length !== count ||
      !Number.isInteger(width) ||
      width >>
        (streetWebgpuInstancePaletteLayout.variantShiftBase -
          (width & streetWebgpuInstancePaletteLayout.variantShiftMask)) ===
        0
    )
      return;
    if (!this.useTextureInput(mask)) return;
    const maskView = mask ? this.textureForDraw(mask)?.view : this.fallback.view;
    if (!maskView) return;
    const groups = (geometry.paletteGroups ??= new Map());
    const resident = groups.get(source);
    if (resident?.mask === maskView) return resident.group;
    const layout = streetWebgpuInstancePaletteLayout;
    const tableBytes =
      source.palette.byteLength + layout.headerWords * Uint32Array.BYTES_PER_ELEMENT;
    const bytes =
      (resident ? 0 : tableBytes) +
      (geometry.palettePlacements ? 0 : count * Uint32Array.BYTES_PER_ELEMENT);
    if (bytes && !this.geometryRoom(bytes)) return;
    if (!geometry.palettePlacements) {
      const placements = Uint32Array.from(
        tintSelectors,
        (selector, i) => selector | (propDirtControls[i] << 8),
      );
      geometry.palettePlacements = this.device.createBuffer({
        label: "Explore instance palette placements",
        size: placements.byteLength,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(geometry.palettePlacements, 0, placements);
    }
    const table =
      resident?.table ??
      this.device.createBuffer({
        label: "Explore authored instance palette",
        size: tableBytes,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
    if (!resident) {
      const data = new ArrayBuffer(tableBytes),
        flags = new Uint32Array(data),
        values = new Float32Array(data);
      flags[layout.widthWord] = width;
      flags[layout.zeroDirtWord] = Number(Boolean(source.zeroDirtOnly));
      values[layout.maskScaleWord] = maskScale;
      values[layout.backBlendWord] = backBlend;
      new Uint8Array(data).set(source.palette, layout.headerWords * Uint32Array.BYTES_PER_ELEMENT);
      this.device.queue.writeBuffer(table, 0, data);
    }
    const group = this.device.createBindGroup({
      layout: this.propPaletteLayout,
      entries: [
        { binding: layout.paletteBinding, resource: { buffer: table } },
        { binding: layout.placementBinding, resource: { buffer: geometry.palettePlacements } },
        { binding: layout.maskBinding, resource: maskView },
      ],
    });
    groups.set(source, { table, mask: maskView, group });
    geometry.bytes += bytes;
    this.geometryBytes += bytes;
    this.geometryUploadBytes += bytes;
    return group;
  }

  private propGroup(
    material: GpuDiffuse,
    normal: GpuDiffuse | undefined,
    inputs: StreetWebgpuPropInputs,
    filterVegetation = false,
    authoredTree = false,
  ) {
    const view = normal?.view ?? this.fallback.view;
    const groups = (material.propGroups ??= new WeakMap());
    let variants = groups.get(view);
    if (!variants) {
      variants = new Map();
      groups.set(view, variants);
    }
    const mode = normal
      ? inputs.vehiclePaintNormal
        ? streetWebgpuPropNormalMode.vehiclePaint
        : inputs.strength === undefined
          ? streetWebgpuPropNormalMode.generated
          : authoredTree
            ? streetWebgpuPropNormalMode.authoredTree
            : streetWebgpuPropNormalMode.authored
      : streetWebgpuPropNormalMode.none;
    const key = `${Number(Boolean(inputs.fullPalette))}:${mode}:${inputs.strength ?? 1}:${inputs.vegetationFade ?? ""}:${Number(Boolean(inputs.foliageLighting))}:${Number(filterVegetation)}:${inputs.diffuseCutout ?? ""}:${inputs.grassCoverageGain ?? ""}:${inputs.maskedPalette?.maskScale ?? ""}:${inputs.maskedPalette?.backBlend ?? ""}`;
    const resident = variants.get(key);
    if (resident) return resident;
    const data = new ArrayBuffer(streetWebgpuSurfaceMaterialBytes);
    new Uint32Array(data).set([
      Number(material !== this.fallback),
      0,
      Number(Boolean(inputs.fullPalette)),
      mode,
    ]);
    const values = new Float32Array(data);
    values[8] = inputs.strength ?? 1;
    if (inputs.maskedPalette) {
      values[streetWebgpuMaskedPaletteUniform.maskScaleWord] = inputs.maskedPalette.maskScale;
      values[streetWebgpuMaskedPaletteUniform.backBlendWord] = inputs.maskedPalette.backBlend;
    } else if (inputs.grassCoverageGain !== undefined) {
      values[streetWebgpuSurfaceCutout.parametersWord] = inputs.grassCoverageGain;
      values[streetWebgpuSurfaceCutout.modeWord] = streetWebgpuSurfaceCutout.grassCoverage;
    } else if (inputs.diffuseCutout?.[3] !== undefined) {
      values[streetWebgpuSurfaceCutout.parametersWord] =
        inputs.diffuseCutout[3] * treeWindCoverageViewGain;
      values[streetWebgpuSurfaceCutout.modeWord] = streetWebgpuSurfaceCutout.treeCoverage;
    } else if (inputs.diffuseCutout) {
      const [base, exponent, cap] = inputs.diffuseCutout;
      values.set([base, exponent, cap], streetWebgpuSurfaceCutout.parametersWord);
      values[streetWebgpuSurfaceCutout.modeWord] = streetWebgpuSurfaceCutout.authoredThreshold;
    }
    if (inputs.vegetationFade) values.set(inputs.vegetationFade, 12);
    values[15] = Number(Boolean(inputs.foliageLighting));
    const buffer = this.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, data);
    const entries: GPUBindGroupEntry[] = [
      { binding: 0, resource: material.view },
      { binding: 1, resource: filterVegetation ? this.vegetationColorSampler : this.sampler },
      { binding: 2, resource: { buffer } },
    ];
    if (normal)
      entries.push(
        { binding: 3, resource: view },
        {
          binding: 4,
          resource:
            mode === streetWebgpuPropNormalMode.generated ? this.clampSampler : this.sampler,
        },
      );
    const group = this.device.createBindGroup({
      layout: normal ? this.propTextureLayout : this.textureLayout,
      entries,
    });
    variants.set(key, group);
    return group;
  }

  private surfacePipeline(
    variants: SurfacePipeline[] | undefined,
    singleSided: boolean,
    cutout = false,
  ) {
    if (!variants) return;
    const index = Number(singleSided) + 2 * Number(cutout);
    const variant = variants[index];
    return typeof variant === "function" ? (variants[index] = variant()) : variant;
  }

  drawSeabedBatch(meshes: readonly StreetChunk[]) {
    const pass = this.pass;
    if (!pass || this.portalIndex || this.meshDebugDraws) return false;
    const pipeline = this.surfacePipeline(this.pipelines.get("fill"), false);
    if (!pipeline) return false;
    let batch = this.seabedBatch;
    if (
      !batch ||
      batch.meshes.length !== meshes.length ||
      !meshes.every((mesh, index) => mesh === batch!.meshes[index])
    ) {
      // An encoded draw may still reference this batch until the frame is submitted.
      if (
        batch?.frame === this.frame ||
        !this.terrainBatchesMayBuild ||
        meshes.length > orderedMesh.spansPerDraw
      )
        return false;
      const inputs = [];
      for (const mesh of meshes) {
        const vertices = this.geometry.get(mesh)?.vertices;
        if (
          !vertices ||
          !mesh.overview ||
          !mesh.id.startsWith("seabed:") ||
          mesh.instances ||
          mesh.roller
        )
          return false;
        inputs.push({ mesh, vertices });
      }
      const plan = planSeabedGeometryBatch(
        inputs,
        Math.min(
          orderedMesh.geometryBytesPerBatch,
          streetWebgpuGeometryUploadBytesPerFrame - this.geometryUploadBytes,
          this.residency.geometryBytes - this.geometryBytes + (batch?.geometryBytes ?? 0),
        ),
      );
      if (!plan) return false;
      const uploads = () =>
        (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
      this.vertexPacker.flushBaseBatch(uploads);
      const encoder = uploads();
      const vertices = this.device.createBuffer({
        label: "Explore seabed batch vertices",
        size: plan.vertexBytes,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      const indices = this.device.createBuffer({
        label: "Explore seabed batch indices",
        size: plan.indices.byteLength,
        usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      });
      for (const block of plan.blocks)
        encoder.copyBufferToBuffer(
          block.vertices,
          0,
          vertices,
          block.byteOffset,
          block.vertices.size,
        );
      this.device.queue.writeBuffer(indices, 0, plan.indices);
      this.releaseSeabedBatch();
      this.seabedBatch = batch = {
        meshes,
        vertices,
        indices,
        indexCount: plan.indices.length,
        geometryBytes: plan.geometryBytes,
        frame: this.frame,
      };
      this.geometryBytes += plan.geometryBytes;
      this.geometryUploadBytes += plan.geometryBytes;
    }
    this.bindInteriorClip(pass, 0);
    if (pipeline !== this.pipeline) pass.setPipeline((this.pipeline = pipeline));
    pass.setVertexBuffer(0, batch.vertices);
    pass.setIndexBuffer(batch.indices, "uint32");
    this.boundGeometry = undefined;
    this.bindDrawSurface(pass, this.fallback.group, surfacesByKind.fill.reference);
    if (this.inspection?.active) {
      this.inspection.describe(
        { id: `seabed batch · ${meshes[0].id} (${meshes.length} tiles)`, kind: "terrain" },
        "seabed fill",
        [],
      );
    }
    pass.drawIndexed(batch.indexCount);
    this.inspection?.endDraw();
    batch.frame = this.frame;
    if (this.sceneDraws) this.sceneDraws.terrain++;
    for (const mesh of meshes) this.terrainDebugDraws?.encoding.add(mesh);
    this.ready = true;
    return true;
  }

  private releaseSeabedBatch() {
    const batch = this.seabedBatch;
    if (!batch) return;
    batch.vertices.destroy();
    batch.indices.destroy();
    this.geometryBytes -= batch.geometryBytes;
    this.seabedBatch = undefined;
  }

  drawOverviewBatch(meshes: readonly StreetChunk[], masks: readonly number[]) {
    const pass = this.pass;
    const setup = this.overviewBatchPipeline;
    if (!pass || !setup || this.portalIndex || this.meshDebugDraws || meshes.length < 2)
      return false;
    const stride = streetWebgpuVertexLayout.strideBytes;
    const indexBytes = Uint32Array.BYTES_PER_ELEMENT;
    const vertexCountOf = (mesh: StreetChunk) => mesh.vertices.length / 4;
    let batch = this.overviewBatch;
    if (batch?.frame === this.frame) return false;
    const indices = meshes.reduce((sum, mesh) => sum + mesh.indices.length, 0);
    const indexSize = indices * indexBytes;
    let missing = meshes.filter((mesh) => !batch?.blocks.has(mesh));
    const fits =
      batch &&
      batch.origin.every((value, axis) => value === this.worldOrigin[axis]) &&
      batch.vertexCount + missing.reduce((sum, mesh) => sum + vertexCountOf(mesh), 0) <=
        batch.vertices.size / stride &&
      (batch.blocks.size + missing.length) * overviewBatch.coverageStrideBytes <=
        batch.coverage.size &&
      indexSize <= batch.indices.size;
    if (!fits) missing = [...meshes];
    const sources: { mesh: StreetChunk; vertices: GPUBuffer; count: number }[] = [];
    for (const mesh of missing) {
      const vertices = this.mesh(mesh, true)?.vertices;
      const count = vertexCountOf(mesh);
      if (
        !vertices ||
        vertices.size !== count * stride ||
        !(vertices.usage & GPUBufferUsage.COPY_SRC)
      )
        return false;
      sources.push({ mesh, vertices, count });
    }
    const stableSelection =
      fits &&
      batch?.draw?.meshes.length === meshes.length &&
      meshes.every((mesh, i) => mesh === batch!.draw!.meshes[i]);
    const stableCoverage =
      stableSelection && masks.every((mask, i) => mask === batch!.draw!.masks[i]);
    const uploaded =
      sources.reduce(
        (sum, source) => sum + source.count * (stride + overviewBatch.vertexStrideBytes),
        0,
      ) +
      (stableSelection ? 0 : indexSize) +
      (stableCoverage
        ? 0
        : (fits ? batch!.blocks.size + missing.length : meshes.length) *
          overviewBatch.coverageStrideBytes);
    if (this.geometryUploadBytes + uploaded > streetWebgpuGeometryUploadBytesPerFrame) return false;
    if (!fits) {
      const vertices = sources.reduce((sum, source) => sum + source.count, 0);
      const headroom =
        this.residency.geometryBytes - this.geometryBytes + (batch?.geometryBytes ?? 0);
      const capacity = (growth: number) => ({
        vertices: vertices * stride * growth,
        indices: indexSize * growth,
        tileIds: vertices * overviewBatch.vertexStrideBytes * growth,
        coverage: meshes.length * overviewBatch.coverageStrideBytes * growth,
      });
      let sizes = capacity(overviewBatch.capacityGrowth);
      const fitsLimits = () =>
        sizes.coverage <= this.device.limits.maxStorageBufferBindingSize &&
        Object.values(sizes).every((size) => size <= this.device.limits.maxBufferSize) &&
        Object.values(sizes).reduce((a, b) => a + b, 0) <= headroom;
      if (!fitsLimits()) sizes = capacity(1);
      if (!fitsLimits()) return false;
      const create = (name: keyof typeof sizes, usage: GPUBufferUsageFlags) =>
        this.device.createBuffer({
          label: `Explore overview terrain ${name}`,
          size: sizes[name],
          usage: usage | GPUBufferUsage.COPY_DST,
        });
      const coverage = create("coverage", GPUBufferUsage.STORAGE);
      this.releaseOverviewBatch();
      this.overviewBatch = batch = {
        frame: this.frame,
        origin: [...this.worldOrigin],
        blocks: new Map(),
        vertices: create("vertices", GPUBufferUsage.VERTEX),
        tileIds: create("tileIds", GPUBufferUsage.VERTEX),
        indices: create("indices", GPUBufferUsage.INDEX),
        coverage,
        group: this.device.createBindGroup({
          layout: setup.layout,
          entries: [{ binding: overviewBatch.coverageBinding, resource: { buffer: coverage } }],
        }),
        vertexCount: 0,
        geometryBytes: Object.values(sizes).reduce((a, b) => a + b, 0),
      };
      this.geometryBytes += batch.geometryBytes;
    }
    if (!batch) return false;
    if (sources.length) {
      const uploads = () =>
        (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" }));
      this.vertexPacker.flushBaseBatch(uploads);
      const encoder = uploads();
      const firstVertex = batch.vertexCount;
      const tileIds = new Uint32Array(sources.reduce((sum, source) => sum + source.count, 0));
      for (const { mesh, vertices, count } of sources) {
        const base = batch.vertexCount;
        const row = batch.blocks.size;
        encoder.copyBufferToBuffer(vertices, 0, batch.vertices, base * stride, vertices.size);
        tileIds.fill(row, base - firstVertex, base - firstVertex + count);
        batch.blocks.set(mesh, { base, row });
        batch.vertexCount += count;
      }
      this.device.queue.writeBuffer(
        batch.tileIds,
        firstVertex * overviewBatch.vertexStrideBytes,
        tileIds,
      );
    }
    if (!stableSelection) {
      const bases = meshes.map((mesh) => batch!.blocks.get(mesh)!.base);
      this.device.queue.writeBuffer(
        batch.indices,
        0,
        packOverviewTerrainIndices(meshes, bases, indices),
      );
    }
    if (!stableCoverage) {
      const tiles = meshes.map((mesh, i) => ({
        row: batch!.blocks.get(mesh)!.row,
        origin: mesh.origin,
        mask: masks[i],
      }));
      const data = packOverviewTerrainCoverage(tiles, batch.blocks.size, this.worldOrigin);
      this.device.queue.writeBuffer(batch.coverage, 0, data);
    }
    if (!stableSelection || !stableCoverage) batch.draw = { meshes, masks, count: indices };
    this.geometryUploadBytes += uploaded;
    batch.frame = this.frame;
    this.bindInteriorClip(pass, 0);
    if (setup.pipeline !== this.pipeline) pass.setPipeline((this.pipeline = setup.pipeline));
    pass.setVertexBuffer(0, batch.vertices);
    this.bindAuxiliaryVertexBuffer(pass, 1, batch.tileIds);
    pass.setIndexBuffer(batch.indices, "uint32");
    this.boundGeometry = undefined;
    this.bindDrawSurface(pass, this.fallback.group, surfacesByKind.overview.reference);
    pass.setBindGroup(overviewBatch.coverageGroup, batch.group);
    this.roadGroup = undefined;
    this.inspection?.describe(
      { kind: "terrain", id: `overview batch · ${meshes.length} tiles` },
      "overview fill",
      [],
    );
    pass.drawIndexed(batch.draw!.count);
    this.inspection?.endDraw();
    if (this.sceneDraws) this.sceneDraws.terrain++;
    for (const mesh of meshes) this.terrainDebugDraws?.encoding.add(mesh);
    this.ready = true;
    return true;
  }

  private releaseOverviewBatch() {
    const batch = this.overviewBatch;
    if (!batch) return;
    for (const buffer of [batch.vertices, batch.tileIds, batch.indices, batch.coverage])
      buffer.destroy();
    this.geometryBytes -= batch.geometryBytes;
    this.overviewBatch = undefined;
  }

  drawOverview(mesh: StreetChunk, coveredCells: number) {
    const pass = this.pass;
    if (!pass) return false;
    const geometry = this.mesh(mesh, true);
    if (!geometry) return false;
    const land = mesh.id.startsWith("overview:");
    const surface = coveredCells ? "overview" : "fill";
    const base = this.surfacePipeline(this.pipelines.get(surface), land);
    if (!base) return false;
    const group = coveredCells
      ? this.overviewGroup(mesh, geometry, coveredCells)
      : this.fallback.group;
    const pipeline = this.portalIndex ? this.portalPipeline(base) : base;
    this.bindInteriorClip(pass, this.portalIndex);
    if (pipeline !== this.pipeline) {
      pass.setPipeline(pipeline);
      this.pipeline = pipeline;
    }
    if (geometry !== this.boundGeometry) {
      pass.setVertexBuffer(0, geometry.vertices);
      pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
      this.boundGeometry = geometry;
    }
    if (group !== this.diffuse) {
      pass.setBindGroup(1, group);
      this.diffuse = group;
    }
    const reference = surfacesByKind[surface].reference;
    if (reference !== this.stencilReference) {
      pass.setStencilReference(reference);
      this.stencilReference = reference;
    }
    pass.drawIndexed(mesh.indices.length);
    if (this.sceneDraws) this.sceneDraws[mesh.kind === "terrain" ? "terrain" : "meshes"]++;
    if (mesh.kind === "terrain" && mesh.indices.length) this.terrainDebugDraws?.encoding.add(mesh);
    this.ready = true;
    return true;
  }

  private overviewGroup(mesh: StreetChunk, geometry: GpuGeometry, mask: number) {
    const x = mesh.origin[0] - this.worldOrigin[0],
      y = mesh.origin[1] - this.worldOrigin[1];
    let coverage = geometry.overview;
    if (!coverage) {
      const buffer = this.device.createBuffer({
        size: streetWebgpuSurfaceMaterialBytes,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const group = this.device.createBindGroup({
        layout: this.textureLayout,
        entries: [
          { binding: 0, resource: this.fallback.view },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: { buffer } },
        ],
      });
      geometry.overview = coverage = { mask: 0, x, y, buffer, group };
      this.accountGeometryUpload(geometry, streetWebgpuSurfaceMaterialBytes);
    }
    if (coverage.mask !== mask || coverage.x !== x || coverage.y !== y) {
      const data = new ArrayBuffer(streetWebgpuSurfaceMaterialBytes);
      new Uint32Array(data)[1] = mask;
      new Float32Array(data).set([x, y], 4);
      this.device.queue.writeBuffer(coverage.buffer, 0, data);
      Object.assign(coverage, { mask, x, y });
    }
    return coverage.group;
  }

  private decalColorGroup(material: GpuDiffuse, tint: AlternateTint | undefined, subtle: boolean) {
    const groups = subtle
      ? (material.subtleWearGroups ??= new WeakMap())
      : (material.alternateGroups ??= new WeakMap());
    const key = tint ?? untintedWear;
    const resident = groups.get(key);
    if (resident) return resident;
    const data = new ArrayBuffer(streetWebgpuSurfaceMaterialBytes);
    new Uint32Array(data).set([1, Number(Boolean(tint))]);
    const values = new Float32Array(data);
    if (tint) values.set(tint, 4);
    if (subtle)
      values[streetWebgpuSurfaceDecalOpacityReductionWord] = 1 - subtleRoadWearOpacityScale;
    const device = this.device;
    const buffer = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buffer, 0, data);
    const group = device.createBindGroup({
      layout: this.textureLayout,
      entries: [
        { binding: 0, resource: material.view },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer } },
      ],
    });
    groups.set(key, group);
    return group;
  }

  drawLayeredRoad(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuRoadInputs,
  ) {
    const {
      material,
      colors,
      heights,
      mask,
      atlas,
      heightMode,
      references,
      packedHeight,
      localColor,
      details,
      normals,
      tint,
      tintMode,
      tintClamp,
      control,
    } = inputs;
    if (!this.pass || !this.roadPipelines.has(surface) || colors.length !== 4) return false;
    const handles = [
      mask,
      ...colors,
      ...Array.from({ length: 4 }, (_, i) => heights?.[i] ?? colors[3]),
      ...Array.from({ length: 4 }, (_, i) => normals?.[i]),
      control ?? tint,
    ];
    const bound = this.layeredViews(handles, details, false, false, {
      firstMip: this.textureFirstMip(mesh),
      slots: fourLayerColorSlots,
    });
    if (!bound) return false;
    // Missing mask with a projected atlas keeps the vertex-only coverage term.
    const vertexMode = mask ? 0 : atlas && !material.vertexOnly ? 2 : 1;
    const { detailLayers } = bound;
    const diffuseMipBias =
      this.quality.smootherAsphaltTextures && heightMode === 2 && tintMode === 3 && !control
        ? smootherAsphaltDiffuseMipBias
        : 0;
    const mode = `${heightMode}:${vertexMode}:${Number(localColor)}:${tintMode ?? 0}:${Number(Boolean(tintClamp))}:${Number(Boolean(control))}:${detailLayers.join(",")}:${diffuseMipBias}`;
    const group = this.layeredGroup(
      material,
      mode,
      bound,
      Boolean(control || tintClamp),
      false,
      () => {
        const parallax = control ? material.parallax : undefined;
        return [
          ...material.primary,
          ...material.secondary,
          ...(material.primaryLayers ?? [1, 0, 0, 0]),
          ...material.powers,
          ...(material.height?.gain ?? [0, 0, 0, 0]),
          ...(material.height?.cutoff ?? [0, 0, 0, 0]),
          ...references,
          ...packedHeight,
          material.maskUV ?? 0,
          vertexMode,
          heightMode,
          Number(localColor),
          Number(Boolean(details)),
          Number(Boolean(normals)),
          control ? 0 : (tintMode ?? 0),
          Number(Boolean(parallax)),
          ...detailLayers,
          ...(material.detail?.u ?? [0, 0, 0, 0]),
          ...(material.detail?.v ?? [0, 0, 0, 0]),
          ...(material.detail?.strength ?? [0, 0, 0, 0]),
          ...(material.detail?.normalStrength ?? [0, 0, 0, 0]),
          ...(material.normals?.strength ?? [0, 0, 0, 0]),
          ...(material.tint?.scale ?? [1, 1, 1, 1]),
          ...(material.tint?.amount ?? [0, 0, 0, 0]),
          ...(material.tint?.vertexScale ?? [1, 1, 1, 1]),
          ...(material.tint?.vertexAmount ?? [0, 0, 0, 0]),
          ...(parallax
            ? [
                parallax.origin[0] - this.worldOrigin[0],
                parallax.origin[1] - this.worldOrigin[1],
                0,
                0,
              ]
            : [0, 0, 0, 0]),
          ...(parallax?.strength ?? [0, 0, 0, 0]),
          ...(parallax?.center ?? [0, 0, 0, 0]),
          ...(parallax?.refine ?? [0, 0, 0, 0]),
          diffuseMipBias,
        ];
      },
      this.roadSurfaceSampler,
      atlas && !localColor && !details && !normals && !tint && !control
        ? "projected-road"
        : "layered-road",
    );
    return this.draw(
      mesh,
      first,
      count,
      atlas ?? null,
      singleSided,
      false,
      surface,
      Boolean(atlas),
      group,
    );
  }

  drawTerrainSectorPage(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    color: StreetTextureHandle,
    bounds: Bounds,
    normal: StreetTextureHandle,
    relief?: {
      image: StreetSectorReliefImage;
      packed: StreetTextureHandle;
      atlas: StreetTextureHandle[];
    },
  ) {
    if (!this.pass || !this.terrainPipelines.has(surface)) return false;
    const handles: (StreetTextureHandle | undefined)[] = [
      undefined,
      color,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      normal,
      undefined,
      undefined,
      undefined,
      undefined,
    ];
    const colorMip = { firstMip: this.textureFirstMip(mesh), slots: sectorColorSlots };
    let bound: ReturnType<StreetWebgpuPreview["layeredViews"]>;
    let hasRelief = false;
    if (relief?.atlas.length) {
      if (!this.hasTextureInput(relief.packed))
        this.installTexture(relief.packed, relief.image, undefined, true);
      handles[streetWebgpuTerrainReliefTextureSlot] = relief.packed;
      bound = this.layeredViews(handles, relief.atlas, false, true, colorMip);
      hasRelief = Boolean(bound);
      if (!hasRelief) handles[streetWebgpuTerrainReliefTextureSlot] = undefined;
    }
    bound ??= this.layeredViews(handles, undefined, false, false, colorMip);
    if (!bound) return false;
    const group = this.layeredGroup(
      bounds,
      hasRelief ? "sector-page-relief" : "sector-page",
      bound,
      true,
      true,
      () => {
        const layout = streetWebgpuTerrainSectorPageUniform;
        const values = Array<number>(layout.floats).fill(0);
        const offset = layout.projection;
        const left = bounds[0] + mesh.origin[0];
        const bottom = bounds[1] + mesh.origin[1];
        values[offset] = left - this.worldOrigin[0];
        values[offset + 1] = bottom - this.worldOrigin[1];
        values[offset + 2] = 1 / (bounds[3] - bounds[0]);
        values[offset + 3] = 1 / (bounds[4] - bounds[1]);
        values[layout.active] = hasRelief
          ? streetWebgpuTerrainSectorPageMode.relief
          : streetWebgpuTerrainSectorPageMode.baked;
        if (hasRelief && relief) {
          const [x, y] = relief.image.origin;
          values[layout.reliefProjection] = (left - x) / terrainSectorMeters;
          values[layout.reliefProjection + 1] = 1 - (bottom - y) / terrainSectorMeters;
          values[layout.reliefProjection + 2] = (bounds[3] - bounds[0]) / terrainSectorMeters;
          values[layout.reliefProjection + 3] = -(bounds[4] - bounds[1]) / terrainSectorMeters;
        }
        return values;
      },
      this.roadSurfaceSampler,
      "layered-terrain",
    );
    return this.draw(
      mesh,
      first,
      count,
      null,
      singleSided,
      false,
      surface,
      false,
      group,
      undefined,
      true,
    );
  }

  drawLayeredTerrain(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuTerrainInputs,
  ) {
    const {
      material,
      colors,
      heights,
      mask,
      maskClamp,
      atlas,
      sectorBlend,
      parallaxControl,
      details,
      tint,
      vertexTint,
    } = inputs;
    if (!this.pass || !this.terrainPipelines.has(surface) || colors.length !== 4) return false;
    // Request the control even if another texture will defer this draw.
    this.useTextureInput(parallaxControl);
    if (sectorBlend && (!heights || !this.useTextureInput(sectorBlend.texture))) return false;
    const parallax = parallaxControl ? material.parallax : undefined;
    // Draw the authored color layers while optional normal maps are streaming.
    const normals = inputs.normals?.map((normal) =>
      normal && this.textures.has(normal) ? normal : undefined,
    );
    const bound = this.layeredViews(
      [
        mask,
        colors[0],
        colors[1],
        colors[2],
        colors[3],
        heights?.[0],
        heights?.[1],
        heights?.[2],
        heights?.[3],
        normals?.[0],
        normals?.[1],
        normals?.[2],
        normals?.[3],
        tint,
      ],
      details,
      false,
      false,
      { firstMip: this.textureFirstMip(mesh), slots: fourLayerColorSlots },
      parallaxControl,
    );
    if (!bound) return false;
    for (const normal of inputs.normals ?? [])
      if (normal && !this.textures.has(normal) && this.useTextureInput(normal))
        this.textureForDraw(normal);
    const mode = `${Number(Boolean(heights))}:${Number(Boolean(atlas))}:${Number(Boolean(sectorBlend))}:${Number(Boolean(tint))}:${Number(vertexTint)}:${Number(Boolean(parallax))}:${bound.detailLayers.join(":")}`;
    const sectorProjection = [0, 0, 0, 0];
    if (sectorBlend) {
      const [left, bottom, , right, top] = sectorBlend.bounds;
      sectorProjection[0] = left + mesh.origin[0] - this.worldOrigin[0];
      sectorProjection[1] = bottom + mesh.origin[1] - this.worldOrigin[1];
      sectorProjection[2] = 1 / (right - left);
      sectorProjection[3] = 1 / (top - bottom);
    }
    const build = () => {
      const vertex = vertexTint ? material.vertexTint : undefined,
        sector = tint ? material.tint : undefined;
      const parallaxOrigin = parallax?.origin;
      return [
        ...material.primary,
        ...sectorProjection,
        ...(material.vertexWeightUV ?? material.layerUV ?? [0, 0, 0, 0]),
        ...material.powers,
        ...material.heightGain,
        ...material.heightBias,
        ...(material.sectorReroute ?? [0, 0, 0, 0]),
        ...(parallax ? (material.secondaryTransform ?? [1, 1, 0, 0]) : [0, 0, 0, 0]),
        material.maskUV ?? 0,
        Number(Boolean(material.vertexWeightUV)),
        Number(Boolean(heights)),
        sectorBlend ? streetWebgpuTerrainSectorPageMode.blend : 0,
        Number(Boolean(details)),
        Number(Boolean(normals?.some(Boolean))),
        0,
        0,
        ...bound.detailLayers,
        ...(material.detail?.u ?? [0, 0, 0, 0]),
        ...(material.detail?.v ?? [0, 0, 0, 0]),
        ...(material.detail?.strength ?? [0, 0, 0, 0]),
        0,
        0,
        0,
        0,
        ...(material.normals?.strength ?? [0, 0, 0, 0]),
        ...(sector?.scale ?? [1, 1, 1, 1]),
        ...(sector?.amount ?? [0, 0, 0, 0]),
        ...(vertex?.scale ?? [1, 1, 1, 1]),
        ...(vertex?.amount ?? [0, 0, 0, 0]),
        parallaxOrigin ? parallaxOrigin[0] - this.worldOrigin[0] : 0,
        parallaxOrigin ? parallaxOrigin[1] - this.worldOrigin[1] : 0,
        0,
        0,
        0,
        0,
        0,
        0,
        ...(parallax?.center ?? [0, 0, 0, 0]),
        ...(parallax?.depthScale ?? [0, 0, 0, 0]),
        Number(Boolean(material.vertexBlend)),
        Number(Boolean(material.nativeLocalBlend)),
        Number(Boolean(atlas)),
        Number(Boolean(material.sectorHeightBlend)),
        Number(Boolean(sector)),
        sector?.uv ?? 1,
        Number(Boolean(sector?.inset)),
        Number(Boolean(sector?.maskAlpha)),
        Number(Boolean(vertex)),
        Number(Boolean(vertex?.beforeSector)),
        Number(Boolean(vertex?.maskAlpha)),
        Number(Boolean(parallax)),
        ...(sector?.mode ?? [0, 0, 0, 0]),
        ...(vertex?.mode ?? [0, 0, 0, 0]),
        ...(vertex?.invertAlpha ?? [0, 0, 0, 0]),
        ...Array.from({ length: 4 }, (_, i) => Number(Boolean(normals?.[i]))),
      ];
    };
    const group = this.layeredGroup(
      material,
      mode,
      bound,
      !material.tint?.repeat,
      maskClamp,
      build,
      this.roadSurfaceSampler,
      // Terrain PXM uses a separate height march that the table shader does
      // not implement. Road parallax has its own branch in the shared shader.
      parallax ? undefined : "layered-terrain",
    );
    return this.draw(
      mesh,
      first,
      count,
      sectorBlend?.texture ?? atlas ?? null,
      singleSided,
      false,
      surface,
      Boolean(atlas),
      group,
      undefined,
      true,
    );
  }

  drawStaticLayers(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    inputs: StreetWebgpuStaticInputs,
  ) {
    if (!this.pass || !this.staticPipelines.has(surface)) return false;
    const { material, layers, details, normals, noise, parallax } = inputs;
    let dirt = inputs.dirt;
    const handles = [
      ...layers,
      details[0]?.texture,
      details[1]?.texture,
      dirt,
      undefined,
      normals?.[0],
      normals?.[1],
      undefined,
      undefined,
      noise,
    ];
    const colorMip = { firstMip: this.textureFirstMip(mesh), slots: pairedColorSlots };
    let bound = this.layeredViews(handles, undefined, true, false, colorMip);
    if (
      !bound &&
      dirt &&
      !material.authoredProp &&
      (material.pavementDirtGain !== undefined || material.dirtOverlayUv1)
    ) {
      // A pending optional pavement layer must not interrupt the base draw.
      dirt = undefined;
      handles[streetWebgpuStaticDirtTextureSlot] = undefined;
      bound = this.layeredViews(handles, undefined, true, false, colorMip);
    }
    if (!bound) return false;
    const surfaceSampler =
      this.authoredPavementDetail && material.pavementDirtGain !== undefined
        ? this.roadSurfaceSampler
        : this.sampler;
    const mode = [
      Number(this.authoredPavementDetail),
      Number(Boolean(details[0])),
      Number(Boolean(details[1])),
      Number(Boolean(normals)),
      Number(Boolean(dirt)),
      Number(parallax),
    ].join(":");
    const group = this.layeredGroup(
      material,
      mode,
      bound,
      false,
      false,
      () => {
        const shared = new Array<number>(streetWebgpuTerrainMaterialFloats).fill(0);
        if (this.authoredPavementDetail && normals && material.detailNormalStrength) {
          const [primary, secondary] = material.detailNormalStrength;
          shared[streetWebgpuDetailNormalStrengthWord] = details[0] ? primary : 0;
          shared[streetWebgpuDetailNormalStrengthWord + 1] = details[1] ? secondary : 0;
        }
        const dirtMode = !dirt
          ? streetStaticDirtMode.disabled
          : material.pavementDirtGain !== undefined
            ? streetStaticDirtMode.pavement
            : material.dirtDirect
              ? streetStaticDirtMode.direct
              : material.dirtOverlayUv1
                ? streetStaticDirtMode.overlayUv1
                : streetStaticDirtMode.overlay;
        return [
          ...shared,
          1 / Math.max(streetStaticLayerPowerFloor, material.weightPower ** 2),
          material.layerControl,
          dirtMode,
          material.pavementDirtGain ?? 0,
          Number(Boolean(material.controlUV0)),
          Number(Boolean(normals)),
          Number(Boolean(normals && material.groundedNormalFrame)),
          material.authoredProp
            ? streetStaticLayerMode.authoredProp
            : material.pavementDirtGain !== undefined
              ? streetStaticLayerMode.pavement
              : streetStaticLayerMode.standard,
          ...((parallax && material.parallax) || [0, 0, 0, 0]),
          ...(material.controlChannels ?? [0, 0, 1, 0]),
          ...(material.paletteStrength ?? [1, 1]),
          ...(material.secondaryScale ?? [1, 1]),
          ...(details[0]?.settings ?? [0, 0, 0, 0]),
          ...(details[1]?.settings ?? [0, 0, 0, 0]),
        ];
      },
      surfaceSampler,
    );
    return this.draw(
      mesh,
      first,
      count,
      null,
      singleSided,
      false,
      surface,
      false,
      group,
      undefined,
      false,
      "static",
    );
  }

  drawRoom(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    primary: StreetTextureHandle | null,
    material: StreetRoomMaterial,
    cube: StreetTextureHandle,
    projection: StreetTextureHandle | undefined,
    glass: StreetTextureHandle[] | undefined,
  ) {
    if (!this.pass || !this.roomPipelines.has(surface)) return false;
    const handles = [cube, projection, ...(glass ?? new Array<undefined>(5))];
    let ready = this.useTextureInput(primary);
    for (const handle of handles) if (!this.useTextureInput(handle)) ready = false;
    if (!ready) return false;
    const views: GPUTextureView[] = [];
    for (const handle of handles) {
      const texture = handle ? this.textureForDraw(handle) : this.fallback;
      if (!texture) return false;
      if (handle) texture.surfaceFrame = this.frame;
      views.push(texture.view);
    }
    let bound = this.roomMaterials.get(material);
    if (
      !bound ||
      bound.projection !== Boolean(projection) ||
      bound.glass !== Boolean(glass) ||
      !views.every((view, i) => view === bound!.views[i])
    ) {
      const uniform = new Float32Array(streetWebgpuRoomParameterFloats);
      uniform.set(material.parameters);
      if (glass && material.glass) {
        uniform.set(material.glass.density, 4);
        uniform.set(material.glass.absorption, 8);
      }
      uniform[12] = Number(Boolean(projection));
      const buffer = this.device.createBuffer({
        size: uniform.byteLength,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.device.queue.writeBuffer(buffer, 0, uniform);
      const group = this.device.createBindGroup({
        layout: this.roomLayout,
        entries: [
          { binding: 0, resource: { buffer } },
          ...views.map((resource, i) => ({ binding: i + 1, resource })),
          { binding: 8, resource: this.clampSampler },
        ],
      });
      bound = { views, projection: Boolean(projection), glass: Boolean(glass), group };
      this.roomMaterials.set(material, bound);
    }
    return this.draw(
      mesh,
      first,
      count,
      primary,
      singleSided,
      false,
      surface,
      false,
      bound.group,
      undefined,
      false,
      "room",
    );
  }

  drawLayeredDecal(
    mesh: StreetChunk,
    first: number,
    count: number,
    singleSided: boolean,
    surface: StreetWebgpuSurface,
    primary: StreetTextureHandle,
    layers: [StreetTextureHandle, StreetTextureHandle?],
    key: object,
    retroBlend: number,
    retroPrimaryUV0: boolean,
    tintMasks?: [StreetTextureHandle, StreetTextureHandle],
    ranges?: StreetWebgpuPropInputs["ranges"],
  ) {
    const compact = Boolean(
      mesh.instances ||
      (surface !== "groundDecal" &&
        (mesh.kind === "prop" || mesh.kind === "structure") &&
        !mesh.interior &&
        !this.geometry.get(mesh)?.road),
    );
    const pipelines = mesh.instances
      ? this.placedLayeredDecals.get(mesh.instances.affine ? "affine" : "rigid")
      : compact
        ? this.compactDecalPipelines
        : this.layeredDecalPipelines;
    if (!this.pass || !pipelines?.has(surface) || ranges?.length === 0) return false;
    const bound = this.layeredViews(
      [layers[0], layers[1], tintMasks?.[0], tintMasks?.[1], ...new Array<undefined>(10)],
      undefined,
      false,
      false,
      { firstMip: this.textureFirstMip(mesh), slots: layers[1] ? [0] : pairedColorSlots },
    );
    if (!bound) return false;
    const group = this.layeredGroup(key, "decal", bound, false, false, () => [
      ...new Array<number>(streetWebgpuStaticMaterialFloats).fill(0),
      retroBlend,
      Number(retroPrimaryUV0),
      Number(Boolean(layers[1])),
      Number(Boolean(tintMasks)),
    ]);
    return this.draw(
      mesh,
      first,
      count,
      primary,
      singleSided,
      false,
      surface,
      false,
      group,
      undefined,
      false,
      compact ? "compactDecal" : "decal",
      mesh.instances ? { ranges } : undefined,
    );
  }

  private layeredViews(
    handles: readonly (StreetTextureHandle | undefined)[],
    details: readonly StreetTextureHandle[] | undefined,
    recoverVisible = false,
    preserveAtlasOrder = false,
    colorMip?: ColorMip,
    parallaxControl?: StreetTextureHandle,
  ) {
    let ready = true;
    for (const handle of handles) {
      if (!handle) continue;
      if (!this.useTextureInput(handle)) {
        ready = false;
        if (recoverVisible) this.missingVisibleColorInputs.add(handle);
      } else if (recoverVisible) {
        // Keep a recovered layer in use while the remaining inputs arrive.
        const source = this.textureSources.get(handle);
        if (source) source.frame = this.frame;
      }
    }
    if (!ready) return;
    const detailIndex = Math.min(streetWebgpuRoadDetailArrayBinding - 1, handles.length);
    const views = new Array<GPUTextureView>(handles.length + 1);
    const inspectionLayers = this.inspection?.active ? ([] as GPUTexture[]) : undefined;
    for (let i = 0; i < handles.length; i++) {
      const handle = handles[i];
      const texture = handle ? this.textureForDraw(handle) : this.fallback;
      if (!texture) return;
      if (handle) {
        texture.surfaceFrame = this.frame;
        inspectionLayers?.push(texture.texture);
      }
      const view =
        colorMip?.firstMip && colorMip.slots.includes(i)
          ? this.colorMipMaterial(texture, colorMip.firstMip).view
          : texture.view;
      views[i < detailIndex ? i : i + 1] = view;
      this.layeredViewTextures.set(view, texture.texture);
      if (this.terrainTablePipeline && !this.terrainTableSources.has(view)) {
        const mip =
          view === texture.view
            ? 0
            : Math.min(colorMip!.firstMip, texture.texture.mipLevelCount - 1);
        this.terrainTableSources.set(view, { texture: texture.texture, mip });
      }
    }
    const control = parallaxControl && this.textureForDraw(parallaxControl);
    let controlView: GPUTextureView | undefined;
    if (parallaxControl) {
      if (!control) return;
      controlView = this.parallaxControlViews.get(control.texture);
      if (!controlView) {
        controlView = control.texture.createView({ dimension: "2d-array" });
        this.parallaxControlViews.set(control.texture, controlView);
      }
      inspectionLayers?.push(control.texture);
    }
    const detailArray = details ? this.roadDetailArray(details, preserveAtlasOrder) : undefined;
    if (details && !detailArray) return;
    views[detailIndex] = controlView ?? detailArray?.entry.view ?? this.emptyDetailArray;
    if (detailArray) inspectionLayers?.push(detailArray.entry.texture);
    return {
      views,
      inspectionLayers,
      firstMip: colorMip?.firstMip ?? 0,
      detailLayers: detailArray?.layers ?? [0, 0, 0, 0],
    };
  }

  private layeredGroup(
    material: object,
    mode: string,
    {
      views,
      firstMip,
      inspectionLayers,
    }: {
      views: GPUTextureView[];
      firstMip: number;
      inspectionLayers?: GPUTexture[];
    },
    clampTint: boolean,
    clampMask: boolean,
    build: () => number[],
    surfaceSampler = this.roadSurfaceSampler,
    terrainBatch?: "projected-road" | "layered-terrain" | "layered-road",
  ) {
    let variants = this.layeredMaterials.get(material);
    if (!variants) this.layeredMaterials.set(material, (variants = []));
    // Draws sharing a material can land in different distance bands in the same frame.
    const resident = variants[firstMip];
    const tintSampler = clampTint ? this.clampSampler : this.sampler;
    const maskSampler = clampMask ? this.clampSampler : this.sampler;
    if (
      resident &&
      resident.mode === mode &&
      resident.tintSampler === tintSampler &&
      resident.maskSampler === maskSampler &&
      resident.surfaceSampler === surfaceSampler &&
      views.length === resident.views.length &&
      views.every((view, i) => view === resident.views[i])
    ) {
      if (inspectionLayers) this.inspectionLayers.set(resident.group, inspectionLayers);
      return resident.group;
    }
    const values = new Float32Array(streetWebgpuLayeredMaterialFloats);
    values.set(build());
    const buffer = this.device.createBuffer({
      size: values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, values);
    const group = this.device.createBindGroup({
      layout: this.roadLayout,
      entries: [
        { binding: 0, resource: { buffer } },
        ...views.map((resource, i) => ({ binding: i + 1, resource })),
        {
          binding: streetWebgpuRoadTintSamplerBinding,
          resource: tintSampler,
        },
        {
          binding: streetWebgpuTerrainMaskSamplerBinding,
          resource: maskSampler,
        },
        { binding: streetWebgpuRoadSurfaceSamplerBinding, resource: surfaceSampler },
      ],
    });
    variants[firstMip] = { views, mode, tintSampler, maskSampler, surfaceSampler, group };
    if (
      (terrainBatch === "layered-terrain" &&
        (rendererReview.layeredTerrainBatch || this.terrainTablePipeline)) ||
      (terrainBatch === "layered-road" && this.terrainTablePipeline)
    ) {
      this.layeredTerrainBindings.set(group, {
        views,
        words: new Uint32Array(values.buffer),
        maskSampler,
        tintSampler,
        surfaceSampler,
        sectorPage:
          terrainBatch === "layered-terrain" &&
          values[streetWebgpuTerrainSectorPageUniform.active] !== 0,
        roadMaterial: terrainBatch === "layered-road",
      });
    }
    if (terrainBatch === "projected-road")
      this.terrainRoadRows.set(group, {
        values,
        views: views.slice(0, streetWebgpuRoadDetailArrayBinding - 1),
      });
    if (inspectionLayers) this.inspectionLayers.set(group, inspectionLayers);
    return group;
  }

  private residentTextureLimit(
    priority = false,
    foreground = false,
    shadow = false,
    visibleCanopy = false,
    coarseProp = false,
  ) {
    const canopyHeadroom =
      !visibleCanopy && this.visibleCanopyAtlasRank.size
        ? Math.max(
            0,
            streetWebgpuCanopyResidency.visibleAtlasHeadroomBytes - this.canopyAtlasTextureBytes,
          )
        : 0;
    const coarseHeadroom =
      !coarseProp && this.coarsePropKeys.size
        ? Math.max(0, streetWebgpuCoarseProps.headroomBytes - this.coarsePropBytes)
        : 0;
    const packedHeadroom = Math.max(0, this.packedCanopyWantedBytes - this.packedCanopyBytes);
    if (foreground)
      return this.residency.textureBytes - canopyHeadroom - coarseHeadroom - packedHeadroom;
    const headroom =
      priority || shadow || !this.earlySurfaceSourceKeys.size
        ? streetWebgpuForegroundTextureHeadroomBytes
        : streetWebgpuTextureReturnHeadroomBytes;
    const shadowHeadroom =
      !shadow && (this.nearShadow || this.distantShadow)
        ? Math.max(0, streetWebgpuShadowMasks.textureHeadroomBytes - this.shadowMaskTextureBytes)
        : 0;
    return (
      this.residency.textureBytes -
      headroom -
      shadowHeadroom -
      canopyHeadroom -
      coarseHeadroom -
      packedHeadroom
    );
  }

  private roadDetailArray(handles: readonly StreetTextureHandle[], preserveOrder = false) {
    if (preserveOrder ? !handles.length : handles.length !== 4) return;
    const unique = [...new Set(handles)].map((handle) => {
      let id = this.detailIds.get(handle);
      if (id === undefined) {
        id = ++this.nextDetailId;
        this.detailIds.set(handle, id);
      }
      return { handle, id };
    });
    if (!preserveOrder) unique.sort((a, b) => a.id - b.id);
    const sourceIds = unique.map(({ id }) => id);
    const key = sourceIds.join(",");
    const layers = handles.map((handle) => unique.findIndex((entry) => entry.handle === handle));
    const cached = this.detailArrays.get(key);
    if (cached) {
      if (cached.frame !== this.frame) {
        cached.frame = this.frame;
        this.detailArrays.delete(key);
        this.detailArrays.set(key, cached);
      }
      return { entry: cached, layers };
    }
    const sources = unique.map(({ handle }) => this.textureSources.get(handle));
    for (const [i, source] of sources.entries())
      if (!source) this.missingTextureInputs.add(unique[i].handle);
    const first = sources[0];
    if (!first) return;
    const { width, height } = first.levels[0],
      { format, mipLevelCount } = first;
    if (
      !sources.every(
        (source) =>
          source &&
          source.format === format &&
          source.mipLevelCount === mipLevelCount &&
          source.levels[0].width === width &&
          source.levels[0].height === height,
      )
    )
      return;
    const bytes = sources.reduce((sum, source) => sum + source!.bytes, 0);
    if (bytes > this.residency.textureBytes) return;
    const needed = this.textureBytes + bytes - this.residentTextureLimit();
    if (needed > 0) {
      this.reclaimTextureBytes = Math.max(this.reclaimTextureBytes, needed);
      return;
    }
    if (
      this.textureUploadBytes &&
      this.textureUploadBytes + bytes > streetWebgpuTextureUploadBytesPerFrame
    ) {
      this.deferredUpload = true;
      return;
    }
    const generate = sources.some((source) => source!.levels.length < mipLevelCount);
    const texture = this.device.createTexture({
      size: [width, height, sources.length],
      format,
      mipLevelCount,
      usage:
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.TEXTURE_BINDING |
        (generate ? GPUTextureUsage.RENDER_ATTACHMENT : 0),
    });
    for (const [layer, source] of sources.entries())
      this.writeTextureLevels(texture, source!, layer);
    const entry = {
      texture,
      view: texture.createView({ dimension: "2d-array" }),
      bytes,
      frame: this.frame,
      sourceIds,
    };
    this.detailArrays.set(key, entry);
    this.terrainTableDetailSources.set(entry.view, texture);
    this.textureBytes += bytes;
    this.textureUploadBytes += bytes;
    return { entry, layers };
  }

  private ensureDecalGeometry(geometry: GpuGeometry, mesh: StreetChunk, placedDecal = false) {
    if (geometry.decal) return true;
    const { strideBytes, uvOffsetBytes, blendOffsetBytes } = streetWebgpuDecalVertexLayout;
    const count = mesh.vertices.length / 4,
      bytes = count * strideBytes;
    if (!this.geometryRoom(bytes, placedDecal)) return false;
    const data = new ArrayBuffer(bytes),
      floats = new Float32Array(data),
      packed = new Uint8Array(data),
      uv = mesh.road?.uv;
    for (let i = 0; i < count; i++) {
      const offset = i * strideBytes,
        index = (offset + uvOffsetBytes) / Float32Array.BYTES_PER_ELEMENT;
      floats[index] = uv?.[i * 2] ?? 0;
      floats[index + 1] = uv?.[i * 2 + 1] ?? 0;
      packed[offset + blendOffsetBytes] = mesh.decalBlend?.[i] ?? 0;
    }
    const buffer = this.device.createBuffer({
      size: bytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    this.device.queue.writeBuffer(buffer, 0, data);
    geometry.decal = buffer;
    this.accountGeometryUpload(geometry, bytes, placedDecal);
    return true;
  }

  private ensureRoadGeometry(geometry: GpuGeometry, mesh: StreetChunk) {
    if (geometry.road) return true;
    const {
      strideBytes,
      thirdUvOffsetBytes,
      weightsOffsetBytes,
      tangentOffsetBytes,
      secondaryTangentOffsetBytes,
      decalBlendOffsetBytes,
    } = streetWebgpuRoadVertexLayout;
    const count = mesh.vertices.length / 4,
      bytes = count * strideBytes;
    if (!this.geometryRoom(bytes)) return false;
    const packedBuffer = this.vertexPacker.encodeRoad(
      () => (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" })),
      mesh,
      count,
    );
    if (packedBuffer) {
      geometry.road = packedBuffer;
      this.accountGeometryUpload(geometry, bytes);
      return true;
    }
    const data = new ArrayBuffer(bytes),
      floats = new Float32Array(data),
      packed = new Uint8Array(data),
      tangents = new Int16Array(data);
    const { uv, weights } = mesh.road ?? {},
      third = mesh.terrainTintUV,
      primary = mesh.terrainTangents,
      secondary = mesh.terrainSecondaryTangents;
    for (let i = 0; i < count; i++) {
      const offset = i * strideBytes,
        f = offset / 4,
        t = i * 2,
        w = i * 4;
      floats[f] = uv?.[t] ?? 0;
      floats[f + 1] = uv?.[t + 1] ?? 0;
      floats[f + thirdUvOffsetBytes / 4] = third?.[t] ?? 0;
      floats[f + thirdUvOffsetBytes / 4 + 1] = third?.[t + 1] ?? 0;
      if (weights) packed.set(weights.subarray(w, w + 4), offset + weightsOffsetBytes);
      else packed[offset + weightsOffsetBytes + 3] = 255;
      if (primary) tangents.set(primary.subarray(w, w + 4), (offset + tangentOffsetBytes) / 2);
      if (secondary)
        tangents.set(secondary.subarray(w, w + 4), (offset + secondaryTangentOffsetBytes) / 2);
      packed[offset + decalBlendOffsetBytes] = mesh.decalBlend?.[i] ?? 0;
    }
    const buffer = this.device.createBuffer({
      size: bytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.device.queue.writeBuffer(buffer, 0, data);
    geometry.road = buffer;
    this.accountGeometryUpload(geometry, bytes);
    return true;
  }

  deferFrame(wake: () => void) {
    if (this.disposed || this.framesInFlight < streetWebgpuMaxFramesInFlight) return false;
    this.wakeFrame = wake;
    return true;
  }

  present() {
    if (!this.pass || !this.encoder) return;
    if (this.pendingOrderedMeshes?.length) this.flushOrderedMeshBatch();
    // Only recovery victims with accepted stock replies try the remaining
    // allowance, after the regular scene selections.
    for (const handle of this.textureRecoveryLeases.staged()) {
      if (this.textureRecoverySource(handle)) this.textureForDraw(handle);
    }
    // Give the regular scene its existing first chance at the frame allowance.
    this.textureAdmission?.upload((bytes) => {
      if (
        this.textureUploadBytes &&
        this.textureUploadBytes + bytes > streetWebgpuTextureUploadBytesPerFrame
      ) {
        this.deferredUpload = true;
        return false;
      }
      this.textureUploadBytes += bytes;
      return true;
    });
    this.vertexPacker.flushBaseBatch(
      () => (this.mipEncoder ??= this.device.createCommandEncoder({ label: "Explore uploads" })),
    );
    this.pass.end();
    const antialiasing = this.antialiasingFrame;
    if (antialiasing) {
      this.antialiasingPass!.paint(this.encoder, antialiasing.destination, antialiasing.mode);
      this.antialiasingFrame = undefined;
    }
    this.inspection?.resolveProbe(this.encoder);
    if (streetGpuTrace && this.device.features.has("timestamp-query"))
      this.pipelineTimer ??= new StreetWebgpuPipelineTimer(this.device);
    const gpuSample = streetGpuTrace
      ? this.pipelineTimer?.sample(this.encoder, this.frame, streetGpuTrace)
      : undefined;
    const endSubmit = streetRendererTrace?.("Submit frame", String(this.frame));
    const scene = this.encoder.finish();
    if (this.atlasIndices.size)
      this.device.queue.writeBuffer(
        this.atlasOrigins!,
        0,
        this.atlasData,
        0,
        this.atlasIndices.size * streetWebgpuAtlasOriginFloats,
      );
    const work = this.mipEncoder ? [this.mipEncoder.finish(), scene] : [scene];
    if (gpuSample) work.unshift(gpuSample.start);
    this.device.queue.submit(work);
    this.workerFrameListener?.(performance.timeOrigin + performance.now());
    endSubmit?.();
    gpuSample?.collect();
    for (const texture of this.retiredTerrainTextures ?? []) texture.destroy();
    this.retiredTerrainTextures = undefined;
    if (this.terrainCellBatch?.invalid) this.releaseTerrainCellBatch();
    if (this.inspection?.active) this.inspection.finish();
    if (this.inspectionImageReaders?.length) {
      const readers = this.inspectionImageReaders;
      this.inspectionImageReaders = undefined;
      void this.captureFrameInspectionImage()
        .catch(() => null)
        .then((image) => readers.forEach((resolve) => resolve(image)));
    }
    this.bindless?.textures.releaseSubmitted();
    if (this.sceneDraws) this.onSceneDraws?.(this.sceneDraws);
    const terrain = this.terrainDebugDraws;
    if (terrain) [terrain.encoding, terrain.submitted] = [terrain.submitted, terrain.encoding];
    const meshes = this.meshDebugDraws;
    if (meshes) [meshes.encoding, meshes.submitted] = [meshes.submitted, meshes.encoding];
    this.textureAdmission?.allocate();
    this.instancePreparation?.submit();
    // Destroyed textures can still occupy device memory until their last
    // submitted frame finishes. Bound how far the CPU can enqueue work.
    this.framesInFlight++;
    const endDrain = streetGpuTrace?.(
      "GPU queue drain",
      `Frame ${this.frame} submitted to queue completion`,
    );
    const completed = () => {
      endDrain?.();
      this.framesInFlight--;
      const wake = this.wakeFrame;
      this.wakeFrame = undefined;
      wake?.();
    };
    void this.device.queue.onSubmittedWorkDone().then(completed, completed);
    this.compactMip.releaseSubmitted();
    this.blockUntile.releaseSubmitted();
    this.vertexPacker.releaseSubmitted();
    this.encoder = undefined;
    this.mipEncoder = undefined;
    this.pass = undefined;
    this.auxiliaryVertexPass = undefined;
    this.auxiliaryVertexBuffers.length = 0;
    this.waterFrame = undefined;
    if ("hidden" in this.canvas) this.canvas.hidden = !this.ready;
    const geometryReclaimed = this.reclaimGeometrySpace();
    const textureReclaimed = this.reclaimTextureSpace();
    this.scheduleShadowRetry(geometryReclaimed, textureReclaimed);
    return (
      geometryReclaimed ||
      textureReclaimed ||
      this.deferredUpload ||
      this.shadowRetry ||
      this.sky.needsFrame
    );
  }

  get acceptsStreamingSources() {
    return !this.disposed;
  }

  setWorkerFrameListener(listener?: (time: number) => void) {
    this.workerFrameListener = listener;
  }
  get isPresenting() {
    return !this.disposed && ("hidden" in this.canvas ? !this.canvas.hidden : this.ready);
  }

  setSceneDrawListener(listener?: (counts: Readonly<StreetSceneDraws>) => void) {
    this.onSceneDraws = listener;
    if (!listener) this.sceneDraws = undefined;
  }

  setTerrainDebug(enabled: boolean) {
    if (enabled) this.terrainDebugDraws ??= { encoding: new Set(), submitted: new Set() };
    else this.terrainDebugDraws = undefined;
  }
  get submittedTerrain() {
    return this.terrainDebugDraws?.submitted;
  }

  setMeshDebug(enabled: boolean) {
    if (enabled) this.meshDebugDraws ??= { encoding: new Map(), submitted: new Map() };
    else {
      this.meshDebugDraws = undefined;
      this.meshMap?.dispose();
      this.meshMap = undefined;
    }
  }
  paintMeshMap(
    canvas: HTMLCanvasElement,
    eye: readonly [number, number, number],
    range: number,
    depth: readonly [number, number],
    meshes: readonly StreetMeshMapItem[],
  ) {
    if (this.disposed || !this.meshDebugDraws || !this.depth) return;
    if (this.meshMap?.canvas !== canvas) {
      this.meshMap?.dispose();
      this.meshMap = new StreetWebgpuMeshMap(this.device, canvas, this.camera, this.sampler);
    }
    this.meshMap.paint(eye, range, depth, this.depth, meshes, (mesh) => this.geometry.get(mesh));
  }

  private recordMeshDebugDraw(mesh: StreetChunk, draw: StreetMeshDebugDraw) {
    const pending = this.meshDebugDraws!.encoding;
    const draws = pending.get(mesh);
    if (draws) draws.push(draw);
    else pending.set(mesh, [draw]);
  }
  get submittedMeshes() {
    return this.meshDebugDraws?.submitted;
  }

  get requestedTextureInputs(): ReadonlySet<StreetTextureHandle> {
    return this.missingTextureInputs;
  }
  wantsVisibleColorTexture(handle: StreetTextureHandle) {
    return this.missingVisibleColorInputs.has(handle);
  }

  setTextureAdmissionWake(wake: () => void) {
    if (this.textureAdmission) this.textureAdmissionWake = wake;
  }

  setInstancePreparationWake(wake: () => void) {
    if (rendererReview.asyncInstanceRanges || rendererReview.garageInstanceRanges)
      this.instancePreparationWake = wake;
  }

  get instancePreparationStats() {
    return { ...this.instanceDrawStats, ...this.instancePreparation?.stats };
  }

  setTextureReloadRecipe(find: (handle: StreetTextureHandle) => object | undefined) {
    this.textureReloadRecipe = find;
  }

  setGeometryEvictionListener(listener?: (owner: string) => void) {
    this.geometryEvictionListener = listener;
  }

  setGroundTextureDemand(keys: ReadonlySet<string>) {
    this.groundSourceKeys = keys;
  }

  private holdsGroundTextureSource(handle: NativeTextureInput, source: GpuTextureSource) {
    // Protect a demanded arrival through its next draw, and while pacing defers a used source.
    const issued = source.firstGroundUploadFrame;
    return (
      issued !== undefined &&
      source.sourceKey !== undefined &&
      this.groundSourceKeys.has(source.sourceKey) &&
      !this.textures.has(handle) &&
      !this.textureAdmission?.pending(handle) &&
      (issued >= this.frame - 1 || source.frame === this.frame)
    );
  }

  markReloadedTexture(handle: StreetTextureHandle) {
    const source = this.textureSources.get(handle);
    if (!source) return;
    if (this.textureReloadRecipe && isDirectMaterialTexture(source))
      this.textureRecoveryLeases.stage(
        handle,
        this.textureReloadRecipe(handle),
        source,
        source.bytes,
      );
    this.reloadedTextureInputs.add(handle);
    if (this.compactMeshSource(source.sourceKey, source.bytes))
      this.pendingPriorityTextures.add(handle);
  }

  private useTextureInput(handle: StreetTextureHandle | null | undefined) {
    if (!handle || this.hasTextureInput(handle)) return true;
    this.missingTextureInputs.add(handle);
    return false;
  }

  hasTextureInput(handle: NativeTextureInput) {
    return (
      this.textureSources.has(handle) ||
      this.textures.has(handle) ||
      this.textureAdmission?.pending(handle) === true ||
      this.textureRecoverySource(handle) !== undefined
    );
  }

  hasResidentTexture(handle: StreetTextureHandle) {
    return this.textures.has(handle);
  }

  private needsCoarsePromotion(resident: GpuDiffuse) {
    return Boolean(resident.coarseProp && !this.coarsePropKeys.has(resident.sourceKey!));
  }

  private needsScreenMipPromotion(resident: GpuDiffuse, source?: GpuTextureSource) {
    if (!source?.screenUpgrade || (source.sourceKey && this.coarsePropKeys.has(source.sourceKey)))
      return false;
    const base = source.levels[0];
    return base.width > resident.texture.width || base.height > resident.texture.height;
  }

  hasTextureReloadInput(handle: StreetTextureHandle) {
    const resident = this.textures.get(handle);
    return (
      (resident && !this.needsCoarsePromotion(resident)) ||
      this.textureSources.has(handle) ||
      this.textureAdmission?.pending(handle) === true ||
      this.textureRecoverySource(handle) !== undefined
    );
  }

  setSurfaceSourceKeys(
    keys: ReadonlySet<string>,
    earlyKeys: ReadonlySet<string>,
    meshKeys: ReadonlySet<string>,
    foregroundKeys: ReadonlySet<string>,
    skylineKeys: ReadonlyMap<string, number> = new Map(),
    canopyKeys: ReadonlySet<string> = new Set(),
    compactMaterialSides: ReadonlyMap<string, number> = new Map(),
    visibleCanopyAtlases: readonly string[] = [],
    coarseProps: ReadonlySet<string> = new Set(),
    terrainPages: readonly StreetTextureHandle[] = [],
  ) {
    this.surfaceSourceKeys = keys;
    this.earlySurfaceSourceKeys = earlyKeys;
    this.meshSourceKeys = meshKeys;
    this.foregroundSourceKeys = foregroundKeys;
    this.foregroundTerrainPages = terrainPages;
    this.skylineAtlasKeys = skylineKeys;
    this.canopyAtlasKeys = canopyKeys;
    this.visibleCanopyAtlasRank = new Map(visibleCanopyAtlases.map((id, rank) => [id, rank]));
    this.compactMaterialSides = compactMaterialSides;
    this.coarsePropKeys = coarseProps;
    for (const [handle, entry] of this.textures) {
      if (!this.needsCoarsePromotion(entry) || entry.frame === this.frame) continue;
      // Keep a recently drawn coarse prop in the default uncapped profile
      // while its finer texture is still pending.
      if (
        !Number.isFinite(this.residency.textureBytes) &&
        entry.objectFrame !== undefined &&
        this.frame - entry.objectFrame <= streetWebgpuCoarseProps.recentDrawRetentionFrames
      )
        continue;
      this.evictTexture(handle, entry);
    }
    for (const [handle, source] of this.textureSources) {
      if ("skylineOf" in handle) continue;
      if (
        source.sourceKey &&
        (this.visibleCanopyAtlasRank.has(source.sourceKey) || coarseProps.has(source.sourceKey)) &&
        !this.textures.has(handle)
      )
        this.pendingPriorityTextures.add(handle);
      if (!this.earlySurfaceSource(source)) continue;
      if (this.textures.has(handle)) this.residentEarlyTextures.add(handle);
      else this.pendingPriorityTextures.add(handle);
    }
  }

  private earlySurfaceSource({
    sourceKey,
    blockSide,
    sourceBytes,
  }: Pick<GpuTextureSource, "sourceKey" | "blockSide" | "sourceBytes">) {
    return (
      sourceKey &&
      this.earlySurfaceSourceKeys.has(sourceKey) &&
      (blockSide > 1 ||
        sourceBytes <= streetWebgpuEarlyUncompressedSurfaceBytes ||
        sourceKey.startsWith(dynamicTerrainPrefix) ||
        sourceKey.startsWith(terrainTexturePrefix))
    );
  }

  private compactMeshSource(sourceKey: string | undefined, bytes: number) {
    return (
      sourceKey !== undefined &&
      this.meshSourceKeys.has(sourceKey) &&
      bytes <= streetWebgpuMeshRecovery.maxTextureBytes
    );
  }

  get requestedSkylineTextureInputs(): ReadonlySet<StreetTextureHandle> {
    return this.missingSkylineAtlasInputs;
  }
  get requestedDetailedCanopyInputs(): ReadonlySet<StreetTextureHandle> {
    return this.missingDetailedCanopyInputs;
  }

  canReloadCanopySource(handle: StreetTextureHandle, sourceKey: string, detailed: boolean) {
    const input = detailed ? this.detailedCanopyInputs.get(handle) : handle;
    const rejected = input && this.rejectedCanopySources.get(input);
    if (!input || !rejected || rejected.sourceKey !== sourceKey) return true;
    const limit = streetWebgpuCanopyResidency.sourceBudgetBytes;
    if (rejected.bytes > limit) return false;
    if (!Number.isFinite(this.residency.textureBytes)) return true;
    let available = limit - this.canopyAtlasSourceBytes;
    if (available >= rejected.bytes) return true;
    for (const [other, source] of this.textureSources) {
      if (!nativeCanopySource(source.sourceKey)) continue;
      if (other === input || !this.retainCanopyAtlas(other, source.sourceKey))
        available += source.sourceBytes;
      if (available >= rejected.bytes) return true;
    }
    return false;
  }

  installDetailedCanopy(
    handle: StreetTextureHandle,
    image: StreetTextureImage,
    sourceKey: string,
    srgb: boolean,
  ) {
    const key = this.detailedCanopyInputs.get(handle);
    if (
      key &&
      image.authoredMips?.length &&
      image.width > streetWebgpuCanopyResidency.maximumWidth &&
      this.missingDetailedCanopyInputs.has(handle)
    )
      this.installTexture(key, image, undefined, false, srgb, sourceKey, true);
  }

  private skylineAtlas(handle: StreetTextureHandle) {
    const key = this.skylineAtlasInputs.get(handle);
    if (key && this.hasTextureInput(key)) return this.textureForDraw(key);
    if (!this.hasTextureInput(handle)) this.missingSkylineAtlasInputs.add(handle);
    return undefined;
  }

  installSkylineAtlas(
    handle: StreetTextureHandle,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
    srgb: boolean,
    sourceKey: string,
  ) {
    const key = this.skylineAtlasInputs.get(handle) ?? { skylineOf: handle };
    this.installTexture(key, image, compressed, baseOnly, srgb, sourceKey);
    if (this.hasTextureInput(key)) this.skylineAtlasInputs.set(handle, key);
  }

  installTexture(
    handle: NativeTextureInput,
    image: StreetTextureImage | null,
    compressed?: StreetBlockTexture,
    baseOnly = false,
    srgbImage = false,
    sourceKey?: string,
    reload = false,
    groundColor = false,
    screenUpgrade = false,
  ) {
    if (this.disposed || (!compressed && !image)) return;
    const authoredMips = image?.baseLevelOnly || baseOnly ? [] : (image?.authoredMips ?? []);
    let levels =
      compressed?.levels.map(({ width, height, blocks }) => ({ width, height, bytes: blocks })) ??
      [image!, ...authoredMips].map(({ width, height, rgba }) => ({ width, height, bytes: rgba }));
    const canopy = nativeCanopySource(sourceKey);
    if (
      canopy &&
      !("canopyDetailOf" in handle) &&
      levels[0].width > streetWebgpuCanopyResidency.maximumWidth
    ) {
      const level = levels.findIndex(
        ({ width }) => width <= streetWebgpuCanopyResidency.maximumWidth,
      );
      if (level > 0) {
        if (!compressed && "webgl" in handle && !this.detailedCanopyInputs.has(handle))
          this.detailedCanopyInputs.set(handle, { canopyDetailOf: handle });
        if (rendererReview.canopyShadowMips && !compressed && "webgl" in handle) {
          const bytes = levels.reduce((size, mip) => size + mip.width * mip.height, 0);
          if (bytes <= streetWebgpuShadowMasks.packedCanopyTextureBudgetBytes)
            this.packedCanopyCosts.set(handle, bytes);
        }
        levels = levels.slice(level);
      }
    }
    const srgb = srgbImage || compressed?.roadColorLuminance !== undefined;
    const expandRgbaMips = compressed?.expandRgbaMips;
    const format = expandRgbaMips
      ? "rgba8unorm"
      : compressed
        ? compressed.format === "bc1"
          ? srgb
            ? "bc1-rgba-unorm-srgb"
            : "bc1-rgba-unorm"
          : srgb
            ? "bc7-rgba-unorm-srgb"
            : "bc7-rgba-unorm"
        : srgbImage
          ? "rgba8unorm-srgb"
          : "rgba8unorm";
    const blockSide = compressed && !expandRgbaMips ? 4 : 1;
    const blockBytes = compressed && !expandRgbaMips ? (compressed.format === "bc1" ? 8 : 16) : 4;
    this.installTextureSource(
      handle,
      baseOnly ? levels.slice(0, 1) : levels,
      format,
      blockSide,
      blockBytes,
      Boolean(expandRgbaMips || (!compressed && !baseOnly && !image?.baseLevelOnly)),
      sourceKey,
      canopy
        ? Math.floor(Math.log2(Math.min(levels[0].width, levels[0].height) / atlasMinimumMipSide)) +
            1
        : undefined,
      undefined,
      compressed?.tileLayout,
      expandRgbaMips,
      reload,
      groundColor,
    );
    if (screenUpgrade) {
      const source = this.textureSources.get(handle);
      if (source) source.screenUpgrade = true;
    }
  }

  installRoomCube(handle: StreetTextureHandle, cube: StreetCubeTexture, sourceKey: string) {
    if (this.disposed) return;
    const blockBytes = cube.format === "bc1-srgb" ? 8 : 16;
    const format = cube.format === "bc1-srgb" ? "bc1-rgba-unorm-srgb" : "bc6h-rgb-ufloat";
    const levels = cube.levels.map(({ side, blocks }) => ({
      width: side,
      height: side,
      bytes: blocks,
    }));
    if (
      levels.some(
        ({ width, bytes }, index) =>
          width !== Math.max(1, levels[0].width >> index) ||
          bytes.byteLength !== Math.ceil(width / 4) ** 2 * blockBytes * streetCubeFaceCount,
      )
    )
      return;
    this.installTextureSource(
      handle,
      levels,
      format,
      4,
      blockBytes,
      false,
      sourceKey,
      Infinity,
      true,
    );
  }

  installShadowMask(
    handle: StreetTextureHandle,
    image: StreetTextureImage | null,
    compressed: StreetBlockTexture | undefined,
    baseOnly: boolean,
  ) {
    if (!this.acceptsShadows || (!image && !compressed)) return false;
    const key = this.shadowMaskInputs.get(handle) ?? { shadowOf: handle };
    if (compressed) this.installTexture(key, null, compressed, baseOnly);
    else if (image) {
      const mips = baseOnly || image.baseLevelOnly ? [] : (image.authoredMips ?? []);
      const sourceBytes = [image, ...mips].reduce(
        (bytes, level) => bytes + level.width * level.height,
        0,
      );
      if (sourceBytes > streetWebgpuShadowMasks.sourceBudgetBytes) return false;
      const levels = [image, ...mips].map(({ width, height, rgba }) => {
        const bytes = new Uint8Array(width * height);
        for (let i = 0; i < bytes.length; i++) bytes[i] = rgba[i * 4 + 3];
        return { width, height, bytes };
      });
      this.installTextureSource(key, levels, "r8unorm", 1, 1, !baseOnly && !image.baseLevelOnly);
    }
    if (!this.hasTextureInput(key)) return false;
    this.shadowMaskInputs.set(handle, key);
    return true;
  }

  installRoadHeight(
    handle: StreetTextureHandle,
    mips: readonly RoadHeightMip[],
    generate = false,
    sourceKey?: string,
  ) {
    if (this.disposed) return;
    this.installTextureSource(
      handle,
      mips.map(({ width, height, channels }) => ({ width, height, bytes: channels })),
      "rg8unorm",
      1,
      2,
      generate,
      sourceKey,
    );
  }

  installRoadControl(
    handle: StreetTextureHandle,
    width: number,
    height: number,
    bytes: Uint8Array<ArrayBuffer>,
    sourceKey: string,
  ) {
    if (this.disposed) return;
    this.installTextureSource(
      handle,
      [{ width, height, bytes }],
      "r8unorm",
      1,
      1,
      false,
      sourceKey,
    );
  }

  installWaterHeightCoverage(
    handle: StreetTextureHandle,
    coverage: StreetWaterHeightCoverage,
    sourceKey: string,
  ) {
    if (this.disposed) return;
    this.installTextureSource(handle, [coverage], "r8unorm", 1, 1, false, sourceKey);
  }

  private installTextureSource(
    handle: NativeTextureInput,
    levels: GpuTextureSource["levels"],
    format: GPUTextureFormat,
    blockSide: number,
    blockBytes: number,
    generate: boolean,
    sourceKey?: string,
    mipLimit = Infinity,
    cube?: true,
    tileLayout?: StreetBlockTexture["tileLayout"],
    expandRgbaMips?: true,
    reload = false,
    groundColor = false,
  ) {
    const [base] = levels;
    if (!base || base.width % blockSide || base.height % blockSide) return;
    const sourceBytes = levels.reduce((total, level) => total + level.bytes.byteLength, 0);
    if (sourceBytes > streetWebgpuTextureSourceBudgetBytes) return;
    const mipLevelCount =
      generate && levels.length === 1
        ? Math.max(
            1,
            Math.min(mipLimit, Math.floor(Math.log2(Math.max(base.width, base.height))) + 1),
          )
        : levels.length;
    let bytes = expandRgbaMips ? base.width * base.height * blockBytes : sourceBytes;
    for (let level = levels.length; level < mipLevelCount; level++)
      bytes += Math.max(1, base.width >> level) * Math.max(1, base.height >> level) * blockBytes;
    const canopy = nativeCanopySource(sourceKey);
    const skyline = "skylineOf" in handle;
    const surface =
      !skyline && !canopy && sourceKey !== undefined && this.surfaceSourceKeys.has(sourceKey);
    const shadow = "shadowOf" in handle;
    const compactMesh = !skyline && !shadow && this.compactMeshSource(sourceKey, bytes);
    const initialGround =
      groundColor && !reload && sourceKey !== undefined && this.groundSourceKeys.has(sourceKey);
    this.textureAdmission?.cancel(handle);
    if ("webgl" in handle) this.textureRecoveryLeases.replaceSource(handle);
    this.forgetTextureSource(handle);
    const room = () =>
      this.textureSourceBytes + sourceBytes <= streetWebgpuTextureSourceBudgetBytes;
    const reuseResidentSources = reload && !Number.isFinite(this.residency.textureBytes);
    if (canopy) {
      this.rejectedCanopySources.delete(handle);
      for (const [oldest, source] of this.textureSources) {
        if (
          this.canopyAtlasSourceBytes + sourceBytes <=
            streetWebgpuCanopyResidency.sourceBudgetBytes &&
          room()
        )
          break;
        if (
          nativeCanopySource(source.sourceKey) &&
          !this.retainCanopyAtlas(oldest, source.sourceKey)
        )
          this.forgetTextureSource(oldest);
      }
      if (
        reuseResidentSources &&
        this.canopyAtlasSourceBytes + sourceBytes > streetWebgpuCanopyResidency.sourceBudgetBytes
      ) {
        for (const [oldest, source] of this.textureSources) {
          if (
            this.canopyAtlasSourceBytes + sourceBytes <=
            streetWebgpuCanopyResidency.sourceBudgetBytes
          )
            break;
          if (nativeCanopySource(source.sourceKey))
            this.forgetResidentTextureSource(oldest, source);
        }
      }
      if (
        this.canopyAtlasSourceBytes + sourceBytes >
        streetWebgpuCanopyResidency.sourceBudgetBytes
      ) {
        this.rejectedCanopySources.set(handle, { sourceKey: sourceKey!, bytes: sourceBytes });
        return;
      }
    }
    if (skyline) {
      const rank = this.skylineAtlasKeys.get(sourceKey!) ?? Infinity;
      for (const [oldest, source] of this.textureSources) {
        if (
          this.skylineAtlasSourceBytes + sourceBytes <=
            streetWebgpuSkylineAtlas.sourceBudgetBytes &&
          room()
        )
          break;
        if (
          "skylineOf" in oldest &&
          (this.skylineAtlasKeys.get(source.sourceKey!) ?? Infinity) > rank
        )
          this.forgetTextureSource(oldest);
      }
      if (this.skylineAtlasSourceBytes + sourceBytes > streetWebgpuSkylineAtlas.sourceBudgetBytes)
        return;
    }
    // Keep the inputs of nearby multi-texture materials together. Without
    // every lane, an otherwise resident road material cannot be submitted.
    if (shadow) {
      if (
        bytes > streetWebgpuShadowMasks.textureBudgetBytes ||
        sourceBytes > streetWebgpuShadowMasks.sourceBudgetBytes
      )
        return;
      for (const [oldest] of this.textureSources) {
        if (this.shadowMaskSourceBytes + sourceBytes <= streetWebgpuShadowMasks.sourceBudgetBytes)
          break;
        if ("shadowOf" in oldest) this.forgetTextureSource(oldest);
      }
      if (this.shadowMaskSourceBytes + sourceBytes > streetWebgpuShadowMasks.sourceBudgetBytes)
        return;
      for (const [oldest, source] of this.textureSources) {
        if (room()) break;
        if (
          !this.holdsGroundTextureSource(oldest, source) &&
          (!source.sourceKey ||
            (!this.surfaceSourceKeys.has(source.sourceKey) &&
              !this.compactMeshSource(source.sourceKey, source.bytes))) &&
          !this.retainCanopyAtlas(oldest, source.sourceKey)
        )
          this.forgetTextureSource(oldest);
      }
    } else {
      for (const [oldest, source] of this.textureSources) {
        if (room()) break;
        if (
          "shadowOf" in oldest ||
          ("skylineOf" in oldest && (skyline || this.skylineAtlasKeys.has(source.sourceKey!))) ||
          (nativeCanopySource(source.sourceKey) &&
            (canopy || this.retainCanopyAtlas(oldest, source.sourceKey))) ||
          this.holdsGroundTextureSource(oldest, source)
        )
          continue;
        // A staged reload can be used by a draw yet still be waiting for
        // upload allowance. Protect it while the current frame uses it.
        if (this.reloadedTextureInputs.has(oldest)) {
          const resident = this.textures.get(oldest);
          if (
            (!resident || this.needsCoarsePromotion(resident)) &&
            (this.compactMeshSource(source.sourceKey, source.bytes) ||
              ("webgl" in oldest &&
                (source.frame === this.frame || this.missingTextureInputs.has(oldest))))
          )
            continue;
        }
        if (
          !source.sourceKey ||
          (!this.surfaceSourceKeys.has(source.sourceKey) &&
            (surface || !this.compactMeshSource(source.sourceKey, source.bytes)))
        )
          this.forgetTextureSource(oldest);
      }
      const visibleColor =
        !skyline && "webgl" in handle && this.missingVisibleColorInputs.has(handle);
      const ordinaryGround = initialGround && !surface && !compactMesh && !visibleColor;
      if (
        !room() &&
        (surface ||
          compactMesh ||
          visibleColor ||
          ordinaryGround ||
          (canopy && this.retainCanopyAtlas(handle, sourceKey)))
      ) {
        // Free redundant staging without evicting any currently drawable surface.
        for (const [oldest, source] of this.textureSources) {
          if (room()) break;
          if (
            "shadowOf" in oldest ||
            "skylineOf" in oldest ||
            nativeCanopySource(source.sourceKey) ||
            ("webgl" in oldest && this.detailIds.has(oldest)) ||
            (source.sourceKey &&
              (this.foregroundSourceKeys.has(source.sourceKey) ||
                this.compactMaterialSides.has(source.sourceKey))) ||
            !this.textures.has(oldest)
          )
            continue;
          if (compactMesh && !surface && this.earlySurfaceSource(source)) continue;
          if (ordinaryGround) this.forgetResidentTextureSource(oldest, source);
          else this.forgetTextureSource(oldest);
        }
      }
      if (!room() && surface) {
        // A nearby material can still displace a compact atlas at the hard
        // source limit, without weakening protection for another near group.
        for (const [oldest, source] of this.textureSources) {
          if (room()) break;
          if ("skylineOf" in oldest || nativeCanopySource(source.sourceKey))
            this.forgetTextureSource(oldest);
        }
        for (const [oldest, source] of this.textureSources) {
          if (room()) break;
          if (!this.holdsGroundTextureSource(oldest, source)) this.forgetTextureSource(oldest);
        }
        // A complete surface group may still need the hard-limit fallback.
        for (const [oldest] of this.textureSources) {
          if (room()) break;
          this.forgetTextureSource(oldest);
        }
      }
    }
    if (
      !room() &&
      reuseResidentSources &&
      sourceKey?.startsWith(terrainNormalPrefix) &&
      "webgl" in handle &&
      this.missingTextureInputs.has(handle)
    ) {
      for (const [oldest, source] of this.textureSources) {
        if (room()) break;
        if (
          "webgl" in oldest &&
          !this.detailIds.has(oldest) &&
          !nativeCanopySource(source.sourceKey)
        )
          this.forgetResidentTextureSource(oldest, source);
      }
    }
    if (!room()) return;
    this.textureSources.set(handle, {
      format,
      levels,
      blockSide,
      blockBytes,
      sourceBytes,
      sourceKey,
      bytes,
      mipLevelCount,
      frame: 0,
      firstGroundUploadFrame: initialGround ? this.frame : undefined,
      cube,
      tileLayout,
      expandRgbaMips,
    });
    this.textureSourceBytes += sourceBytes;
    if (shadow) this.shadowMaskSourceBytes += sourceBytes;
    if (skyline) this.skylineAtlasSourceBytes += sourceBytes;
    if (canopy) this.canopyAtlasSourceBytes += sourceBytes;
    if (
      !skyline &&
      !shadow &&
      (this.earlySurfaceSource({ sourceKey, blockSide, sourceBytes }) ||
        (sourceKey &&
          (this.visibleCanopyAtlasRank.has(sourceKey) || this.coarsePropKeys.has(sourceKey))))
    )
      this.pendingPriorityTextures.add(handle);
  }

  private forgetResidentTextureSource(handle: NativeTextureInput, source: GpuTextureSource) {
    const gpu = this.textures.get(handle),
      base = source.levels[0];
    // Keep CPU data for compact uploads that may need to be promoted later.
    if (
      gpu &&
      gpu.sourceKey === source.sourceKey &&
      gpu.bytes === source.bytes &&
      gpu.texture.width === base.width &&
      gpu.texture.height === base.height &&
      gpu.texture.mipLevelCount === source.mipLevelCount &&
      gpu.texture.format === source.format
    )
      this.forgetTextureSource(handle);
  }

  private forgetTextureSource(handle: NativeTextureInput) {
    const source = this.textureSources.get(handle);
    if (source) {
      this.textureSources.delete(handle);
      this.reloadedTextureInputs.delete(handle);
      this.textureSourceBytes -= source.sourceBytes;
      if ("shadowOf" in handle) this.shadowMaskSourceBytes -= source.sourceBytes;
      if ("skylineOf" in handle) this.skylineAtlasSourceBytes -= source.sourceBytes;
      if (nativeCanopySource(source.sourceKey)) this.canopyAtlasSourceBytes -= source.sourceBytes;
    }
  }

  private textureForDraw(handle: NativeTextureInput) {
    const resident = this.textures.get(handle),
      staged = this.textureSources.get(handle);
    // Refresh each order once per frame even when many spans use a texture.
    if (staged && staged.frame !== this.frame) {
      staged.frame = this.frame;
      this.textureSources.delete(handle);
      this.textureSources.set(handle, staged);
    }
    if (resident) {
      if (resident.frame === this.frame) return resident;
      resident.frame = this.frame;
      this.textures.delete(handle);
      this.textures.set(handle, resident);
      if (!this.needsCoarsePromotion(resident) && !this.needsScreenMipPromotion(resident, staged))
        return resident;
    }
    if (this.textureAdmission?.pending(handle)) return resident;
    const source = staged ?? this.textureRecoverySource(handle);
    if (!source) {
      if (resident && "webgl" in handle) {
        this.missingTextureInputs.add(handle);
        this.missingVisibleColorInputs.add(handle);
      }
      return resident;
    }
    const { format, sourceKey } = source;
    let { levels, bytes, mipLevelCount } = source;
    const shadow = "shadowOf" in handle;
    const skyline = "skylineOf" in handle;
    const canopy = nativeCanopySource(sourceKey);
    const visibleCanopy =
      canopy && sourceKey !== undefined && this.visibleCanopyAtlasRank.has(sourceKey);
    const coarseProp =
      !shadow &&
      !skyline &&
      !canopy &&
      sourceKey !== undefined &&
      this.coarsePropKeys.has(sourceKey);
    if (coarseProp) {
      const first = levels.findIndex(
        ({ width, height }) => Math.max(width, height) <= streetWebgpuCoarseProps.maximumSide,
      );
      if (first > 0) {
        for (let i = 0; i < first; i++) bytes -= levels[i].bytes.byteLength;
        levels = levels.slice(first);
        mipLevelCount -= first;
      }
    }
    if (
      canopy &&
      Number.isFinite(this.residency.textureBytes) &&
      this.canopyAtlasTextureBytes + bytes > streetWebgpuCanopyResidency.textureBudgetBytes
    ) {
      const needed =
        this.canopyAtlasTextureBytes + bytes - streetWebgpuCanopyResidency.textureBudgetBytes;
      if (rendererReview.canopyRankedResidency)
        this.canopyAtlasReclaims.set(handle, { key: sourceKey!, bytes });
      else this.reclaimCanopyAtlasBytes = Math.max(this.reclaimCanopyAtlasBytes, needed);
      return resident;
    }
    if (
      skyline &&
      this.skylineAtlasTextureBytes + bytes > streetWebgpuSkylineAtlas.textureBudgetBytes
    ) {
      const needed =
        this.skylineAtlasTextureBytes + bytes - streetWebgpuSkylineAtlas.textureBudgetBytes;
      this.reclaimSkylineAtlasBytes = Math.max(this.reclaimSkylineAtlasBytes, needed);
      return resident;
    }
    if (
      shadow &&
      this.shadowMaskTextureBytes + bytes > streetWebgpuShadowMasks.textureBudgetBytes
    ) {
      this.reclaimShadowMaskBytes = Math.max(
        this.reclaimShadowMaskBytes,
        this.shadowMaskTextureBytes + bytes - streetWebgpuShadowMasks.textureBudgetBytes,
      );
      this.shadowMaskDeferred = true;
      return resident;
    }
    const priority = !skyline && sourceKey !== undefined && this.surfaceSourceKeys.has(sourceKey);
    const early = !skyline && Boolean(this.earlySurfaceSource(source));
    const compactMesh = !skyline && this.compactMeshSource(sourceKey, bytes);
    const foreground =
      early &&
      // The world nominates one waiting terrain page. A large page can use
      // the first upload of a frame even when it exceeds the per-frame allowance.
      (handle === this.foregroundTerrainPage ||
        (bytes <= streetWebgpuForegroundTextureHeadroomBytes &&
          sourceKey !== undefined &&
          this.foregroundSourceKeys.has(sourceKey)));
    const limit = this.residentTextureLimit(
      early || compactMesh || visibleCanopy || coarseProp,
      foreground,
      shadow,
      visibleCanopy,
      coarseProp,
    );
    const minimumSide = resident
      ? undefined
      : source.cube && priority
        ? streetWebgpuRoomRecovery.minimumCubeMipSide
        : sourceKey
          ? this.compactMaterialSides.get(sourceKey)
          : undefined;
    if (minimumSide && mipLevelCount === levels.length && this.textureBytes + bytes > limit) {
      let remaining = bytes;
      for (let i = 1; i < levels.length; i++) {
        if (Math.min(levels[i].width, levels[i].height) < minimumSide) break;
        remaining -= levels[i - 1].bytes.byteLength;
        if (this.textureBytes + remaining > limit) continue;
        levels = levels.slice(i);
        mipLevelCount = levels.length;
        bytes = remaining;
        break;
      }
    }
    const base = levels[0];
    let width = base.width,
      height = base.height,
      compactFactor = 1;
    if (
      (coarseProp || minimumSide) &&
      supportsStreetCompactMip(format) &&
      mipLevelCount > levels.length &&
      (coarseProp
        ? Math.max(width, height) > streetWebgpuCoarseProps.maximumSide
        : this.textureBytes + bytes > limit) &&
      base.bytes.byteLength < streetWebgpuCompactMip.stagingBytesPerFrame
    ) {
      for (let factor = 2; factor <= streetWebgpuCompactMip.maximumFactor; factor *= 2) {
        const w = base.width / factor,
          h = base.height / factor;
        if (
          !Number.isInteger(w) ||
          !Number.isInteger(h) ||
          (minimumSide !== undefined && Math.min(w, h) < minimumSide)
        )
          break;
        if (coarseProp && Math.max(w, h) > streetWebgpuCoarseProps.maximumSide) continue;
        const mipCount = mipLevelCount - Math.log2(factor);
        let compactBytes = 0;
        for (let mip = 0; mip < mipCount; mip++)
          compactBytes += Math.max(1, w >> mip) * Math.max(1, h >> mip) * source.blockBytes;
        if (!coarseProp && this.textureBytes + compactBytes > limit) continue;
        width = w;
        height = h;
        bytes = compactBytes;
        compactFactor = factor;
        mipLevelCount = mipCount;
        break;
      }
    }
    if (
      coarseProp &&
      (Math.max(width, height) > streetWebgpuCoarseProps.maximumSide ||
        this.coarsePropBytes + bytes > streetWebgpuCoarseProps.textureBudgetBytes)
    )
      return resident;
    const needed = this.textureBytes + bytes - limit;
    if (needed > 0) {
      if (bytes > limit) return resident;
      this.reclaimTextureBytes = Math.max(this.reclaimTextureBytes, needed);
      if (foreground)
        this.reclaimForegroundTextureBytes = Math.max(this.reclaimForegroundTextureBytes, needed);
      if (shadow || this.drawingShadowGeometry) this.shadowMaskDeferred = true;
      if ((early || compactMesh || coarseProp) && this.reloadedTextureInputs.has(handle))
        this.reclaimReloadedTextureBytes = Math.max(this.reclaimReloadedTextureBytes, needed);
      if (!shadow && (priority || compactMesh || visibleCanopy || coarseProp))
        this.pendingPriorityTextures.add(handle);
      return resident;
    }
    const stagingBytes = compactFactor > 1 && !source.expandRgbaMips ? base.bytes.byteLength : 0;
    const untileBytes = source.tileLayout
      ? streetBlockUntileTransientBytes(levels, source.tileLayout)
      : 0;
    const uploadBytes =
      bytes + stagingBytes + untileBytes + (source.expandRgbaMips ? source.sourceBytes : 0);
    if (
      (this.textureUploadBytes &&
        this.textureUploadBytes + uploadBytes > streetWebgpuTextureUploadBytesPerFrame) ||
      (stagingBytes && !this.compactMip.canStage(stagingBytes))
    ) {
      this.deferredUpload = true;
      if (shadow || this.drawingShadowGeometry) this.shadowMaskDeferred = true;
      if (!shadow && (priority || compactMesh || visibleCanopy || coarseProp))
        this.pendingPriorityTextures.add(handle);
      return resident;
    }
    const size = [width, height, source.cube ? streetCubeFaceCount : 1];
    // Compressed subresources use complete blocks even past the logical mip bounds.
    const generateMips = compactFactor > 1 || mipLevelCount > levels.length;
    const descriptor = {
      size,
      format,
      mipLevelCount,
      usage:
        GPUTextureUsage.COPY_DST |
        GPUTextureUsage.TEXTURE_BINDING |
        (this.terrainTablePipeline ||
        batchTextureFormat(format, Boolean(this.orderedSurfacePipelines))
          ? GPUTextureUsage.COPY_SRC
          : 0) |
        (generateMips ? GPUTextureUsage.RENDER_ATTACHMENT : 0),
    };
    const direct =
      this.textureAdmission &&
      "webgl" in handle &&
      !coarseProp &&
      !generateMips &&
      levels === source.levels &&
      isDirectMaterialTexture(source);
    // A coarse resident covers the draw until the replacement's scoped
    // allocation and upload have both completed.
    // Compact uploads must downsample into their smaller allocation before
    // generating mips. The admission path uploads the selected source levels directly.
    if (this.textureAdmission && "webgl" in handle && compactFactor === 1 && (resident || direct)) {
      const recipe = this.textureReloadRecipe?.(handle);
      const accepted = this.textureAdmission.enqueue({
        key: handle,
        bytes: uploadBytes,
        valid:
          recipe || resident
            ? () =>
                (!recipe || this.textureReloadRecipe?.(handle) === recipe) &&
                (!resident ||
                  (this.textures.get(handle) === resident &&
                    (this.needsCoarsePromotion(resident) ||
                      this.needsScreenMipPromotion(resident, source))))
            : undefined,
        allocate: () => this.device.createTexture(descriptor),
        upload: (texture) => {
          this.writeTextureLevels(
            texture,
            levels === source.levels && mipLevelCount === source.mipLevelCount
              ? source
              : { ...source, levels, bytes, mipLevelCount },
          );
          const view = texture.createView();
          const group = this.device.createBindGroup({
            layout: this.textureLayout,
            entries: [
              { binding: 0, resource: view },
              { binding: 1, resource: this.sampler },
              { binding: 2, resource: { buffer: this.hasDiffuse } },
            ],
          });
          return {
            texture,
            view,
            group,
            bytes,
            frame: 0,
            sourceKey,
            ordinaryDirect: direct ? true : undefined,
          };
        },
        publish: (diffuse) => {
          if (resident) this.evictTexture(handle, resident);
          this.textures.set(handle, diffuse);
          this.shadowTextureReady(handle);
          this.textureBytes += bytes;
          this.reloadedTextureInputs.delete(handle);
          if (early) this.residentEarlyTextures.add(handle);
        },
      });
      if (accepted) this.textureRecoveryLeases.release(handle, source);
      else {
        this.deferredUpload = true;
        if (this.drawingShadowGeometry) this.shadowMaskDeferred = true;
      }
      return resident;
    }
    const texture = this.device.createTexture(descriptor);
    if (source.expandRgbaMips && source.tileLayout) {
      const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
        label: "Explore mip uploads",
      }));
      this.blockUntile.expand(encoder, texture, base, source.tileLayout, compactFactor, 0);
      this.encodeTextureMips(texture, mipLevelCount, 0, encoder);
    } else if (compactFactor > 1 && supportsStreetCompactMip(format)) {
      const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
        label: "Explore mip uploads",
      }));
      this.compactMip.encode(encoder, texture, format, base, compactFactor);
      this.encodeTextureMips(texture, mipLevelCount, 0);
    } else
      this.writeTextureLevels(
        texture,
        levels === source.levels ? source : { ...source, levels, bytes, mipLevelCount },
      );
    const view = source.cube ? texture.createView({ dimension: "cube" }) : texture.createView();
    const group = source.cube
      ? this.fallback.group
      : this.device.createBindGroup({
          layout: this.textureLayout,
          entries: [
            { binding: 0, resource: view },
            { binding: 1, resource: this.sampler },
            {
              binding: 2,
              resource: {
                buffer: shadow && format === "r8unorm" ? this.redShadowMask! : this.hasDiffuse,
              },
            },
          ],
        });
    const diffuse: GpuDiffuse = {
      texture,
      view,
      group,
      bytes,
      frame: this.frame,
      sourceKey,
      coarseProp: coarseProp ? true : undefined,
    };
    if (resident) this.evictTexture(handle, resident);
    if (coarseProp) this.coarsePropBytes += bytes;
    this.textures.set(handle, diffuse);
    this.shadowTextureReady(handle);
    if (canopy) this.canopyAtlasReclaims.delete(handle);
    if (shadow) this.shadowMaskTextureBytes += bytes;
    else if (skyline) this.skylineAtlasTextureBytes += bytes;
    else if (canopy) this.canopyAtlasTextureBytes += bytes;
    else {
      this.reloadedTextureInputs.delete(handle);
      if (early) this.residentEarlyTextures.add(handle);
    }
    this.textureBytes += bytes;
    this.textureUploadBytes += uploadBytes;
    if ("webgl" in handle) this.textureRecoveryLeases.release(handle, source);
    return diffuse;
  }

  private textureRecoverySource(handle: NativeTextureInput) {
    return this.textureReloadRecipe && "webgl" in handle
      ? this.textureRecoveryLeases.get(handle, this.textureReloadRecipe)
      : undefined;
  }

  private async reclaimTextureAdmission(bytes: number) {
    const candidates: {
      handle: StreetTextureHandle;
      resident: GpuDiffuse;
      recipe: object;
      source?: GpuTextureSource;
    }[] = [];
    for (const [handle, resident] of this.textures) {
      if (
        !resident.ordinaryDirect ||
        !("webgl" in handle) ||
        resident.frame === this.frame ||
        this.selectedShadowMask(handle) ||
        !this.ordinaryTextureDraws.has(handle)
      )
        continue;
      const recipe = this.textureReloadRecipe?.(handle);
      if (!recipe) continue;
      const staged = this.textureSources.get(handle);
      const source =
        staged &&
        isDirectMaterialTexture(staged) &&
        staged.sourceKey === resident.sourceKey &&
        staged.bytes === resident.bytes
          ? staged
          : undefined;
      candidates.push({ handle, resident, recipe, source });
    }
    // Try eviction order first, then the largest inactive candidates. Reserve
    // a full recovery set before destroying any of its resident textures.
    const reserveVictims = () => {
      const reserved: typeof candidates = [];
      let reclaimable = 0;
      for (const candidate of candidates) {
        const { handle, resident, recipe, source } = candidate;
        if (!this.textureRecoveryLeases.reserve(handle, recipe, resident.bytes, source)) continue;
        reserved.push(candidate);
        reclaimable += resident.bytes;
        if (reclaimable >= bytes) return reserved;
        if (reserved.length === streetWebgpuTextureAdmission.texturesPerBatch) break;
      }
      for (const { handle } of reserved) this.textureRecoveryLeases.cancel(handle);
    };
    let selected = reserveVictims();
    if (!selected) {
      candidates.sort((a, b) => b.resident.bytes - a.resident.bytes);
      selected = reserveVictims();
    }
    if (!selected)
      throw new GPUOutOfMemoryError(
        "WebGPU ran out of memory. Insufficient inactive textures could be released.",
      );
    for (const { handle, resident } of selected) this.evictTexture(handle, resident);
    await this.device.queue.onSubmittedWorkDone();
  }

  private writeTextureLevels(texture: GPUTexture, source: GpuTextureSource, layer = 0) {
    const endUpload = streetRendererTrace?.("Submit texture upload", source.sourceKey ?? "Texture");
    try {
      const { levels, blockSide, blockBytes, mipLevelCount, cube, tileLayout, expandRgbaMips } =
        source;
      if (expandRgbaMips && tileLayout) {
        const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
          label: "Explore mip uploads",
        }));
        this.blockUntile.expand(encoder, texture, levels[0], tileLayout, 1, layer);
        this.encodeTextureMips(texture, mipLevelCount, layer, encoder);
        return;
      }
      if (tileLayout) {
        const encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
          label: "Explore mip uploads",
        }));
        this.blockUntile.encode(encoder, texture, levels, tileLayout, layer);
        return;
      }
      for (const [mipLevel, level] of levels.entries()) {
        const columns = Math.ceil(level.width / blockSide),
          rows = Math.ceil(level.height / blockSide);
        const rowBytes = columns * blockBytes,
          faceBytes = rowBytes * rows;
        for (let face = 0; face < (cube ? streetCubeFaceCount : 1); face++) {
          const bytes = cube
            ? level.bytes.subarray(face * faceBytes, (face + 1) * faceBytes)
            : level.bytes;
          this.device.queue.writeTexture(
            { texture, mipLevel, origin: [0, 0, layer + face] },
            bytes,
            { bytesPerRow: rowBytes },
            [columns * blockSide, rows * blockSide],
          );
        }
      }
      if (mipLevelCount > levels.length) this.encodeTextureMips(texture, mipLevelCount, layer);
    } finally {
      endUpload?.();
    }
  }

  private encodeTextureMips(
    texture: GPUTexture,
    count: number,
    layer: number,
    encoder = (this.mipEncoder ??= this.device.createCommandEncoder({
      label: "Explore mip uploads",
    })),
  ) {
    const { device, mipSampler } = this,
      mipPipeline = this.mipPipelines.get(texture.format)!;
    const layout = mipPipeline.getBindGroupLayout(0);
    const slice = {
      dimension: "2d",
      baseArrayLayer: layer,
      arrayLayerCount: 1,
      mipLevelCount: 1,
    } as const;
    let previous = texture.createView(slice);
    for (let level = 1; level < count; level++) {
      const view = texture.createView({ ...slice, baseMipLevel: level });
      const group = device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: previous },
          { binding: 1, resource: mipSampler },
        ],
      });
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }],
      });
      pass.setPipeline(mipPipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      previous = view;
    }
  }

  private canopyResidencyRank(handle: NativeTextureInput, key: string) {
    if ("webgl" in handle && this.isCanopyShadowInput(handle)) return -Infinity;
    return this.visibleCanopyAtlasRank.get(key) ?? Infinity;
  }

  private reclaimRankedCanopyAtlases() {
    if (!this.canopyAtlasReclaims.size) return 0;
    const contenders = [...this.canopyAtlasReclaims].map(([handle, { key, bytes }]) => ({
      rank: this.canopyResidencyRank(handle, key),
      bytes,
    }));
    contenders.sort((a, b) => a.rank - b.rank);
    const victims: { handle: NativeTextureInput; entry: GpuDiffuse; rank: number }[] = [];
    for (const [handle, entry] of this.textures) {
      if (entry.frame !== this.frame && nativeCanopySource(entry.sourceKey))
        victims.push({ handle, entry, rank: this.canopyResidencyRank(handle, entry.sourceKey!) });
    }
    victims.sort((a, b) => b.rank - a.rank);
    for (const { rank, bytes } of contenders) {
      const needed =
        this.canopyAtlasTextureBytes + bytes - streetWebgpuCanopyResidency.textureBudgetBytes;
      if (needed <= 0) continue;
      let available = 0;
      for (const [index, { rank: victimRank, entry }] of victims.entries()) {
        if (victimRank <= rank) break;
        available += entry.bytes;
        if (available < needed) continue;
        for (const { handle, entry } of victims.slice(0, index + 1))
          this.evictTexture(handle, entry);
        return available;
      }
    }
    return 0;
  }

  private reclaimTextureSpace() {
    let reclaimed = 0;
    if (this.reclaimShadowMaskBytes)
      for (const [handle, entry] of this.textures) {
        if (reclaimed >= this.reclaimShadowMaskBytes) break;
        if (
          "shadowOf" in handle &&
          entry.frame !== this.frame &&
          !this.selectedShadowMask(handle.shadowOf)
        ) {
          reclaimed += entry.bytes;
          this.evictTexture(handle, entry);
        }
      }
    if (this.reclaimSkylineAtlasBytes)
      for (const [handle, entry] of this.textures) {
        if (reclaimed >= this.reclaimSkylineAtlasBytes) break;
        if ("skylineOf" in handle && entry.frame !== this.frame) {
          reclaimed += entry.bytes;
          this.evictTexture(handle, entry);
        }
      }
    if (this.reclaimCanopyAtlasBytes) {
      let canopyReclaimed = 0;
      for (const [handle, entry] of this.textures) {
        if (canopyReclaimed >= this.reclaimCanopyAtlasBytes) break;
        if (nativeCanopySource(entry.sourceKey) && entry.frame !== this.frame) {
          canopyReclaimed += entry.bytes;
          this.evictTexture(handle, entry);
        }
      }
      reclaimed += canopyReclaimed;
    }
    reclaimed += this.reclaimRankedCanopyAtlases();
    if (!this.reclaimTextureBytes) return reclaimed > 0;
    // Submit all references from this frame before destroying textures.
    // Prefer evicting resources that this frame did not use.
    if (this.orderedMeshTextureBytes && reclaimed < this.reclaimTextureBytes) {
      const before = this.orderedMeshTextureBytes;
      this.releaseOrderedMeshBatches(this.frame - 1);
      reclaimed += before - this.orderedMeshTextureBytes;
    }
    for (const batch of this.terrainTableBatches) {
      if (reclaimed >= this.reclaimTextureBytes) break;
      const before = this.terrainTableTextureBytes;
      this.releaseTerrainTable(batch);
      reclaimed += before - this.terrainTableTextureBytes;
    }
    if (this.terrainCellBatch && reclaimed < this.reclaimTextureBytes) {
      reclaimed += this.terrainCellBatch.textureBytes;
      this.releaseTerrainCellBatch();
    }
    for (const [key, entry] of this.detailArrays) {
      if (entry.frame === this.frame || reclaimed >= this.reclaimTextureBytes) break;
      reclaimed += entry.bytes;
      this.deleteDetailArray(key, entry);
    }
    for (const [handle, diffuse] of this.textures) {
      if (diffuse.frame === this.frame || reclaimed >= this.reclaimTextureBytes) break;
      // The colour pass leaves these inputs idle between cascade rebuilds.
      if ("shadowOf" in handle && this.selectedShadowMask(handle.shadowOf)) continue;
      reclaimed += diffuse.bytes;
      this.evictTexture(handle, diffuse);
    }
    // Foreground inputs can arrive when every entry was drawn in the current
    // frame. Release recoverable lower-priority inputs after submission.
    const urgent =
      Math.max(
        this.reclaimForegroundTextureBytes,
        Math.min(this.reclaimReloadedTextureBytes, streetWebgpuTextureReturnReclaimBytes),
      ) - reclaimed;
    if (urgent > 0) {
      let replaced = 0;
      const foreground = this.reclaimForegroundTextureBytes > reclaimed;
      const reloadable: { handle: StreetTextureHandle; entry: GpuDiffuse }[] = [];
      for (const [handle, entry] of this.textures) {
        if (replaced >= urgent) break;
        if (
          entry.objectFrame !== this.frame ||
          entry.surfaceFrame === this.frame ||
          !entry.sourceKey ||
          this.surfaceSourceKeys.has(entry.sourceKey) ||
          this.compactMeshSource(entry.sourceKey, entry.bytes) ||
          (!foreground && replaced + entry.bytes > streetWebgpuTextureReturnReclaimBytes)
        )
          continue;
        if (!this.textureSources.has(handle)) {
          if (foreground && "webgl" in handle && this.ordinaryTextureDraws.has(handle))
            reloadable.push({ handle, entry });
          continue;
        }
        replaced += entry.bytes;
        this.evictTexture(handle, entry);
      }
      // A settled scene may retain GPU objects after their staging payloads
      // have all been dropped. Keep a reload route for any additional victim.
      for (const { handle, entry } of reloadable) {
        if (replaced >= urgent) break;
        const recipe = this.textureReloadRecipe?.(handle);
        if (!recipe || !this.textureRecoveryLeases.reserve(handle, recipe, entry.bytes)) continue;
        replaced += entry.bytes;
        this.evictTexture(handle, entry);
      }
      reclaimed += replaced;
    }
    return reclaimed > 0;
  }

  private reclaimGeometrySpace() {
    if (!this.reclaimGeometryBytes) return false;
    let reclaimed = this.terrainCellBatch?.geometryBytes ?? 0;
    const before = this.geometryBytes;
    this.releaseOrderedMeshBatches(this.frame - 1);
    this.releaseSeabedBatch();
    this.releaseOverviewBatch();
    for (const batch of this.terrainTableBatches) this.releaseTerrainTable(batch);
    reclaimed += before - this.geometryBytes;
    this.releaseTerrainCellBatch();
    for (const [mesh, geometry] of this.geometry) {
      if (geometry.frame === this.frame || reclaimed >= this.reclaimGeometryBytes) break;
      reclaimed += geometry.bytes;
      this.deleteGeometry(mesh);
    }
    return reclaimed > 0;
  }

  deleteGeometry(mesh: StreetChunk) {
    const geometry = this.geometry.get(mesh);
    if (!geometry) return;
    this.vertexPacker.cancelBaseBatch(geometry.vertices);
    geometry.vertices.destroy();
    geometry.indices.destroy();
    geometry.terrainIndices?.buffer.destroy();
    geometry.fillIndices?.buffer.destroy();
    geometry.road?.destroy();
    geometry.decal?.destroy();
    geometry.poses?.destroy();
    geometry.visiblePoses?.buffer.destroy();
    this.instancePreparation?.forget(geometry);
    geometry.canopyRemap?.buffer.destroy();
    geometry.tangents?.destroy();
    geometry.bands?.points.destroy();
    geometry.bands?.shape.destroy();
    geometry.packedVegetationTint?.destroy();
    this.canopyParameters.get(mesh)?.buffer.destroy();
    this.canopyParameters.delete(mesh);
    geometry.overview?.buffer.destroy();
    geometry.palettePlacements?.destroy();
    for (const entry of geometry.paletteGroups?.values() ?? []) entry.table.destroy();
    this.geometry.delete(mesh);
    this.geometryBytes -= geometry.bytes;
    this.placedDecalGeometryBytes -= geometry.placedDecalBytes ?? 0;
    this.geometryEvictionListener?.(mesh.id);
  }

  deleteTexture(handle: StreetTextureHandle) {
    this.textureAdmission?.cancel(handle);
    this.textureRecoveryLeases.cancel(handle);
    this.missingShadowTextures.delete(handle);
    const detailId = this.detailIds.get(handle);
    if (detailId !== undefined) {
      for (const [key, entry] of this.detailArrays)
        if (entry.sourceIds.includes(detailId)) this.deleteDetailArray(key, entry);
      this.detailIds.delete(handle);
    }
    this.releasePackedCanopy(handle);
    if (this.packedCanopyWanted.delete(handle))
      this.packedCanopyWantedBytes -= this.packedCanopyCosts.get(handle) ?? 0;
    this.packedCanopyCosts.delete(handle);
    const shadow = this.shadowMaskInputs.get(handle);
    if (shadow) {
      this.shadowMaskInputs.delete(handle);
      this.missingShadowTextures.delete(shadow);
      this.forgetTextureSource(shadow);
      const resident = this.textures.get(shadow);
      if (resident) this.evictTexture(shadow, resident);
    }
    const atlas = this.skylineAtlasInputs.get(handle);
    if (atlas) {
      this.skylineAtlasInputs.delete(handle);
      this.forgetTextureSource(atlas);
      const resident = this.textures.get(atlas);
      if (resident) this.evictTexture(atlas, resident);
    }
    const detail = this.detailedCanopyInputs.get(handle);
    if (detail) {
      this.detailedCanopyInputs.delete(handle);
      this.pendingPriorityTextures.delete(detail);
      this.forgetTextureSource(detail);
      const resident = this.textures.get(detail);
      if (resident) this.evictTexture(detail, resident);
    }
    this.pendingPriorityTextures.delete(handle);
    this.forgetTextureSource(handle);
    const diffuse = this.textures.get(handle);
    if (diffuse) this.evictTexture(handle, diffuse);
  }

  private deleteDetailArray(key: string, entry: GpuDetailArray) {
    this.inspection?.removeTexture(entry.texture);
    entry.texture.destroy();
    this.detailArrays.delete(key);
    this.textureBytes -= entry.bytes;
  }

  private evictTexture(handle: NativeTextureInput, diffuse: GpuDiffuse) {
    const batch = this.terrainCellBatch;
    const owner = batch?.roadTextures.has(diffuse.texture) ? batch : undefined;
    if (owner) this.discardTerrainRoadBindings(owner, diffuse.texture);
    this.inspection?.removeTexture(diffuse.texture);
    if (diffuse.coarseProp) this.coarsePropBytes -= diffuse.bytes;
    if ("shadowOf" in handle) this.shadowMaskTextureBytes -= diffuse.bytes;
    else if ("skylineOf" in handle) this.skylineAtlasTextureBytes -= diffuse.bytes;
    else if (nativeCanopySource(diffuse.sourceKey)) this.canopyAtlasTextureBytes -= diffuse.bytes;
    else this.residentEarlyTextures.delete(handle);
    if (!this.bindless?.textures.retire(diffuse.texture, Boolean(this.encoder))) {
      if (owner && this.encoder && owner.lastFrame === this.frame)
        (this.retiredTerrainTextures ??= []).push(diffuse.texture);
      else diffuse.texture.destroy();
    }
    this.textures.delete(handle);
    this.textureBytes -= diffuse.bytes;
  }

  private fail(message: string) {
    if (this.disposed) return;
    this.dispose();
    this.onError(message);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopPipelineTiming();
    this.inspection?.clear();
    for (const resolve of this.inspectionImageReaders ?? []) resolve(null);
    this.inspectionImageReaders = undefined;
    this.inspectionReader?.dispose();
    if ("remove" in this.canvas) this.canvas.remove();
    this.wakeFrame = undefined;
    this.textureAdmissionWake = undefined;
    this.instancePreparationWake = undefined;
    this.instancePreparation?.dispose();
    this.textureReloadRecipe = undefined;
    this.geometryEvictionListener = undefined;
    this.textureAdmission?.dispose();
    this.textureRecoveryLeases.clear();
    this.waterFrame = undefined;
    this.antialiasingFrame = undefined;
    this.antialiasingPass?.releaseTarget();
    this.context.unconfigure();
    this.meshMap?.dispose();
    this.compactMip.releaseSubmitted();
    this.vertexPacker.dispose();
    this.solidOcclusion?.target.dispose();
    this.blockUntile.releaseSubmitted();
    this.bindless?.textures.dispose();
    this.foliageCoverage?.dispose();
    for (const batch of this.terrainTableBatches) this.releaseTerrainTable(batch);
    this.releaseTerrainCellBatch();
    this.pendingTerrain = undefined;
    this.pendingOrderedMeshes = undefined;
    this.releaseOrderedMeshBatches();
    this.releaseSeabedBatch();
    this.releaseOverviewBatch();
    this.device.destroy();
    this.retiredTerrainTextures = undefined;
    this.geometry.clear();
    this.textures.clear();
    this.detailArrays.clear();
    this.pendingPriorityTextures.clear();
    this.textureSources.clear();
    this.atlasIndices.clear();
    this.residentEarlyTextures.clear();
    this.missingTextureInputs.clear();
    this.missingVisibleColorInputs.clear();
    this.skylineAtlasInputs.clear();
    this.missingSkylineAtlasInputs.clear();
    this.missingDetailedCanopyInputs.clear();
    this.shadowMaskInputs.clear();
    this.nearShadowMasks = new Set();
    this.distantShadowMasks = new Set();
    this.nearCanopyShadows = new Set();
    this.distantCanopyShadows = new Set();
    this.packedCanopies.clear();
    this.packedCanopyWanted = new Set();
    this.packedCanopyWantedBytes = 0;
    this.packedCanopyBytes = 0;
    this.textureSourceBytes = 0;
    this.textureBytes = 0;
    this.encoder = undefined;
    this.mipEncoder = undefined;
    this.pass = undefined;
    this.auxiliaryVertexPass = undefined;
    this.auxiliaryVertexBuffers.length = 0;
  }
}

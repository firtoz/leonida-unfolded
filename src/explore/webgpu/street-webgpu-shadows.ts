import { StreetBufferUpdates } from "./street-webgpu-buffer-updates.hot";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { trimStreetShadowInstanceRanges } from "../lighting/street-shadow-receivers";
import type { StreetInstanceRange } from "../world/street-visible-instances";
import { coverPlantShadowInstances } from "./street-webgpu-shadow-coverage.hot";
import { rendererReview } from "../inspection/street-renderer-review";
import { shadowSelectionPipelines } from "./street-webgpu-shadow-selection";
import { createTerrainLipPipeline } from "./street-webgpu-terrain-lips";
import {
  StreetTerrainLipSelection,
  type TerrainLipCommand,
} from "./street-webgpu-terrain-lips.hot";
import {
  StreetShadowSelection,
  shadowSelectionCoverage,
  type ShadowSelectionSource,
} from "./street-webgpu-shadow-selection.hot";
import type { GpuGeometry } from "./street-webgpu-resources";
import { streetWebgpuCanopyShadowShader } from "./street-webgpu-canopy-shadow";
import {
  streetWebgpuStartupBatch,
  streetWebgpuStartupCompiler,
  type StreetWebgpuStartup,
} from "./street-webgpu-startup";
import { motionFieldLayout, type StreetWebgpuMotionField } from "./street-webgpu-motion-field";
import { branchWindShader } from "./street-webgpu-branch-wind";
import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
} from "../world/street-instance-layout";
import {
  plantShadowCoverage,
  streetDiffuseCutoutAlpha,
} from "../materials/street-material-constants";
import type { InstanceTile, StreetChunk } from "../assets/street-mesh";
import {
  streetLocalShadow,
  streetNearShadowRestorationSpanLimit,
  streetOverheadOcclusion as overhead,
  streetShadowMap,
  streetShadowSelection,
  streetTerrainLipShadow,
  streetShadowReceiver as receiver,
  streetSoftContactShadow as softContact,
  streetWebgpuShadowRangePadding,
} from "../lighting/street-shadow-constants";
import type { StreetShadowSample, StreetShadowTarget } from "../lighting/street-shadows";
import type { StreetStreamView } from "../streaming/street-priority";
import {
  sameVegetationAffinesByOrdinal,
  uncoveredVegetationRanges,
} from "../foliage/street-vegetation";
import {
  streetWebgpuPropTangentStrideBytes,
  streetWebgpuVertexLayout,
  streetReflectedSun,
} from "./street-webgpu-constants";

const shadowFormat = "depth24plus";
export const streetWebgpuShadowBindGroup = 3;
export const streetWebgpuShadowMapTextureCount = 2;
export const streetWebgpuLocalShadowMapTextureCount = 1;
const depthBindings = {
  uniform: 0,
  near: 1,
  distant: 2,
  sampler: 3,
  detail: 4,
  overhead: 5,
  terrainLips: 6,
} as const;
const projectionFloats = 20;
const samplingFloats = 40;
const auxiliarySamplingFloats = 16;
export const streetWebgpuRedShadowMaskFlag = 2;

type ShadowPipelines = {
  depth: GPURenderPipeline;
  cutout: GPURenderPipeline;
  treeCutout: GPURenderPipeline;
};

export const streetWebgpuShadowSamplingShader = (
  group = streetWebgpuShadowBindGroup,
  localDetail = false,
  overheadOcclusion = false,
  terrainLipShadows = false,
) => `
struct ShadowSampling {
  nearX: vec4<f32>, nearY: vec4<f32>, nearZ: vec4<f32>,
  previousX: vec4<f32>, previousY: vec4<f32>, previousZ: vec4<f32>,
  distantX: vec4<f32>, distantY: vec4<f32>, distantZ: vec4<f32>,
  flags: vec4<f32>,${
    localDetail
      ? `
  detailActive: vec4<f32>,
  detailX: vec4<f32>,
  detailY: vec4<f32>,
  detailZ: vec4<f32>,`
      : ""
  }${
    overheadOcclusion
      ? `
  overheadActive: vec4f,
  overheadX: vec4f,
  overheadY: vec4f,
  overheadZ: vec4f,`
      : ""
  }
}
@group(${group}) @binding(${depthBindings.uniform}) var<uniform> shadows: ShadowSampling;
@group(${group}) @binding(${depthBindings.near}) var nearShadow: texture_depth_2d_array;
@group(${group}) @binding(${depthBindings.distant}) var distantShadow: texture_depth_2d;
@group(${group}) @binding(${depthBindings.sampler}) var shadowSampler: sampler_comparison;
${
  localDetail
    ? `@group(${group}) @binding(${depthBindings.detail}) var detailShadow: texture_depth_2d;
`
    : ""
}${
  overheadOcclusion
    ? `@group(${group}) @binding(${depthBindings.overhead}) var overheadShadow: texture_depth_2d;
`
    : ""
}fn shadowCoordinates(point: vec4<f32>, x: vec4<f32>, y: vec4<f32>, z: vec4<f32>) -> vec3<f32> {
  return vec3(dot(point,x),-dot(point,y),dot(point,z))*.5+.5;
}
fn shadowBorder(uv: vec3<f32>) -> f32 {
  return min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y));
}
fn nearShadowCoverage(uv: vec3<f32>) -> f32 {
  return select(0.0,smoothstep(${receiver.nearBlendInnerUv},${receiver.nearBlendOuterUv},shadowBorder(uv)),uv.z>0.0&&uv.z<1.0);
}
fn sampleNearShadow(uv: vec3<f32>, layer: i32, x: vec4<f32>, z: vec4<f32>, incidence: f32) -> f32 {
  let size = vec2f(textureDimensions(nearShadow));
  let texel=2.0/(length(x.xyz)*size.x);
  let bias=texel*mix(${receiver.nearFacingBiasTexels},${receiver.nearGrazingBiasTexels},1.0-incidence)*length(z.xyz)*.5;
  // A [1,2,1] tent at a fractional texel spans four texels per axis.
  // Combine adjacent weights in the comparison sampler so the shadow moves
  // continuously across the grid with four bilinear taps in total.
  let center = uv.xy * size - 0.5;
  let f = fract(center);
  let base = floor(center) + 0.5;
  let lo = 3.0 - 2.0*f;
  let hi = 1.0 + 2.0*f;
  let a = (base - (1.0-f)/lo) / size;
  let b = (base + 1.0 + f/hi) / size;
  let d = uv.z - bias;
  return (lo.x*lo.y*textureSampleCompareLevel(nearShadow,shadowSampler,a,layer,d)
        + hi.x*lo.y*textureSampleCompareLevel(nearShadow,shadowSampler,vec2f(b.x,a.y),layer,d)
        + lo.x*hi.y*textureSampleCompareLevel(nearShadow,shadowSampler,vec2f(a.x,b.y),layer,d)
        + hi.x*hi.y*textureSampleCompareLevel(nearShadow,shadowSampler,b,layer,d)) / 16.0;
}
${localDetail ? projectedVisibility("detail") : ""}
${
  terrainLipShadows
    ? `@group(${group}) @binding(${depthBindings.terrainLips}) var terrainLipsShadow: texture_depth_2d;
${projectedVisibility("terrainLips")}`
    : ""
}
${
  overheadOcclusion
    ? `
${projectedVisibility("overhead")}
fn overheadAmbientMultiplier(point: vec3f, normal: vec3f, eyeDelta: vec2f) -> f32 {
  if (shadows.overheadActive.x == 0.0) { return 1.0; }
  // The vertical map is world aligned. Fade from the actual eye, independently
  // of the cached map centre, including on frames replaying a retained scene.
  let radius = max(abs(eyeDelta.x),abs(eyeDelta.y))*shadows.overheadX.x;
  let strength = shadows.overheadActive.x*(1.0-smoothstep(${overhead.fadeStartFraction},${overhead.fadeEndFraction},radius));
  if (strength <= 0.0) { return 1.0; }
  let uv = shadowCoordinates(vec4f(point,1.0),shadows.overheadX,shadows.overheadY,shadows.overheadZ);
  if (nearShadowCoverage(uv) <= 0.0) { return 1.0; }
  let size = vec2i(textureDimensions(overheadShadow));
  let coordinate = uv.xy*vec2f(size)-.5;
  let first = vec2i(floor(coordinate));
  let fraction = fract(coordinate);
  let gapScale = 2.0/length(shadows.overheadZ.xyz);
  // Filter the separation test so depth jumps don't blend separate surfaces.
  var gate = 0.0;
  for (var i=0; i<4; i++) {
    let offset = vec2i(i&1,i>>1);
    let depth = textureLoad(overheadShadow,clamp(first+offset,vec2i(0),size-1),0);
    let gap = (uv.z-depth)*gapScale;
    let weight = mix(1.0-fraction,fraction,vec2f(offset));
    gate += weight.x*weight.y*smoothstep(${overhead.separationStartMeters},${overhead.separationFullMeters},gap);
  }
  if (gate <= 0.0) { return 1.0; }
  let incidence = max(0.0,normal.z);
  let above = overheadShadowVisibility(point,normal,incidence,1.0);
  let side = overheadShadowVisibility(point+vec3f(normal.xy*${overhead.sideOffsetMeters},0.0),normal,incidence,1.0);
  let coverage = (1.0-max(above,side))*gate;
  let baselineDarkening = ${overhead.strength}*coverage;
  let sheltered = smoothstep(${overhead.shelteredDarkeningStart},${overhead.shelteredDarkeningFull},baselineDarkening);
  return 1.0-mix(${overhead.strength},${overhead.shelteredStrength},sheltered)*coverage*strength;
}
`
    : ""
}
fn shadowVisibility(position: vec3<f32>, normal: vec3<f32>, light: vec3<f32>) -> f32 {
  let incidence=max(0.0,dot(normal,light));
  let point=vec4(position+normal*${receiver.nearNormalOffsetMeters},1.0);
  let uv=shadowCoordinates(point,shadows.nearX,shadows.nearY,shadows.nearZ);
  let nearBlend=select(0.0,nearShadowCoverage(uv),shadows.flags.x>0.0);
  var farVisibility=1.0;
  if ((nearBlend<.999||shadows.flags.z>0.0)&&shadows.flags.w>0.0) {
    let distantPoint=vec4(position+normal*${receiver.distantNormalOffsetMeters},1.0);
    let outer=shadowCoordinates(distantPoint,shadows.distantX,shadows.distantY,shadows.distantZ);
    let border=shadowBorder(outer);
    if (border>${receiver.distantBlendInnerUv}&&outer.z>0.0&&outer.z<1.0) {
      let bias=mix(${receiver.distantGrazingDepthBias},${receiver.distantFacingDepthBias},incidence);
      farVisibility=mix(1.0,textureSampleCompareLevel(distantShadow,shadowSampler,outer.xy,outer.z-bias),
        smoothstep(${receiver.distantBlendInnerUv},${receiver.distantBlendOuterUv},border)*${receiver.distantMaximumWeight});
    }
  }
  let layer=i32(shadows.flags.y);
  var current=farVisibility;
  if (nearBlend>0.0) {
    current=mix(farVisibility,sampleNearShadow(uv,layer,shadows.nearX,shadows.nearZ,incidence),nearBlend);
  }
  if (shadows.flags.x>0.0&&shadows.flags.z>0.0) {
    let previous=shadowCoordinates(point,shadows.previousX,shadows.previousY,shadows.previousZ);
    let coverage=nearShadowCoverage(previous);
    var prior=farVisibility;
    if (coverage>0.0) {
      prior=mix(farVisibility,sampleNearShadow(previous,1-layer,shadows.previousX,shadows.previousZ,incidence),coverage);
    }
    current=mix(current,prior,smoothstep(0.0,1.0,shadows.flags.z));
  }
  return ${localDetail ? "detailShadowVisibility(position,normal,incidence,current)" : "current"};
}
`;

const projectedVisibility = (map: "detail" | "overhead" | "terrainLips") => {
  const terrainLips = map === "terrainLips";
  const sampling = terrainLips ? "detail" : map;
  const enabled = terrainLips ? "y" : "x";
  const normalOffset = terrainLips
    ? streetTerrainLipShadow.receiverOffsetMeters
    : streetLocalShadow.normalOffsetMeters;
  return `
fn ${map}ShadowVisibility(point: vec3f, normal: vec3f, incidence: f32, underlying: f32) -> f32 {
  if(shadows.${sampling}Active.${enabled}==0.0){return underlying;}
  let detail=shadowCoordinates(vec4(point+normal*${normalOffset},1.0),
    shadows.${sampling}X,shadows.${sampling}Y,shadows.${sampling}Z);
  ${
    map === "overhead"
      ? `let coverage=select(0.,smoothstep(0.,${overhead.borderTexels}.0,shadowBorder(detail)*f32(textureDimensions(overheadShadow).x)),detail.z>0. && detail.z<1.);`
      : "let coverage=nearShadowCoverage(detail);"
  }
  if(coverage<=0.0){return underlying;}
  let dimensions=vec2f(textureDimensions(${map}Shadow));
  let x=shadows.${sampling}X.xyz;
  let y=shadows.${sampling}Y.xyz;
  let z=shadows.${sampling}Z.xyz;
  let texel=2.0/(length(x)*dimensions.x);
  let bias=max(${streetLocalShadow.minimumDepthBias},
    texel*mix(${receiver.nearFacingBiasTexels},${receiver.nearGrazingBiasTexels},1.0-incidence)*length(z)*.5);
  let normalZ=dot(normal,normalize(z));
  let facing=select(-1.0,1.0,normalZ>=0.0)*max(abs(normalZ),${streetLocalShadow.minimumPlaneFacing});
  let gradient=vec2f(-dot(normal,x)/dot(x,x),dot(normal,y)/dot(y,y))*length(z)/facing;
  let depth=detail.z-bias;
  let a=vec2f(${streetLocalShadow.filterOffsetTexels})/dimensions;
  let b=vec2f(-a.x,a.y);
  let visibility=(textureSampleCompareLevel(${map}Shadow,shadowSampler,detail.xy+a,depth+dot(gradient,a))
    +textureSampleCompareLevel(${map}Shadow,shadowSampler,detail.xy-a,depth-dot(gradient,a))
    +textureSampleCompareLevel(${map}Shadow,shadowSampler,detail.xy+b,depth+dot(gradient,b))
    +textureSampleCompareLevel(${map}Shadow,shadowSampler,detail.xy-b,depth-dot(gradient,b)))*.25;
  // Casters outside the close map can still contribute to the broad shadow.
  return mix(underlying,min(underlying,visibility),coverage);
}
`;
};

const groundFilter = softContact.groundFilter;
const farFilter = groundFilter.far;
const discOffsets = groundFilter.halfDisc.map(([a, b]) => `vec2f(${a},${b})`).join(", ");
export const streetWebgpuSoftContactShadowShader = `
// The local depth map can miss an entire crown. Probe the wider map
// separately so its penumbra can extend beyond the hard shadow. Ignore
// nearby receivers here. They are handled by the high-resolution pass.
fn canopyVisibility(uv: vec3f, layer: i32, x: vec3f, z: vec3f, visibility: f32) -> f32 {
  let coverage = nearShadowCoverage(uv);
  if (coverage <= 0.) { return visibility; }
  let size = vec2f(textureDimensions(nearShadow));
  let depthMeters = 2./length(z);
  let spread = .5*length(x)*${streetReflectedSun.tangent};
  let border = shadowBorder(uv) - .5/size.x;
  let search = min(border, spread*${farFilter.searchMeters}.);
  let offsets = array(${discOffsets});
  // Center and opposite pairs on the two outer axes of the disc.
  var support = 0.;
  var distanceSum = 0.;
  for (var i = 0; i < 5; i++) {
    let delta = offsets[i%2]*select(1.,-1.,i>=2);
    let p = uv.xy + select(delta,vec2f(0.),i==4)*search;
    let gap = (uv.z - textureLoad(nearShadow,vec2i(p*size),layer,0))*depthMeters;
    let far = smoothstep(${farFilter.separationStartMeters},${farFilter.separationFullMeters},gap);
    support += far;
    distanceSum += gap*far;
  }
  if (support <= 0.) { return visibility; }
  let separation = distanceSum/support;
  let canopy = smoothstep(${farFilter.canopyStartMeters}.,${farFilter.canopyFullMeters}.,separation);
  // Allow for the coarse texel footprint when the projected disc is small.
  let disc = spread*separation*mix(${farFilter.branchRadiusScale},1.,canopy);
  let radius = clamp(disc, .5/size.x, min(border,${farFilter.maximumRadiusTexels}./size.x));
  let threshold = max(${farFilter.separationStartMeters},separation*${farFilter.relativeDepthThreshold});
  let depth = uv.z-threshold/depthMeters;
  var sum = textureSampleCompareLevel(nearShadow,shadowSampler,uv.xy,layer,depth);
  for (var i = 0; i < ${groundFilter.halfDisc.length}; i++) {
    let d = offsets[i]*radius;
    sum += textureSampleCompareLevel(nearShadow,shadowSampler,uv.xy+d,layer,depth)
         + textureSampleCompareLevel(nearShadow,shadowSampler,uv.xy-d,layer,depth);
  }
  // Soften a branch at its projected radius. At larger separations
  // approximate two overlapping layers and preserve existing occlusion.
  let transmission = sum/${2 * groundFilter.halfDisc.length + 1}.;
  let shade = mix(transmission,min(visibility,transmission*transmission),canopy);
  return mix(visibility, shade, coverage*smoothstep(0.,1.,support));
}

fn broadGroundVisibility(point: vec3f, visibility: f32) -> f32 {
  if (shadows.flags.x <= 0.) { return visibility; }
  let layer = i32(shadows.flags.y);
  let p = vec4f(point,1.);
  let current = shadowCoordinates(p,shadows.nearX,shadows.nearY,shadows.nearZ);
  let now = canopyVisibility(current,layer,shadows.nearX.xyz,shadows.nearZ.xyz,visibility);
  if (shadows.flags.z <= 0.) { return now; }
  let previous = shadowCoordinates(p,shadows.previousX,shadows.previousY,shadows.previousZ);
  let prior = canopyVisibility(previous,1-layer,shadows.previousX.xyz,shadows.previousZ.xyz,visibility);
  return mix(now,prior,smoothstep(0.,1.,shadows.flags.z));
}

// Min-filtering every blocker like a contact makes a distant twig
// cast a dark streak. Return the close contact bound separately so
// broad filtering cannot lift a pebble off the surface.
// Return the close bound, broader visibility and support for a local crest.
fn groundShadowVisibility(coordinate: vec3f, normal: vec3f, visibility: f32, coverage: f32) -> vec3f {
  let x = shadows.detailX.xyz;
  let y = shadows.detailY.xyz;
  let z = shadows.detailZ.xyz;
  let size = vec2f(textureDimensions(detailShadow));
  let zScale = length(z);
  let texelMeters = 2.0/(length(x)*size.x);
  let facing = dot(normal,z)/zScale;
  let plane = select(-1.,1.,facing>=0.) * max(abs(facing),${softContact.blocker.minimumPlaneFacing});
  let gradient = vec2f(-dot(normal,x)/dot(x,x),dot(normal,y)/dot(y,y))*zScale/plane;
  let center = vec2i(coordinate.xy*size);
  const tapCount = 5;
  const directions = array<vec2i,tapCount>(vec2i(0),vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1));
  var support = 0.;
  var distanceSum = 0.;
  var contact = 0.;
  for (var i = 0; i < tapCount; i++) {
    let texel = center + directions[i]*${softContact.radiusTexels};
    let offset = vec2f(texel)+.5-coordinate.xy*size;
    let receiver = coordinate.z + dot(gradient,offset/size);
    let gap = 2.*(receiver-textureLoad(detailShadow,texel,0))/zScale;
    let far = smoothstep(${softContact.blocker.fadeStartMeters},${softContact.blocker.fadeEndMeters},gap);
    support += far;
    distanceSum += gap*far;
    let near = smoothstep(${softContact.blocker.separationStartMeters},${softContact.blocker.separationFullMeters},gap);
    contact += near * (1. - far);
  }
  // A lone blocker covers only part of the footprint. Keep full contact
  // where all five plane-adjusted taps agree and filter remote shade below.
  let close = 1. - coverage * (contact / f32(tapCount)) * ${softContact.blocker.strength};
  // Ease the grazing mask only where a close blocker is resolved.
  // Distant foliage in this same footprint must still cast broad shade.
  let crest = saturate(coverage*contact) * (1.-saturate(coverage*support));
  if (support <= 0.) { return vec3f(close,visibility,crest); }
  let radius = clamp(${streetReflectedSun.tangent}*distanceSum/(support*texelMeters),1.,${groundFilter.maxRadiusTexels}.);
  let offsets = array(${discOffsets});
  let depth = coordinate.z-${softContact.depthBias};
  var sum = textureSampleCompareLevel(detailShadow,shadowSampler,coordinate.xy,depth);
  for (var i = 0; i < ${groundFilter.halfDisc.length}; i++) {
    let offset = offsets[i]*radius/size;
    let shift = dot(gradient,offset);
    sum += textureSampleCompareLevel(detailShadow,shadowSampler,coordinate.xy+offset,depth+shift)
         + textureSampleCompareLevel(detailShadow,shadowSampler,coordinate.xy-offset,depth-shift);
  }
  // Retain the broad cascade for blockers outside the close map.
  let weight = coverage*${groundFilter.maxWeight}*smoothstep(0.,${groundFilter.fullSupport},support);
  return vec3f(close,mix(visibility,sum/${2 * groundFilter.halfDisc.length + 1}.,weight),crest);
}

fn softContactVisibility(point: vec3f, normal: vec3f, visibility: f32, depthAware: bool, ground: bool) -> vec2f {
  if (normal.z <= ${softContact.minimumUpNormal} || (!ground && visibility <= 0.0)
      || shadows.detailActive.x == 0.0) {
    return vec2f(visibility,0.);
  }
  let coordinate = shadowCoordinates(vec4f(point, 1.0), shadows.detailX, shadows.detailY, shadows.detailZ);
  let coverage = nearShadowCoverage(coordinate);
  if (coverage <= 0.0) { return vec2f(visibility,0.); }
  if (ground) {
    let local = groundShadowVisibility(coordinate,normal,visibility,coverage);
    let broad = broadGroundVisibility(point,local.y);
    return vec2f(min(local.x,mix(local.y,broad,coverage)),local.z);
  }
  let size = vec2f(textureDimensions(detailShadow));
  var contact = visibility;
  for (var y = -${softContact.radiusTexels}; y <= ${softContact.radiusTexels}; y++) {
    for (var x = -${softContact.radiusTexels}; x <= ${softContact.radiusTexels}; x++) {
      let distanceSquared = x*x + y*y;
      if (distanceSquared > ${softContact.radiusTexels ** 2}) { continue; }
      let offset = vec2f(f32(x), f32(y)) / size;
      let sample = textureSampleCompareLevel(detailShadow, shadowSampler, coordinate.xy + offset,
        coordinate.z - ${softContact.depthBias});
      let weight = exp(-${softContact.falloff} * f32(distanceSquared));
      contact = min(contact, 1.0 - (1.0 - sample)*weight);
    }
  }
  if (!depthAware || contact <= 0.0) { return vec2f(mix(visibility, contact, coverage),0.); }
  let xAxis = shadows.detailX.xyz;
  let yAxis = shadows.detailY.xyz;
  let zAxis = shadows.detailZ.xyz;
  let zScale = length(zAxis);
  let planeFacing = dot(normal, zAxis/zScale);
  if (abs(planeFacing) < ${softContact.blocker.minimumPlaneFacing}) {
    return vec2f(mix(visibility, contact, coverage),0.);
  }
  // Measure separation from the receiver plane at each texel center.
  let gradient = vec2f(-dot(normal,xAxis)/dot(xAxis,xAxis),
    dot(normal,yAxis)/dot(yAxis,yAxis))*zScale/planeFacing;
  let texels = vec2i(size);
  let center = vec2i(coordinate.xy*size);
  var support = 0.0;
  for (var y = -${softContact.blocker.radiusTexels}; y <= ${softContact.blocker.radiusTexels}; y++) {
    for (var x = -${softContact.blocker.radiusTexels}; x <= ${softContact.blocker.radiusTexels}; x++) {
      if (x*x + y*y > ${softContact.blocker.radiusTexels ** 2}) { continue; }
      let texel = center + vec2i(x,y);
      if (any(texel < vec2i(0)) || any(texel >= texels)) { continue; }
      let offset = (vec2f(texel)+.5)/size-coordinate.xy;
      let receiverDepth = coordinate.z + dot(gradient,offset);
      let blockerDepth = textureLoad(detailShadow,texel,0);
      let separation = 2.0*(receiverDepth-blockerDepth)/zScale;
      let nearBlocker = smoothstep(${softContact.blocker.separationStartMeters},${softContact.blocker.separationFullMeters},separation)
        * (1.0-smoothstep(${softContact.blocker.fadeStartMeters},${softContact.blocker.fadeEndMeters},separation));
      let texelOffset = offset*size;
      support += nearBlocker*exp(-${softContact.falloff}*dot(texelOffset,texelOffset));
    }
  }
  let blockerCoverage = smoothstep(${softContact.blocker.supportStart},${softContact.blocker.supportFull},support);
  contact = min(contact, visibility*(1.0-${softContact.blocker.strength}*blockerCoverage));
  return vec2f(mix(visibility, contact, coverage),0.);
}
`;

export const streetWebgpuInstanceTransformShader = `
fn rotateRigid(value: vec3<f32>, rotation: vec4<f32>) -> vec3<f32> {
  let crossTerm=2.0*cross(rotation.xyz,value);
  return value+rotation.w*crossTerm+cross(rotation.xyz,crossTerm);
}
`;

const depthShader = `
${streetWebgpuInstanceTransformShader}
struct ShadowProjection { x: vec4<f32>, y: vec4<f32>, z: vec4<f32>, eyeAndRange: vec4<f32>, viewport:vec4<f32> }
@group(0) @binding(0) var<uniform> shadow: ShadowProjection;
@group(1) @binding(0) var mask: texture_2d<f32>;
@group(1) @binding(1) var maskSampler: sampler;
@group(1) @binding(2) var<uniform> maskInput: vec4<u32>;
struct Vertex { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> }
fn project(point: vec3<f32>, uv: vec2<f32>) -> Vertex {
  let world=vec4(point,1.0);
  return Vertex(vec4(dot(world,shadow.x),dot(world,shadow.y),dot(world,shadow.z)*.5+.5,1.0),uv);
}
fn projectInstance(point: vec3<f32>, uv: vec2<f32>, pivot: vec3<f32>) -> Vertex {
  if (shadow.eyeAndRange.w>0.0&&distance(pivot,shadow.eyeAndRange.xyz)>shadow.eyeAndRange.w) {
    return Vertex(vec4(2.0,0.0,0.0,1.0),uv);
  }
  return project(point+pivot,uv);
}
@vertex fn ordinary(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>) -> Vertex {
  return project(point.xyz,uv);
}
@vertex fn rigid(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>, @location(4) pivot: vec3<f32>,
  @location(5) rotation: vec4<f32>, @location(6) scale: vec2<f32>) -> Vertex {
  return projectInstance(rotateRigid(point.xyz*scale.xxy,rotation),uv,pivot);
}
${branchWindShader}
@vertex fn affine(@location(0) point: vec4<f32>, @location(1) uv: vec2<f32>,
  @location(2) normal: vec4f, @location(3) tint: vec4f, @location(4) pivot: vec3<f32>,
  @location(5) x: vec3<f32>, @location(6) y: vec3<f32>, @location(7) z: vec3<f32>) -> Vertex {
  let basis = transpose(mat3x3(x,y,z));
  // View-aligned flower tips are absent from the cascade pass. Their
  // fixed stems share the draw and still cast ordinary cutout shadows.
  if (facingGrass(point.w)) { return Vertex(vec4f(2.,0.,0.,1.),uv); }
  let offset = plantOffset(point,basis,tint,normal,shadow.viewport.zw,pivot,vec4f(0.));
  return projectInstance(offset,uv,pivot);
}
@vertex fn affineNormal(@location(0) point: vec4f, @location(1) uv: vec2f,
  @location(2) normal: vec4f, @location(3) tint: vec4f, @location(4) pivot: vec3f,
  @location(5) x: vec3f, @location(6) y: vec3f, @location(7) z: vec3f,
  @location(8) tangent: vec4f) -> Vertex {
  let basis = transpose(mat3x3(x,y,z));
  if (facingGrass(point.w)) { return Vertex(vec4f(2.,0.,0.,1.),uv); }
  let offset = plantOffset(point,basis,tint,normal,shadow.viewport.zw,pivot,tangent);
  return projectInstance(offset,uv,pivot);
}
override shadowAlpha: f32 = ${streetDiffuseCutoutAlpha};
@fragment fn cutout(vertex: Vertex) {
  let sample=textureSample(mask,maskSampler,vertex.uv);
  let redMask = maskInput.x == ${streetWebgpuRedShadowMaskFlag}u;
  if (select(sample.a, sample.r, redMask) < select(shadowAlpha, ${streetDiffuseCutoutAlpha}, redMask)) { discard; }
}
${streetWebgpuCanopyShadowShader}
`;

export const streetWebgpuRigidVertexBuffer: GPUVertexBufferLayout = {
  arrayStride: streetRigidInstanceLayout.strideBytes,
  stepMode: "instance",
  attributes: [
    {
      shaderLocation: 4,
      format: "float32x3",
      offset: streetRigidInstanceLayout.positionOffsetBytes,
    },
    {
      shaderLocation: 5,
      format: "float32x4",
      offset: streetRigidInstanceLayout.rotationOffsetBytes,
    },
    { shaderLocation: 6, format: "float32x2", offset: streetRigidInstanceLayout.scaleOffsetBytes },
  ],
};
export const streetWebgpuAffineVertexBuffer: GPUVertexBufferLayout = {
  arrayStride: streetAffineInstanceLayout.strideBytes,
  stepMode: "instance",
  attributes: [
    {
      shaderLocation: 4,
      format: "float32x3",
      offset: streetAffineInstanceLayout.positionOffsetBytes,
    },
    ...streetAffineInstanceLayout.rowOffsetBytes.map((offset, row) => ({
      shaderLocation: 5 + row,
      format: "float32x3" as const,
      offset,
    })),
  ],
};

export const streetWebgpuCanopyShapeBuffer: GPUVertexBufferLayout = {
  arrayStride: streetWebgpuPropTangentStrideBytes,
  attributes: [{ shaderLocation: 8, format: "snorm16x4", offset: 0 }],
};

type ShadowInstanceMode = "ordinary" | "rigid" | "affine" | "affineNormal";
type ShadowGeometry = {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  indexFormat: GPUIndexFormat;
  poses?: GPUBuffer;
  tangents?: GPUBuffer;
};
export type StreetWebgpuShadowCaster = {
  mesh: StreetChunk;
  first: number;
  count: number;
  mask: StreetTextureHandle | null;
  ranges?: readonly Pick<InstanceTile, "first" | "count">[];
  range: number;
  maskDistance?: number;
  canopy?: true;
  shadowFootprint?: number;
  selection?: ShadowSelectionSource;
  lipCommand?: TerrainLipCommand;
  plantCommand?: import("./street-webgpu-plant-levels.hot").PlantLevelCommand;
};
type ResolvedShadowCaster = { geometry: ShadowGeometry; mask?: GPUBindGroup };
type ResolveShadowCaster = (caster: StreetWebgpuShadowCaster) => ResolvedShadowCaster | undefined;
type NearShadowLayer = Readonly<{
  target: StreetShadowTarget;
  axes: number[][];
  eye: StreetStreamView["eye"];
}>;
type NearShadowRestoration = {
  layer: NearShadowLayer;
  packets: { caster: StreetWebgpuShadowCaster; resolved: ResolvedShadowCaster }[];
  stock?: {
    casters: StreetWebgpuShadowCaster[];
    foliageShadowHandoff: boolean;
  };
  unavailable: () => void;
};
export type StreetNearShadowOmission = {
  excludedRanges(
    caster: StreetWebgpuShadowCaster,
    axes: number[][],
    size: number,
  ): readonly StreetInstanceRange[] | undefined;
  unavailable(): void;
};
type ShadowCast = {
  target: StreetShadowTarget;
  axes: number[][];
  eye: StreetStreamView["eye"];
  casters: StreetWebgpuShadowCaster[];
  residents?: ReadonlyMap<StreetChunk, GpuGeometry>;
};
type ProjectionStorage = {
  projection?: { buffer: GPUBuffer; group: GPUBindGroup; capacity: number };
};
type DepthTarget = ProjectionStorage & {
  texture: GPUTexture;
  size: number;
  sample: GPUTextureView;
  layers: GPUTextureView[];
  axes: (number[][] | undefined)[];
};

export class StreetWebgpuShadows {
  private plantWind?: readonly [number, number];
  private near: DepthTarget;
  private distant: DepthTarget;
  private detail?: DepthTarget;
  private overhead?: DepthTarget;
  private terrainLips?: DepthTarget;
  private lipPipeline?: GPUComputePipeline | null;
  lipSelection?: StreetTerrainLipSelection;
  private sampleGroup?: GPUBindGroup;
  private readonly pending = new Map<boolean | "detail" | "overhead" | "terrainLips", ShadowCast>();
  private readonly nearLayers: (NearShadowLayer | undefined)[] = [];
  private readonly nearRestorations = new Map<number, NearShadowRestoration>();
  private readonly scopedNearOmissions = new Map<
    number,
    NearShadowRestoration & {
      proof: StreetNearShadowOmission;
    }
  >();
  private readonly restorationUniforms: ProjectionStorage[] = [{}, {}];
  private readonly pairedVegetation = new WeakMap<StreetChunk, WeakMap<StreetChunk, boolean>>();
  private readonly sampling: GPUBuffer;
  private readonly samplingUpdates = new StreetBufferUpdates();
  private readonly values: Float32Array<ArrayBuffer>;
  private readonly projectionStride: number;
  private readonly comparison: GPUSampler;

  private constructor(
    private readonly device: GPUDevice,
    private readonly motionField: StreetWebgpuMotionField,
    readonly samplingLayout: GPUBindGroupLayout,
    private readonly projectionLayout: GPUBindGroupLayout,
    private readonly pipelines: ReadonlyMap<ShadowInstanceMode, ShadowPipelines>,
    private readonly canopyPipeline: GPURenderPipeline,
    readonly usesLocalDetail: boolean,
    readonly usesOverheadOcclusion: boolean,
    readonly supportsTerrainLipShadows: boolean,
    readonly selection?: StreetShadowSelection,
  ) {
    const alignment = device.limits.minUniformBufferOffsetAlignment;
    this.projectionStride =
      Math.ceil((projectionFloats * Float32Array.BYTES_PER_ELEMENT) / alignment) * alignment;
    this.near = this.makeDepth(1, false);
    this.distant = this.makeDepth(1, true);
    this.values = new Float32Array(
      samplingFloats +
        (Number(usesLocalDetail) + Number(usesOverheadOcclusion)) * auxiliarySamplingFloats,
    );
    if (usesOverheadOcclusion) this.overhead = this.makeDepth(1, true);
    if (usesLocalDetail) this.detail = this.makeDepth(1, true);
    if (supportsTerrainLipShadows) this.terrainLips = this.makeDepth(1, true);
    this.sampling = device.createBuffer({
      label: "Explore shadow receiver uniforms",
      size: this.values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.comparison = device.createSampler({
      compare: "less-equal",
      minFilter: "linear",
      magFilter: "linear",
    });
  }

  static async create(
    device: GPUDevice,
    motionField: StreetWebgpuMotionField,
    maskLayout: GPUBindGroupLayout,
    localDetail = false,
    overheadOcclusion = false,
    terrainLipShadows = false,
    onStartup?: (progress: StreetWebgpuStartup) => void,
    compilePipeline = streetWebgpuStartupCompiler(device),
  ) {
    const shadows = streetWebgpuStartupBatch("Compiling shadow shaders", onStartup);
    const projectionLayout = device.createBindGroupLayout({
      entries: [
        ...motionFieldLayout(),
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX,
          buffer: {
            type: "uniform",
            hasDynamicOffset: true,
            minBindingSize: projectionFloats * Float32Array.BYTES_PER_ELEMENT,
          },
        },
      ],
    });
    const samplingLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: depthBindings.uniform,
          visibility: GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
        {
          binding: depthBindings.near,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "depth", viewDimension: "2d-array" },
        },
        {
          binding: depthBindings.distant,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "depth", viewDimension: "2d" },
        },
        {
          binding: depthBindings.sampler,
          visibility: GPUShaderStage.FRAGMENT,
          sampler: { type: "comparison" },
        },
        ...[
          ...(localDetail ? [depthBindings.detail] : []),
          ...(overheadOcclusion ? [depthBindings.overhead] : []),
          ...(terrainLipShadows ? [depthBindings.terrainLips] : []),
        ].map((binding): GPUBindGroupLayoutEntry => ({
          binding,
          visibility: GPUShaderStage.FRAGMENT,
          texture: { sampleType: "depth", viewDimension: "2d" },
        })),
      ],
    });
    const module = device.createShaderModule({
      label: "Explore sun shadow caster",
      code: depthShader,
    });
    const castLayout = device.createPipelineLayout({
      bindGroupLayouts: [projectionLayout, maskLayout],
    });
    const opaqueLayout = device.createPipelineLayout({ bindGroupLayouts: [projectionLayout] });
    const vertexData: GPUVertexBufferLayout = {
      arrayStride: streetWebgpuVertexLayout.strideBytes,
      attributes: [
        {
          shaderLocation: 0,
          format: "float32x4",
          offset: streetWebgpuVertexLayout.pointOffsetBytes,
        },
        { shaderLocation: 1, format: "float32x2", offset: streetWebgpuVertexLayout.uvOffsetBytes },
      ],
    };
    const depthStencil: GPUDepthStencilState = {
      format: shadowFormat,
      depthWriteEnabled: true,
      depthCompare: "less",
      depthBias: streetShadowMap.depthBias,
      depthBiasSlopeScale: streetShadowMap.slopeBias,
    };
    const canopy = compilePipeline({
      label: "Explore canopy reprojected shadow depth",
      layout: castLayout,
      vertex: {
        module,
        entryPoint: "canopyShadow",
        buffers: [vertexData, streetWebgpuAffineVertexBuffer, streetWebgpuCanopyShapeBuffer],
      },
      fragment: { module, entryPoint: "canopyShadowDepth", targets: [] },
      primitive: { topology: "triangle-list" },
      depthStencil,
    });
    const variants = Promise.all(
      (["ordinary", "rigid", "affine", "affineNormal"] as const).map(async (mode) => {
        const affine = mode === "affine" || mode === "affineNormal";
        const instances = affine
          ? streetWebgpuAffineVertexBuffer
          : mode === "rigid"
            ? streetWebgpuRigidVertexBuffer
            : undefined;
        const buffers: GPUVertexBufferLayout[] = [
          affine
            ? {
                ...vertexData,
                attributes: [
                  ...vertexData.attributes,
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
              }
            : vertexData,
        ];
        if (instances) buffers.push(instances);
        if (mode === "affineNormal") buffers.push(streetWebgpuCanopyShapeBuffer);
        const build = (cutoff?: number) =>
          compilePipeline({
            label: `Explore ${mode} shadow ${cutoff ? "cutout" : "depth"}`,
            layout: cutoff ? castLayout : opaqueLayout,
            vertex: { module, entryPoint: mode, buffers },
            fragment: cutoff
              ? { module, entryPoint: "cutout", targets: [], constants: { shadowAlpha: cutoff } }
              : undefined,
            primitive: { topology: "triangle-list" },
            depthStencil,
          });
        const { cutoff, treeGain } = plantShadowCoverage;
        const [depth, cutout, tree] = await Promise.all([
          shadows.track("solid objects", build()),
          shadows.track("objects with cutouts", build(affine ? cutoff : streetDiffuseCutoutAlpha)),
          affine ? shadows.track("trees", build(cutoff / treeGain)) : undefined,
        ]);
        return [mode, { depth, cutout, treeCutout: tree ?? cutout }] as const;
      }),
    );
    const [resolved, canopyPipeline, selection] = await shadows.all([
      variants,
      shadows.track("tree canopies", canopy),
      rendererReview.shadowSelection
        ? shadows.track(
            "caster selection",
            shadowSelectionPipelines(device).catch(() => undefined),
          )
        : undefined,
    ]);
    return new StreetWebgpuShadows(
      device,
      motionField,
      samplingLayout,
      projectionLayout,
      new Map(resolved),
      canopyPipeline,
      localDetail,
      overheadOcclusion,
      terrainLipShadows,
      selection && new StreetShadowSelection(device, selection),
    );
  }

  terrainLipDraw(pairs: Uint32Array<ArrayBuffer>, eye: StreetStreamView["eye"], first: number) {
    // Terrain lips are optional. Compile on the first qualifying cell and
    // keep direct draws until the pipeline is ready or if compilation fails.
    if (this.lipPipeline === undefined) {
      this.lipPipeline = null;
      void createTerrainLipPipeline(this.device).then(
        (pipeline) => {
          this.lipPipeline = pipeline;
        },
        () => {},
      );
    }
    if (!this.lipPipeline) return;
    return (this.lipSelection ??= new StreetTerrainLipSelection(this.device, this.lipPipeline)).add(
      pairs,
      eye,
      first,
    );
  }

  queue(cast: ShadowCast) {
    if (cast.target.terrainLips && cast.casters.length === 0) {
      this.pending.delete("terrainLips");
      if (this.terrainLips) this.terrainLips.axes[0] = undefined;
      return;
    }
    this.pending.set(
      cast.target.terrainLips
        ? "terrainLips"
        : cast.target.overhead
          ? "overhead"
          : cast.target.detail
            ? "detail"
            : cast.target.distant,
      cast,
    );
  }

  retainedNearLayer(layer: number) {
    return this.nearLayers[layer];
  }

  private restorableNearCaster(caster: StreetWebgpuShadowCaster) {
    const { mesh } = caster;
    return (
      mesh.kind === "foliage" &&
      mesh.instances?.affine &&
      !mesh.vegetationLod &&
      !mesh.packedSlodCenter &&
      !caster.canopy
    );
  }

  // Add back the omitted packets from this exact raster generation.
  queueNearRestoration({ layer, packets, stock, unavailable }: NearShadowRestoration) {
    const index = layer.target.layer;
    if (
      this.nearLayers[index] !== layer ||
      this.nearRestorations.has(index) ||
      packets.length === 0 ||
      packets.length > streetNearShadowRestorationSpanLimit ||
      packets.some(
        ({ caster, resolved }) =>
          !this.restorableNearCaster(caster) || Boolean(caster.mask) !== Boolean(resolved.mask),
      )
    )
      return false;
    this.nearRestorations.set(index, {
      layer,
      packets: packets.map(({ caster, resolved }) => ({
        caster,
        resolved: { geometry: { ...resolved.geometry }, mask: resolved.mask },
      })),
      stock,
      unavailable,
    });
    return true;
  }

  private makeDepth(size: number, distant: boolean): DepthTarget {
    const count = distant ? 1 : 2;
    const texture = this.device.createTexture({
      label: distant ? "Explore distant sun shadow" : "Explore near sun shadow",
      size: [size, size, count],
      format: shadowFormat,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    return {
      texture,
      size,
      sample: texture.createView({ dimension: distant ? "2d" : "2d-array" }),
      axes: new Array(count),
      layers: Array.from({ length: count }, (_, layer) =>
        texture.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1 }),
      ),
    };
  }

  private projection(target: ProjectionStorage, count: number) {
    if (target.projection && target.projection.capacity >= count) return target.projection;
    target.projection?.buffer.destroy();
    const capacity = 2 ** Math.ceil(Math.log2(count));
    const buffer = this.device.createBuffer({
      label: "Explore shadow caster uniforms",
      size: capacity * this.projectionStride,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const group = this.device.createBindGroup({
      layout: this.projectionLayout,
      entries: [
        ...this.motionField.entries,
        {
          binding: 0,
          resource: { buffer, size: projectionFloats * Float32Array.BYTES_PER_ELEMENT },
        },
      ],
    });
    return (target.projection = { capacity, buffer, group });
  }

  paint(
    encoder: GPUCommandEncoder,
    resolve: ResolveShadowCaster,
    foliageShadowHandoff: boolean,
    proof?: StreetNearShadowOmission,
    plantWind?: readonly [number, number],
  ) {
    this.plantWind = plantWind;
    const replaceUnrestorableLayer = ({ layer, stock, unavailable }: NearShadowRestoration) => {
      const index = layer.target.layer;
      if (this.nearLayers[index] === layer) {
        // A different buffer or mask can also change depth already written by
        // the retained portion. Clear and redraw the original full selection.
        if (stock) {
          this.paintCascade(
            encoder,
            layer.target,
            layer.axes,
            stock.casters,
            layer.eye,
            resolve,
            stock.foliageShadowHandoff,
            { load: false, uniforms: this.restorationUniforms[index] },
          );
        } else {
          this.near.axes[index] = undefined;
          this.nearLayers[index] = undefined;
        }
      }
      unavailable();
    };
    this.selection?.beginFrame();
    this.lipSelection?.encode(encoder);
    for (const { target, axes, casters, eye, residents } of this.pending.values()) {
      const near = !target.distant && !target.detail && !target.overhead && !target.terrainLips;
      if (near) this.scopedNearOmissions.delete(target.layer);
      if (!near || !proof) {
        this.paintCascade(
          encoder,
          target,
          axes,
          casters,
          eye,
          resolve,
          foliageShadowHandoff,
          undefined,
          residents,
        );
        continue;
      }
      const packets: NearShadowRestoration["packets"] = [];
      const retained = casters.flatMap((caster) => {
        if (
          packets.length === streetNearShadowRestorationSpanLimit ||
          !this.restorableNearCaster(caster)
        )
          return [caster];
        const ranges = proof.excludedRanges(caster, axes, target.size);
        if (!ranges?.length) return [caster];
        const count = caster.mesh.instances!.poses.length / streetAffineInstanceLayout.strideFloats;
        const trimmed = trimStreetShadowInstanceRanges(caster.ranges, count, ranges);
        if (!trimmed) return [caster];
        const resolved = resolve(caster);
        if (!resolved || Boolean(caster.mask) !== Boolean(resolved.mask)) return [caster];
        packets.push({
          caster: { ...caster, ranges: trimmed.omitted },
          resolved: { geometry: { ...resolved.geometry }, mask: resolved.mask },
        });
        return trimmed.retained.length ? [{ ...caster, ranges: trimmed.retained }] : [];
      });
      // A clear-only map would lose the ordinary cascade's sample identity.
      if (!retained.length) {
        this.paintCascade(encoder, target, axes, casters, eye, resolve, foliageShadowHandoff);
        continue;
      }
      this.paintCascade(encoder, target, axes, retained, eye, resolve, foliageShadowHandoff);
      if (!packets.length) continue;
      // The pass cleared this layer. Its empty depth may be the exact
      // candidate-free result even when no other geometry has resolved yet.
      const index = target.layer;
      this.near.axes[index] = axes;
      const layer = (this.nearLayers[index] ??= { target, axes, eye });
      this.scopedNearOmissions.set(index, {
        layer,
        packets,
        stock: { casters, foliageShadowHandoff },
        proof,
        unavailable: proof.unavailable,
      });
    }
    this.pending.clear();
    for (const [index, omission] of this.scopedNearOmissions) {
      if (this.nearLayers[index] !== omission.layer) {
        this.scopedNearOmissions.delete(index);
      } else if (proof !== omission.proof) {
        this.scopedNearOmissions.delete(index);
        if (!this.queueNearRestoration(omission)) replaceUnrestorableLayer(omission);
      }
    }
    if (!this.nearRestorations.size) return;
    const restorations = [...this.nearRestorations];
    this.nearRestorations.clear();
    for (const [index, restoration] of restorations) {
      const { layer, packets, unavailable } = restoration;
      // A regular clear/repaint wins over a pending additive pass.
      if (this.nearLayers[index] !== layer) {
        if (!this.nearLayers[index]) unavailable();
        continue;
      }
      const resolved = new Map<StreetWebgpuShadowCaster, ResolvedShadowCaster>();
      for (const { caster, resolved: prior } of packets) {
        const live = resolve(caster);
        if (
          !live ||
          live.geometry.vertices !== prior.geometry.vertices ||
          live.geometry.indices !== prior.geometry.indices ||
          live.geometry.indexFormat !== prior.geometry.indexFormat ||
          live.geometry.poses !== prior.geometry.poses ||
          live.mask !== prior.mask
        )
          break;
        resolved.set(caster, live);
      }
      if (resolved.size !== packets.length) {
        replaceUnrestorableLayer(restoration);
        continue;
      }
      this.paintCascade(
        encoder,
        layer.target,
        layer.axes,
        packets.map(({ caster }) => caster),
        layer.eye,
        (caster) => resolved.get(caster),
        false,
        { load: true, uniforms: this.restorationUniforms[index] },
      );
    }
  }

  private pairedAffines(parent: StreetChunk, child: StreetChunk, count: number) {
    let matches = this.pairedVegetation.get(child);
    if (!matches) {
      matches = new WeakMap();
      this.pairedVegetation.set(child, matches);
    }
    let paired = matches.get(parent);
    if (paired === undefined) {
      paired = sameVegetationAffinesByOrdinal(parent.instances, child.instances, count);
      matches.set(parent, paired);
    }
    return paired;
  }

  private readyVegetationCoverage(
    casters: readonly StreetWebgpuShadowCaster[],
    insideRange: (poses: Float32Array, offset: number, limit: number) => boolean,
    resolve: ResolveShadowCaster,
  ) {
    const parents = new Map<string, StreetChunk>();
    for (const { mesh, canopy } of casters)
      if (canopy && mesh.vegetationLod?.fallback) parents.set(mesh.vegetationLod.key, mesh);
    if (!parents.size) return;

    const children = new Map<StreetChunk, StreetWebgpuShadowCaster[]>();
    for (const caster of casters) {
      const { mesh, canopy } = caster;
      const lod = mesh.vegetationLod;
      if (canopy || mesh.kind !== "foliage" || lod?.parentInstance !== -1 || !lod.parent) continue;
      const parent = parents.get(lod.parent);
      if (
        parent &&
        lod.level < parent.vegetationLod!.level &&
        this.pairedAffines(parent, mesh, lod.count)
      ) {
        const group = children.get(mesh);
        if (group) group.push(caster);
        else children.set(mesh, [caster]);
      }
    }

    const coverage = new Map<StreetChunk, Set<number>>();
    for (const [mesh, group] of children) {
      const parent = parents.get(mesh.vegetationLod!.parent!)!;
      let covered = coverage.get(parent);
      if (!covered) coverage.set(parent, (covered = new Set()));
      coverPlantShadowInstances(mesh, group, covered, insideRange, resolve);
    }
    return coverage;
  }

  private paintCascade(
    encoder: GPUCommandEncoder,
    target: StreetShadowTarget,
    axes: number[][],
    casters: StreetWebgpuShadowCaster[],
    eye: StreetStreamView["eye"],
    resolve: ResolveShadowCaster,
    foliageShadowHandoff: boolean,
    recovery?: { load: boolean; uniforms: ProjectionStorage },
    residents?: ReadonlyMap<StreetChunk, GpuGeometry>,
  ) {
    let depth = target.terrainLips
      ? this.terrainLips
      : target.overhead
        ? this.overhead
        : target.detail
          ? this.detail
          : target.distant
            ? this.distant
            : this.near;
    if (!depth) return;
    const near = depth === this.near;
    if (depth.size !== target.size) {
      if (recovery) return;
      depth.texture.destroy();
      depth.projection?.buffer.destroy();
      depth = this.makeDepth(
        target.size,
        target.distant || Boolean(target.detail || target.overhead),
      );
      if (target.terrainLips) this.terrainLips = depth;
      else if (target.overhead) this.overhead = depth;
      else if (target.detail) this.detail = depth;
      else if (target.distant) this.distant = depth;
      else {
        this.near = depth;
        this.nearLayers.length = 0;
      }
      this.sampleGroup = undefined;
    }
    const ranges = new Map<number, number>([[0, 0]]);
    for (const { range } of casters)
      if (!ranges.has(range)) ranges.set(range, ranges.size * this.projectionStride);
    const uniforms = this.projection(recovery?.uniforms ?? depth, ranges.size);
    const data = new Float32Array(
      (ranges.size * this.projectionStride) / Float32Array.BYTES_PER_ELEMENT,
    );
    for (const [range, offset] of ranges) {
      const index = offset / Float32Array.BYTES_PER_ELEMENT;
      for (const [row, axis] of axes.entries()) data.set(axis, index + row * 4);
      data.set(eye, index + 12);
      data[index + 15] = range;
      data[index + 16] = target.size;
      if (this.plantWind) data.set(this.plantWind, index + 18);
    }
    this.device.queue.writeBuffer(uniforms.buffer, 0, data);
    const selection =
      residents &&
      !target.terrainLips &&
      this.selection?.encode(encoder, target, axes, casters, residents)
        ? this.selection
        : undefined;
    const pass = encoder.beginRenderPass({
      label: target.terrainLips
        ? "Explore terrain edge shadows"
        : target.overhead
          ? "Explore overhead occlusion"
          : target.detail
            ? "Explore local sun shadow"
            : target.distant
              ? "Explore distant sun shadow"
              : "Explore near sun shadow",
      colorAttachments: [],
      depthStencilAttachment: {
        view: depth.layers[target.layer],
        depthClearValue: 1,
        depthLoadOp: recovery?.load ? "load" : "clear",
        depthStoreOp: "store",
      },
    });
    let pipeline: GPURenderPipeline | undefined,
      geometry: ShadowGeometry | undefined,
      boundPoses: GPUBuffer | undefined,
      boundPoseOffset = 0,
      mask: GPUBindGroup | undefined,
      offset = -1,
      draws = 0;
    const trimNearInstances = !target.distant;
    const eyeX = Math.fround(eye[0]);
    const eyeY = Math.fround(eye[1]);
    const eyeZ = Math.fround(eye[2]);
    const outsideRange = (poses: Float32Array, offset: number, limit: number) => {
      const dx = poses[offset] - eyeX;
      const dy = poses[offset + 1] - eyeY;
      const dz = poses[offset + 2] - eyeZ;
      return dx * dx + dy * dy + dz * dz > limit;
    };
    const resolvedChildren = new Map<StreetWebgpuShadowCaster, ReturnType<ResolveShadowCaster>>();
    const coverage =
      foliageShadowHandoff && !target.overhead && !target.distant
        ? this.readyVegetationCoverage(
            casters,
            (poses, offset, limit) => !outsideRange(poses, offset, limit),
            (caster) => {
              const resolved = resolve(caster);
              resolvedChildren.set(caster, resolved);
              return resolved;
            },
          )
        : undefined;
    for (let index = 0; index < casters.length; index++) {
      const caster = casters[index];
      const { first, count, mesh } = caster,
        instances = mesh.instances;
      let instanceRanges = caster.ranges;
      const row = caster.selection ? (selection?.row(index) ?? -1) : -1;
      if (caster.selection && (row < 0 || !draws)) {
        const coverage = shadowSelectionCoverage(caster.selection, axes, row >= 0);
        if (!coverage) continue;
        if (coverage !== true) instanceRanges = coverage;
      }
      const covered = caster.canopy ? coverage?.get(mesh) : undefined;
      if (covered?.size && instances?.ordinals) {
        instanceRanges = uncoveredVegetationRanges(
          instanceRanges ?? [{ first: 0, count: instances.ordinals.length }],
          instances.ordinals,
          covered,
        );
        if (!instanceRanges.length) continue;
      }
      const resolved = resolvedChildren.has(caster)
        ? resolvedChildren.get(caster)
        : resolve(caster);
      if (!resolved) continue;
      const motionTangent = instances?.affine && this.plantWind && resolved.geometry.tangents;
      const mode = motionTangent
        ? "affineNormal"
        : instances?.affine
          ? "affine"
          : instances
            ? "rigid"
            : "ordinary";
      const variants = this.pipelines.get(mode)!;
      // Woody batches carry source ordinals for matching their imposters.
      const cutout = instances?.ordinals ? variants.treeCutout : variants.cutout;
      const next = caster.canopy ? this.canopyPipeline : caster.mask ? cutout : variants.depth;
      if (next !== pipeline) {
        pass.setPipeline(next);
        pipeline = next;
        mask = undefined;
      }
      if (caster.canopy || motionTangent) pass.setVertexBuffer(2, resolved.geometry.tangents!);
      if (resolved.geometry !== geometry) {
        geometry = resolved.geometry;
        pass.setVertexBuffer(0, geometry.vertices);
        if (!caster.lipCommand) pass.setIndexBuffer(geometry.indices, geometry.indexFormat);
      }
      if (geometry.poses) {
        const compacted = row >= 0 && caster.selection?.tiles;
        const poses = compacted ? selection!.poses : (caster.plantCommand?.poses ?? geometry.poses);
        const poseOffset = compacted ? selection!.poseOffset(row) : 0;
        if (poses !== boundPoses || poseOffset !== boundPoseOffset) {
          pass.setVertexBuffer(1, poses, poseOffset);
          boundPoses = poses;
          boundPoseOffset = poseOffset;
        }
      }
      const nextOffset = ranges.get(caster.range)!;
      if (nextOffset !== offset) {
        offset = nextOffset;
        pass.setBindGroup(0, uniforms.group, [offset]);
      }
      if (resolved.mask && resolved.mask !== mask) {
        mask = resolved.mask;
        pass.setBindGroup(1, mask);
      }
      if (caster.lipCommand) {
        const { indices, commands, offset } = caster.lipCommand;
        pass.setIndexBuffer(indices, "uint32");
        pass.drawIndexedIndirect(commands, offset);
        geometry = undefined;
        draws++;
        continue;
      }
      if (caster.plantCommand) {
        const { commands, offset } = caster.plantCommand;
        pass.drawIndexedIndirect(commands, offset);
        draws++;
        continue;
      }
      if (row >= 0) {
        pass.drawIndexedIndirect(selection!.commands, row * streetShadowSelection.commandBytes);
        draws++;
        continue;
      }
      const stride = instances?.affine
        ? streetAffineInstanceLayout.strideFloats
        : streetRigidInstanceLayout.strideFloats;
      const poseCount = instances ? instances.poses.length / stride : 1;
      if (trimNearInstances && instances && Number.isInteger(poseCount)) {
        const range = Math.fround(caster.range);
        if (range > 0 && Number.isFinite(range)) {
          const paddedRange =
            range +
            Math.max(
              streetWebgpuShadowRangePadding.absoluteMeters,
              range * streetWebgpuShadowRangePadding.relative,
            );
          const limit = paddedRange * paddedRange;
          const ranges = instanceRanges;
          const rangeCount = ranges?.length ?? 1;
          // Trim only range ends. Interior rejections still use the shader, and
          // the remaining poses keep their original instance indices and order.
          for (let index = 0; index < rangeCount; index++) {
            const selected = ranges?.[index];
            let start = selected?.first ?? 0;
            let end = start + (selected?.count ?? poseCount);
            while (start < end && outsideRange(instances.poses, start * stride, limit)) start++;
            while (end > start && outsideRange(instances.poses, (end - 1) * stride, limit)) end--;
            if (end > start) pass.drawIndexed(count, end - start, first, 0, start);
            // Preserve cascade validity when all original draws clipped.
            draws++;
          }
          continue;
        }
      }
      if (instances && instanceRanges) {
        for (const range of instanceRanges) {
          pass.drawIndexed(count, range.count, first, 0, range.first);
          draws++;
        }
      } else {
        pass.drawIndexed(count, poseCount, first);
        draws++;
      }
    }
    pass.end();
    if (!recovery?.load) {
      depth.axes[target.layer] = draws ? axes : undefined;
      if (near) this.nearLayers[target.layer] = draws ? { target, axes, eye } : undefined;
    }
  }

  bindings(
    near: StreetShadowSample | undefined,
    distant: StreetShadowSample | undefined,
    detail?: StreetShadowSample,
    overhead?: StreetShadowSample,
    terrainLipShadows = false,
    localDetail = true,
  ) {
    const values = this.values;
    values.fill(0);
    const writeAxes = (axes: number[][], offset: number) => {
      for (const [i, axis] of axes.entries()) values.set(axis, offset + i * 4);
    };
    if (near && this.near.axes[near.layer] === near.axes) {
      writeAxes(near.axes, 0);
      values[36] = 1;
      values[37] = near.layer;
      if (
        near.previousAxes &&
        near.previousWeight > 0 &&
        this.near.axes[1 - near.layer] === near.previousAxes
      ) {
        writeAxes(near.previousAxes, 12);
        values[38] = near.previousWeight;
      }
    }
    if (distant && this.distant.axes[0] === distant.axes) {
      writeAxes(distant.axes, 24);
      values[39] = 1;
    }
    if (detail && this.detail?.axes[0] === detail.axes) {
      values[samplingFloats] = Number(localDetail);
      writeAxes(detail.axes, samplingFloats + 4);
    }
    if (terrainLipShadows && detail && this.terrainLips?.axes[0] === detail.axes) {
      values[samplingFloats + 1] = 1;
      writeAxes(detail.axes, samplingFloats + 4);
    }
    if (overhead && this.overhead?.axes[0] === overhead.axes) {
      const offset = samplingFloats + (this.usesLocalDetail ? auxiliarySamplingFloats : 0);
      values[offset] = overhead.overheadWeight ?? 1;
      writeAxes(overhead.axes, offset + 4);
    }
    this.samplingUpdates.write(this.device.queue, this.sampling, values);
    return (this.sampleGroup ??= this.device.createBindGroup({
      layout: this.samplingLayout,
      entries: [
        { binding: depthBindings.uniform, resource: { buffer: this.sampling } },
        { binding: depthBindings.near, resource: this.near.sample },
        { binding: depthBindings.distant, resource: this.distant.sample },
        { binding: depthBindings.sampler, resource: this.comparison },
        ...(this.detail ? [{ binding: depthBindings.detail, resource: this.detail.sample }] : []),
        ...(this.terrainLips
          ? [{ binding: depthBindings.terrainLips, resource: this.terrainLips.sample }]
          : []),
        ...(this.overhead
          ? [{ binding: depthBindings.overhead, resource: this.overhead.sample }]
          : []),
      ],
    }));
  }
}

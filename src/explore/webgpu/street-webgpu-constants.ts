import { streetPlacedNormals } from "../assets/street-drawable-constants";
import { streetSkylineDepthBias } from "../world/street-stencil-constants";
import { terrainVegetationNoise } from "../materials/street-material-constants";
import { streetSkyIrradiance, streetSolarTransmittance } from "../environment/street-sky-constants";
// SDR filmic response, simplified for a zero black offset. Both curves
// operate on linear light before the final display transfer.
export const streetDisplay = {
  originalShoulder: 0.24,
  whitePoint: 11.2,
  shoulderStrength: 0.22,
  linearStrength: 0.3,
  linearAngle: 0.1,
  toeStrength: 0.2,
  toeDenominator: 0.3,
} as const;

// Group 0 reserves one extra vec4 only in the Vite shader editing mode.
export const streetWebgpuLiveValueBinding = 13;

// Vertex-only slots shared by camera and shadow caster layouts.
export const streetMotionBindings = {
  texture: 9,
  sampler: 10,
  controls: 11,
  // Zero is the initial uniform and keeps the steady field active.
  phaseOffset: 1,
  // Two vec4s hold the local origin, phase and plant response factors.
  controlFloats: 8,
} as const;

export const streetWebgpuRendererParameter = "exploreRenderer";
// Approximate the exterior glass reflection from the lighting packet while
// the room behind the pane streams in and after its textures are resident.
export const streetWindowReflection = {
  reflectanceAtNormal: 0.04,
  grazingGain: 0.53,
  horizonStart: -0.22,
  horizonEnd: 0.08,
} as const;
// Dry dielectric approximation for ground surfaces without a resolved roughness channel.
export const streetGroundSunReflection = {
  reflectanceAtNormal: 0.04,
  perceptualRoughness: 0.8,
  // A perfectly smooth input must still yield a finite GGX distribution.
  minimumAlpha: 0.001,
} as const;
// Daylight reflected disc for the default sky size and unit reflection scale.
const solarHalfAngle = 2 * Math.atan(0.0125);
export const streetReflectedSun = {
  tangent: Math.tan(solarHalfAngle),
  cosine: Math.cos(solarHalfAngle),
  minimumRoughness: Math.min(0.03, 10 * solarHalfAngle),
  minViewCosine: 0.0001,
} as const;
// The viewer's sky and directional packets share a matte reference. Balance
// them separately when the terrain material supplies its own roughness.
export const streetLayeredDaylight = {
  // Relative to the daytime gains. At grazing sun, a smaller part of
  // the sky probe approximates local bounce and shadows stay cooler.
  lowSunSkyScale: 0.26,
  lowSunDiffuseScale: 1.35,
  // Upper end of the grazing band in cosine of the mesh incidence.
  reliefSunCosine: 0.24,
  // Estimate warm indirect light at low sun. Loose stones also lose
  // some of their open sky as surrounding surfaces block the light.
  terrainBounceWeight: 0.32,
  groundBounceWeight: 0.75,
  shelteredSkyLoss: 0.28,
  // Viewer estimates for loose, opaque scatter at low sun. The terrain
  // gain peaks when the sun is behind the observer.
  scatter: {
    alignmentStart: 0.5,
    visibleStart: 0.3,
    visibleEnd: 0.88,
    sideGain: 0.7,
    partialShadeGain: 0.45,
    sunColorWeight: 0.75,
  },
  ambientGain: 1.7,
  directDiffuseGain: 1.36,
  reflectionGain: 0.86,
  // Estimate self-occlusion by thin ground cover along the incoming ray.
  // No light loss is applied to bare material or to the sky probe.
  coverOpticalDepth: 2.1,
  minimumCosine: 0.25,
  contrastExponent: 0.35,
  referenceLuminance: 0.25,
  cavityStrength: 0.16,
  slopeGain: 0.75,
  slopeFloor: 0.3,
  balance: [1.1, 1, 0.98],
} as const;
// Bake the angular integrals once and apply each material's reflectance at lookup.
export const streetEnvironmentBrdf = {
  frameBinding: 8,
  side: 256,
  groupSide: 8,
  samples: 1024,
  // Two packed words hold three independent half-precision integrals.
  wordsPerSample: 2,
  // The grazing limit scales with the sum of the three reflectance channels.
  grazingGain: 16.5,
  diffuseRoughnessLoss: 0.33774835,
  // The irradiance probe is normalized for a matte surface. Restore the
  // approximate mid-angle energy of that surface before applying the table.
  irradianceGain: 1.32,
} as const;
export const streetTerrainNoise = {
  frameBinding: 12,
  bytes: terrainVegetationNoise.side ** 2 * Uint32Array.BYTES_PER_ELEMENT,
} as const;
// The wet surface and foliage passes use the same crevice setting, with
// distinct offsets for the packed ground and leaf controls.
const wetnessCreviceThreshold = 0.25;
export const streetWetGround = {
  // Viewer estimates for the two reflection lobes. A rough damp surface
  // scatters broadly, a shallow film has a much narrower solar highlight.
  reflectance: 0.02,
  filmRoughness: 0.075,
  filmRoughnessSpread: 0.125,
  roughStoneStart: 0.79,
  roughStoneEnd: 0.86,
  filmSlopeFraction: 0.65,
  dampRoughness: 0.35,
  filmReflection: 0.55,
  dampReflection: 2.8,
  dampCoverage: 1.7,
  saturationRate: 4,
  // Transport through a layer of water, in inverse metres.
  absorption: 40,
  scattering: 20,
  minimumThickness: 0.01,
  minimumExtinction: 1e-6,
  // Slope of the geometric receiver and of the resolved shading normal.
  minUp: 0.4,
  upScale: 5,
  flatnessScale: 96,
  vegetationRangeMeters: 50,
  coverageStart: 0.02,
  // Surface controls for the wetness mask.
  creviceThreshold: 128.5 / 255 - wetnessCreviceThreshold,
  supportScale: 10,
  paintStart: 0.125,
  paintScale: 8,
  saturationStart: 0.25,
  saturationGain: 0.8,
  paintRemapStart: 0.595,
  paintRemapGain: 1.19921875,
  layerHeightLoss: 0.6,
  slopeScale: 64,
  slopeStart: 0.79,
  thinFilmStart: 0.99,
  thinFilmGain: 0.475,
  rainSlopeStart: 0.997,
  rainFilmStart: 0.98,
  erosionMin: -0.5,
  erosionMax: 1,
  erosionWeight: 1,
  rainInfluence: 1,
  erosionSupport: 20,
  // Signed material height is projected toward the eye before the final test.
  heightMin: -0.5,
  heightMax: 0.88,
  heightFade: 0.005,
  minimumIncidence: 0.17364,
  nearRelief: 0.1,
  farRelief: 2,
  nearMeters: 10,
  farMeters: 200,
  reliefCurve: -0.1,
  reliefKnee: 0.75,
} as const;
export const streetSpecularAa = {
  maxVariance: 0.18,
  varianceScale: 1 / (2 * Math.PI),
} as const;
// Viewer approximation for outdoor contrast. Sun elevation is the vertical
// component of a unit vector. Luminance is linear, before tone mapping.
export const streetOutdoorContrast = {
  sunriseEnd: 0.16,
  lowSun: 0.25,
  highSun: 0.63,
  lowSunGroundGain: 0.85,
  lowSunLeafScale: 0.86,
  lowPlantHeightMeters: 0.8,
  lowPlantBase: 0.72,
  lowPlantTop: 0.97,
  // Approximate daylight scattering in thin foliage. The sun-facing
  // contribution increases with albedo so pale petals stand out in a clump.
  leafScatter: 1.1,
  leafDesaturation: 0.15,
  leafDaylight: [1, 0.78, 0.64],
  treeBase: 0.6,
  treeSunFacingGain: 1.4,
  luminanceFloor: 0.02,
  contrastExponent: 0.21,
  cavityIncidenceRange: 0.5,
  cavityStrength: 0.48,
} as const;
// Approximate the diffuse probe and short-range colour bounce for leaves
// with an authored surface. All responses apply to linear radiance. These
// are viewer daylight estimates, separate from the material's transmission.
export const streetFoliageIrradiance = {
  canopyGain: 0.85,
  grassSkyFloor: 0.4,
  indirectGain: 0.55,
  darkTint: [1.72, 0.82, 0.94],
  lightTint: [1.39, 1, 0.92],
  darkAlbedo: 0.15,
  lightAlbedo: 0.55,
  scatterTint: [1.23, 1, 0.92],
  // Viewer estimate of light scattered by the current leaf and its sunlit
  // neighbours. The second term follows canopy exposure in local shadow.
  directScatter: 0.46,
  nearbyScatter: 0.21,
  diffuseScatter: 2,
  grassDesaturation: 0.12,
  grassTint: [0.66, 0.72, 0.74],
  // The sky probe stands in for both local bounce and a prefiltered
  // environment. Keep opaque bark out of the foliage scatter model.
  leafTransmission: 0.22,
  leafScatterWeight: 0.75,
  grassScatterWeight: 0.67,
  leafBounce: 0.47,
  grassBounce: 0.38,
} as const;
export const streetWebgpuRendererValue = "webgpu";
export const streetWebgpuWorkerRendererValue = "webgpu-worker";
export const streetWebglRendererValue = "webgl";
export const streetAutoRendererValue = "auto";
export type StreetRendererPreference =
  | typeof streetWebgpuRendererValue
  | typeof streetWebgpuWorkerRendererValue
  | typeof streetWebglRendererValue
  | typeof streetAutoRendererValue;
export function isStreetRendererPreference(
  value: string | null,
): value is StreetRendererPreference {
  return (
    value === streetAutoRendererValue ||
    value === streetWebgpuRendererValue ||
    value === streetWebgpuWorkerRendererValue ||
    value === streetWebglRendererValue
  );
}
export const streetWebgpuResidencyParameter = "webgpuResidency";
export const streetWebgpuWorkerParameter = "webgpuWorker";
export const streetWebgpuResidency = {
  standard: { geometryBytes: 128 * 1024 * 1024, textureBytes: 192 * 1024 * 1024 },
  extended: { geometryBytes: 192 * 1024 * 1024, textureBytes: 320 * 1024 * 1024 },
  high: { geometryBytes: 320 * 1024 * 1024, textureBytes: 640 * 1024 * 1024 },
  uncapped: { geometryBytes: Infinity, textureBytes: Infinity },
} as const;
export type StreetWebgpuResidencyPreset = keyof typeof streetWebgpuResidency;
export type StreetWebgpuResidency = StreetWebgpuResidencyPreset | { limitMiB: number };
export const streetWebgpuDefaultResidency: StreetWebgpuResidencyPreset = "uncapped";
export function isStreetWebgpuResidency(
  value: string | null,
): value is StreetWebgpuResidencyPreset {
  return value !== null && Object.hasOwn(streetWebgpuResidency, value);
}
const minimumCache = streetWebgpuResidency.standard;
export const streetWebgpuMemory = {
  bytesPerMiB: 1024 * 1024,
  miBPerGiB: 1024,
  minimumBytes: minimumCache.geometryBytes + minimumCache.textureBytes,
} as const;
export const streetWebgpuGeometryUploadBytesPerFrame = 16 * 1024 * 1024;
export const streetWebgpuPlacedDecalGeometryHeadroomBytes = 8 * 1024 * 1024;
export const streetWebgpuMaxFramesInFlight = 2;
// A submission still draws the scene with the current camera, even when
// the worker can reuse the previous visibility and material decisions.
export const streetWebgpuFramePacing = {
  concurrentStartupPipelines: 3,
  concurrentPipelineCompilations: 2,
  targetMilliseconds: 1000 / 40,
  idleMilliseconds: 1000 / 60,
  displayToleranceMilliseconds: 1.5,
  // Leave time for the worker to release its canvas before composition.
  canvasLeadMilliseconds: 2,
  minimumRefreshMilliseconds: 1000 / 360,
  refreshToleranceFraction: 0.1,
  sameRefreshFraction: 0.5,
  refreshMilliseconds: 180,
  streamingMilliseconds: 75,
  stationaryMilliseconds: 240,
  settledMilliseconds: 2400,
  preparationLeadMilliseconds: 28,
  maximumTravelMeters: 6,
  maximumFlightTravelMeters: 96,
  flightTravelPerMeterOfAltitude: 0.23,
  maximumTurnRadians: 0.15,
  turnFovFraction: 0.15,
  // Centre the padded selection slightly into a turn. Keep enough room
  // behind the camera direction to display this frame and reverse course.
  turnLeadMilliseconds: 65,
  turnLeadFraction: 0.7,
  prepareAtFraction: 0.78,
  frustumMargin: 1.3,
  preparedTravelMeters: 2.5,
  preparedTurnRadians: 0.09,
  openingTerrainUploads: 4,
  movingTextureUploadBytes: 2 * 1024 * 1024,
  movingGeometryUploadBytes: 4 * 1024 * 1024,
  meshTransferSliceBytes: 1024 * 1024,
  // Additional offscreen geometry beyond the regular resident mesh count.
  recentMeshes: 768,
  recentMeshBytes: 128 * 1024 * 1024,
  maximumRetiredBytes: 24 * 1024 * 1024,
  maximumRetiredResources: 512,
} as const;
// Costs include visibility, material selection, shadows and command encoding.
// Require several cheap selections before extending the draw distance again.
export const streetWebgpuSelectionBudget = {
  weight: 0.45,
  maximumSampleMilliseconds: 58,
  reduceMilliseconds: 22,
  restoreMilliseconds: 10,
  recoverySamples: 3,
  streamingGraceMilliseconds: 1200,
  activeUploadBytes: 1024 * 1024,
  zoomFov: 53,
  // Keep linked models through this share of their full-opacity range.
  // Larger trees can fill the view well beyond the moving foliage limit.
  foliageHandoffFraction: 0.75,
  // Bound the extra detail to a quarter beyond the usual maximum.
  foliageHandoffLimitScale: 1.25,
  // Tall palms have a thin trunk and a wide crown. Keep the fronds
  // intact to the start of the authored fade, up to twice that range.
  palmHandoffLimitScale: 2,
  // Independently decoded edges of the same 128 m cell can land on
  // opposite sides of a float rounding boundary.
  terrainEdgeToleranceMeters: 0.001,
} as const;
// Above the nearby terrain, grow the footprint of low-detail scenery with
// altitude. Tree cards have a shorter useful range than the city silhouette.
export const streetWebgpuAerialDetail = {
  canopyMeters: 1800,
  minimumBuildingExtentMeters: 18,
} as const;
// Visibility only, in metres. Leave streaming, floor probes and collision
// alone, and keep cheaper canopy cards beyond the range of full trees.
export const streetWebgpuInteractiveRanges = [
  {
    aerialRadiusPerMeter: 4,
    terrainDetail: 68,
    foliage: 70,
    canopy: 260,
    road: 100,
    water: 900,
    skyline: { near: 190, far: 1650, extents: 5.5 },
    object: { near: 50, far: 124, extents: 6 },
  },
  {
    aerialRadiusPerMeter: 3.1,
    terrainDetail: 48,
    foliage: 48,
    canopy: 200,
    road: 72,
    water: 800,
    skyline: { near: 120, far: 850, extents: 3 },
    object: { near: 33, far: 88, extents: 4 },
  },
  {
    aerialRadiusPerMeter: 2.45,
    terrainDetail: 26,
    foliage: 32,
    canopy: 160,
    road: 56,
    water: 700,
    skyline: { near: 120, far: 650, extents: 2.5 },
    object: { near: 27, far: 70, extents: 3 },
  },
] as const;
// Only repeated GPU stalls can take the resolution below its usual floor.
// At very low device clocks the vertex cost alone can exceed a frame.
export const streetWebgpuOverloadRange = {
  aerialRadiusPerMeter: 0,
  terrainDetail: 7,
  terrainBase: 120,
  foliage: 11,
  canopy: 60,
  road: 32,
  water: 180,
  skyline: { near: 90, far: 260, extents: 1.8 },
  object: { near: 15, far: 40, extents: 2 },
  overview: 840,
} as const;
export const streetWebgpuResolution = {
  scales: [1, 0.88, 0.75, 0.625, 0.5, 0.4, 1 / 3, 0.25],
  minimumPixels: 480 * 270,
  sampleMilliseconds: 400,
  maximumGapMilliseconds: 1000,
  slowMilliseconds: 1000 / 49,
  recoverMilliseconds: 1000 / 55,
  minimumWaitMilliseconds: 8,
  recoveryWindows: 4,
  emergencyRecoveryWindows: 2,
  emergencyRecoveryStep: 2,
  // Above this rate there is room for a large jump in pixel and vertex work.
  emergencyRecoveryMilliseconds: 1000 / 75,
  emergencyRecoveredWaitFraction: 0.06,
  emergencyDrainedFraction: 0.3,
  saturatedFraction: 0.35,
  // Below the normal floor the view can lose geometry as well as pixels.
  // Require a majority of both frames and elapsed time to be queue-bound.
  emergencySaturatedFraction: 0.5,
  recoveredFraction: 0.18,
  regularMinimumScale: 0.75,
  // A wait shorter than the whole frame queue can be the tail of one
  // expensive upload. Require sustained pressure before cutting detail.
  severeWaitMilliseconds:
    streetWebgpuMaxFramesInFlight * streetWebgpuFramePacing.targetMilliseconds,
  severeStep: 2,
} as const;
// Start a new bundle at the next mesh after the target. Shorter runs
// must still cover the cost of restoring the pass bindings on replay.
export const streetWebgpuSceneBundle = {
  minimumDraws: 2,
  targetDraws: 12,
  retainedDraws: 32,
} as const;
// Resume a stalled worker callback within the frame budget.
export const streetWebgpuWorkerFrameWakeMilliseconds = streetWebgpuFramePacing.idleMilliseconds;
export const streetWebgpuInstancePreparation = {
  // Bound both the GPU copy bandwidth and host commands before falling
  // back to direct draws or background packing.
  maximumPoseCopyBytesPerFrame: 4 * 1024 * 1024,
  maximumPoseCopiesPerFrame: 1024,
  maximumInputBytesPerBatch: 256 * 1024,
  movingInputBytesPerBatch: 64 * 1024,
  workerSourceCacheBytes: 4 * 1024 * 1024,
  workerSourceCacheEntries: 512,
  minimumMovingRangeFrames: 3,
  movingRangeStabilityMilliseconds: 120,
  jobsPerBatch: 24,
  maximumRangesPerJob: 64,
  maximumSampleMilliseconds: 250,
  maximumSpeedMetersPerSecond: 4,
  maximumTurnRadiansPerSecond: Math.PI / 3,
} as const;
// One dense canopy group per workgroup. Keep immutable tile uploads incremental
// and one delayed priority mask per 32 tiles. The packed coordinates are
// outward-rounded metres in signed 16-bit range.
export const streetWebgpuTextureFeedback = {
  minimumCells: 64,
  minimumGroupTiles: 48,
  minimumPlanTiles: 2048,
  maximumGroups: 1024,
  maximumTiles: 128 * 1024,
  uploadTiles: 16 * 1024,
  // Skip compact groups when the winner radius exceeds two thirds of
  // the farthest corner distance. Keep headroom for modest rotations.
  maximumPriorityFraction: (2 / 3) ** 2,
  radiusScale: 1.1,
  workgroupSize: 32,
  coordinateBits: 16,
  maskBits: 32,
  vectorWords: 4,
} as const;
export const streetWebgpuTextureReturnHeadroomBytes = 4 * 1024 * 1024;
export const streetWebgpuTextureReturnReclaimBytes = 2 * 1024 * 1024;
export const streetWebgpuNearRoadDecalMaskGroups = 2;
export const streetWebgpuVisibleRoadDecalGroups = 4;
export const streetWebgpuStaticLayerRetentionMeters = 32;
export const streetWebgpuTextureSourceBudgetBytes = 96 * 1024 * 1024;
export const streetWebgpuTextureUploadBytesPerFrame = 8 * 1024 * 1024;
export const streetWebgpuTextureAdmission = {
  texturesPerBatch: 4,
  concurrentBatches: 2,
  maximumDirectTextureBytes: 512 * 1024,
} as const;
export const streetWebgpuTextureReloadSlots = 2;
export const streetWebgpuTextureReloadRetryMs = 1200;
export const streetWebgpuTextureReloadIntervalMs = 100;
export const streetWebgpuEarlyUncompressedSurfaceBytes = 1 * 1024 * 1024;
export const streetWebgpuForegroundTextureHeadroomBytes = 2 * 1024 * 1024;
// The scene stores reversed depth: 1 at the near plane and 0 at infinity. A float
// buffer then keeps layers millimetres apart distinct hundreds of metres away.
// Shaders that read it back use `1.0 - depth` to recover the standard value.
export const streetWebgpuDepthFormat = "depth32float-stencil8";
export const streetWebgpuDepthClear = 0;
export const streetWebgpuDepthCompare = "greater";
// Float bias units are far finer than the 24-bit units the shared biases assume.
export const streetWebgpuDepthBiasUnits = 64;
// A float depth bias shrinks with distance. This fixed offset, in units of the
// old 24-bit buffer, keeps a skyline stand-in's margin growing as it used to.
export const streetWebgpuSkylineDepthOffset = streetSkylineDepthBias.constant * 2 ** -24;
export const streetWebgpuVertexLayout = {
  strideBytes: 36,
  pointOffsetBytes: 0,
  uvOffsetBytes: 16,
  normalOffsetBytes: 24,
  tintOffsetBytes: 32,
} as const;
// The unused fourth component of the zenith colour travels with every camera.
export const streetWebgpuMaterialArrival = { clockWord: 43, durationMs: 320 } as const;
export const streetWebgpuFrameAirExtinctionWord = 60;
export const streetWebgpuFrameSunTransmittanceWord = streetWebgpuFrameAirExtinctionWord + 4;
export const streetWebgpuFrameSkyIrradianceWord =
  streetWebgpuFrameSunTransmittanceWord + 4 * streetSolarTransmittance.entries;
export const streetWebgpuFrameFloats = streetWebgpuFrameSkyIrradianceWord + 4;
export const streetWebgpuFrameGpuFloats =
  streetWebgpuFrameFloats + 8 * streetSkyIrradiance.coefficients;
export const streetWebgpuFrameQuality = {
  word: 50,
  foliageCoverage: 1 << 0,
  softContact: 1 << 1,
  depthContact: 1 << 2,
  directFoliageRaysWord: 51,
} as const;
export const streetWebgpuAtlasOriginFloats = 2;
// Reuse the fourth lane of the packed normal without rounding byte opacity.
export const streetWebgpuOpacityByteScale = 128;
export const streetWebgpuOpacitySnormDecode = 32767 / (255 * streetWebgpuOpacityByteScale);
export const streetWebgpuRoadVertexLayout = {
  strideBytes: 40,
  secondaryUvOffsetBytes: 0,
  thirdUvOffsetBytes: 8,
  weightsOffsetBytes: 16,
  tangentOffsetBytes: 20,
  secondaryTangentOffsetBytes: 28,
  decalBlendOffsetBytes: 36,
  terrainWetnessOffsetBytes: 37,
  terrainNormalMaskOffsetBytes: 38,
} as const;
export const streetWebgpuVertexPacking = {
  minimumBaseVertices: 16384,
  minimumRoadVertices: 16384,
  minimumBatchedBaseVertices: streetPlacedNormals.minimumVertices,
  minimumBatchedRoadVertices: 512,
  minimumBatchedDecalVertices: 1024,
  batchLimitBytes: 8 * 1024 * 1024,
  // One vertex count, up to seven source offsets, the destination word,
  // first workgroup and stream kind. The workgroup lookup follows the jobs.
  batchHeaderWords: 1,
  batchJobWords: 11,
  batchOutputWord: 8,
  batchFirstWorkgroupWord: 9,
  batchKindWord: 10,
  batchKind: { base: 0, road: 1, decal: 2 },
  decalLaneBytes: [8, 1],
  baseLaneBytes: [16, 8, 6, 4, 1, 4],
  roadLaneBytes: [8, 8, 4, 8, 8, 1, 2],
  workgroupSize: 64,
  parameterWords: 8,
  missingLane: 0xffffffff,
  defaultWeights: 0xff000000,
  defaultTint: 0xff000000,
} as const;
export const streetWebgpuDecalVertexLayout = {
  strideBytes: 12,
  uvOffsetBytes: 0,
  blendOffsetBytes: 8,
} as const;
export const streetWebgpuVertexFlags = { projected: 1, mirrored: 2 } as const;
export const streetWebgpuTerrainCellBatch = {
  materialLocation: 4,
  materialStrideBytes: 8,
  bindGroup: 2,
  primaryBinding: 0,
  secondaryBinding: 1,
  arrayFlag: 4,
  layerShift: 3,
} as const;
export const streetWebgpuTerrainBatchStreaming = {
  spareVertexBytes: 8 * 1024 * 1024,
  spareIndexBytes: 2 * 1024 * 1024,
  spareTextureBytes: 24 * 1024 * 1024,
  spareLayersPerArray: 4,
  spareAtlasOrigins: 16,
  admissionsPerFrame: 1,
} as const;
export const streetWebgpuTerrainScatter = {
  workgroup: 128,
  // Direct writes are cheaper for small patches, especially when a patch
  // changes sources and needs several dispatches.
  minimumIndicesPerDispatch: 8192,
  maxDispatches: 128,
  // One aligned uniform slot covers several source ranges from the same mesh.
  rangesPerDispatch: 16,
  wordsPerRange: 4,
  packed16Bit: 0x80000000,
} as const;
export const streetWebgpuUnifiedTerrain = {
  tableBinding: 2,
  samplerBinding: 3,
  textureBindingStart: 4,
  textureSlots: 12,
  materialShift: 16,
  vertexStrideBytes: 28,
  secondaryUvLocation: 5,
  thirdUvLocation: 6,
  weightsLocation: 7,
  secondaryUvOffsetBytes: 8,
  thirdUvOffsetBytes: 16,
  weightsOffsetBytes: 24,
  tableSlotWords: 12,
} as const;
export const streetWebgpuLayeredPlacementAttributes = {
  secondaryUv: 4,
  position: 5,
  rotationOrRow0: 6,
  scaleOrRow1: 7,
  row2: 8,
  blend: 9,
} as const;
export const streetWebgpuRoadTextureBindings = 15;
export const streetWebgpuRoadDetailArrayBinding = 10;
export const streetWebgpuRoadTintSamplerBinding = 16;
export const streetWebgpuOverviewBatch = {
  coverageBinding: 0,
  coverageGroup: 2,
  tileLocation: 4,
  vertexStrideBytes: 4,
  coverageStrideBytes: 16,
  capacityGrowth: 2,
  idleFrames: 180,
} as const;
export const streetWebgpuTerrainTable = {
  tableBinding: 0,
  metadataLocation: 10,
  metadataStrideBytes: 8,
  metadataCullBackBit: 0x10000,
  vertexCullBackBit: 4,
  materialShift: 16,
  layerMask: 0xffff,
  textureWords: 20,
  detailTextureStart: 16,
  detailLayerUniformWord: 40,
  detailLayerCount: 4,
  projectedColor: 9,
  modeWord: 15,
  ordinaryMode: 1,
  roadMode: 2,
  modeMask: 3,
  clampTintBit: 4,
  clampMaskBit: 8,
  idleFrames: 180,
  maxGeometryBuildBytes: 32 * 1024 * 1024,
  textureCopyThresholdBytes: 1536 * 1024 * 1024,
} as const;
export const streetWebgpuOrderedMeshBatch = {
  textureBanks: 4,
  bankShift: 1,
  bankMask: 3,
  spansPerDraw: 32,
  buildsPerFrame: 2,
  layersPerPage: 16,
  geometryBytesPerBatch: 2 * 1024 * 1024,
  textureBytesPerBatch: 12 * 1024 * 1024,
  textureBytesTotal: 128 * 1024 * 1024,
  idleFrames: 180,
} as const;
export const streetWebgpuSurfaceMaterialBytes = 64;
export const streetWebgpuPropMaterial = {
  texturedWord: 0,
  fullPaletteWord: 2,
  normalModeWord: 3,
  strengthWord: 8,
  fadeWord: 12,
  foliageLightingWord: 15,
} as const;
export const streetWebgpuSurfaceCutout = {
  parametersWord: 4,
  modeWord: 10,
  authoredThreshold: 1,
  grassCoverage: 2,
  treeCoverage: 3,
} as const;
// Positive diffuse mip levels use this cutout. At full resolution the
// coverage test compares the same raster noise against twice the alpha.
export const streetWebgpuGrassAlpha = {
  minifiedCutoff: 32 / 255,
  resolvedGain: 2,
} as const;
export const streetWebgpuGrassCoveragePhasePixels = 50.29413986206055;
export const streetWebgpuSurfaceDecalOpacityReductionWord = 11;
export const streetWebgpuTerrainMaskSamplerBinding = 17;
export const streetWebgpuRoadSurfaceSamplerBinding = 21;
export const streetWebgpuTerrainNormalBinding = 22;
export const streetWebgpuTerrainNormalSamplerBinding = 23;
export const streetWebgpuTerrainParallaxControlBinding = 24;
export const streetWebgpuRoadSurfaceAnisotropy = 4;
// Wind foliage uses this footprint for color and tree normals. Grass
// normals and both kinds of material maps use trilinear filtering.
export const streetWebgpuVegetationColorAnisotropy = 4;
// The foliage pass stores its dielectric coefficient in an 8-bit
// perceptual channel, independently of the transmission texture.
const leafReflectanceCode = Math.round(255 * Math.sqrt(1 - Math.sqrt(1 - 0.017)));
const leafResponse = (leafReflectanceCode / 255) ** 2;
export const streetWebgpuPlantSurface = {
  reflectanceAtNormal: leafResponse * (2 - leafResponse),
  rainMaskMaxCode: 128 - 255 * wetnessCreviceThreshold,
  tintLuminanceScale: 16,
  specBinding: 5,
  // Wind grass uses only alternate.x for coverage, leaving alternate.y free.
  terrainNormalBlendWord: 5,
  // Single-layer batches have neither grass coverage nor tree cutouts.
  batchReliefScaleWord: 4,
  batchReliefBiasWord: 5,
  grazingWord: 7,
  specPresentWord: 9,
} as const;
// Approximate the broad light response of a canopy when individual leaves
// no longer cover a pixel. All distances here are fractions of its radius.
export const streetWebgpuCrownLight = {
  lowerHeight: -0.8,
  upperHeight: 0.9,
  minimumSky: 0.6,
  normalBlend: 0.44,
  sunFacingStart: -0.2,
  sunFacingEnd: 0.85,
  scatteredLight: 0.24,
  shadowOffset: 0.1,
} as const;

export const streetWebgpuFoliageEdgePass = {
  cutout: 0,
  core: 1,
  edge: 2,
  historyDepth: 3,
} as const;
// Keep the close-up edge for resolved blades. Blend in the coverage of thinner
// blades as one pixel grows from a centimetre to a small clump of grass.
export const streetWebgpuFoliageEdgeAlpha = {
  end: 0.65,
  historyCoverage: 0.5,
  resolvedMetersPerPixel: 0.01,
  clumpMetersPerPixel: 0.04,
} as const;
export const streetWebgpuInstancePaletteLayout = {
  paletteBinding: 18,
  placementBinding: 19,
  maskBinding: 20,
  widthWord: 0,
  zeroDirtWord: 1,
  maskScaleWord: 2,
  backBlendWord: 3,
  headerWords: 4,
  selectorLimit: 128,
  variantShiftBase: 8,
  variantShiftMask: 7,
} as const;
// Masked vertex tint uses alternate.xy on the dedicated prop pipelines.
export const streetWebgpuMaskedPaletteUniform = { maskScaleWord: 4, backBlendWord: 5 } as const;
// Slots in the shared layered material uniform used by the sector-only pass.
export const streetWebgpuTerrainSectorPageUniform = {
  projection: 0, // primary.xy = origin, primary.zw = inverse span size
  reliefProjection: 4, // secondary.xy = sector UV at page origin, secondary.zw = UV span
  active: 8 * 4 + 3, // flags.w
  floats: 9 * 4,
} as const;
export const streetWebgpuTerrainProjectionMode = {
  none: 0,
  detail: 1,
  spxStatic: 2,
  spxProjected: 3,
  spxLocal: 4,
  localDpm: 5,
} as const;
export const streetWebgpuTerrainSectorPageMode = { baked: 1, relief: 2, blend: 3 } as const;
export const streetWebgpuTerrainReliefTextureSlot = 5;
export const streetWebgpuTerrainMaterialFloats = 31 * 4;
export const streetWebgpuDetailNormalStrengthWord = 14 * 4;
export const streetWebgpuStaticLayerModeWord = streetWebgpuTerrainMaterialFloats + 7;
export const streetWebgpuStaticMaterialFloats = 38 * 4;
export const streetWebgpuStaticDirtTextureSlot = 7;
export const streetWebgpuLayeredMaterialFloats = 39 * 4;
export const streetWebgpuPropNormalMode = {
  none: 0,
  generated: 1,
  authored: 2,
  authoredTree: 3,
  vehiclePaint: 4,
  authoredGrass: 5,
} as const;
export const streetWebgpuPropTangentStrideBytes = 4 * Int16Array.BYTES_PER_ELEMENT;
export const streetWebgpuPackedTintAttributes = {
  instanceColor: 9,
  vertexTint: 10,
  vertexStrideBytes: 2 * Float32Array.BYTES_PER_ELEMENT,
} as const;

// A single extra UNORM target belongs to the same depth-tested scene.
// Alpha zero is empty. Two disjoint signed ranges encode the terrain
// and receiver offsets along view Z, independent of the near plane.
export const streetGroundContact = {
  format: "rgba8unorm",
  terrainCenter: 64,
  receiverCenter: 192,
  signedSteps: 63,
  depthLimitMeters: 0.32,
  receiverLimitMeters: 0.08,
  fullRangeMeters: 10,
  fadeEndMeters: 18,
  peakHeightMeters: 0.014,
  normalBiasPerMeter: 0.000075,
  rayLengthPerMeter: 0.1,
  depthWindowPerMeter: 0.0225,
  firstPixel: 1,
  initialDivisor: 32,
  stepGrowth: 1.25,
  tapLimit: 12,
  phaseCount: 4,
  maxPixels: 30,
  hitTransmission: 0.5,
} as const;

export const streetWebgpuNearPropPrefetchMeters = 12;
export const streetWebgpuNearPropPrefetchLimit = 2;
const coarsePropMaximumSide = 128;
export const streetWebgpuCoarseProps = {
  rangeMeters: 72,
  maximumSide: coarsePropMaximumSide,
  recentDrawRetentionFrames: 48,
  textureBudgetBytes: 16 * 1024 * 1024,
  headroomBytes: 6 * 1024 * 1024,
  estimatedTextureBytes: Math.ceil((coarsePropMaximumSide ** 2 * 4 * 4) / 3),
} as const;
export const streetWebgpuMeshRecovery = {
  foliageRangeMeters: 64,
  foliageRetryMeters: 20,
  affineMaterials: 3,
  rigidMaterials: 8,
  foliageMaterials: 3,
  packedGrassMaterials: 12,
  foregroundFoliageGroups: 4,
  mixedFoliageGroups: 4,
  palettePropGroups: 3,
  signGroups: 4,

  maxTextureBytes: 2 * 1024 * 1024,
} as const;

export const streetWebgpuSkylineAtlas = {
  groups: 128,
  earlyGroups: 8,
  maximumSide: 256,
  sourceBudgetBytes: 16 * 1024 * 1024,
  textureBudgetBytes: 20 * 1024 * 1024,
} as const;

// Fixed pools bound the extra storage to 4 MiB each for tile records and
// remapped poses, plus batch descriptors and indexed indirect arguments.
export const streetWebgpuCanopyCulling = {
  feature: "indirect-first-instance",
  maxTiles: 128 * 1024,
  maxInstances: 1024 * 1024,
  maxBatches: 1024,
  lanes: 64,
  planes: 6,
  // Eight f32 units of relative roundoff cover the plane dot product and input conversion.
  relativeTolerance: 8 * 2 ** -23,
  commandBytes: 5 * Uint32Array.BYTES_PER_ELEMENT,
  tile: { words: 8, first: 3, high: 4, count: 7 },
  bitsPerWord: Uint32Array.BYTES_PER_ELEMENT * 8,
  batch: {
    words: 10,
    tileStart: 0,
    tiles: 1,
    destination: 2,
    firstIndex: 3,
    indexCount: 4,
    horizon: 5,
    radius: 6,
    command: 7,
    planes: 8,
    mask: 9,
  },
} as const;

export const streetWebgpuCanopyResidency = {
  atlasGroups: 32,
  visibleAtlasHeadroomBytes: 12 * 1024 * 1024,
  maximumWidth: 512,
  detailRangeMeters: 40,
  detailMinimumProjectedPixels: 64,
  sourceBudgetBytes: 24 * 1024 * 1024,
  textureBudgetBytes: 24 * 1024 * 1024,
} as const;

export const streetWebgpuRoomRecovery = {
  visibleGroups: 6,
  visibleCubes: 16,
  minimumCubeMipSide: 128,
} as const;

export const streetWebgpuFacadeRecovery = {
  layeredGroups: 4,
  opaqueGroups: 6,
  distantGroups: 24,
  paletteCutoutGroups: 4,
  paletteCutoutDecalsPerGroup: 2,
  decalMaterials: 12,
  layeredDecalGroups: 4,
  minimumDirtMipSide: 256,
} as const;

export const streetWebgpuCompactMip = {
  minimumSide: 128,
  maximumFactor: 4,
  stagingBytesPerFrame: 4 * 1024 * 1024,
  headerWords: 2,
} as const;

export const streetWebgpuBlockUntile = {
  terrainMipWords: 4,
  texelsPerBlock: 4,
  copyRowAlignmentBytes: 256,
  workgroupSide: 8,
  uniformWords: 8,
} as const;

export const streetWebgpuContactMask = {
  format: "rgba8unorm",
  workgroupSide: 8,
  uniformFloats: 20,
} as const;

export const streetWebgpuOpaqueSelection = {
  records: 16 * 1024,
  runs: 2048,
  recordWords: 8,
  runWords: 2,
  first: 3,
  high: 4,
  count: 7,
  commandBytes: 5 * Uint32Array.BYTES_PER_ELEMENT,
  lanes: 16,
  // Error in local bounds, the matrix transform and homogeneous division.
  tolerance: 16 * 2 ** -23,
  // Large or near-plane boxes are conservatively drawn.
  maximumTilesPerDraw: 64,
  screenPadding: 1,
  viewportWord: 48,
} as const;

export const streetWebgpuOcclusion = {
  tilePixels: 24,
  lanesPerGroup: 8,
  depthMargin: 0.000005,
  minimumObjectDepthMeters: 12,
  solidObjectDepthMeters: 32,
  maximumSolidDraws: 384,
  minimumHiddenChunks: 16,
  sampleIntervalMilliseconds: 300,
} as const;

export const streetWebgpuBindless = {
  feature: "chromium-experimental-sampling-resource-table",
  wgslExtension: "chromium_experimental_resource_table",
  tableSlots: 8192,
  samplerSlot: 0,
  shadowBindGroup: 1,
} as const;

// Eight centered subpixel offsets in sixteenths of a pixel. The mean is zero
// so the history converges on the unshifted camera.
export const streetWebgpuTemporal = {
  offsets: [
    [1, -3],
    [-1, 3],
    [5, 1],
    [-3, -5],
    [-5, 5],
    [-7, -1],
    [3, 7],
    [7, -7],
  ],
  unitsPerPixel: 16,
  historyWeight: 0.85,
  waterHistory: {
    grazingWeight: 0.64,
    overheadWeight: 0.28,
    grazingElevationSine: 0.1,
    overheadElevationSine: 0.3,
  },
  // Screen-space reconstruction for temporal AA. X/Y filter coefficients
  // control luminance and chroma respectively, in reciprocal pixel².
  reconstruction: {
    historyCubicWeight: 0.605,
    uncoveredLumaFalloff: 2,
    lumaFalloff: 3.65,
    chromaFalloff: 1.25,
    chromaBlend: 0.44,
    movingHistoryWeight: 0.782,
    motionStartPixels: 0.2,
    motionEndPixels: 8,
    surroundPixels: 1.65,
    maxLumaDelta: 0.11,
    stationaryDetail: 0.25,
    movingDetail: 0.32,
    localMeanWeight: 0.36,
    chromaMargin: 0.015,
    chromaRangeMargin: 0.15,
    edgeStart: 0.12,
    edgeEnd: 0.28,
  },
  // When an edge exchanges samples with its background, keep history in
  // proportion to the old footprint that still belongs to the same surface.
  parallaxStartPixels: 0.15,
  parallaxEndPixels: 1.1,
  neighborDepthWeight: 0.8,
  // Clamp history to the local luminance distribution in display space.
  minimumLumaRadius: 0.018,
  lumaRadiusSigma: 1.6,
  changeAllowanceSigma: 1.15,
  changeStart: 0.06,
  changeEnd: 0.33,
  changeRejection: 0.7,
  relativeDepthTolerance: 0.04,
  minimumDepthToleranceMeters: 0.035,
  cutMeters: 5,
  cutForwardDot: 0.9,
  maxHistoryMeters: 65000,
} as const;

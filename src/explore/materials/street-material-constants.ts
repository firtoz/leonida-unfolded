// RGBA8 terrain pages are 128×128 texels. The first bit after a
// 4×4 group continues along X. Swapping it with Y scrambles each 8×8.
export const terrainRgbaLayout = {
  format: 28,
  heightMode: 0xe3,
  indexMode: 0xe1,
  tileSide: 128,
  addressBits: [0, 1, 7, 8, 2, 9, 10, 3, 11, 4, 12, 5, 13, 6],
  // Smaller levels share one 64 KiB tile, at these texel origins.
  tail: [
    [64, 64, 0],
    [32, 0, 64],
    [16, 32, 0],
    [8, 0, 32],
    [4, 16, 0],
  ],
  small: { side: 512, levels: 8, sizes: [65536, 65536, 262144, 1048576] },
  large: { side: 1024, levels: 9, sizes: [131072, 262144, 1048576, 4194304] },
} as const;

export const roomTextureBindings = {
  colorCube: 0x17d3b5c2,
  projected: 0x6994ef3f,
  lightCube: 0x633aef4d,
  singleMask: 0xc6f46e79,
} as const;

export const roomVertexFrame = {
  secondaryUv: 0x10,
  secondaryTangent: 0x2c,
  secondaryColor: 0x30,
  angleMask: 0x7fff,
  negativeHand: 0x8000,
  snorm: 32767,
} as const;

// Uniform control maps used by layered glass. Store their linear RGB and
// alpha once so the shader can keep the per-pixel masks in texture slots.
export const roomControlValues: ReadonlyMap<string, readonly [number, number]> = new Map([
  ["0xc15d09760dac448e", [127 / 255, 1]],
  ["0x2acfdd44be10c24c", [1, 0]],
  ["0x3fb347dace547ef9", [0, 1]],
  ["0x1e2c9340e14a7d07", [1, 1]],
]);

// Relative to the start of the control's channel weights.
export const roomLayerBlend = {
  invert: -4,
  contrast: 0x10,
  threshold: 0x14,
  cap: 0x18,
  offset: 0x1c,
  placementScale: 3,
  minContrastSquared: 0.001,
} as const;

// Relative to the first absorption coefficient. All four effects store
// this sequence directly before the room dimensions.
export const roomTransmission = {
  tint: 0x0c,
  density: 0x10,
  maskDensity: 0x18,
  maximumDensity: 0x1c,
  incidence: 0x20,
} as const;
// Relative to the projection opacity threshold, including the single-layer case.
export const roomLightResponse = {
  range: 0x04,
  surface: 0x0c,
  projectedEmission: 0x10,
  refractionIndex: 0x18,
  layerOpacity: 0x20,
  curtainDimming: 0x24,
  refractionEnabled: 0x28,
  curtainGain: 0x34,
} as const;

// Each block starts with horizontal/vertical repeats, fixed depth/scale/height
// and the projection plane. The single-layer block has one fewer field before
// the opacity threshold. The curved variant adds a fourth UV stream.
export type RoomMaterialLayout = {
  repeats: number;
  opacity: number;
  mode: number;
  layeredControl?: number;
  glass?: boolean;
  curved?: boolean;
  absorption: number;
  emission: number;
  angularPower: number;
  normalStrength: number;
  tintMask: number;
  coating?: {
    tint: number;
    uv: number;
    scale: number;
    baseTint: number;
    baseUv: number;
    control: number;
  };
};
const layeredRoom = {
  absorption: 0x120,
  emission: 0x108,
  angularPower: 0x160,
  normalStrength: 0x4c,
  tintMask: 0xec,
  coating: { tint: 0x50, uv: 0x54, scale: 0x58, baseTint: 0x18, baseUv: 0x1c, control: 0x80 },
  repeats: 0x148,
  opacity: 0x164,
  mode: 0x16c,
  layeredControl: 0x18c,
  glass: true,
};
export const roomMaterialLayouts: ReadonlyMap<number, RoomMaterialLayout> = new Map<
  number,
  RoomMaterialLayout
>([
  [0x281e9287, layeredRoom],
  [0x6d8b28b2, { ...layeredRoom, curved: true }],
  [
    0x4dbcaecb,
    {
      repeats: 0x158,
      opacity: 0x174,
      mode: 0x17c,
      layeredControl: 0x19c,
      absorption: 0x130,
      emission: 0x11c,
      angularPower: 0x170,
      normalStrength: 0x54,
      tintMask: 0x100,
      coating: { tint: 0x58, uv: 0x5c, scale: 0x60, baseTint: 0x18, baseUv: 0x1c, control: 0x90 },
    },
  ],
  [
    0xb77d4c90,
    {
      repeats: 0x118,
      opacity: 0x130,
      mode: 0x138,
      absorption: 0xf0,
      emission: 0x18,
      angularPower: 0x50,
      normalStrength: 0xac,
      tintMask: 0xd4,
    },
  ],
]);
export const vertexBlendedGroundEffect = 0x61e09df7;
export const vertexBlendedUv3GroundEffect = 0x0ad54cb9;
export const parallaxUv3GroundEffect = 0x27e5c49d;
export const streetTerrainBlocks = {
  decoderSide: 512, // Maximum texel dimension in the material decoder.
  side: 4,
  blockBytes: { bc1: 8, bc7: 16 },
  // Small color chains cost more to submit as a render pass per mip.
  minimumColorUploadTexels: 1024 * 1024,
  minimumTileUploadBytes: 128 * 1024,
  maximumTileUploadBytes: 1024 * 1024,
} as const;

export const terrainVegetationNoise = {
  name: "terrain_vegetation_noise",
  side: 256,
  format: 98, // BC7_UNORM
  dimension: 1,
  tileMode: 5,
  blockBytes: 16,
  blockSide: 4,
  // World-space projection for the surface water controls.
  west: -13312,
  north: 11264,
  widthMeters: 18432,
  heightMeters: 20992,
} as const;

// The optional surface normal is independent of the four color layers
// and of the close-range detail array on these terrain materials.
export const terrainSurfaceNormal = {
  slot: 8,
  transform: 0x80,
  sampling: 0x90,
  strengths: 0xc0,
  thirdTangent: 0x48,
  suppressionComponent: 1, // COLOR2.G
  suppressionShift: 8,
  minimumStrength: 0.0001,
  insetTexels: 1,
  insetSide: 512,
} as const;
export const terrainParallaxControls = {
  center: 0xd0,
  depthScale: 0xe0,
  tintFieldShift: 0x10,
  controlSlot: 3,
  maxSteps: 15,
  marchLimit: 35,
  baseSteps: 8,
  uvStepReduction: 7,
  layerWeightScale: 0.02,
  spxRefinement: 0.7, // Local SPX corrects all four layers once, after the center shift.
  minimumViewZ: -0.5,
  fixedPrimaryMode: 2,
  fadeComponent: 0, // COLOR2.R attenuates displacement in both PXM variants.
  wetnessComponent: 3, // COLOR2.A controls the wet surface independently of layer weights.
  reliefScale: 0xa0,
  reliefBias: 0xb0,
  fadeStartMeters: 3,
  fadeSpanMeters: 15,
  baseStepControl: 0.2,
  distanceStepControl: 0.8,
  initialHeightEpsilon: 0.000001,
} as const;
export const terrainTertiaryUvDescriptor = 0x38;
// Material b10 fields read by the ordinary deferred DPM shader family.
export const dpmTerrainControls = {
  primaryTransform: 0x00,
  secondaryTransform: 0x10,
  layerUv: 0x20,
  sectorReroute: 0x30,
  maskAndTintSampling: 0x70,
  tintMode: 0x130,
  tintAmount: 0x150,
  primaryUv: 1,
  secondaryUv: 2,
  tertiaryUv: 3,
  repeatMaskSampling: 0,
  multiplyTint: 1,
} as const;
export const terrainSectorWeightChannel = {
  vertexDescriptor: 0x34,
  blueByte: 2,
  packedColorBytes: 4,
  firstNonzeroWeight: 0x10,
  nibbleShift: 4,
  fullWeight: 15,
} as const;
export const terrainSectorTopNormalMin = 0.7001;
export const terrainSectorWeightShape = {
  minimumPeak: 0.00001,
  minimumHeightScale: 0.01,
} as const;

export const terrainAuxiliaryBlend = {
  localFadeStart: 0.8,
  localFadeScale: 5,
  heightMidpoint: 126 / 255,
  power: 10,
} as const;
export const sectorBlendedGroundEffect = 0x388f8fb6;
export const uberGroundEffect = 0x4a579bbf;
export const dpmUberGroundEffect = 0x61fad45c;
export const dpmDfmUv3GroundEffect = 0x40497278;
export const standaloneDpmGroundEffects = new Set([
  vertexBlendedGroundEffect,
  vertexBlendedUv3GroundEffect,
  dpmDfmUv3GroundEffect,
]);
export const layerOneMaterialABindingHash = 0x2bb2ede8;
export const layerTwoMaterialABindingHash = 0x4d56d7fe;
export const dirtBindingHash = 0x7485dafb;
export const detailArrayBindingHash = 0x0cd27763;
export const normalBindingHash = 0x1e77bf4c;
export const neutralSurfaceNormalTexture = "0x984614f3ca6c6fd5";
export const signGlyphBindingHash = 0xcdab98a0;
// Paged A8 masks. Three full levels follow the row that packs the tail.
export const rectangularAlphaMaskLayout = {
  format: 65,
  mode: 0x20b,
  tileMode: 2,
  width: 512,
  height: 1024,
  rowBytes: [12288, 32768, 131072, 524288],
  tailOffsets: [4096, 2048, 1536, 1280, 1024],
} as const;

export const squareSignGlyphAtlasAddressBits = {
  256: [
    [0, 1, 4, 7, 9, 11, 13, 14],
    [2, 3, 5, 6, 8, 10, 12, 15],
  ],
  512: [
    [0, 1, 4, 7, 9, 11, 13, 14, 15],
    [2, 3, 5, 6, 8, 10, 12, 16, 17],
  ],
} as const;
export const waterCausticsTexture = "0xaa3eeff23a15dc75";

export const projectedRoadEffect = 0x360e396b;
export const standardDecalEffect = 0xe0b4c573;
export const layeredGroundEffect = 0xcd8ceb5e;
export const staticTwoLayerEffect = 0x77d8ab27;
export const vehiclePropPaintEffect = 0xf25d4644; // standard_vehicle_2lyr_prop
export const vehiclePropPaintNormal = {
  bindingHash: 0x84c69350,
  strengthOffset: 0x0c,
  primaryUvOffset: 0x14,
  enabledOffset: 0xd4,
  unormCenterOffset: 0.5 / 255,
} as const;
export const unresolvedVehiclePaintMaterial = 79;
export const unresolvedVehiclePaintSrgb = 0.46;
export const vehicleReflectorPropPaintEffect = 0x4f1964cc; // standard_vehicle_2lyr_reflector_prop
export const vehiclePropPaintEffects: ReadonlySet<number> = new Set([
  vehiclePropPaintEffect,
  vehicleReflectorPropPaintEffect,
]);
export const emissiveLightmapEffect = 0xf5ba53da;
export const emissivePaletteEffect = 0xf119f925;
export const windDecalEffect = 0x8d44f1d6;
export const propBatchRegionTint = { effect: 0xf3d0a43a, bucket: 128 } as const;
export const standardPaletteEffect = 0xbcf03fc1;
export const groundSurfaceDecalEffect = 0x42c64b5e;
export const diffuseBindingHash = 0xc8e8c282;
export const materialBBindingHash = 0x739e3d0d;
export const tintPaletteBindingHash = 0x2c8d7182;
export const layerOneDiffuseBindingHash = 0x346394ea;
export const layerTwoDiffuseBindingHash = 0x7d4f12e2;
export const layerOneMaterialBBindingHash = 0x3c4af3d4;
export const layerTwoMaterialBBindingHash = 0xfa0446c7;
export const layerControlBindingHash = 0x38ebcdb3;
export const opaqueMaterialBTexture = "0x59932052cc65cbee";
export const streetTextureAlphaCutout = {
  clearBelow: 8,
  visibleAbove: 96,
  bcBlockSide: 4,
  sampleGridSides: [2, 4],
} as const;

// Standard object decal and dirt passes composite over an opaque base material.
export const decalBlendEffect = 0xd41ddcc3;
export const propDecalBlendEffect = 0xc8fd534c;
export const layeredPropDecalEffect = 0x990e2a3c;
export const layeredObjectDecalEffect = 0x274d56ce; // standard_2lyr_decal
export const controlledLayeredDecalEffect = 0x4f0b809b;
export const retroDecalEffect = 0x0b3ca885; // standard_2lyr_retroreflection_decal_blend
export const immersedDecalEffect = 0x4431c5c3;
export const layeredSurfaceDecals = new Set([immersedDecalEffect, 0xb637d50d]);
export const standardAlphaEffect = 0xe3ba3129;
export const exteriorGlassMaterial = 77;
export const exteriorGlassEffects = new Set([0x298c4c0f, 0x653582a4, standardAlphaEffect]);
export const luminousSurfaceEffects = new Set([0xfaec4fc8, 0x3a09c775, 0x3bc8ac60, 0x60643f2e]);
export const dirtEffect = 0x512937b5; // standard_dirt
export const pxmGroundDirtEffect = 0xe7aeb297; // standard_dirt_pxm_ground
export const standardGroundEffect = 0xade06b0c; // standard_ground
export const twoSidedDirtEffect = 0xe49bee73; // standard_doublesided_dirt
export const clothDirtEffect = 0x68e93cdf; // standard_dirt_secmo
export const batchDirtEffect = 0xfb0d7769; // prop_batch_dirt
export const windClothEffect = 0xebb2331a; // prop_batch_um_wind
export const dualLayerPropEffect = 0x89c8fe07; // prop_2lyr_batch
export const retroreflectionDirtEffect = 0x0ab44d8e; // standard_retroreflection_dirt
export const layeredPavementEffect = 0x1251cae5; // standard_2lyr_pxm_ground
export const staticDetailSliceLayout = {
  indexCount: 16,
  greenSliceShift: 4,
  atlasSlices: 32,
  bitsPerWordLane: 2,
  laneMask: 3,
  remapWordOffsets: [0x38, 0x3c, 0x40],
  identityWords: [0xe4e4e4e4, 0xffaa5500, 0],
  normalStrengthOffsets: [0x154, 0x1a4],
} as const;
export const pavementDirtLayout = {
  opacityWidthOffset: 0xe8,
  defaultGainOffset: 0xb4,
  heightGainOffsets: [0x2c, 0x68],
  heightBiasOffsets: [0x30, 0x6c],
  detailHeightOffsets: [0x18c, 0x1dc],
  opacityModeOffset: 0xb8,
  blendModeOffset: 0xc0,
  directBlendOffset: 0xc4,
  uvScaleOffsets: [0xd8, 0xdc],
  uvBiasOffsets: [0xe0, 0xe4],
  uvDescriptor: 0x10,
  defaultPlacementByte: 255,
} as const;
export const streetStaticDirtMode = {
  disabled: 0,
  overlay: 1,
  direct: 2,
  pavement: 3,
  overlayUv1: 4,
} as const;
export const streetStaticLayerMode = {
  standard: 0,
  pavement: 1,
  authoredProp: 2,
  terrainLodDiffuse: 3,
} as const;
export const terrainLodTwoLayerDiffuse = {
  effect: 0x31873a26,
  secondarySlot: 7,
  secondaryUvDescriptor: 0x10,
  colorDescriptor: 0x30,
  blendComponent: 1,
} as const;
export const terrainVertexColorDescriptor = 0x04;
export const staticPropMaterialLayout = {
  opaqueBucket: 128,
  fullPlacementByte: 255,
  primaryUvDescriptor: 0x0c,
  secondaryUvDescriptor: 0x10,
  baseColorDescriptor: 0x04,
  layerWeightDescriptor: 0x30,
  minimumConstantBytes: 0x114,
  secondaryUvSelector: 0x6c,
  secondaryUvScale: [0x70, 0x74],
  layerTintStrength: [0x34, 0x68],
  layerWeightPower: 0xb0,
  unitFields: [0x38, 0x5c, 0x8c, 0x90, 0xa8, 0xb8, 0xc0, 0xc8, 0xd0, 0xdc, 0x110],
  zeroFields: [0x20, 0x58, 0x88, 0xac, 0xbc, 0xc4, 0xd4, 0xd8, 0xe0, 0xe4],
  primaryUv: 1,
  secondaryUv: 2,
} as const;
export const layerOneNormalBindingHash = 0x84c69350;
export const layerTwoNormalBindingHash = 0x58b6e707;
export const staticGroundNormalLayout = {
  uvSelectorOffsets: [0x14, 0x48],
  strengthOffsets: [0x0c, 0x40],
  primaryUvSelector: 1,
} as const;
export const staticGroundDirtLayout = {
  unitOffsets: [0xa0, 0xac, 0xb0, 0xc4, 0xc8],
  zeroOffsets: [0xd0, 0xd4],
  uvDescriptor: 0x10,
  fullPlacementByte: 255,
} as const;
export const signBackingEffect = 0x7f04a63a;
export const signGlyphEffect = 0x9eedd8db;
export const layeredSignGlyphEffect = 0x3e933acd;
export const layeredRoadSignEffect = 0xb9c159da;
export const propSignGlyphEffect = 0x6161fc0c; // prop_batch_decal_blend_text
export const runtimeSignEffect = 0x8e0475a1; // signs
export const tintedClothEffect = 0x05e643cb;
// Foliage materials also occur on standalone drawables such as planters and driftwood.
export const reflectedDiffuseEffects = new Set([0x28d751f1, 0x578bb142, 0x40be6a4d]);
export const groundBlendDecalEffect = 0xec8e6107;
export const terrainGroundDecalEffect = 0xa36cf645; // terrain_decal_ground
export const surfaceOpacityEffects = new Set([
  0x0ca0d9a0,
  groundBlendDecalEffect,
  terrainGroundDecalEffect,
]);
export const objectDecalEffects = new Set([
  decalBlendEffect,
  layeredObjectDecalEffect,
  0x037206ee,
  0xcb0ad158, // Cloth lettering uses diffuse alpha coverage.
  standardDecalEffect, // standard_decal
  0x2b086876, // standard_dirt_decal
  0xea9cce3a, // standard_pxm_decal
  0x5ee453cc, // standard_decal_ground
]);
export const objectDirtEffects = new Set([0xc18881f1, 0xaf83d7c6, 0x5d3b9bfa, 0xcbe2712d]);
export const layeredGroundEffects = new Set([
  vertexBlendedGroundEffect,
  vertexBlendedUv3GroundEffect,
  sectorBlendedGroundEffect,
]);
export const mixedProjectedGroundEffect = 0x6f968246;
// Shader name unknown. Slot zero holds packed data, not ground color.
export const unrecognizedPackedGroundEffect = 0x1ae17fd6;
export const uv3LandscapeEffect = 0x27e5c49d; // standard_uber_4lyr_pxm_hbb_uv3
export const spxUV3LandscapeEffect = 0x76fcff28; // standard_uber_4lyr_spx_dm_hbb_uv3
export const spxUv3StaticLayout = {
  minimumConstantsBytes: 0x250,
  primaryTransform: 0x00,
  secondaryTransform: 0x10,
  layerFrame: 0x20,
  sectorReroute: 0x30,
  normalStrength: 0x60,
  maskAndTintUv: 0x70,
  sectorSampling: 0x90,
  projectedColorUv: 2,
  alternateMaskSampler: 1,
  displacementStrength: 0xc0,
  displacementCenter: 0xd0,
  displacementRefine: 0xe0,
  heightGain: 0xf0,
  heightCutoff: 0x100,
  heightPower: 0x110,
  sectorTintMode: 0x120,
  sectorTintScale: 0x130,
  sectorTintAmount: 0x140,
  vertexTintMode: 0x150,
  vertexTintScale: 0x160,
  vertexTintAmount: 0x170,
  tintOrder: 0x180,
  tintCoverage: 0x190,
  grazingRoughness: 0x1a0, // Per-layer grazing gain shared by SPX and PXM.
  transmission: 0x1e0, // Scales the independently blended material alpha.
  detailSlices: 0x200,
  detailLayer: 0x210,
  detailDefaultSlot: 6,
  detailAtlasSliceCount: 32,
  detailSmallBufferBytes: 0x70,
  detailRowBytes: 0x1c,
  detailColorStrength: 0,
  detailLowRoughness: 4,
  detailHighRoughness: 8,
  detailLayerBytes: 16,
  detailFadeStartDepthMeters: 10,
  displacementStartMeters: 3,
  displacementEndMeters: 18,
  detailFadeEndDepthMeters: 15,
  tertiaryUv: 3,
  maskSamplerSelector: 0,
  weightSlot: 2,
  displacementControlSlot: 3,
  tintSlot: 16,
  diffuseSlots: [14, 12, 9, 13],
  packedSlots: [4, 0, 5, 1],
  normalSlots: [15, 10, 11, 7],
} as const;
export const fixedUVLandscapeEffect = 0xb21f1ba5; // standard_uber_4lyr_pxm_hbb_fixuv1
export const singleSidedLandscapeEffects = new Set([
  projectedRoadEffect,
  uv3LandscapeEffect,
  vertexBlendedUv3GroundEffect,
  spxUV3LandscapeEffect,
]);
export const uberGroundEffects = new Set([
  uberGroundEffect, // standard_uber_4lyr_pxm_hbb
  uv3LandscapeEffect,
  fixedUVLandscapeEffect,
  dpmUberGroundEffect, // standard_uber_4lyr_dpm_dfm_dm_hbb
  0xf8e1f225, // standard_uber_4lyr_dfm_dm_hbb_uv3
  dpmDfmUv3GroundEffect, // standard_uber_4lyr_dpm_dfm_dm_hbb_uv3
]);
export const reflectedGroundDecals = new Set([0xde6b843d, groundSurfaceDecalEffect]);
// These road decals have a readable DiffuseTex and a verified COLOR0 opacity channel.
export const roadDiffuseDecals = new Map([
  ["0x64d60e6f640d72cd", groundBlendDecalEffect],
  ["0x67285ccaf7a007e1", 0x0ca0d9a0],
  ["0xf43aa4d9144dd323", 0x0ca0d9a0],
  ["0x2599e2e9ad7685cd", 0x70746df0],
]);

// The renderer submits these values to the GLSL surfacePaletteMode uniform.
export const surfacePaletteMode = { disabled: 0, mask: 1, full: 2, constant: 3 } as const;

// Single-layer ground decals shape interpolated coverage with material relief.
export const terrainDecalLayout = {
  byteLength: 0x100,
  grazing: 0x20,
  normalGain: 0x6c,
  blendSharpness: 0x7c,
  tintAmount: 0x8c,
  tintGain: 0x90,
  heightLow: 0xa0,
  heightHigh: 0xa4,
  colorGain: 0xd0,
  colorExponent: 0xe0,
  sharpnessRange: 19,
  heightEpsilon: 0.0001,
} as const;

export const groundBlendDecalLayout = {
  primaryTintWeight: 0x90,
  alternateTintWeight: 0x94,
  alternateTintRed: 0xa0,
  alternateTintGreen: 0xa4,
  alternateTintBlue: 0xa8,
  opacityScale: 0xb8,
  opacityExponent: 0xc8,
  primaryDetailSlice: 0xe8,
  secondaryDetailSlice: 0xec,
  byteLength: 0xf0,
  disabledDetailSlice: 24,
} as const;

export const layerWeightMaskBindingHash = 0xc075f9b6;
export const layerProjectionBindingSlots = [
  [2, layerWeightMaskBindingHash],
  [9, 0x32b9df09],
  [12, 0xd883aa9e],
  [13, 0x3d10f3b7],
  [14, 0xce7b968e],
] as const;

export const streetDiffuseCutoutAlpha = 0.5;
export const grassBatchWindEffect = 0x3b0cbedb;
export const grassBatchLodWindEffect = 0x59901995;
export const grassBatchFacingWindEffect = 0x2719c90f;
export const grassFacingCenters = {
  descriptor: 0x48,
  float3: 0x63,
  components: 3,
} as const;
export const grassBatchLodEffect = 0x0a42ec47;
// standard_batch places cutout geometry with a per-instance RGB tint.
// These fields belong to the first reflected constant buffer.
export const standardBatchLayout = {
  effect: 0x05ac49c2,
  bucket: 0x83,
  buffers: 8,
  strength: 0x20,
  tintGain: 0x24,
  reliefScale: 0x2c,
  reliefBias: 0x30,
  grazing: 0x38,
  normalGain: 0x8c,
  maskAmount: 0xb4,
  alternateMask: 0xb8,
} as const;

// prop_batch uses the affine instance stream. The mask and grazing
// selectors move independently of the shared diffuse and normal fields.
export const propBatchLayout = {
  ...standardBatchLayout,
  effect: 0x15305bec,
  bucket: 0x80,
  grazing: 0x3c,
  maskAmount: 0xb0,
  alternateMask: 0xb4,
} as const;

// Budget per material array including all mips. On an adapter without
// BC this leaves room for six 512² RGBA layers and their authored tails.
export const batchArrayBytes = 8 * 1024 * 1024;
// Two-layer affine props with vertex-painted coverage, no local palette.
// Other prop_2lyr_batch layouts keep their existing material path.
export const layeredBatchLayout = {
  buffers: 8,
  normalGain: 0x30,
  grazing: 0x54,
  secondGrazing: 0x84,
  layerPower: 0.15,
  placementScale: 3,
  dirtGain: 0.3,
  dirtContrast: 3,
  // UV0 for the base, UV1 for the control and coating. Full instance
  // tint and mask, additive weight control, direct dirt at UV1.
  unitFields: [
    0x20, 0x24, 0x28, 0x34, 0x38, 0x5c, 0x64, 0x68, 0x70, 0x74, 0x8c, 0xb4, 0xb8, 0xc4, 0xd0, 0x110,
  ],
  zeroFields: [0x58, 0x88, 0x94, 0xa0, 0xa4, 0xa8, 0xac, 0xbc, 0xcc, 0xe4],
  controlUv: 0x90,
  dirtGainOffset: 0xc0,
  dirtContrastOffset: 0xc8,
} as const;

export const grassBatchTint = {
  staticEffect: 0x10d73576,
  bucket: 131,
  staticStrength: 0x80,
  windStrength: 0xbc,
  colorDescriptor: 0x30,
} as const;
export const grassBatchCoverage = {
  bufferTableOffset: 8,
  gainOffset: 0xb8,
  staticGainOffset: 0x7c,
  bumpStrengthOffset: 0x2c,
  terrainNormalBlendOffset: 0xb0,
  staticTerrainNormalBlendOffset: 0x74,
  grazingOffset: 0x100,
  staticGrazingOffset: 0xc0,
} as const;
export const treeWindCutout = {
  effect: 0x255417c3,
  bufferTableOffset: 8,
  bumpStrengthOffset: 0x84,
  grazingRoughnessOffset: 0x88,
  coverageGainOffset: 0x8c,
  baseOffset: 0x9c,
  angleExponentOffset: 0xa0,
  capOffset: 0xa4,
} as const;
// Reflection identifies SpecularTex by its name hash. Its table position
// can differ from the shader's sampling order. BumpTex uses normalBindingHash.
export const foliageSpecBindingHash = 0xc6f46e79;
export const treeWindCoverageViewGain = 2;
// Full coverage in the textured caster passes. Tree cards double coverage
// before the same alpha comparison used for packed ground vegetation.
export const plantShadowCoverage = { cutoff: 90 / 255, treeGain: 2 } as const;
export const streetVegetationDither = { x: 0.06711056, y: 0.00583715, scale: 52.9829189 } as const;
export const streetLeafBacklight = {
  red: 0.63,
  blue: 0.37,
  strength: 0.27,
  start: 0.05,
  end: 0.75,
} as const;
export const streetDecalDepthBias = { slope: -1, constant: -1 } as const;
export const streetFrontDecalNormalOffsetMeters = 0.002;
export const streetNavigationStyle = {
  materialId: 69,
  offsetMeters: 0.045,
  color: [0.32, 0.95, 0.76] as const,
};

export const streetLayeredWeightFloor = 0.01;
export const streetDecalControlSharpness = 4;
export const streetDecalPrimaryAlphaFloor = 0.025;
export const streetStaticLayerPowerFloor = 0.001;

export const streetSkylineMaterial = { distant: 70, aggregate: 75 } as const;

export const streetOverviewLandMaterial = 74;
// The overview material's untinted vertex defaults to alpha 255 in both renderers.
export const streetOverviewAlbedoColorMarker = 0;
export const streetOverviewSeabedMaterial = 76;

// Stable color-source choices for a bound draw span.
export const streetDrawColorRoute = {
  base: 0,
  ground: 1,
  canopy: 2,
  refined: 3,
  preferredRefinement: 4,
} as const;

// This blade atlas has four separate root groups across its lower half.
// Leave narrow single-blade strips and the irregular upper row alone.
export const streetBladeAtlas = {
  texture: "0x4f3574e6e315abdf",
  columns: 4,
  lowerRow: 0.5,
  minimumWidth: 0.1,
  maximumWidth: 0.25,
  bentWidth: 0.29,
  rootStart: 0.94,
  tipEnd: 0.74,
} as const;

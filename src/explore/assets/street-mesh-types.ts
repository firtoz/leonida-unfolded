import type { StreetInlandWaterTile } from "../water/street-inland-water";
import type { Bounds } from "../../map/native-spatial";
import type { DecalLayers, RoadLayers, RoadVertices } from "../materials/street-road-material";
import type { TerrainLayers } from "../terrain/street-terrain-material";
import type { DynamicTerrainSource } from "../terrain/street-dynamic-terrain";
import type { Placement } from "./street-placement";
import type { StreetSignFont } from "../materials/street-sign-font";
import type { StreetRoller } from "../world/street-roller";
import type { InteriorMembership } from "../world/street-interior";
import type {
  VegetationBatch,
  VegetationInstanceLayout,
  VegetationLocator,
  VegetationModel,
} from "../foliage/street-vegetation";
import type { PlacementLayer } from "./street-mesh-placements";

export type Vec3 = [number, number, number];
export type StreetMesh = {
  origin: Vec3;
  vertices: Float32Array<ArrayBuffer>;
  indices: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
};
export type PropMaterialLayers = {
  textures: readonly [
    diffuse0: string,
    diffuse1: string,
    material0: string,
    material1: string,
    control: string,
  ];
  palette: Uint8Array;
  paletteKey: string;
  weightPower: number;
  dirt?: string;
  parallax?: {
    materials: readonly [string, string];
    march: readonly [number, number, number, number];
  };
};
export type StaticMaterialLayers = {
  textures: PropMaterialLayers["textures"];
  bridgePalette?: true;
  authoredProp?: true;
  weightPower: number;
  layerControl: number;
  controlChannels?: readonly [number, number, number, number];
  paletteStrength?: readonly [number, number];
  secondaryScale?: readonly [number, number];
  controlUV0?: true;
  detail?: readonly [StaticLayerDetail | undefined, StaticLayerDetail | undefined];
  detailNormalStrength?: readonly [number, number];
  normals?: readonly [string, string];
  groundedNormalFrame?: true;
  parallax?: NonNullable<PropMaterialLayers["parallax"]>["march"];
  dirt?: string;
  dirtDirect?: true;
  dirtOverlayUv1?: true;
  pavementDirtGain?: number;
};
export type StaticLayerDetail = readonly [
  scaleU: number,
  scaleV: number,
  strength: number,
  phase: 0 | 1,
  slice?: number,
  sliceRemap?: readonly number[],
];
export type StreetRoomMaterial = {
  colorCube: string;
  projected: string;
  parameters: readonly [number, number, number, number];
  // Absence selects the per-pane dimensions encoded in COLOR2 and UV3.
  fixedSize?: readonly [depth: number, scale: number, height: number];
  // Curved panes share a box scale and carry its yaw in the second size component.
  curvedScale?: number;
  optics?: {
    lightCube: string;
    normal?: string;
    textures: [base: string, coating: string, tint: string, baseMask: string, coatingMask: string];
    coatingTint?: string;
    coverage?: readonly [
      control: number,
      inverseContrast: number,
      strength: number,
      offset: number,
    ];
    // A missing coating selects the single-layer path.
    coating?: readonly [secondary: number, scaleU: number, scaleV: number, tint: number];
    uvBounds?: readonly [number, number, number, number];
    absorption: readonly [red: number, green: number, blue: number, range: number];
    density: readonly [base: number, cap: number, incidence: number, mask: number];
    emission: readonly [gain: number, projection: number, power: number, tint: number];
    refraction: readonly [index: number, strength: number];
    refractionEnabled: boolean;
    response: readonly [surface: number, opacity: number, dimming: number, mask: number];
    baseTint: number;
    baseSecondary: boolean;
  };
  glass?: {
    textures: [string, string, string, string, string];
    density: [number, number, number];
    absorption: [number, number, number, number];
  };
};
export type SurfaceDecalBlend = { control: string; dirt: string; reciprocal: number };
export type StreetDiffuseCutout = readonly [
  base: number,
  angleExponent: number,
  cap: number,
  coverageGain?: number,
];
export type SurfaceInstancePalette = Pick<PropMaterialLayers, "palette" | "paletteKey"> & {
  zeroDirtOnly?: true;
};
export type TerrainLodDiffuse = { secondary: string };
export type StreetPlantSurface = {
  spec: string;
  /** Signed height from the blue channel of a single-layer batch. */
  reliefScale?: number;
  reliefBias?: number;
  /** Present on grass batches. Their slope normal is mixed after bump mapping. */
  terrainNormalBlend?: number;
  grazing: number;
};

export type TerrainDecal = {
  coverage: [low: number, high: number, power: number, colorGain: number];
  surface: [normalGain: number, grazing: number, tintWeight: number, tintGain: number];
};

type MaterialSpan = {
  first: number;
  count: number;
  texture: string | null;
  unsupportedEffect?: number;
  vertexPalette?: true;
  terrainLodDiffuse?: TerrainLodDiffuse;
  bump?: string;
  bumpStrength?: number;
  plantSurface?: StreetPlantSurface;
  ground?: boolean;
  water?: boolean;
  cutout?: boolean;
  softFoliageEdges?: true;
  grassCoverageGain?: number;
  diffuseCutout?: StreetDiffuseCutout;
  overlay?: boolean;
  frontOnlyDecal?: boolean;
  singleSided?: boolean;
  groundBlend?: boolean;
  vertexOpacity?: boolean;
  noDecalColor?: true;
  fallback?: string;
  textureBounds?: Bounds;
  road?: RoadLayers;
  terrain?: TerrainLayers;
  decalLayers?: DecalLayers;
  terrainDecal?: TerrainDecal;
  retroBlend?: number;
  retroPrimaryUV0?: true;
  decalTintMasks?: [string, string];
  decalTintMask?: string;
  surfacePalette?: string | true;
  surfacePaletteMaskScale?: number;
  surfacePaletteBackBlend?: number;
  surfacePaletteAlternate?: [number, number, number, number];
  instancePalette?: SurfaceInstancePalette;
  pairedSignBacking?: true;
  surfaceDecalBlend?: SurfaceDecalBlend;
  propLayers?: PropMaterialLayers;
  staticLayers?: StaticMaterialLayers;
  room?: StreetRoomMaterial;
};
type Appearance = { uv: Float32Array<ArrayBuffer>; spans: MaterialSpan[] };
export type AppearanceBuilder = {
  uv: number[];
  spans: MaterialSpan[];
  normals?: { first: number; values: Int16Array }[];
  placedNormals?: { first: number; words: Uint32Array }[];
  foliage?: boolean;
  authoredTreeNormals?: boolean;
  windLinks?: { first: number; indices: Uint8Array; phase?: Uint8Array }[];
  coarseGeometry?: boolean;
  signFont?: StreetSignFont;
  waterScum?: string;
  mixedWater?: boolean;
  packedVegetationTint?: true;
  instanceBaseColor?: true | "batch" | "layeredBatch";
  ordinaryPropLayers?: true;
  mixedTintSelectors?: true;
  placementLayer?: PlacementLayer;
  dynamic?: DynamicTerrainSource[];
  terrainColors?: { first: number; values: Uint8Array }[];
  terrainSectorFallbacks?: Set<string>;
  terrainTintUV?: { first: number; values: Float32Array }[];
  terrainTangents?: { first: number; values: Int16Array }[];
  terrainSecondaryTangents?: { first: number; values: Int16Array }[];
  terrainControls?: { first: number; values: Uint16Array }[];
  road?: { first: number; coordinates: Float32Array; weights: Uint8Array }[];
  decalOpacity?: { first: number; values: Uint8Array }[];
  parallaxDirtBias?: { first: number; values: Uint8Array }[];
  decalBlend?: { first: number; values: Uint8Array }[];
};
// Ranges are radial distances to individual plant origins. The independent
// batch fade and optional replacement canopy still cover the entire model.
export type PlantLevel = { firstSpan: number; endMeters: number };
export type InstanceTile = { first: number; count: number; bounds: Bounds };
export type StreetChunk = StreetMesh & {
  id: string;
  bounds: Bounds;
  kind:
    | "terrain"
    | "structure"
    | "collision"
    | "water"
    | "road"
    | "foliage"
    | "navigation"
    | "skyline"
    | "prop";
  interior?: InteriorMembership;
  inlandWater?: StreetInlandWaterTile;
  pauseMapWater?: { directFootprintIndices: number };
  roller?: StreetRoller;
  geometryKey?: string;
  packedSlodCenter?: readonly [number, number, number];
  packedSlodProjection?: readonly [horizontal: number, vertical: number];
  packedVegetationTint?: true;
  instanceBaseColor?: true | "batch" | "layeredBatch";
  cropCanopy?: true;
  canopyCoverage?: readonly [floor: number, scale: number];
  canopyExtents?: Uint8Array<ArrayBuffer>;
  plantLevels?: PlantLevel[];
  packedPlantRange?: true;
  packedPlantFade?: true;
  vegetationLinearFade?: true;
  vegetationLod?: {
    key: string;
    parent?: string;
    count: number;
    level: number;
    fallback?: true;
    instanceSlots?: true;
    parentInstance?: number;
    parentIndices?: number[];
  };
  modelName?: string;
  placementLod?: import("../inspection/street-placement-probe").PlacementLodLink;
  visualOnly?: true;
  foregroundPreview?: true;
  overview?: true;
  coarseCoast?: StreetChunk;
  aggregate?: true;
  indexedTerrain?: "supplement" | "replacement";
  terrainIndexBounds?: Uint32Array<ArrayBuffer>;
  localGeometry?: import("../streaming/street-local-geometry").StreetLocalGeometry;
  textureDemand?: import("../streaming/street-texture-demand").StreetTextureDemand;
  appearance?: Appearance;
  normals?: Int16Array<ArrayBuffer>;
  packedNormals?: Uint32Array<ArrayBuffer>;
  terrainColors?: Uint8Array<ArrayBuffer>;
  terrainTintUV?: Float32Array<ArrayBuffer>;
  terrainTangents?: Int16Array<ArrayBuffer>;
  terrainSecondaryTangents?: Int16Array<ArrayBuffer>;
  terrainControls?: Uint16Array<ArrayBuffer>;
  road?: RoadVertices;
  decalOpacity?: Uint8Array<ArrayBuffer>;
  decalBlend?: Uint8Array<ArrayBuffer>;
  replaces?: string;
  instances?: {
    poses: Float32Array<ArrayBuffer>;
    ids?: string[];
    affine?: true;
    tiles?: InstanceTile[];
    // Transfer representation of tiles, consumed before scene installation.
    tileData?: Float64Array<ArrayBuffer>;
    ordinals?: Uint16Array<ArrayBuffer>;
    tintSelectors?: Uint8Array<ArrayBuffer>;
    propLayerControls?: Uint8Array<ArrayBuffer>;
    propDirtControls?: Uint8Array<ArrayBuffer>;
  };
  collision?: { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> };
  dynamic?: DynamicTerrainSource[];
  vegetation?: number;
  vegetationFadeStart?: number;
  drawDistance?: number;
};
export type StreetAsset = {
  skylineSupports?: StreetAsset[];
  interior?: InteriorMembership;
  name: string;
  center: number[];
  instance: number[];
  streams: number[][];
  system: number;
  at: number;
  hash: number;
  parts?: number[];
  geometryDescriptor?: number;
  collisionRef?: number;
  coverage?: number[];
  kind?: string;
  id?: string;
  distantDescriptor?: number;
  indexed?: true;
  aggregate?: true;
  centerZ?: number;
  localBounds?: Bounds;
  drawable?: number;
  graphicsRange?: VegetationModel["graphicsRange"];
  terrainLink?: import("../inspection/street-placement-probe").TerrainPlacementLink;
  placementLod?: import("../inspection/street-placement-probe").PlacementLodLink;
  placement?: Placement;
  batchStreams?: number[][];
  batchSkip?: number[];
  affineProps?: {
    batch: VegetationBatch;
    layout: VegetationInstanceLayout;
    source: VegetationLocator;
    duplicates?: Vec3[];
  };
};

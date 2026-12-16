const streetWebgpuAntialiasingModes = ["off", "fast", "high", "temporal"] as const;
export const streetDetailLevels = ["low", "standard", "high"] as const;
export type StreetDetailLevel = (typeof streetDetailLevels)[number];
type DetailOverride = StreetDetailLevel | "inherit";

export const streetModelDistanceScale = { low: 0.7, standard: 1, high: 1.35 } as const;
export const streetTextureFirstMip = { low: 2, standard: 1, high: 0 } as const;
// Keep full terrain on close slopes and in zoomed or high-resolution views.
export const streetTerrainLodEconomy = {
  minimumMeters: 200,
  maximumPixelsPerMeter: 4,
  entryMarginMeters: 16,
} as const;
export const streetMeshLodEconomy = { minimumMeters: 35, maximumPixels: 110 } as const;
export const streetDistanceQualityDefaults = { nearMeters: 24, farMeters: 85 } as const;
const streetDistanceQualityLimitMeters = 2000;
type DistanceQuality = { nearMeters: number; farMeters: number };

function distanceThreshold(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(1, Math.min(streetDistanceQualityLimitMeters, Math.round(value)))
    : fallback;
}

export function streetDetailAtDistance(
  distanceSquared: number,
  bands: DistanceQuality,
  maximum: StreetDetailLevel = "high",
) {
  if (maximum === "low" || distanceSquared >= bands.farMeters ** 2) return "low";
  if (maximum === "standard" || distanceSquared >= bands.nearMeters ** 2) return "standard";
  return "high";
}

function detailLevel(value: unknown, fallback: StreetDetailLevel): StreetDetailLevel {
  return streetDetailLevels.find((level) => level === value) ?? fallback;
}

function detailOverride(value: unknown): DetailOverride {
  return streetDetailLevels.find((level) => level === value) ?? "inherit";
}

export const streetWebgpuAmbientOcclusionModes = ["off", "standard", "low-height"] as const;
export const streetWebgpuShadowDetailModes = [
  "standard",
  "detail",
  "soft-contact",
  "depth-contact",
] as const;
const directionalSkyAo = "directional-sky";
const directionalSkyGroundAo = "directional-sky-ground";
const streetWebgpuAmbientOcclusionPreferences = [
  ...streetWebgpuAmbientOcclusionModes,
  directionalSkyAo,
  directionalSkyGroundAo,
] as const;
const streetWebgpuFoliageShadingModes = [
  "off",
  "coverage",
  "rays",
  "direct-rays",
  "sky-rays",
] as const;

export type StreetWebgpuAntialiasing = (typeof streetWebgpuAntialiasingModes)[number];
export type StreetWebgpuAmbientOcclusionMode = (typeof streetWebgpuAmbientOcclusionModes)[number];
export type StreetWebgpuShadowDetail = (typeof streetWebgpuShadowDetailModes)[number];

export type StreetWebgpuQualityOptions = {
  distanceQuality?: DistanceQuality;
  meshLod?: StreetDetailLevel;
  foliageLod?: StreetDetailLevel;
  textureQuality?: StreetDetailLevel;
  meshTextureQuality?: StreetDetailLevel;
  foliageTextureQuality?: StreetDetailLevel;
  decals?: boolean;
  antialiasing?: StreetWebgpuAntialiasing;
  ambientOcclusion?: StreetWebgpuAmbientOcclusionMode;
  directionalAmbientOcclusion?: boolean;
  directionalGroundOcclusion?: boolean;
  overheadOcclusion?: boolean;
  foliageShadowHandoff?: boolean;
  terrainLipShadows?: boolean;
  authoredTerrainDetail?: boolean;
  authoredPavementDetail?: boolean;
  authoredGroundNormals?: boolean;
  authoredPropMaterials?: boolean;
  authoredBridgeMaterials?: boolean;
  preciseBridgeCoverage?: boolean;
  authoredTreeNormals?: boolean;
  highContrastClouds?: boolean;
  fullSkyScattering?: boolean;
  subtleRoadWear?: boolean;
  smootherAsphaltTextures?: boolean;
  foliageCoverage?: boolean;
  softFoliageEdges?: boolean;
  stableGrassCoverage?: boolean;
  foliageRayShadows?: boolean;
  directFoliageRayShadows?: boolean;
  skyFoliageRayOcclusion?: boolean;
  shadowDetail?: StreetWebgpuShadowDetail;
};

export type StreetWebgpuQualityPreference = {
  automaticDistanceQuality: boolean;
  nearQualityMeters: number;
  farQualityMeters: number;
  modelQuality: StreetDetailLevel;
  meshLod: DetailOverride;
  foliageLod: DetailOverride;
  textureQuality: StreetDetailLevel;
  meshTextureQuality: DetailOverride;
  foliageTextureQuality: DetailOverride;
  decals: boolean;
  antialiasing: StreetWebgpuAntialiasing;
  ambientOcclusion: (typeof streetWebgpuAmbientOcclusionPreferences)[number];
  foliageShading: (typeof streetWebgpuFoliageShadingModes)[number];
  softFoliageEdges: boolean;
  stableGrassCoverage: boolean;
  shadowDetail: StreetWebgpuShadowDetail;
  overheadOcclusion: boolean;
  foliageShadowHandoff: boolean;
  terrainLipShadows: boolean;
  authoredTerrainDetail: boolean;
  authoredPavementDetail: boolean;
  authoredGroundNormals: boolean;
  authoredPropMaterials: boolean;
  authoredBridgeMaterials: boolean;
  preciseBridgeCoverage: boolean;
  authoredTreeNormals: boolean;
  highContrastClouds: boolean;
  fullSkyScattering: boolean;
  subtleRoadWear: boolean;
  smootherAsphaltTextures: boolean;
};

export function normalizeStreetWebgpuQuality(value: unknown): StreetWebgpuQualityPreference {
  const quality = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const nearQualityMeters = Math.min(
    streetDistanceQualityLimitMeters - 1,
    distanceThreshold(quality.nearQualityMeters, streetDistanceQualityDefaults.nearMeters),
  );
  return {
    automaticDistanceQuality: quality.automaticDistanceQuality === true,
    nearQualityMeters,
    farQualityMeters: Math.max(
      nearQualityMeters + 1,
      distanceThreshold(quality.farQualityMeters, streetDistanceQualityDefaults.farMeters),
    ),
    modelQuality: detailLevel(quality.modelQuality, "standard"),
    meshLod: detailOverride(quality.meshLod),
    foliageLod: detailOverride(quality.foliageLod),
    textureQuality: detailLevel(quality.textureQuality, "high"),
    meshTextureQuality: detailOverride(quality.meshTextureQuality),
    foliageTextureQuality: detailOverride(quality.foliageTextureQuality),
    decals: quality.decals !== false,
    antialiasing:
      streetWebgpuAntialiasingModes.find((mode) => mode === quality.antialiasing) ??
      (quality.antialiasing === undefined ? "temporal" : "off"),
    ambientOcclusion:
      streetWebgpuAmbientOcclusionPreferences.find(
        (mode) => mode === (quality.ambientOcclusion ?? quality.groundShading),
      ) ?? "off",
    foliageShading:
      streetWebgpuFoliageShadingModes.find(
        (mode) => mode === (quality.foliageShading ?? quality.groundShading),
      ) ?? "off",
    softFoliageEdges:
      typeof quality.softFoliageEdges === "boolean"
        ? quality.softFoliageEdges
        : quality.stableGrassCoverage !== true,
    stableGrassCoverage: quality.stableGrassCoverage === true,
    shadowDetail:
      streetWebgpuShadowDetailModes.find((mode) => mode === quality.shadowDetail) ?? "detail",
    overheadOcclusion: quality.overheadOcclusion !== false,
    foliageShadowHandoff: quality.foliageShadowHandoff !== false,
    terrainLipShadows: quality.terrainLipShadows === true,
    authoredTerrainDetail: quality.authoredTerrainDetail === true,
    authoredPavementDetail: quality.authoredPavementDetail === true,
    authoredGroundNormals: quality.authoredGroundNormals === true,
    authoredPropMaterials: quality.authoredPropMaterials === true,
    authoredBridgeMaterials: quality.authoredBridgeMaterials === true,
    preciseBridgeCoverage: quality.preciseBridgeCoverage === true,
    authoredTreeNormals: quality.authoredTreeNormals === true,
    highContrastClouds: quality.highContrastClouds === true,
    fullSkyScattering: quality.fullSkyScattering === true,
    subtleRoadWear: quality.subtleRoadWear === true,
    smootherAsphaltTextures: quality.smootherAsphaltTextures === true,
  };
}

export function streetWebgpuQualityOptions(
  preference: StreetWebgpuQualityPreference,
): StreetWebgpuQualityOptions {
  const { ambientOcclusion, foliageShading, shadowDetail } = preference;
  const directional =
    ambientOcclusion === directionalSkyAo || ambientOcclusion === directionalSkyGroundAo;
  return {
    distanceQuality: preference.automaticDistanceQuality
      ? { nearMeters: preference.nearQualityMeters, farMeters: preference.farQualityMeters }
      : undefined,
    meshLod: preference.meshLod === "inherit" ? preference.modelQuality : preference.meshLod,
    foliageLod:
      preference.foliageLod === "inherit" ? preference.modelQuality : preference.foliageLod,
    textureQuality: preference.textureQuality,
    meshTextureQuality:
      preference.meshTextureQuality === "inherit"
        ? preference.textureQuality
        : preference.meshTextureQuality,
    foliageTextureQuality:
      preference.foliageTextureQuality === "inherit"
        ? preference.textureQuality
        : preference.foliageTextureQuality,
    decals: preference.decals,
    antialiasing: preference.antialiasing,
    ambientOcclusion: directional ? "off" : ambientOcclusion,
    directionalAmbientOcclusion: directional,
    directionalGroundOcclusion: ambientOcclusion === directionalSkyGroundAo,
    foliageCoverage: foliageShading === "coverage",
    softFoliageEdges: preference.softFoliageEdges,
    stableGrassCoverage: preference.stableGrassCoverage,
    foliageRayShadows: foliageShading === "rays",
    directFoliageRayShadows: foliageShading === "direct-rays",
    skyFoliageRayOcclusion: foliageShading === "sky-rays",
    shadowDetail,
    overheadOcclusion: preference.overheadOcclusion,
    foliageShadowHandoff: preference.foliageShadowHandoff,
    terrainLipShadows: preference.terrainLipShadows,
    authoredTerrainDetail: preference.authoredTerrainDetail,
    authoredPavementDetail: preference.authoredPavementDetail,
    authoredGroundNormals: preference.authoredGroundNormals,
    authoredPropMaterials: preference.authoredPropMaterials,
    authoredBridgeMaterials: preference.authoredBridgeMaterials,
    preciseBridgeCoverage: preference.preciseBridgeCoverage,
    authoredTreeNormals: preference.authoredTreeNormals,
    highContrastClouds: preference.highContrastClouds,
    fullSkyScattering: preference.fullSkyScattering,
    subtleRoadWear: preference.subtleRoadWear,
    smootherAsphaltTextures: preference.smootherAsphaltTextures,
  };
}

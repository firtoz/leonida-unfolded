export const streetWebgpuAmbientOcclusionModes = ["off", "standard", "low-height"] as const;
export const streetWebgpuShadowDetailModes = ["standard", "detail"] as const;
const directionalSkyAo = "directional-sky";
const directionalSkyGroundAo = "directional-sky-ground";
const streetWebgpuAmbientOcclusionPreferences = [
  ...streetWebgpuAmbientOcclusionModes,
  directionalSkyAo,
  directionalSkyGroundAo,
] as const;
const streetWebgpuFoliageShadingModes = ["off", "coverage", "rays"] as const;

export type StreetWebgpuAmbientOcclusionMode = (typeof streetWebgpuAmbientOcclusionModes)[number];
export type StreetWebgpuShadowDetail = (typeof streetWebgpuShadowDetailModes)[number];

export type StreetWebgpuQualityOptions = {
  ambientOcclusion?: StreetWebgpuAmbientOcclusionMode;
  directionalAmbientOcclusion?: boolean;
  directionalGroundOcclusion?: boolean;
  authoredTerrainDetail?: boolean;
  subtleRoadWear?: boolean;
  foliageCoverage?: boolean;
  foliageRayShadows?: boolean;
  shadowDetail?: StreetWebgpuShadowDetail;
};

export type StreetWebgpuQualityPreference = {
  ambientOcclusion: (typeof streetWebgpuAmbientOcclusionPreferences)[number];
  foliageShading: (typeof streetWebgpuFoliageShadingModes)[number];
  shadowDetail: StreetWebgpuShadowDetail;
  authoredTerrainDetail: boolean;
  subtleRoadWear: boolean;
};

export function normalizeStreetWebgpuQuality(value: unknown): StreetWebgpuQualityPreference {
  const quality = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    ambientOcclusion:
      streetWebgpuAmbientOcclusionPreferences.find(
        (mode) => mode === (quality.ambientOcclusion ?? quality.groundShading),
      ) ?? "off",
    foliageShading:
      streetWebgpuFoliageShadingModes.find(
        (mode) => mode === (quality.foliageShading ?? quality.groundShading),
      ) ?? "off",
    shadowDetail:
      streetWebgpuShadowDetailModes.find((mode) => mode === quality.shadowDetail) ?? "standard",
    authoredTerrainDetail: quality.authoredTerrainDetail === true,
    subtleRoadWear: quality.subtleRoadWear === true,
  };
}

export function streetWebgpuQualityOptions(
  preference: StreetWebgpuQualityPreference,
): StreetWebgpuQualityOptions {
  const { ambientOcclusion, foliageShading, shadowDetail } = preference;
  const directional =
    ambientOcclusion === directionalSkyAo || ambientOcclusion === directionalSkyGroundAo;
  return {
    ambientOcclusion: directional ? "off" : ambientOcclusion,
    directionalAmbientOcclusion: directional,
    directionalGroundOcclusion: ambientOcclusion === directionalSkyGroundAo,
    foliageCoverage: foliageShading === "coverage",
    foliageRayShadows: foliageShading === "rays",
    shadowDetail,
    authoredTerrainDetail: preference.authoredTerrainDetail,
    subtleRoadWear: preference.subtleRoadWear,
  };
}

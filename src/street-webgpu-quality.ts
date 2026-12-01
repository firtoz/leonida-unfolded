export const streetWebgpuAmbientOcclusionModes = ["off", "standard", "low-height"] as const;
export const streetWebgpuShadowDetailModes = ["standard", "detail"] as const;
const streetWebgpuFoliageShadingModes = ["off", "coverage", "rays"] as const;

export type StreetWebgpuAmbientOcclusionMode = (typeof streetWebgpuAmbientOcclusionModes)[number];
export type StreetWebgpuShadowDetail = (typeof streetWebgpuShadowDetailModes)[number];

export type StreetWebgpuQualityOptions = {
  ambientOcclusion?: StreetWebgpuAmbientOcclusionMode;
  foliageCoverage?: boolean;
  foliageRayShadows?: boolean;
  shadowDetail?: StreetWebgpuShadowDetail;
};

export type StreetWebgpuQualityPreference = {
  ambientOcclusion: StreetWebgpuAmbientOcclusionMode;
  foliageShading: (typeof streetWebgpuFoliageShadingModes)[number];
  shadowDetail: StreetWebgpuShadowDetail;
};

export function normalizeStreetWebgpuQuality(value: unknown): StreetWebgpuQualityPreference {
  const quality = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    ambientOcclusion:
      streetWebgpuAmbientOcclusionModes.find(
        (mode) => mode === (quality.ambientOcclusion ?? quality.groundShading),
      ) ?? "off",
    foliageShading:
      streetWebgpuFoliageShadingModes.find(
        (mode) => mode === (quality.foliageShading ?? quality.groundShading),
      ) ?? "off",
    shadowDetail:
      streetWebgpuShadowDetailModes.find((mode) => mode === quality.shadowDetail) ?? "standard",
  };
}

export function streetWebgpuQualityOptions(
  preference: StreetWebgpuQualityPreference,
): StreetWebgpuQualityOptions {
  const { ambientOcclusion, foliageShading, shadowDetail } = preference;
  return {
    ambientOcclusion,
    foliageCoverage: foliageShading === "coverage",
    foliageRayShadows: foliageShading === "rays",
    shadowDetail,
  };
}

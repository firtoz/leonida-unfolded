export const streetWebgpuAmbientOcclusionModes = ["off", "standard", "low-height"] as const;
export const streetWebgpuShadowDetailModes = ["standard", "detail"] as const;

export type StreetWebgpuAmbientOcclusionMode = (typeof streetWebgpuAmbientOcclusionModes)[number];
export type StreetWebgpuShadowDetail = (typeof streetWebgpuShadowDetailModes)[number];

export type StreetWebgpuQualityOptions = {
  ambientOcclusion?: StreetWebgpuAmbientOcclusionMode;
  foliageCoverage?: boolean;
  foliageRayShadows?: boolean;
  shadowDetail?: StreetWebgpuShadowDetail;
};

export const streetWebgpuGroundShadingModes = [
  ...streetWebgpuAmbientOcclusionModes,
  "coverage",
  "rays",
] as const;
export type StreetWebgpuGroundShading = (typeof streetWebgpuGroundShadingModes)[number];
export type StreetWebgpuQualityPreference = {
  groundShading: StreetWebgpuGroundShading;
  shadowDetail: StreetWebgpuShadowDetail;
};

export function normalizeStreetWebgpuQuality(value: unknown): StreetWebgpuQualityPreference {
  const quality = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    groundShading:
      streetWebgpuGroundShadingModes.find((mode) => mode === quality.groundShading) ?? "off",
    shadowDetail:
      streetWebgpuShadowDetailModes.find((mode) => mode === quality.shadowDetail) ?? "standard",
  };
}

export function streetWebgpuQualityOptions(
  preference: StreetWebgpuQualityPreference,
): StreetWebgpuQualityOptions {
  const { groundShading, shadowDetail } = preference;
  return {
    ambientOcclusion:
      streetWebgpuAmbientOcclusionModes.find((mode) => mode === groundShading) ?? "off",
    foliageCoverage: groundShading === "coverage",
    foliageRayShadows: groundShading === "rays",
    shadowDetail,
  };
}

import { streetWebgpuQualityStorageKey } from "../../viewer/app-storage-constants";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import {
  normalizeStreetWebgpuQuality,
  type StreetWebgpuQualityPreference,
} from "../webgpu/street-webgpu-quality";

export function createStreetQualityControls(
  get: <T extends HTMLElement = HTMLElement>(id: string) => T,
  initialQuality?: StreetWebgpuQualityPreference,
) {
  const input = (id: string) => get<HTMLInputElement>(id);
  const streetQuality = get("street-webgpu-quality");
  const streetQualityMain = get("street-quality-main");
  function streetDetailSelect(id: string, override = false) {
    const select = get<HTMLSelectElement>(id);
    if (override) select.add(new Option("Use master setting", "inherit"));
    for (const [label, value] of [
      ["Low", "low"],
      ["Standard", "standard"],
      ["High", "high"],
    ])
      select.add(new Option(label, value));
    return select;
  }
  const streetQualityModel = streetDetailSelect("street-quality-model");
  const streetQualityTextures = streetDetailSelect("street-quality-textures");
  const streetQualityMeshLod = streetDetailSelect("street-quality-mesh-lod", true);
  const streetQualityFoliageLod = streetDetailSelect("street-quality-foliage-lod", true);
  const streetQualityMeshTextures = streetDetailSelect("street-quality-mesh-textures", true);
  const streetQualityFoliageTextures = streetDetailSelect("street-quality-foliage-textures", true);
  const streetQualityDecals = input("street-quality-decals");
  const streetQualityDistance = input("street-quality-distance");
  const streetQualityNearMeters = input("street-quality-near-meters");
  const streetQualityFarMeters = input("street-quality-far-meters");
  function showStreetDistanceQuality(quality: StreetWebgpuQualityPreference) {
    streetQualityDistance.checked = quality.automaticDistanceQuality;
    streetQualityNearMeters.value = String(quality.nearQualityMeters);
    streetQualityFarMeters.value = String(quality.farQualityMeters);
  }
  const streetQualityAo = get<HTMLSelectElement>("street-quality-ao");
  const streetQualityFoliage = get<HTMLSelectElement>("street-quality-foliage");
  const streetQualityFoliageEdges = input("street-quality-foliage-edges");
  const streetQualityGrassCoverage = input("street-quality-grass-coverage");
  const streetQualityAntialiasing = get<HTMLSelectElement>("street-quality-antialiasing");
  const streetQualityShadow = get<HTMLSelectElement>("street-quality-shadow");
  const streetQualityOverhead = input("street-quality-overhead-occlusion");
  const streetQualityTerrain = input("street-quality-terrain-detail");
  const streetQualityPavement = input("street-quality-pavement-detail");
  const streetQualityGroundNormals = input("street-quality-ground-normals");
  const streetQualityPropMaterials = input("street-quality-prop-materials");
  const streetQualityBridge = input("street-quality-bridge-materials");
  const streetQualityBridgeCoverage = input("street-quality-bridge-coverage");
  const streetQualityTreeNormals = input("street-quality-tree-normals");
  const streetQualityTerrainLipShadows = input("street-quality-terrain-lip-shadows");
  const streetQualityFoliageShadowHandoff = input("street-quality-foliage-shadow-handoff");
  const streetQualityCloudContrast = input("street-quality-cloud-contrast");
  const streetQualityFullSkyScattering = input("street-quality-full-sky-scattering");
  const streetQualityRoadWear = input("street-quality-road-wear");
  const streetQualitySmootherAsphalt = input("street-quality-smoother-asphalt");
  let selectedStreetQuality = initialQuality;
  function streetQualityPreference() {
    if (selectedStreetQuality) return selectedStreetQuality;
    try {
      return normalizeStreetWebgpuQuality(
        JSON.parse(localStorage.getItem(streetWebgpuQualityStorageKey) ?? "{}"),
      );
    } catch {
      return normalizeStreetWebgpuQuality(null);
    }
  }
  function saveStreetQualityPreference(quality: StreetWebgpuQualityPreference) {
    selectedStreetQuality = quality;
    if (initialQuality) return;
    try {
      localStorage.setItem(streetWebgpuQualityStorageKey, JSON.stringify(quality));
    } catch {}
  }
  function showStreetQuality(
    preview: Pick<
      StreetWebgpuPreview,
      "supportsDirectFoliageRays" | "supportsOverheadOcclusion" | "supportsLocalShadowDetail"
    >,
    quality: StreetWebgpuQualityPreference,
  ) {
    showStreetDistanceQuality(quality);
    streetQualityModel.value = quality.modelQuality;
    streetQualityTextures.value = quality.textureQuality;
    streetQualityMeshLod.value = quality.meshLod;
    streetQualityFoliageLod.value = quality.foliageLod;
    streetQualityMeshTextures.value = quality.meshTextureQuality;
    streetQualityFoliageTextures.value = quality.foliageTextureQuality;
    streetQualityDecals.checked = quality.decals;
    streetQualityAntialiasing.value = quality.antialiasing;
    streetQualityAo.value = quality.ambientOcclusion;
    const directRays = get<HTMLOptionElement>("street-quality-direct-rays-option");
    directRays.hidden = !preview.supportsDirectFoliageRays;
    const skyRays = get<HTMLOptionElement>("street-quality-sky-rays-option");
    skyRays.hidden = directRays.hidden;
    streetQualityFoliage.value =
      directRays.hidden &&
      (quality.foliageShading === "direct-rays" || quality.foliageShading === "sky-rays")
        ? "off"
        : quality.foliageShading;
    streetQualityFoliageEdges.checked = quality.softFoliageEdges;
    streetQualityGrassCoverage.checked = quality.stableGrassCoverage;
    streetQualityShadow.value = quality.shadowDetail;
    streetQualityOverhead.checked = quality.overheadOcclusion;
    get("street-quality-overhead-option").hidden = !preview.supportsOverheadOcclusion;
    streetQualityTerrain.checked = quality.authoredTerrainDetail;
    streetQualityPavement.checked = quality.authoredPavementDetail;
    streetQualityGroundNormals.checked = quality.authoredGroundNormals;
    streetQualityPropMaterials.checked = quality.authoredPropMaterials;
    streetQualityBridge.checked = quality.authoredBridgeMaterials;
    streetQualityBridgeCoverage.checked = quality.preciseBridgeCoverage;
    streetQualityTreeNormals.checked = quality.authoredTreeNormals;
    streetQualityFoliageShadowHandoff.checked = quality.foliageShadowHandoff;
    streetQualityTerrainLipShadows.checked = quality.terrainLipShadows;
    streetQualityCloudContrast.checked = quality.highContrastClouds;
    streetQualityFullSkyScattering.checked = quality.fullSkyScattering;
    streetQualityRoadWear.checked = quality.subtleRoadWear;
    streetQualitySmootherAsphalt.checked = quality.smootherAsphaltTextures;
    get("street-quality-shadow-option").hidden = !preview.supportsLocalShadowDetail;
    streetQuality.hidden = false;
    streetQualityMain.hidden = false;
  }

  function readStreetQuality() {
    return normalizeStreetWebgpuQuality({
      automaticDistanceQuality: streetQualityDistance.checked,
      nearQualityMeters: streetQualityNearMeters.valueAsNumber,
      farQualityMeters: streetQualityFarMeters.valueAsNumber,
      modelQuality: streetQualityModel.value,
      textureQuality: streetQualityTextures.value,
      meshLod: streetQualityMeshLod.value,
      foliageLod: streetQualityFoliageLod.value,
      meshTextureQuality: streetQualityMeshTextures.value,
      foliageTextureQuality: streetQualityFoliageTextures.value,
      decals: streetQualityDecals.checked,
      antialiasing: streetQualityAntialiasing.value,
      ambientOcclusion: streetQualityAo.value,
      foliageShading: streetQualityFoliage.value,
      softFoliageEdges: streetQualityFoliageEdges.checked,
      stableGrassCoverage: streetQualityGrassCoverage.checked,
      shadowDetail: streetQualityShadow.value,
      overheadOcclusion: streetQualityOverhead.checked,
      foliageShadowHandoff: streetQualityFoliageShadowHandoff.checked,
      terrainLipShadows: streetQualityTerrainLipShadows.checked,
      authoredTerrainDetail: streetQualityTerrain.checked,
      authoredPavementDetail: streetQualityPavement.checked,
      authoredGroundNormals: streetQualityGroundNormals.checked,
      authoredPropMaterials: streetQualityPropMaterials.checked,
      authoredBridgeMaterials: streetQualityBridge.checked,
      preciseBridgeCoverage: streetQualityBridgeCoverage.checked,
      authoredTreeNormals: streetQualityTreeNormals.checked,
      highContrastClouds: streetQualityCloudContrast.checked,
      fullSkyScattering: streetQualityFullSkyScattering.checked,
      subtleRoadWear: streetQualityRoadWear.checked,
      smootherAsphaltTextures: streetQualitySmootherAsphalt.checked,
    });
  }

  function hide() {
    streetQuality.hidden = true;
    streetQualityMain.hidden = true;
  }

  function onChange(listener: (event: Event) => void) {
    streetQuality.onchange = streetQualityMain.onchange = (event) => {
      if (!streetQuality.hidden) listener(event);
    };
  }

  return {
    preference: streetQualityPreference,
    applyLink(quality: StreetWebgpuQualityPreference) {
      initialQuality = selectedStreetQuality = quality;
    },
    save: saveStreetQualityPreference,
    show: showStreetQuality,
    showDistance: showStreetDistanceQuality,
    read: readStreetQuality,
    hide,
    onChange,
  };
}

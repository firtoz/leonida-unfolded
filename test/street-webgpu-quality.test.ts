import { expect, test } from "bun:test";
import {
  normalizeStreetWebgpuQuality,
  streetDetailAtDistance,
  streetWebgpuQualityOptions,
} from "../src/explore/webgpu/street-webgpu-quality";

test("distance quality partitions the scene and validates edited distances", () => {
  expect(
    streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({})).distanceQuality,
  ).toBeUndefined();
  const bands = streetWebgpuQualityOptions(
    normalizeStreetWebgpuQuality({
      automaticDistanceQuality: true,
    }),
  ).distanceQuality!;
  expect(bands).toEqual({ nearMeters: 24, farMeters: 85 });
  expect([23, 24, 84, 85].map((distance) => streetDetailAtDistance(distance ** 2, bands))).toEqual([
    "high",
    "standard",
    "standard",
    "low",
  ]);
  expect(
    [0, 24, 85].map((distance) => streetDetailAtDistance(distance ** 2, bands, "standard")),
  ).toEqual(["standard", "standard", "low"]);
  expect(streetDetailAtDistance(0, bands, "low")).toBe("low");
  expect(
    normalizeStreetWebgpuQuality({ nearQualityMeters: 3500, farQualityMeters: 7 }),
  ).toMatchObject({ nearQualityMeters: 1999, farQualityMeters: 2000 });
});

test("detail overrides inherit their own master and old settings keep stock rendering", () => {
  const defaults = streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({}));
  expect(defaults).toMatchObject({
    meshLod: "standard",
    foliageLod: "standard",
    textureQuality: "high",
    meshTextureQuality: "high",
    foliageTextureQuality: "high",
    decals: true,
  });
  const preference = normalizeStreetWebgpuQuality({
    modelQuality: "low",
    meshLod: "high",
    foliageLod: "invalid",
    textureQuality: "standard",
    meshTextureQuality: "inherit",
    foliageTextureQuality: "low",
    decals: false,
  });
  expect(streetWebgpuQualityOptions(preference)).toMatchObject({
    meshLod: "high",
    foliageLod: "low",
    textureQuality: "standard",
    meshTextureQuality: "standard",
    foliageTextureQuality: "low",
    decals: false,
  });
});

test("WebGPU uses temporal AA on first use and preserves explicit modes including off", () => {
  for (const antialiasing of ["off", "fast", "high", "temporal"] as const) {
    const preference = normalizeStreetWebgpuQuality({ antialiasing, softFoliageEdges: true });
    expect(streetWebgpuQualityOptions(preference)).toMatchObject({
      antialiasing,
      softFoliageEdges: true,
    });
  }
  for (const value of [undefined, null, {}, { textureQuality: "low" }]) {
    const pref = normalizeStreetWebgpuQuality(value);
    expect(streetWebgpuQualityOptions(pref).antialiasing).toBe("temporal");
  }
  expect(normalizeStreetWebgpuQuality({ antialiasing: "unknown" }).antialiasing).toBe("off");
});

test("material foliage ray modes are opt-in and separate from the existing ray overlay", () => {
  const settings = (foliageShading: string) =>
    streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({ foliageShading }));

  expect(settings("off")).toMatchObject({
    foliageRayShadows: false,
    directFoliageRayShadows: false,
    skyFoliageRayOcclusion: false,
  });
  expect(settings("rays")).toMatchObject({
    foliageRayShadows: true,
    directFoliageRayShadows: false,
    skyFoliageRayOcclusion: false,
  });
  expect(settings("direct-rays")).toMatchObject({
    foliageRayShadows: false,
    directFoliageRayShadows: true,
    skyFoliageRayOcclusion: false,
  });
  expect(settings("sky-rays")).toMatchObject({
    foliageRayShadows: false,
    directFoliageRayShadows: false,
    skyFoliageRayOcclusion: true,
  });
});

test("WebGPU defaults to overhead occlusion and keeps an explicit opt-out on reload", () => {
  expect(normalizeStreetWebgpuQuality(null).overheadOcclusion).toBe(true);
  const disabled = normalizeStreetWebgpuQuality({ overheadOcclusion: false });
  expect(streetWebgpuQualityOptions(normalizeStreetWebgpuQuality(disabled)).overheadOcclusion).toBe(
    false,
  );
});

test("directional AO modes select independent sky and ground shading", () => {
  for (const [mode, ground] of [
    ["directional-sky", false],
    ["directional-sky-ground", true],
  ] as const) {
    const quality = normalizeStreetWebgpuQuality({
      ambientOcclusion: mode,
      foliageShading: "rays",
      overheadOcclusion: true,
      shadowDetail: "soft-contact",
      subtleRoadWear: true,
      smootherAsphaltTextures: true,
    });
    expect(streetWebgpuQualityOptions(quality)).toMatchObject({
      ambientOcclusion: "off",
      directionalAmbientOcclusion: true,
      directionalGroundOcclusion: ground,
      overheadOcclusion: true,
      shadowDetail: "soft-contact",
      authoredTerrainDetail: false,
      foliageRayShadows: true,
      subtleRoadWear: true,
      smootherAsphaltTextures: true,
    });
  }
});

test("legacy ground shading and the standard graphics preference retain their modes", () => {
  const legacy = normalizeStreetWebgpuQuality({ groundShading: "low-height" });
  expect(streetWebgpuQualityOptions(legacy)).toMatchObject({
    ambientOcclusion: "low-height",
    directionalAmbientOcclusion: false,
    directionalGroundOcclusion: false,
    authoredTerrainDetail: false,
  });
  expect(streetWebgpuQualityOptions(normalizeStreetWebgpuQuality(null))).toMatchObject({
    ambientOcclusion: "off",
    directionalAmbientOcclusion: false,
    directionalGroundOcclusion: false,
    subtleRoadWear: false,
    smootherAsphaltTextures: false,
    overheadOcclusion: true,
    highContrastClouds: false,
    fullSkyScattering: false,
  });
});

test("cloud contrast is independently opt-in", () => {
  const quality = normalizeStreetWebgpuQuality({ highContrastClouds: true });
  expect(streetWebgpuQualityOptions(quality)).toMatchObject({
    highContrastClouds: true,
    ambientOcclusion: "off",
    shadowDetail: "detail",
    authoredTreeNormals: false,
  });
  expect(normalizeStreetWebgpuQuality({ highContrastClouds: "true" }).highContrastClouds).toBe(
    false,
  );
});

test("full atmospheric scattering is independently opt-in", () => {
  const quality = normalizeStreetWebgpuQuality({ fullSkyScattering: true });
  expect(streetWebgpuQualityOptions(quality)).toMatchObject({
    fullSkyScattering: true,
    highContrastClouds: false,
  });
  expect(normalizeStreetWebgpuQuality({ fullSkyScattering: "true" }).fullSkyScattering).toBe(false);
});

test("grass edges default to blending and respect explicit cutout or dither preferences", () => {
  const quality = normalizeStreetWebgpuQuality({ softFoliageEdges: true });
  expect(streetWebgpuQualityOptions(quality)).toMatchObject({
    softFoliageEdges: true,
    stableGrassCoverage: false,
    foliageCoverage: false,
    foliageRayShadows: false,
    authoredTreeNormals: false,
  });
  expect(normalizeStreetWebgpuQuality(null).softFoliageEdges).toBe(true);
  expect(normalizeStreetWebgpuQuality({ softFoliageEdges: false }).softFoliageEdges).toBe(false);
  expect(
    streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({ stableGrassCoverage: true })),
  ).toMatchObject({ stableGrassCoverage: true, softFoliageEdges: false });
});

test("depth-aware contacts preserve the existing shadow preferences", () => {
  for (const shadowDetail of ["standard", "detail", "soft-contact", "depth-contact"] as const) {
    expect(
      streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({ shadowDetail })).shadowDetail,
    ).toBe(shadowDetail);
  }
  expect(normalizeStreetWebgpuQuality({}).shadowDetail).toBe("detail");
});

test("authored detail options can be selected independently", () => {
  for (const authoredTerrainDetail of [true, false]) {
    const authoredPavementDetail = !authoredTerrainDetail;
    const authoredTreeNormals = authoredTerrainDetail;
    const quality = normalizeStreetWebgpuQuality({
      authoredTerrainDetail,
      authoredPavementDetail,
      authoredPropMaterials: authoredPavementDetail,
      authoredBridgeMaterials: !authoredPavementDetail,
      authoredTreeNormals,
    });
    expect(streetWebgpuQualityOptions(quality)).toMatchObject({
      ambientOcclusion: "off",
      authoredTerrainDetail,
      authoredPavementDetail,
      authoredPropMaterials: authoredPavementDetail,
      authoredBridgeMaterials: !authoredPavementDetail,
      authoredTreeNormals,
      subtleRoadWear: false,
    });
  }
  expect(normalizeStreetWebgpuQuality(null).authoredPavementDetail).toBe(false);
  expect(normalizeStreetWebgpuQuality(null).authoredPropMaterials).toBe(false);
  expect(normalizeStreetWebgpuQuality(null).authoredBridgeMaterials).toBe(false);
  expect(normalizeStreetWebgpuQuality(null).preciseBridgeCoverage).toBe(false);
  expect(
    streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({ preciseBridgeCoverage: true })),
  ).toMatchObject({ preciseBridgeCoverage: true, authoredBridgeMaterials: false });
  expect(normalizeStreetWebgpuQuality(null).authoredTreeNormals).toBe(false);
  expect(
    streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({ authoredTreeNormals: true })),
  ).toMatchObject({
    authoredTreeNormals: true,
    authoredTerrainDetail: false,
    authoredPavementDetail: false,
  });
});

test("foliage shadow handoff defaults on and respects an explicit opt-out", () => {
  expect(normalizeStreetWebgpuQuality(null).foliageShadowHandoff).toBe(true);
  expect(normalizeStreetWebgpuQuality({ foliageShadowHandoff: false }).foliageShadowHandoff).toBe(
    false,
  );
  expect(
    streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({ foliageShadowHandoff: true })),
  ).toMatchObject({
    foliageShadowHandoff: true,
    shadowDetail: "detail",
    overheadOcclusion: true,
  });
});

test("terrain lip shadows are independent and opt-in", () => {
  expect(normalizeStreetWebgpuQuality(null).terrainLipShadows).toBe(false);
  expect(normalizeStreetWebgpuQuality({ terrainLipShadows: "true" }).terrainLipShadows).toBe(false);
  expect(
    streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({ terrainLipShadows: true })),
  ).toMatchObject({
    terrainLipShadows: true,
    shadowDetail: "detail",
    overheadOcclusion: true,
    foliageShadowHandoff: true,
  });
});

test("authored ground normals are independent and opt-in", () => {
  expect(normalizeStreetWebgpuQuality(null).authoredGroundNormals).toBe(false);
  expect(
    normalizeStreetWebgpuQuality({ authoredGroundNormals: "true" }).authoredGroundNormals,
  ).toBe(false);
  expect(
    streetWebgpuQualityOptions(normalizeStreetWebgpuQuality({ authoredGroundNormals: true })),
  ).toMatchObject({
    authoredGroundNormals: true,
    authoredPavementDetail: false,
    authoredTerrainDetail: false,
    terrainLipShadows: false,
  });
});

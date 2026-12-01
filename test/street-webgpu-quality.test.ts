import { expect, test } from "bun:test";
import {
  normalizeStreetWebgpuQuality,
  streetWebgpuQualityOptions,
} from "../src/street-webgpu-quality";

test("directional AO modes select independent sky and ground shading", () => {
  for (const [mode, ground] of [
    ["directional-sky", false],
    ["directional-sky-ground", true],
  ] as const) {
    const quality = normalizeStreetWebgpuQuality({
      ambientOcclusion: mode,
      foliageShading: "rays",
      subtleRoadWear: true,
    });
    expect(streetWebgpuQualityOptions(quality)).toMatchObject({
      ambientOcclusion: "off",
      directionalAmbientOcclusion: true,
      directionalGroundOcclusion: ground,
      authoredTerrainDetail: false,
      foliageRayShadows: true,
      subtleRoadWear: true,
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
  });
});

test("authored terrain detail is independent of lighting and road wear", () => {
  const quality = normalizeStreetWebgpuQuality({ authoredTerrainDetail: true });
  expect(streetWebgpuQualityOptions(quality)).toMatchObject({
    ambientOcclusion: "off",
    authoredTerrainDetail: true,
    subtleRoadWear: false,
  });
});

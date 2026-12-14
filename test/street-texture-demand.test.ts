import { expect, test } from "bun:test";
import { canopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { dynamicTerrainPrefix } from "../src/explore/terrain/street-terrain-material";
import { prepareStreetTextureDemand } from "../src/explore/streaming/street-texture-demand";

type Span = NonNullable<StreetChunk["appearance"]>["spans"][number];

function mesh(
  kind: StreetChunk["kind"],
  spans: (Partial<Span> & Pick<Span, "texture">)[],
  options: Pick<StreetChunk, "vegetation" | "packedSlodCenter"> = {},
): StreetChunk {
  return {
    id: "test",
    kind,
    origin: [0, 0, 0],
    bounds: [0, 0, 0, 1, 1, 1],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
    appearance: {
      uv: new Float32Array(),
      spans: spans.map((span, index) => ({ first: index * 3, count: 3, ...span })),
    },
    ...options,
  };
}

test("worker texture demand preserves fallback textures and ordered decal admission", () => {
  const demand = prepareStreetTextureDemand(
    mesh("terrain", [
      { texture: "soil" },
      { texture: dynamicTerrainPrefix + "projected" },
      { texture: "curb", ground: false, fallback: "terrain-atlas" },
      { texture: "soil", overlay: true },
      { texture: "uncolored", overlay: true, noDecalColor: true },
    ]),
  );
  expect(demand?.ground?.map(({ id, overlay }) => [id, overlay === true])).toEqual([
    ["soil", false],
    ["terrain-atlas", false],
    ["soil", true],
    ["uncolored", true],
  ]);
  expect(demand?.material?.map(({ id }) => id)).toEqual(["curb"]);
  expect(demand?.groundDecalSpans).toEqual([3]);
});

test("worker demand keeps visible layer-only spans and filters ordinary object candidates", () => {
  const demand = prepareStreetTextureDemand(
    mesh("prop", [
      { texture: null },
      { texture: null, surfacePalette: "palette" },
      { texture: "leaf" },
      { texture: "overlay", overlay: true, noDecalColor: true },
      { texture: "water", water: true },
      { texture: "paint", surfacePalette: "paint-mask" },
    ]),
  );
  expect(demand?.objectSpans).toEqual([1, 2, 4, 5]);
  expect(demand?.nativeMeshSpans).toEqual([2]);
});

test("material ranking visits terrain overlays, layers and authored replacements in draw order", () => {
  const layers = {
    textures: ["a", "b", "c", "d", "control"] as const,
    weightPower: 1,
    layerControl: 1,
  };
  const replacement = { texture: "gravel", ground: false, fallback: "base" };
  const terrain = mesh("terrain", [
    { texture: "ordinary" },
    { texture: null, staticLayers: layers },
    { texture: null, overlay: true, decalTintMasks: ["m1", "m2"] },
    { texture: "palette", surfacePalette: true },
    { texture: null, surfacePalette: "colors" },
    { ...replacement, texture: dynamicTerrainPrefix + "detail" },
    { ...replacement, overlay: true },
    replacement,
  ]);
  expect(prepareStreetTextureDemand(terrain)?.groundMaterialSpans).toEqual([1, 2, 4]);
  terrain.replaces = "parent";
  expect(prepareStreetTextureDemand(terrain)?.groundMaterialSpans).toEqual([1, 2, 4, 7]);
  const bridge = { ...layers, bridgePalette: true as const };
  const road = mesh("road", [
    { texture: null, staticLayers: layers },
    { texture: null, staticLayers: bridge, overlay: true },
    { texture: null, staticLayers: bridge },
  ]);
  expect(prepareStreetTextureDemand(road)?.groundMaterialSpans).toEqual([2]);
});

test("skyline ranking retains repeated non-ground opaque spans with separate bounds", () => {
  const skyline = mesh("skyline", [
    { texture: "tower" },
    { texture: null },
    { texture: "ground", ground: true },
    { texture: "sign", overlay: true },
    { texture: "tower" },
  ]);
  expect(prepareStreetTextureDemand(skyline)?.skylineSpans).toEqual([0, 4]);
});

test("an opaque color fallback can still request its authored normal", () => {
  const demand = prepareStreetTextureDemand(
    mesh("prop", [{ texture: null, bump: "authored-normal" }, { texture: null }]),
  );
  expect(demand?.objectSpans).toEqual([0]);
  expect(demand?.material).toBeUndefined();
});

test("canopy and foliage requests preserve the first occurrence across repeated spans", () => {
  const atlas = canopyAtlasPrefix + "sample";
  const spans = [{ texture: atlas }, { texture: "leaf" }, { texture: atlas }, { texture: "leaf" }];
  const demand = prepareStreetTextureDemand(mesh("foliage", spans, { vegetation: 1 }));
  expect(demand?.canopy).toEqual([atlas]);
  expect(demand?.foliage).toEqual(["leaf"]);

  const packed = prepareStreetTextureDemand(
    mesh("foliage", spans, { packedSlodCenter: [0, 0, 0] }),
  );
  expect(packed?.canopy).toEqual([atlas]);
  expect(packed?.foliage).toBeUndefined();
});

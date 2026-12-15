import { expect, test } from "bun:test";
import { streetTextureOrder } from "../src/explore/world/street-texture-priority.hot";
import { streetWorldTextureDemandHot } from "../src/explore/world/street-world-texture-demand.hot";
import type { Chunk } from "../src/explore/world/street-world-types";
import { canopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import {
  dynamicTerrainPrefix,
  type TerrainLayers,
} from "../src/explore/terrain/street-terrain-material";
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

test("focus ties retain mesh and input order within each texture priority class", () => {
  const make = (id: string, kind: StreetChunk["kind"], score: number) =>
    ({
      mesh: { ...mesh(kind, []), id },
      visibilityKind: kind,
      textureRank: score,
    }) as Chunk;
  const sky = make("d", "skyline", 0);
  const distant = make("z", "prop", Infinity);
  const late = make("a", "skyline", Infinity);
  const building = make("b", "structure", 1);
  const first = make("a", "prop", 1 + Number.EPSILON);
  const second = make("a", "prop", 1);
  const terrain = make("a", "terrain", Infinity);
  const visible = [late, distant, building, sky, first, second, terrain];
  const visited: Chunk[] = [];
  const ordered = streetTextureOrder(visible, (c) => {
    visited.push(c);
    return c.textureRank;
  });
  const expected = [first, second, building, terrain, distant, sky, late];
  expect(ordered.length).toBe(expected.length);
  for (const [i, c] of expected.entries()) expect(ordered[i]).toBe(c);
  expect(visible).toEqual([late, distant, building, sky, first, second, terrain]);
  expect(visited).toEqual(visible);
  expect(first.textureRank).toBe(1);
  expect(streetTextureOrder(visible, (c) => (c === second ? -1 : Infinity))[0]).toBe(second);
  expect(streetTextureOrder([late, sky], () => Infinity)).toEqual([late, sky]);
  expect(streetTextureOrder([], () => 0)).toEqual([]);
});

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

test("road overlays and decals keep span order and skip an incomplete layer group", () => {
  const road: NonNullable<Span["road"]> = {
    textures: ["a", "b", "c", "d"],
    primary: [1, 1, 1, 1],
    secondary: [1, 1, 1, 1],
    powers: [1, 1, 1, 1],
  };
  const model = mesh("road", [
    { texture: "stripe", overlay: true, decalLayers: ["asphalt", "blend"] },
    { texture: null, road },
    { texture: "paving", overlay: true },
  ]);
  const textureDemand = prepareStreetTextureDemand(model);
  expect(textureDemand?.roadInputs).toEqual([
    "stripe",
    "asphalt",
    "blend",
    road.textures,
    "paving",
  ]);
  const chunk = { mesh: model, textureDemand } as Chunk;
  const textures = new Map<string, null>();
  const plan = () =>
    streetWorldTextureDemandHot.planTextureSet.call(
      { textures, pending: new Set<string>(), loading: false },
      [chunk],
      false,
      [],
    );
  textures.set("c", null);
  expect(plan().queue).toEqual(["stripe", "asphalt", "blend", "paving"]);
  textures.delete("c");
  expect(plan().queue).toEqual(["stripe", "asphalt", "blend", "a", "b", "c", "d", "paving"]);
});

test("a decal blend on a non-road mesh only prioritizes overlays with layers", () => {
  const model = mesh("structure", [
    { texture: "paint", overlay: true },
    { texture: "stripe", overlay: true, decalLayers: ["weathering"] },
    { texture: "wall", decalLayers: ["base", "mask"] },
  ]);
  expect(prepareStreetTextureDemand(model)?.roadInputs).toBeUndefined();
  model.decalBlend = new Uint8Array(3);
  expect(prepareStreetTextureDemand(model)?.roadInputs).toEqual([
    "stripe",
    "weathering",
    "base",
    "mask",
  ]);
});

test("terrain priorities retain complete groups without adding control maps to the mesh", () => {
  const unit: TerrainLayers["primary"] = [1, 1, 1, 1];
  const terrain: TerrainLayers = {
    primary: unit,
    heightGain: unit,
    heightBias: unit,
    powers: unit,
    textures: ["mask", "a", "b", "c", "d"],
    parallax: { control: "height", center: unit, depthScale: unit },
    normals: { textures: ["normal", "unused"], strength: [1, 0, 0, 0] },
    sectorBlendPage: "blend",
  };
  const state = {
    terrainMissing: new Set<string>(),
    terrainTextures: new Map([["mask", {}]]),
    terrainWeightSizes: new Map<string, number>(),
    terrainWanted: new Set<string>(),
    foregroundTerrainTextures: [] as string[],
    trimTerrainTextures() {},
    loading: false,
  };
  const collect = () => {
    const sources = new Set<string>();
    const early = new Set(["blend"]);
    streetWorldTextureDemandHot.prepareTerrainTextures.call(
      state,
      [{ terrain }],
      [],
      [],
      sources,
      [],
      undefined,
      early,
    );
    return { sources: [...sources], early: [...early] };
  };
  const group = ["mask", "a", "b", "c", "d", "height"];
  expect(collect()).toEqual({ sources: [...group, "normal"], early: ["blend", ...group] });
  expect(state.foregroundTerrainTextures).toEqual(group);
  expect([...state.terrainWanted]).toEqual([...group, "normal"]);
  state.terrainMissing.add("height");
  expect(collect()).toEqual({ sources: [], early: ["blend"] });
  expect(state.foregroundTerrainTextures).toEqual([]);
  expect(terrain.textures).toEqual(["mask", "a", "b", "c", "d"]);
});

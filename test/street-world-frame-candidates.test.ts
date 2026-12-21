import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import {
  canopyAtlasPrefix,
  nativeCanopyAtlasPrefix,
} from "../src/explore/foliage/street-canopy-atlas";
import type { Chunk } from "../src/explore/world/street-world-types";
import {
  streetFrameMeshes,
  streetFrameDrawOrder,
  streetOpeningWaterLimit,
  streetSkylineBackdrop,
  streetSkylineCandidates,
} from "../src/explore/world/street-world-frame-candidates.hot";
import {
  streetFrustum,
  streetHorizon,
  type StreetStreamView,
} from "../src/explore/streaming/street-priority";
import { clonedPrefabName } from "../src/explore/world/street-lod";
import { StreetWorld } from "../src/explore/world/street-world";

function member(id: string, x: number, modelName?: string): Chunk {
  return {
    mesh: { id, modelName },
    bounds: [x, 0, 0, x + 1, 1, 1],
    fallbackAtlasKeys: modelName ? [id] : undefined,
  } as Chunk;
}

test("the opening water budget makes room only for visible overview land", () => {
  const water = member("ocean:0,0", 0);
  const floor = member("seabed:0,0", 0);
  floor.mesh.overview = true;
  const coast = member("overview:0,0", 0);
  coast.mesh.overview = true;
  const resident = new Map<Chunk, boolean>();
  expect(streetOpeningWaterLimit([], resident, 16)).toBe(16);
  expect(streetOpeningWaterLimit([water, floor], resident, 16)).toBe(16);
  expect(streetOpeningWaterLimit([water, floor, coast], resident, 16)).toBe(15);
  resident.set(water, true);
  expect(streetOpeningWaterLimit([coast, floor, water], resident, 16)).toBe(15);
  resident.set(coast, true);
  expect(streetOpeningWaterLimit([coast, floor, water], resident, 16)).toBe(16);
});

test("the first batch still admits water with a small upload budget", () => {
  const land = Array.from({ length: 9 }, (_, i) => {
    const chunk = member(`overview:${i},0`, i);
    chunk.mesh.overview = true;
    return chunk;
  });
  const resident = new Map<Chunk, boolean>();
  expect(streetOpeningWaterLimit(land, resident, 16)).toBe(12);
  expect(streetOpeningWaterLimit(land, resident, 8)).toBe(4);
  expect(streetOpeningWaterLimit(land, resident, 3)).toBe(2);
  expect(streetOpeningWaterLimit(land, resident, 1)).toBe(1);
  for (const chunk of land.slice(0, 8)) resident.set(chunk, true);
  expect(streetOpeningWaterLimit(land, resident, 8)).toBe(8);
});

test("a bridge may become drawable or hidden during a held view", () => {
  const visible = Array.from({ length: 5 }, (_, i) => member(String(i), i));
  const [a, b, c, d, e] = visible;
  const bridge = member("bridge", 2);
  const plan = { visible, bridgeFallbacks: new Map([[c, bridge]]) };
  const cache = new Map<Chunk, { viewFrame?: number }>();
  expect(streetFrameMeshes(plan, cache, undefined)).toBe(visible);
  cache.set(bridge, { viewFrame: 0 });
  const hidden = new Set([a, b, d]);
  const first = streetFrameMeshes(plan, cache, visible, hidden, (chunk) => chunk === d);
  expect(first).toEqual([d, e]);
  expect(streetFrameMeshes(plan, cache, first, hidden, (chunk) => chunk === d)).toBe(first);
  const other = streetFrameMeshes(plan, cache, first, hidden, (chunk) => chunk === a);
  expect(other).toEqual([a, e]);
  expect(other).not.toBe(first);
  cache.delete(bridge);
  expect(streetFrameMeshes(plan, cache, other, hidden)).toEqual([c, e]);
  expect(streetFrameMeshes(plan, cache, other)).toBe(visible);
  expect(visible).toEqual([a, b, c, d, e]);
});

test("a district can retain a drawn grandparent through an incomplete intermediate level", () => {
  const district = member("district", 3),
    block = member("block", 2),
    building = member("building", 1);
  const parents = new Map([
    [building, block],
    [block, district],
  ]);
  const cache = new Map([
    [district, { opaqueCoverageFrame: 8 }],
    [block, { opaqueCoverageFrame: 5 }],
  ]);
  expect(streetSkylineBackdrop(building, parents, cache, 8)).toBeTrue();
  expect(streetSkylineBackdrop(building, parents, cache, 8, new Set([district]))).toBeFalse();
  expect(streetSkylineBackdrop(building, parents, cache, 9)).toBeFalse();
  parents.delete(block);
  expect(streetSkylineBackdrop(building, parents, cache, 8)).toBeFalse();
  cache.set(block, { opaqueCoverageFrame: 9 });
  expect(streetSkylineBackdrop(building, parents, cache, 9)).toBeTrue();
});

test("skyline candidates follow visible children, atlas availability and stable distance ties", () => {
  const left = member("z", 7, "row"),
    right = member("a", 7, "row"),
    near = member("n", 1, "row");
  const other = member("x", 0, "other"),
    edge = member("edge", streetHorizon, "row");
  const noAtlas = member("empty", 4, "row");
  noAtlas.fallbackAtlasKeys = [];
  const child = member("child", 2),
    clone = member("clone", 1),
    second = member("second", 4);
  child.lodParent = clone.lodParent = second.lodParent = "row";
  clone.lodClone = second.lodClone = true;
  const aggregate = new Set([edge, other, right, near, noAtlas, left]);
  const row = [left, other, right, near, edge, noAtlas];
  const source = [...row, second, child, clone];
  const eye = [0, 0, 0] as const;
  expect(streetSkylineCandidates(source, aggregate, eye)).toEqual({
    parents: [near, right, left],
    clones: [second, clone],
    prefabs: [],
  });
  expect(streetSkylineCandidates(source, new Set(), eye)).toEqual({
    parents: [],
    clones: [],
    prefabs: [],
  });
  expect(streetSkylineCandidates(row, aggregate, eye)).toEqual({
    parents: [],
    clones: [],
    prefabs: [],
  });
  expect(streetSkylineCandidates([left, child], aggregate, eye).parents).toEqual([left]);
  expect(streetSkylineCandidates([edge, child], aggregate, [1, 0, 0]).parents).toEqual([edge]);
  expect(source).toEqual([...row, second, child, clone]);
});

test("the native painter reuses a held skyline plan before texture admission", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const view: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1, fov: 90 };
  const preview = { setBridgeCoverage() {} };
  Object.assign(world, { webgpuPreview: preview });
  const plan = world.visibleChunks(view, streetFrustum(view), true);
  const first = member("parent", 1, "building");
  plan.visible.push(first);
  let hits = 0;
  plan.drawOrder = {
    selected: plan.visible,
    sorted: [first],
    ready: new Set(),
    get families() {
      hits++;
      return { parents: [], clones: [], prefabs: [] };
    },
  };
  world.prepareTextures = () => {
    throw new Error("texture admission");
  };
  const paint = () =>
    world.paint(
      view,
      [640, 480],
      false,
      undefined,
      null,
      null,
      null,
      null,
      () => null,
      null,
      false,
    );
  expect(paint).toThrow("texture admission");
  expect(hits).toBe(1);
  plan.drawOrder.selected = [member("other", 1)];
  expect(paint).toThrow("texture admission");
  expect(hits).toBe(1);
});

test("native foliage follows the installed geometry and all its material spans", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  function plant(last: string, overrides: Partial<StreetChunk> = {}) {
    return world.locate({
      id: "tree",
      kind: "foliage",
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 1],
      vertices: new Float32Array(12),
      indices: new Uint16Array([0, 1, 2, 0, 2, 1]),
      appearance: {
        uv: new Float32Array(6),
        spans: [
          { first: 0, count: 3, texture: "bark" },
          { first: 3, count: 3, texture: last },
        ],
      },
      ...overrides,
    });
  }
  const detailed = plant("leaves");
  expect(detailed.nativeFoliage).toBeTrue();
  expect(plant("leaves", { appearance: undefined }).nativeFoliage).toBeTrue();
  expect(plant("leaves", { cropCanopy: true }).nativeFoliage).toBeFalse();
  expect(plant("leaves", { kind: "prop" }).nativeFoliage).toBeFalse();
  expect(plant("leaves", { packedSlodCenter: [0, 0, 0] }).nativeFoliage).toBeFalse();
  expect(plant(canopyAtlasPrefix + "leaves").nativeFoliage).toBeFalse();
  const atlas = nativeCanopyAtlasPrefix + "leaves";
  const instances = { affine: true as const, poses: new Float32Array(16) };
  const appearance = {
    uv: new Float32Array(6),
    spans: [{ first: 0, count: 6, texture: atlas }],
  };
  const installed = plant(atlas, { instances, appearance });
  expect(installed.nativeCanopyTexture).toBe(atlas);
  expect(plant(atlas, { instances }).nativeCanopyTexture).toBeUndefined();
  expect(plant(atlas, { appearance }).nativeCanopyTexture).toBeUndefined();
  expect(plant(atlas, { instances, appearance, kind: "prop" }).nativeCanopyTexture).toBeUndefined();
  expect(
    plant(atlas, {
      instances,
      appearance: {
        ...appearance,
        spans: [{ first: 0, count: 6, texture: canopyAtlasPrefix + "leaves" }],
      },
    }).nativeCanopyTexture,
  ).toBeUndefined();
  expect(installed.nativeCanopyTexture).toBe(atlas);
  expect(detailed.nativeFoliage).toBeTrue();
});

test("prefab matching considers visible rigid copies in source order", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const name = clonedPrefabName("row_lod_children_am_e_shop_lod_cln");
  expect(name).toBe("prefab_am_shop");
  const poses = new Float32Array(9);
  function prop(overrides: Partial<StreetChunk> = {}) {
    return world.locate({
      id: "block:prefab_am_shop:1",
      kind: "prop",
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 1],
      vertices: new Float32Array(12),
      indices: new Uint16Array([0, 1, 2]),
      instances: { poses },
      ...overrides,
    });
  }
  const named = prop({ id: "direct", modelName: name });
  const fallback = prop();
  const missing = prop({ id: "missing" });
  const affine = prop({ instances: { poses: new Float32Array(16), affine: true } });
  const other = prop({ modelName: "unrelated" });
  const parent = member("parent", 1, "row_lod");
  const clone = member("child", 2);
  clone.lodParent = "row_lod";
  clone.lodClone = true;
  const source = [
    fallback,
    other,
    affine,
    parent,
    missing,
    prop({ instances: undefined }),
    prop({ kind: "structure" }),
    clone,
    named,
  ];
  const eye = [0, 0, 0] as const;
  const aggregate = new Set([parent]);
  const plan = streetSkylineCandidates(source, aggregate, eye);
  expect(plan.prefabs).toEqual([fallback, named]);
  expect(plan.prefabs.map((chunk) => chunk.prefabTarget)).toEqual([name, name]);
  expect(plan.parents).toEqual([parent]);
  expect(plan.clones).toEqual([clone]);
  const selected = streetFrameMeshes(
    { visible: source, bridgeFallbacks: new Map([[fallback, parent]]) },
    new Map([[parent, { viewFrame: 0 }]]),
    source,
  );
  expect(streetSkylineCandidates(selected, aggregate, eye).prefabs).toEqual([named]);
  expect(streetSkylineCandidates(source, new Set(), eye).prefabs).toEqual([]);
});

test("installed draw priorities follow coverage and readiness without changing mesh tie order", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const locate = (kind: StreetChunk["kind"], fields: Partial<StreetChunk> = {}) =>
    world.locate({
      id: kind,
      kind,
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 1],
      vertices: new Float32Array(),
      indices: new Uint16Array(3),
      ...fields,
    });
  const detail = locate("terrain", { indexedTerrain: "replacement", replaces: "base" });
  const base = locate("terrain");
  const supplement = locate("terrain", { indexedTerrain: "supplement" });
  const skyline = locate("skyline");
  const overview = locate("terrain", { overview: true });
  const facade = locate("structure");
  const replacement = locate("prop", { replaces: "lod" });
  const ready = new Set<Chunk>(),
    fallback = new Set<Chunk>();
  const order = (chunk: Chunk, late = false, replaced = false) =>
    streetFrameDrawOrder(chunk, late, replaced, ready, fallback);
  // Golden keys from the draw order before installation-time classification.
  expect(
    [detail, replacement, base, facade, supplement, skyline, overview].map((c) => order(c)),
  ).toEqual([-4, 1, 2, 3, 14, 19, 26]);
  ready.add(skyline);
  fallback.add(base);
  expect(order(skyline)).toBe(15);
  expect(order(base)).toBe(6);
  expect(order(base, false, true)).toBe(10);
  expect(order(supplement, false, true)).toBe(14);
  expect(order(skyline, true)).toBe(23);
  expect(order(detail, true, true)).toBe(20);
  expect(order(overview, true)).toBe(26);
  ready.clear();
  fallback.clear();
  expect(order(skyline)).toBe(19);
  expect(order(base)).toBe(2);
  // A single-child outer shell can have a child in the coverage pass.
  // Sort them together by level or the untextured shell draws first.
  expect(order(skyline, false, true)).toBe(order(skyline, true));
  expect(order(skyline, false, true)).toBeGreaterThan(order(skyline));
});

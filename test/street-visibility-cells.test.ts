import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetFrustum, streetTerrainFrustum } from "../src/explore/streaming/street-priority";
import { streetGeometryStreaming } from "../src/explore/streaming/street-streaming-constants";
import { StreetWorld } from "../src/explore/world/street-world";
import { coveredSkylineSlopes } from "../src/explore/world/street-world-frame-candidates.hot";
import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
} from "../src/explore/world/street-instance-layout";
import {
  streetWebgpuFramePacing,
  streetWebgpuSelectionBudget,
} from "../src/explore/webgpu/street-webgpu-constants";
import {
  streetSelectionCoversTurn,
  streetSelectionView,
  streetShadowFloor,
} from "../src/explore/world/street-world-preparation.hot";
import { StreetSelectionBudget } from "../src/explore/webgpu/street-webgpu-selection-budget.hot";
import { streetModelDistanceScale } from "../src/explore/webgpu/street-webgpu-quality";
import type { InteriorScene } from "../src/explore/world/street-interior";

const camera = {
  eye: [0, 0, 10] as const,
  yaw: 0,
  pitch: 0,
  aspect: 1.5,
  fov: 65,
  farPlane: 400,
};

function mesh(id: string, bounds: Bounds, kind: StreetChunk["kind"] = "structure"): StreetChunk {
  return {
    id,
    bounds,
    kind,
    origin: [0, 0, 0],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
  };
}

function world() {
  return new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
}

test("fast flight lets regions arrive, skips obsolete cells and immediately requests the stop", () => {
  const scene = world();
  const regions: number[] = [];
  const vegetation: number[] = [];
  Object.defineProperty(scene, "webgpuPreview", { value: { pacedWorker: true } });
  scene.request = ([x]) => regions.push(x);
  scene.requestVegetation = ([x]) => vegetation.push(x);
  const fly = (x: number, now: number, speed = 2000, refresh = false) =>
    scene.update(x, 0, refresh, { ...camera, eye: [x, 0, 450], flightSpeed: speed }, true, now);
  const { flightRegionIntervalMilliseconds: region, flightVegetationIntervalMilliseconds: trees } =
    streetGeometryStreaming;
  fly(0, 0);
  fly(70, 35);
  fly(150, 75);
  expect(regions).toEqual([0]);
  expect(vegetation).toHaveLength(1);
  fly(350, trees);
  expect(regions).toEqual([0]);
  expect(vegetation).toHaveLength(2);
  fly(640, region);
  expect(regions).toEqual([0, 640]);
  fly(800, region + 80, 0);
  expect(regions).toEqual([0, 640, 800]);
  expect(vegetation.at(-1)).toBeGreaterThanOrEqual(800);
  fly(800, region + 85, 2000, true);
  expect(regions).toEqual([0, 640, 800, 800]);
});

test("diagonal flight gives the previous tree cell time to arrive and requests the latest cell", () => {
  const scene = world();
  const requests: number[][] = [];
  Object.defineProperty(scene, "webgpuPreview", { value: { pacedWorker: true } });
  scene.requestVegetation = ([x, y]) => requests.push([x, y]);
  const move = (x: number, y: number, time: number, speed: number, moving = true) =>
    scene.update(x, y, false, { ...camera, eye: [x, y, 10], flightSpeed: speed }, moving, time);
  const limit = streetGeometryStreaming.flightVegetationMaxIntervalMilliseconds;
  move(15, 11, 0, 24);
  move(19, 15, 250, 24);
  move(21, 17, limit - 1, 24);
  expect(requests).toEqual([[8, 8]]);
  move(22, 18, limit, 24);
  expect(requests.at(-1)).toEqual([24, 24]);
  // At 40 m/s the 16 m cell takes 400 ms to traverse.
  move(33, 24, limit + 399, 40);
  expect(requests).toHaveLength(2);
  move(34, 25, limit + 400, 40);
  expect(requests.at(-1)).toEqual([40, 24]);
  // A speed change releases the next request before that deadline.
  move(50, 31, limit + 600, 100);
  expect(requests.at(-1)).toEqual([56, 24]);
  move(51, 32, limit + 615, 100, false);
  expect(requests).toEqual([
    [8, 8],
    [24, 24],
    [40, 24],
    [56, 24],
    [56, 40],
  ]);
});

test("a flight requests the next terrain band before crossing the skyline", () => {
  const scene = world();
  const requests: boolean[] = [];
  scene.request = () => requests.push(scene.flightTerrain);
  const move = (z: number, flying: boolean) =>
    scene.update(0, 0, false, { ...camera, eye: [0, 0, z], flying });
  move(20, false);
  expect(scene.flightTerrain).toBeFalse();
  move(20, true);
  expect(scene.flightTerrain).toBeTrue();
  move(18, true);
  expect(scene.flightTerrain).toBeTrue();
  move(10, true);
  expect(scene.flightTerrain).toBeFalse();
  move(52, false);
  expect(requests).toEqual([false, true, false, true]);
});

test("the shadow floor follows streamed ground and roads but ignores buildings and overview tiles", () => {
  const scene = world();
  const floor = (z = 40) => streetShadowFloor(scene, 1, 2, z);
  scene.install(null, [
    mesh("ground", [0, 0, 8, 10, 10, 12], "terrain"),
    mesh("road", [0, 0, 13, 2, 3, 15], "road"),
    mesh("building", [0, 0, 0, 3, 3, 45]),
    { ...mesh("far", [0, 0, 0, 20, 20, 26], "terrain"), overview: true },
  ]);
  expect(floor()).toBe(15);
  expect(floor(14)).toBe(14);
  expect(floor(5)).toBeNull();
  scene.install(null, [mesh("road", [10, 10, 16, 12, 14, 18], "road")]);
  expect(floor()).toBe(12);
  scene.install(["building", "far"], []);
  expect(floor()).toBeNull();
  expect(scene.shadowFloorBounds.size).toBe(0);
});

test("the geometric minimap follows streamed replacements and keeps roads above water", () => {
  const scene = world();
  const boxes: number[][] = [];
  const ctx = {
    canvas: { width: 100, height: 100 },
    fillRect(...rect: number[]) {
      boxes.push(rect);
    },
  };
  const paint = () => {
    boxes.length = 0;
    scene.paintMinimap(ctx as unknown as OffscreenCanvasRenderingContext2D, 0, 0, 100);
    return boxes.slice(1);
  };
  scene.install(null, [
    mesh("crossing", [-5, 0, 0, 5, 2, 1], "road"),
    mesh("stream", [-1, -20, 0, 1, 10, 1], "water"),
    mesh("far", [100, 0, 0, 130, 15, 1]),
    { ...mesh("overlay", [0, 0, 0, 1, 1, 1]), visualOnly: true },
  ]);
  expect(paint()).toEqual([
    [49, 40, 2, 30],
    [45, 48, 10, 2],
  ]);
  scene.install(
    ["crossing", "bank"],
    [mesh("crossing", [5, 0, 0, 15, 2, 1], "road"), mesh("bank", [-5, -5, 0, 5, 5, 1], "terrain")],
  );
  expect(paint()).toEqual([
    [45, 45, 10, 10],
    [55, 48, 10, 2],
  ]);
  scene.install([], []);
  expect(paint()).toEqual([]);
});

test("visibility cells skip members without changing scene order or the navigation pass", () => {
  const scene = world();
  const objects = Array.from({ length: 75 }, (_, index) => {
    const x = index % 2 === 0 ? 140 : -130;
    return mesh(String(index), [x, -4, 0, x + 2, 4, 12]);
  });
  scene.install(null, objects);
  const visible = () =>
    scene["visibleChunks"](camera, streetFrustum(camera), true).visible.map(
      (entry) => entry.mesh.id,
    );
  expect(visible().slice(0, 3)).toEqual(["0", "2", "4"]);
  scene.install(null, [mesh("3", [230, -4, 0, 235, 4, 12])]);
  scene.install(null, [mesh("32", [-230, -4, 0, -225, 4, 12])]);
  scene.setNavigation(true);
  scene.installNavigation(["nav"], [mesh("nav", [10, -2, 0, 20, 2, 4], "navigation")]);
  const grouped = visible();
  expect(grouped.slice(0, 5)).toEqual(["0", "2", "3", "4", "6"]);
  expect(grouped.at(-1)).toBe("nav");
  expect([...scene["visibilityCandidates"]()].some(({ mesh }) => mesh.id === "1")).toBeFalse();
  expect(grouped.includes("32")).toBeFalse();
  scene.install(
    objects.filter(({ id }) => id !== "0").map(({ id }) => id),
    [],
  );
  const afterRemoval = visible();
  expect(afterRemoval).toEqual(grouped.slice(1));
  Object.defineProperty(scene, "visibilityCandidates", { value: () => scene["chunks"].values() });
  scene["visibilityPlan"] = undefined;
  expect(visible()).toEqual(afterRemoval);
});

test("streaming extends candidate masks across word boundaries and preserves fallback order", () => {
  const scene = world();
  const visible = () =>
    scene.visibleChunks(camera, streetFrustum(camera), true).visible.map(({ mesh }) => mesh.id);
  scene.install(null, [
    mesh("front", [16, -2, 0, 20, 2, 12]),
    mesh("behind", [-150, -2, 0, -140, 2, 12]),
  ]);
  expect(visible()).toEqual(["front"]);
  const prior = scene.visibilityOrder;
  expect(prior).toBeDefined();
  const ids = ["front"];
  for (let group = 0; group < 3; group++) {
    const objects = Array.from({ length: 37 }, (_, i) => {
      const id = `${group}/${i}`;
      if (i % 3 === 0) return mesh(id, [-140, -1, 0, -130, 1, 12]);
      ids.push(id);
      return i % 3 === 1 ? mesh(id, [50, -1, 0, 52, 1, 12]) : mesh(id, [12, -200, 0, 13, 200, 12]);
    });
    scene.install(null, objects);
    expect(visible()).toEqual(ids);
    expect(scene.visibilityOrder).toBe(prior);
  }
  scene.install(null, [mesh("0/1", [-120, -2, 0, -110, 2, 12])]);
  expect(visible()).toEqual(ids.filter((id) => id !== "0/1"));
});

test("the moving budget respects zoom, explicit high detail, navigation and settling", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  const preview = {
    pacedWorker: true,
    quality: { meshLod: "standard" },
    selectionBudget: budget,
    get meshLodScale() {
      return this.quality.meshLod === "high" ? streetModelDistanceScale.high : 1;
    },
  };
  scene.install(null, [
    mesh("near", [7, -1, 8, 9, 1, 10]),
    mesh("mid", [30, -1, 8, 32, 1, 10]),
    mesh("far", [57, -1, 8, 59, 1, 10]),
  ]);
  scene.setNavigation(true);
  scene.installNavigation(["nav"], [mesh("nav", [42, -1, 8, 44, 1, 10], "navigation")]);
  Object.defineProperty(scene, "webgpuPreview", { value: preview });
  const visible = (moving = true, fov = camera.fov) => {
    const view = { ...camera, fov };
    return scene
      .visibleChunks(view, streetFrustum(view), true, moving)
      .visible.map(({ mesh }) => mesh.id);
  };
  expect(visible()).toEqual(["near", "mid", "nav"]);
  budget.record(32);
  budget.record(32);
  expect(visible()).toEqual(["near", "nav"]);
  expect(visible(false)).toEqual(["near", "mid", "nav"]);
  budget.overloaded = true;
  expect(visible(false)).toEqual(["near", "nav"]);
  budget.overloaded = false;
  expect(visible(false)).toEqual(["near", "mid", "nav"]);
  expect(visible(true, 19)).toEqual(["near", "mid", "far", "nav"]);
  preview.quality.meshLod = "high";
  expect(visible()).toEqual(["near", "mid", "nav"]);
  expect(visible(false)).toEqual(["near", "mid", "far", "nav"]);
  budget.overloaded = true;
  expect(visible(false)).toEqual(["near", "nav"]);
});

test("a moving view keeps the crane supports with the coarse arm", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  const prop = (id: string, modelName: string, drawDistance = 180): StreetChunk => ({
    ...mesh(id, [110, -3, 6, 116, 3, 16], "prop"),
    instances: { poses: new Float32Array(streetRigidInstanceLayout.strideFloats) },
    modelName,
    drawDistance,
  });
  scene.install(null, [
    prop("base", "prop_crane_tower_base_a"),
    prop("mast", "prop_crane_tower_section_a"),
    prop("joint", "prop_crane_tower_collar_b"),
    prop("arm", "prop_crane_tower_boom_b_lod"),
    prop("arm detail", "prop_crane_tower_boom_b"),
    prop("outside authored range", "prop_crane_tower_section_b", 80),
    prop("other", "prop_tower_base_a"),
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: budget },
  });
  const visible = () =>
    scene
      .visibleChunks(camera, streetFrustum(camera), true, true)
      .visible.map(({ mesh }) => mesh.id);
  budget.record(32);
  budget.record(32);
  expect(visible()).toEqual(["base", "mast", "joint", "arm"]);
  budget.overloaded = true;
  expect(visible()).toBeEmpty();
});

test("a large linked tree keeps its detailed tiles through the moving handoff", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  const tree = (id: string, x: number, fade: number, parent?: string): StreetChunk => {
    const bounds: Bounds = [x, -1, 8, x + 2, 1, 12];
    return {
      ...mesh(id, bounds, "foliage"),
      vegetation: fade + 20,
      vegetationFadeStart: fade,
      vegetationLod: { key: id, count: 1, level: 0, parent },
      instances: {
        affine: true,
        poses: new Float32Array(streetAffineInstanceLayout.strideFloats),
        tiles: [{ first: 0, count: 1, bounds }],
      },
    };
  };
  scene.install(null, [
    tree("large", 81, 112, "card"),
    tree("small", 40, 60, "small-card"),
    tree("outside fade fraction", 86, 112, "card-2"),
    tree("unlinked", 51, 112),
    tree("distant", 90, 200, "far-card"),
    { ...tree("palm", 112, 175, "fan"), modelName: "veg_tree_palm_sabal_lrg_01" },
    { ...tree("short palm", 112, 100, "small-fan"), modelName: "veg_palm_sml" },
    { ...tree("outside palm cap", 146, 175, "far-fan"), modelName: "veg_tree_palm_lrg" },
    { ...tree("unlinked palm", 112, 175), modelName: "veg_tree_palm" },
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: budget },
  });
  const select = () => scene.visibleChunks(camera, streetFrustum(camera), true, true);
  budget.record(32);
  budget.record(32);
  const plan = select();
  expect(plan.visible.map((item) => item.mesh.id)).toEqual(["large", "palm"]);
  expect(plan.instanceRanges.get(plan.visible[0])).toEqual([{ first: 0, count: 1 }]);
  expect(plan.instanceRanges.get(plan.visible[1])).toEqual([{ first: 0, count: 1 }]);
  budget.overloaded = true;
  expect(select().visible).toBeEmpty();
});

test("a turning worker selects ground and packed trees in the same margin as nearby objects", () => {
  const scene = world();
  const bounds: Bounds = [25, 26, 9, 26, 27, 11];
  scene.install(null, [
    mesh("object", bounds),
    mesh("base", bounds, "terrain"),
    {
      ...mesh("trees", bounds, "foliage"),
      packedSlodCenter: [0, 0, 0],
      vegetation: 160,
      instances: {
        affine: true,
        poses: new Float32Array(streetAffineInstanceLayout.strideFloats),
        tiles: [{ first: 0, count: 1, bounds }],
      },
    },
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: new StreetSelectionBudget() },
  });
  expect(streetFrustum(camera)(bounds)).toBeFalse();
  expect(streetFrustum({ ...camera, yaw: 0.1 })(bounds)).toBeTrue();
  const padded = streetFrustum(camera, streetWebgpuFramePacing.frustumMargin);
  const plan = scene.visibleChunks(camera, padded, true, true);
  expect(plan.visible.map((c) => c.mesh.id).sort()).toEqual(["base", "object", "trees"]);
});

test("a prepared turn keeps the same frustum for chunks and spans on reversal", () => {
  const scene = world();
  const margin = streetWebgpuFramePacing.frustumMargin;
  const prepared = { ...camera, yaw: -0.03, selectionYaw: 0.075 };
  const submitted = { ...camera, selectionYaw: 0.105 };
  const reversed = { ...camera, yaw: -0.04 };
  const first = streetFrustum(streetSelectionView(prepared), margin);
  const second = streetFrustum(streetSelectionView(submitted), margin);
  const edge: Bounds = [10, -10.25, 10, 10, -10.25, 10];
  scene.install(null, [mesh("edge", edge)]);
  const plan = scene.visibleChunks(prepared, first, true, true);
  plan.prepared = true;
  const reused = scene.visibleChunks(submitted, second, true, true);
  expect(reused).toBe(plan);
  expect(streetSelectionCoversTurn(reused.camera, reversed)).toBeTrue();
  expect(streetFrustum(reversed)(edge)).toBeTrue();
  expect(second(edge)).toBeFalse();
  expect(reused.frustum(edge)).toBeTrue();
  expect(reused.visible.map((c) => c.mesh.id)).toContain("edge");
});

test("a wider moving frustum invalidates a narrow plan at the same pose", () => {
  const scene = world();
  const edge: Bounds = [10, -11, 10, 10, -11, 10];
  scene.install(null, [mesh("edge", edge)]);
  const still = scene.visibleChunks(camera, streetFrustum(camera), true);
  const padded = streetFrustum(camera, streetWebgpuFramePacing.frustumMargin);
  const moving = scene.visibleChunks(camera, padded, true, true);
  expect(still.visible).toBeEmpty();
  expect(moving.visible.map((c) => c.mesh.id)).toContain("edge");
});

test("high flight keeps the ocean horizon aligned with distant terrain", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  const view = { ...camera, farPlane: 4000 };
  scene.install(null, [
    mesh("ocean:wave:1,0", [610, -50, 0, 720, 50, 1], "water"),
    mesh("ocean:2,0", [1500, -50, 0, 1600, 50, 1], "water"),
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: {
      pacedWorker: true,
      quality: { meshLod: "standard" },
      selectionBudget: budget,
    },
  });
  const ids = () =>
    scene.visibleChunks(view, streetFrustum(view), true, true).visible.map((c) => c.mesh.id);
  expect(ids()).toEqual(["ocean:wave:1,0"]);
  scene.flightTerrain = true;
  expect(ids()).toEqual(["ocean:wave:1,0", "ocean:2,0"]);
  budget.overloaded = true;
  expect(ids()).toEqual(["ocean:wave:1,0"]);
});

test("a district slope needs one fully drawn building even when the intermediate levels are missing", () => {
  const scene = world();
  const district = mesh("district", [2, -150, 0, 420, 180, 100], "skyline");
  district.aggregate = true;
  district.placementLod = { map: 10, ordinal: 1, level: 6, children: 4 };
  const building = mesh("building", [10, -12, 0, 44, 12, 30]);
  building.placementLod = { map: 30, ordinal: 3, parent: [20, 2], level: 0, children: 0 };
  const wall = mesh("separate wall", [30, -12, 0, 62, 12, 30]);
  wall.placementLod = { ...building.placementLod, ordinal: 4 };
  const prop = mesh("street sign", [11, -10, 0, 42, 10, 30], "prop");
  prop.placementLod = { ...building.placementLod, ordinal: 5 };
  scene.install(null, [district, building, wall, prop]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: new StreetSelectionBudget() },
  });
  const plan = scene.visibleChunks(camera, streetFrustum(camera), true, true);
  const buildings = plan.skylineBuildings!;
  expect(buildings.map((c) => c.mesh.id).sort()).toEqual(["building", "separate wall"]);
  const detail = buildings.find((c) => c.mesh.id === "building")!;
  const cache = new Map(buildings.map((c) => [c, { opaqueCoverageFrame: 1 }]));
  const slopes = [
    { first: 3, bounds: [10, -10, 5, 40, 10, 25] as Bounds, run: 20 },
    // Partly in each of two buildings, but contained in neither.
    { first: 6, bounds: [20, -10, 5, 54, 10, 25] as Bounds, run: 25 },
    { first: 9, bounds: [20, -10, 5, 40, 10, 15] as Bounds, run: 20 },
    { first: 12, bounds: [20, -10, 5, 40, 10, 25] as Bounds, run: 9 },
  ];
  expect(coveredSkylineSlopes(slopes, buildings, cache, 1)).toEqual([3]);
  expect(coveredSkylineSlopes(slopes, buildings, cache, 2)).toBeUndefined();
  cache.set(detail, { opaqueCoverageFrame: 2 });
  expect(coveredSkylineSlopes(slopes, buildings, cache, 2)).toEqual([3]);
  cache.delete(detail);
  expect(coveredSkylineSlopes(slopes, buildings, cache, 2)).toBeUndefined();
});

test("high flight keeps cheap trees and building proxies below the camera, without street props", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  scene.install(null, [
    {
      ...mesh("tree cards", [810, -60, 0, 830, 60, 12], "foliage"),
      vegetation: 2100,
      packedSlodCenter: [0, 0, 0],
    },
    mesh("district", [710, -50, 0, 730, 50, 30], "skyline"),
    {
      ...mesh("building parent", [240, -50, 0, 280, 50, 50]),
      placementLod: { map: 2, ordinal: 2, level: 1, children: 4 },
    },
    mesh("street furniture", [240, 1, 0, 241, 2, 1], "prop"),
    mesh("beyond flight range", [2350, -10, 0, 2400, 10, 30], "skyline"),
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: budget },
  });
  scene.flightTerrain = true;
  const visible = (z: number) => {
    const view = { ...camera, eye: [0, 0, z] as const, pitch: -0.68, farPlane: 4000 };
    return scene.visibleChunks(view, streetFrustum(view), true, true).visible.map((c) => c.mesh.id);
  };
  expect(visible(60)).toEqual([]);
  expect(visible(450).sort()).toEqual(["building parent", "district", "tree cards"]);
  budget.overloaded = true;
  expect(visible(450)).toEqual([]);
});

test("a low flight looking out over the city keeps building proxies without expanding street detail", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  const bounds: Bounds = [245, -20, 0, 280, 20, 35];
  scene.install(null, [
    {
      ...mesh("block", bounds),
      placementLod: { map: 2, ordinal: 1, level: 1, children: 4 },
    },
    mesh("detail", bounds),
    mesh("street furniture", [240, 1, 0, 241, 2, 1], "prop"),
    mesh("district", [450, -20, 0, 480, 20, 26], "skyline"),
    mesh("distant", [2000, -20, 0, 2030, 20, 25], "skyline"),
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: budget },
  });
  const visible = (z: number, pitch: number) => {
    const view = { ...camera, eye: [0, 0, z] as const, pitch, farPlane: 4000 };
    return scene.visibleChunks(view, streetFrustum(view), true, true).visible.map((c) => c.mesh.id);
  };
  expect(visible(6, 0)).toEqual([]);
  expect(visible(40, -0.1)).toEqual(["block", "district"]);
  scene.flightTerrain = true;
  expect(visible(67, -0.3)).toEqual(["block", "district"]);
  budget.overloaded = true;
  expect(visible(67, -0.3)).toEqual([]);
});

test("a flying skyline survives ordinary selection pressure without retaining street detail", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  const view = { ...camera, eye: [0, 0, 90] as const, pitch: -0.1, farPlane: 4000 };
  scene.install(null, [
    mesh("quay", [710, -30, 0, 740, 30, 30], "skyline"),
    mesh("district", [960, -30, 0, 990, 30, 30], "skyline"),
    mesh("distant", [1930, -30, 0, 1960, 30, 30], "skyline"),
    mesh("street", [108, -5, 60, 111, 5, 95], "prop"),
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: budget },
  });
  scene.flightTerrain = true;
  const visible = () =>
    scene
      .visibleChunks(view, streetFrustum(view), true, true)
      .visible.map((c) => c.mesh.id)
      .sort();
  expect(visible()).toEqual(["district", "quay", "street"]);
  budget.record(30);
  expect(visible()).toEqual(["district", "quay"]);
  budget.record(30);
  expect(visible()).toEqual(["district", "quay"]);
  budget.overloaded = true;
  expect(visible()).toEqual([]);
});

test("tall linked facades retain a bounded transition beyond the street radius in flight", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  const view = { ...camera, eye: [0, 0, 84] as const, pitch: -0.1, farPlane: 4000 };
  const facade = (id: string, x: number, height: number, ordinal: number) => ({
    ...mesh(id, [x, -16, 0, x + 30, 18, height]),
    placementLod: { map: 1, ordinal, parent: [2, 3] as [number, number], level: 1, children: 1 },
  });
  scene.install(null, [
    facade("tower", 324, 78, 0),
    facade("low", 324, 16, 1),
    facade("beyond", 392, 175, 2),
    { ...facade("authored", 324, 82, 3), drawDistance: 305 },
    { ...facade("unlinked", 324, 94, 4), placementLod: undefined },
    {
      ...facade("detail", 324, 96, 5),
      placementLod: { map: 0, ordinal: 0, level: 0, children: 0 },
    },
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: budget },
  });
  const visible = () =>
    scene.visibleChunks(view, streetFrustum(view), true, true).visible.map((c) => c.mesh.id);
  scene.flightTerrain = true;
  expect(visible()).toEqual(["tower"]);
  budget.record(30);
  budget.record(30);
  expect(visible()).toEqual(["tower"]);
  budget.overloaded = true;
  expect(visible()).toEqual([]);
});

test("adaptive detail preserves a large windowed facade up to the regular high quality limit", () => {
  const scene = world();
  const budget = new StreetSelectionBudget();
  const view = { ...camera, eye: [0, 0, 64] as const, pitch: 0, farPlane: 1000 };
  const tower = (x: number, height: number, ordinal: number): StreetChunk => ({
    ...mesh(String(ordinal), [x, -12, 0, x + 20, 12, height]),
    placementLod: { map: 1, ordinal, parent: [2, ordinal], level: 0, children: 0 },
    appearance: {
      spans: [{ first: 0, count: 3, room: { parameters: [0, 0, 0, 0] } }],
    } as StreetChunk["appearance"],
  });
  scene.install(null, [
    tower(74, 112, 0),
    tower(132, 190, 1),
    tower(80, 60, 2),
    { ...tower(78, 100, 3), appearance: undefined },
  ]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { pacedWorker: true, quality: {}, selectionBudget: budget },
  });
  scene.flightTerrain = true;
  budget.record(30);
  budget.record(30);
  const visible = () =>
    scene.visibleChunks(view, streetFrustum(view), true, true).visible.map((c) => c.mesh.id);
  expect(visible()).toEqual(["0"]);
  budget.overloaded = true;
  expect(visible()).toEqual([]);
});

test("selection detail recovers only after sustained headroom", () => {
  const budget = new StreetSelectionBudget();
  const original = budget.range(true);
  budget.record(30);
  budget.record(30);
  const reduced = budget.range(true);
  expect(reduced.foliage).toBeLessThan(original.foliage);
  expect(budget.range(false)).toBe(original);
  budget.record(3);
  budget.record(3);
  expect(budget.range(true)).toBe(reduced);
  for (let i = 0; i < 12; i++) budget.record(6);
  expect(budget.range(true)).toBe(original);
});

test("a busy stationary stream uses one intermediate tier until arrivals stop", () => {
  const budget = new StreetSelectionBudget();
  const normal = budget.range(false, 1, 0);
  budget.record(35);
  budget.record(35);
  const moving = budget.range(true, 2, 25);
  const streaming = budget.range(false, 3, 1000);
  expect(streaming.road).toBeGreaterThan(moving.road);
  expect(streaming.road).toBeLessThan(normal.road);
  expect(budget.streaming(1800)).toBeTrue();
  expect(budget.range(false, 3, 1800)).toBe(streaming);
  expect(budget.range(false, 3, 3000)).toBe(normal);
  expect(budget.streaming(3000)).toBeFalse();
  expect(budget.range(true, 3, 3100)).toBe(moving);
});

test("a late upload suspends idle pacing without lowering stationary detail", () => {
  const budget = new StreetSelectionBudget();
  const { activeUploadBytes, streamingGraceMilliseconds } = streetWebgpuSelectionBudget;
  const normal = budget.range(false, 1, 0);
  budget.record(35, activeUploadBytes, 0);
  expect(budget.streaming(0)).toBeFalse();
  budget.record(35, activeUploadBytes + 1, 1);
  expect(budget.streaming(1)).toBeTrue();
  expect(budget.range(false, 1, 1)).toBe(normal);
  expect(budget.streaming(1 + streamingGraceMilliseconds)).toBeFalse();
});

test("visibility cell rejection accounts for extended LOD horizons", () => {
  const scene = world();
  const far = mesh("far", [130, -2, 0, 135, 2, 12]);
  far.drawDistance = 100;
  scene.install(null, [far, mesh("behind", [-150, -2, 0, -140, 2, 12])]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { meshLodScale: 1.35, foliageLodScale: 1, modelLodScaleAt: () => 1.35 },
  });
  const plan = scene["visibleChunks"](camera, streetFrustum(camera), true);
  expect(plan.visible.map(({ mesh }) => mesh.id)).toEqual(["far"]);
  expect(scene["chunks"].get("far")?.visibilityCell?.visible).toBeFalse();
});

function roomWithCameraInside(): InteriorScene {
  const bounds: Bounds = [-2, -5, 7, 9, 5, 20];
  return {
    id: "interior",
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    bounds,
    rooms: [bounds, bounds],
    portals: [],
    lodParent: [12, 2],
    spatial: {
      bounds,
      volumes: [
        {
          room: 1,
          bounds,
          vertices: [
            [-2, -5, 7],
            [9, -5, 7],
            [-2, 5, 7],
            [-2, -5, 20],
          ],
          triangles: Uint16Array.of(0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3),
        },
      ],
    },
  };
}

test("a full-screen WebGPU room keeps its lighting without clipping exterior members", () => {
  const scene = world();
  const interior = roomWithCameraInside();
  const members = [[1], [], [0, 1]].map((rooms, index) => {
    const member = mesh(String(index), [4, -3, 8, 6, 3, 12]);
    member.interior = { scene: interior, rooms };
    return member;
  });
  scene.install(null, members);
  const plan = () => scene["visibleChunks"](camera, streetFrustum(camera), true);
  expect(plan().interiorClips.size).toBe(0);
  Object.defineProperty(scene, "webgpuPreview", { value: {} });
  scene["visibilityPlan"] = undefined;
  const gpu = plan();
  expect(gpu.visible).toHaveLength(3);
  const [room, anyIndoor, shared] = members.map(({ id }) => scene["chunks"].get(id)!);
  const clip = gpu.interiorClips.get(room);
  expect(clip?.length).toBe(0);
  expect(gpu.interiorClips.get(anyIndoor)).toBe(clip);
  expect(gpu.interiorClips.has(shared)).toBeFalse();
  expect(gpu.interiorClipEdges).toContain(clip!);
});

test("inside a room, only the authored coarse parent is paired with its visible detail", () => {
  const scene = world();
  const interior = roomWithCameraInside();
  const { bounds } = interior;
  const detail = mesh("room", [4, -3, 8, 6, 3, 12]);
  detail.interior = { scene: interior, rooms: [1] };
  const coarse = mesh("coarse", bounds);
  coarse.placementLod = { map: 12, ordinal: 2, level: 1, children: 8 };
  const unrelated = mesh("unrelated", bounds);
  unrelated.placementLod = { ...coarse.placementLod, ordinal: 3 };
  scene.install(null, [coarse, unrelated, detail]);

  const plan = scene["visibleChunks"](camera, streetFrustum(camera), true);
  expect(
    [...plan.replacements].map(([parent, children]) => [
      parent.mesh.id,
      children.map(({ mesh }) => mesh.id),
    ]),
  ).toEqual([["coarse", ["room"]]]);

  const outside = { ...camera, eye: [-10, 0, 10] as const };
  const outsidePlan = scene["visibleChunks"](outside, streetFrustum(outside), true);
  expect(outsidePlan.replacements.size).toBe(0);
  expect(outsidePlan.visible.some(({ mesh }) => mesh.id === "coarse")).toBeTrue();

  interior.portals.push({
    from: 1,
    to: 0,
    plane: [1, 0, 0, 2],
    corners: [
      [2, -1, 9],
      [2, 1, 9],
      [2, 1, 11],
      [2, -1, 11],
    ],
  });
  scene.resetInteriorCamera();
  const portalPlan = scene["visibleChunks"](camera, streetFrustum(camera), true);
  const parent = portalPlan.visible.find(({ mesh }) => mesh.id === "coarse")!;
  const clip = portalPlan.interiorLodExteriorClips?.get(parent);
  expect(portalPlan.replacements.has(parent)).toBeTrue();
  expect(clip?.length).toBe(16);
  expect(portalPlan.interiorClipEdges).toContain(clip!);
});

test("room members share a clip only after their own aperture test passes", () => {
  const scene = world();
  const bounds: Bounds = [3, -8, 5, 16, 8, 16];
  const interior: InteriorScene = {
    id: "entrance",
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    bounds,
    rooms: [bounds, bounds, bounds],
    portals: [
      {
        from: 0,
        to: 1,
        plane: [1, 0, 0, 4],
        corners: [
          [4, -1, 9],
          [4, 1, 9],
          [4, 1, 11],
          [4, -1, 11],
        ],
      },
    ],
  };
  const member = (id: string, y: number, rooms = [1]) => {
    const chunk = mesh(id, [9, y, 9, 10, y + 0.5, 11]);
    chunk.interior = { scene: interior, rooms };
    return chunk;
  };
  scene.install(null, [
    member("outside", 5),
    member("one", 0),
    member("two", 1),
    member("other", 0, [2]),
    member("any", 0, []),
  ]);
  const plan = scene["visibleChunks"](camera, streetFrustum(camera), true);
  const [one, two, any] = plan.visible;
  expect(plan.visible.map(({ mesh }) => mesh.id)).toEqual(["one", "two", "any"]);
  const clip = plan.interiorClips.get(one);
  expect(clip?.length).toBe(16);
  expect(plan.interiorClips.get(two)).toBe(clip);
  expect(plan.interiorClipEdges).toHaveLength(2);
  expect(plan.interiorClipEdges?.[0]).toBe(clip!);
  expect(plan.interiorClipEdges?.[1]).toBe(plan.interiorClips.get(any)!);
  interior.portals.length = 0;
  scene.resetInteriorCamera();
  const closed = scene["visibleChunks"](camera, streetFrustum(camera), true);
  expect(closed.visible).toHaveLength(0);
  expect(closed.interiorClipEdges).toBeUndefined();
});

test("distance bands retain separate mesh, vegetation and fallback horizons", () => {
  const scene = world();
  const bounds: Bounds = [41, -2, 8, 43, 2, 12];
  const model = mesh("structure", bounds);
  model.drawDistance = 32;
  const named = mesh("tree", bounds);
  named.modelName = "veg_tree";
  named.drawDistance = 50;
  const detail = mesh("detail", bounds, "foliage");
  detail.vegetation = 50;
  const fallback = mesh("fallback", bounds, "foliage");
  fallback.vegetation = 50;
  fallback.vegetationLod = { key: "tree", level: 1, count: 1, fallback: true };
  scene.install(null, [model, named, detail, fallback]);
  Object.defineProperty(scene, "webgpuPreview", {
    value: {
      meshLodScale: 1.35,
      foliageLodScale: 1,
      distanceQuality: { nearMeters: 10, farMeters: 30 },
      modelLodScaleAt: (distance: number, foliage = false) =>
        foliage && distance > 30 ** 2 ? 0.7 : foliage ? 1 : 1.35,
    },
  });
  const visible = (x: number) => {
    const view = { ...camera, eye: [x, 0, 10] as const };
    return scene.visibleChunks(view, streetFrustum(view), true).visible.map(({ mesh }) => mesh.id);
  };
  expect(visible(0)).toEqual(["structure", "tree", "fallback"]);
  expect(visible(20)).toEqual(["structure", "tree", "detail", "fallback"]);
});

test("moving views match individual tests after changing a cell member's kind and range", () => {
  const scene = world();
  const objects = Array.from({ length: 128 }, (_, i) => {
    const x = (i % 16) * 12 - 48;
    const y = Math.floor(i / 16) * 12 - 48;
    const bounds: Bounds = [x, y, 2, x + 8, y + 6, 12];
    const object = mesh(String(i), bounds, i % 4 === 0 ? "foliage" : i % 3 ? "road" : "structure");
    if (object.kind === "foliage") object.vegetation = 85;
    else object.drawDistance = 72;
    return object;
  });
  scene.install(null, objects);
  Object.defineProperty(scene, "webgpuPreview", {
    value: { meshLodScale: 1.35, foliageLodScale: 0.7, updateFoliageCoverage() {} },
  });
  for (let step = 0; step < 36; step++) {
    if (step === 12 || step === 24) {
      const kind = step === 12 ? "collision" : "terrain";
      const changed = mesh("11", [28, 0, 5, 34, 3, 11], kind);
      scene.install(null, [changed]);
      objects[11] = changed;
    }
    const view = {
      ...camera,
      eye: [step - 10, 0, 10] as const,
      yaw: ((step % 12) * Math.PI) / 6,
      pitch: 0.2 * Math.sin(step),
    };
    const inView = streetFrustum(view);
    const terrain = streetTerrainFrustum({ ...view, flightTerrain: scene.flightTerrain });
    const expected = objects.filter(({ kind, bounds }) => {
      if (kind === "collision") return false;
      if (kind === "terrain") return terrain(bounds);
      return inView(bounds, kind === "foliage" ? 85 * 0.7 : kind === "road" ? 72 : 72 * 1.35);
    });
    const plan = scene.visibleChunks(view, inView, true, true);
    expect(plan.visible.map(({ mesh }) => mesh.id)).toEqual(expected.map(({ id }) => id));
  }
});

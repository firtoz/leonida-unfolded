import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import {
  sameStreetStreamingDepthProof,
  type StreetDepthTiles,
} from "../src/explore/webgpu/street-webgpu-occlusion";
import {
  streetShadowContributionVolumes,
  streetShadowIntersectsBounds,
} from "../src/explore/lighting/street-shadows";
import {
  streetWaterExpandedOccluder,
  streetWaterReflectionReceiverBounds,
} from "../src/explore/water/street-water-reflection-view";
import {
  allowsStreetGeometry,
  isDistantStreetGeometryOccluded,
  reorderStreetReadPriority,
  streetFocusPriority,
  streetCenterSurface,
  streetFrustum,
  streetGeometryApproach,
  streetGeometryDepthAdmission,
  streetGeometryFrustum,
  streetScreenMipSide,
} from "../src/explore/streaming/street-priority";
import { StreetWorld } from "../src/explore/world/street-world";
import { prioritizeNearbyVegetation } from "../src/explore/foliage/street-vegetation-priority";
import type { VegetationModel } from "../src/explore/foliage/street-vegetation";
import { waitWithStreetGeometryFlush } from "../src/explore/assets/street-mesh";
import { streetStreamingFocus } from "../src/explore/streaming/street-streaming-constants";
import {
  vehiclePropPaintEffect,
  vehicleReflectorPropPaintEffect,
} from "../src/explore/materials/street-material-constants";

const view = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1.5, pixelHeight: 900 };

test("a pending geometry publication is cancelled when the region or wait ends", async () => {
  const blocked = Promise.withResolvers<void>();
  const deadline = performance.now() + 1;
  let active = true;
  let publications = 0;
  const timed = waitWithStreetGeometryFlush(
    blocked.promise,
    () => (active ? deadline : undefined),
    () => publications++,
  );
  active = false;
  await Bun.sleep(10);
  blocked.resolve();
  await timed;
  await waitWithStreetGeometryFlush(
    Promise.resolve(),
    () => performance.now() + 1,
    () => publications++,
  );
  await Bun.sleep(10);
  expect(publications).toBe(0);
});

test("geometry priority shows the archive shared by pending placements and the active decode", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.setTerrainStreamingDebug(true, false);
  world["streamingDebug"]!.camera = view;
  const bounds: Bounds = [5, -1, -1, 6, 1, 1];
  const boxes = [
    { id: "first placement", bounds, archive: 1 },
    { id: "second placement", bounds, archive: 1 },
    { id: "independent placement", bounds, archive: 2 },
  ];
  world.installPending(boxes);
  const statuses = () => world.terrainStreamingDebugView()?.pages.map(({ status }) => status);
  expect(world.installGeometryRead("first placement", [1])).toBeTrue();
  expect(statuses()).toEqual(["Reading archive", "Reading archive", "Queued"]);
  expect(world.installGeometryRead("first placement", [])).toBeTrue();
  expect(statuses()).toEqual(["Decoding geometry", "Queued", "Queued"]);
  expect(world.installGeometryRead(undefined, [])).toBeTrue();
  expect(statuses()).toEqual(["Queued", "Queued", "Queued"]);
  expect(world.installGeometryRead(undefined, [])).toBeFalse();
});

test("terrain priority shows early reads and keeps terrain ranks separate from object ranks", () => {
  const world = new StreetWorld(
    null,
    [100, 200, 3],
    () => {},
    () => {},
  );
  world.setTerrainStreamingDebug(true, false);
  world["streamingDebug"]!.camera = view;
  const center: Bounds = [108, 199, 2, 109, 201, 4];
  const edge: Bounds = [111, 205, 2, 112, 206, 4];
  world.installTerrainPlan([{ id: "0,0:detail", bounds: edge }]);
  world.installPending([{ id: "object", bounds: center, archive: 1 }]);
  const read = { id: "0,0", bounds: center };
  world.installGeometryRead(undefined, [1], [read], ["0,0:detail"]);
  const rows = world.terrainStreamingDebugView()!.pages;
  expect(rows.map(({ rank, status, terrainGeometry }) => [rank, status, terrainGeometry])).toEqual([
    [1, "Reading archive", undefined],
    [1, "Loading terrain", true],
    [2, "Source unavailable", true],
  ]);
  expect(rows[1].bounds).toEqual([8, -1, -1, 9, 1, 1]);
});

test("shared terrain pages keep the best visible span and report their planned page rank", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const shared = "dynamic-terrain:shared";
  const separate = "dynamic-terrain:separate";
  const bounds: Bounds = [5, 1, -1, 40, 2, 1];
  const span = (first: number, texture: string) => ({ first, count: 3, texture });
  const chunk = world["locate"]({
    id: "terrain",
    kind: "terrain",
    replaces: "terrain:base",
    bounds,
    origin: [0, 0, 0],
    vertices: new Float32Array([5, 40, 15].flatMap((x) => [x, 1, -1, 1, x, 2, -1, 1, x, 1, 1, 1])),
    indices: new Uint16Array([0, 1, 2, 3, 4, 5, 6, 7, 8]),
    appearance: {
      uv: new Float32Array(18),
      spans: [span(0, shared), span(3, shared), span(6, separate)],
    },
  });
  world.setTerrainStreamingDebug(true, false);
  world["closestCenterSurface"] = () => null;
  world["prepareTextures"]([chunk], view, () => true, [], false);
  expect(world["materialPlan"]?.dynamic).toEqual([shared, separate]);
  expect(world.terrainStreamingDebugView()?.pages.map((row) => [row.rank, row.pageRank])).toEqual([
    [1, 1],
    [2, 2],
    [3, 1],
  ]);
  world["pending"].add(shared);
  world["textures"].set(separate, { webgl: null });
  expect(world.terrainStreamingDebugView()?.pages.map((row) => row.status)).toEqual([
    "Baking",
    "Resident",
    "Baking",
  ]);
});

test("a visible edge page follows the initial center-priority batch", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const keys = ["near bounds", "edge", "inner", "center", "next bounds", "far bounds"].map(
    (id) => "dynamic-terrain:" + id,
  );
  const spans = keys.map((texture, index) => ({ first: index * 3, count: 3, texture }));
  const bounds: Bounds = [2, 1, -1, 40, 2, 1];
  const chunk = world["locate"]({
    id: "terrain",
    kind: "terrain",
    bounds,
    origin: [0, 0, 0],
    vertices: new Float32Array(
      [2, 25, 30, 40, 3, 4].flatMap((x) => [x, 1, -1, 1, x, 2, -1, 1, x, 1, 1, 1]),
    ),
    indices: Uint16Array.from({ length: spans.length * 3 }, (_, index) => index),
    appearance: { uv: new Float32Array(spans.length * 6), spans },
  });
  const firstOuter = streetStreamingFocus.centerSurfaceSamples;
  let edgeSampleEnabled = false;
  world["closestCenterSurface"] = (_chunks, _ray, sample) => {
    switch (sample) {
      case 0:
        return { chunk, span: spans[3], depth: 40 };
      case 1:
        return { chunk, span: spans[2], depth: 30 };
      case firstOuter:
        return edgeSampleEnabled ? { chunk, span: spans[1], depth: 25 } : null;
      default:
        return null;
    }
  };
  world["prepareTextures"]([chunk], view, () => true, [], false);
  const original = world["materialPlan"]!.dynamic;
  edgeSampleEnabled = true;
  world["prepareTextures"]([chunk], view, () => true, [], false);
  expect(original).toEqual([keys[3], keys[2], keys[4], keys[0], keys[5], keys[1]]);
  expect(world["materialPlan"]?.dynamic).toEqual([...original.slice(0, 4), keys[1], keys[5]]);
});

test.each([vehiclePropPaintEffect, vehicleReflectorPropPaintEffect])(
  "unavailable vehicle paint for effect %i retains its separate texture loading status",
  (unsupportedEffect) => {
    const world = new StreetWorld(
      null,
      [0, 0, 0],
      () => {},
      () => {},
    );
    const texture = "vehicle fallback";
    const bounds: Bounds = [5, -1, -1, 6, 1, 1];
    const span = { first: 0, count: 3, texture, unsupportedEffect };
    const chunk = world["locate"]({
      id: "vehicle",
      kind: "prop",
      bounds,
      origin: [0, 0, 0],
      appearance: { uv: new Float32Array(6), spans: [span] },
      vertices: new Float32Array(12),
      indices: new Uint16Array([0, 1, 2]),
    });
    const row = () => world["streamingDebugRow"]({ bounds, chunk, range: 5, span }, 1);
    world["pending"].add(texture);
    expect(row()).toMatchObject({
      status: "Unsupported material",
      materialIssue: "Paint data unavailable",
      textureStatus: "Loading",
    });
    world["pending"].delete(texture);
    world["textures"].set(texture, { webgl: null });
    expect(row()).toMatchObject({
      status: "Unsupported material",
      materialIssue: "Paint data unavailable",
      textureStatus: "Resident",
    });
  },
);

test("the first layer reads follow actual surface hits across terrain and layered materials", () => {
  const requests: string[] = [];
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    (id) => requests.push(id),
  );
  const key = (name: string) => "terrain-layer:" + name;
  const terrain = {
    primary: [1, 1, 0, 0] as [number, number, number, number],
    heightGain: [0, 0, 0, 0] as [number, number, number, number],
    heightBias: [0, 0, 0, 0] as [number, number, number, number],
    powers: [1, 1, 1, 1] as [number, number, number, number],
  };
  world["prepareTerrainTextures"](
    [{ terrain: { ...terrain, textures: [key("outer-ground"), key("ground-color")] } }],
    [],
    [{ ids: [key("outer-prop")] }, { ids: [key("center-color"), key("center-mask")], focus: -1 }],
  );
  world["requestTerrainTextures"]();
  expect(requests.slice(0, 2)).toEqual([key("center-color"), key("center-mask")]);
});

test("a visible plant gets both lighting maps after ray hits and before unrelated normals", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const [bump, spec, other, hit] = ["bump", "spec", "other", "hit"].map(
    (x) => "terrain-layer:" + x,
  );
  world["prepareTerrainTextures"](
    [],
    [other, bump, spec],
    [{ ids: [hit], focus: 0 }],
    new Set(),
    [],
    undefined,
    undefined,
    new Set([spec, bump]),
  );
  expect(world["foregroundTerrainTextures"]).toEqual([hit, bump, spec]);
  expect(world["terrainWanted"].has(other)).toBe(true);
  world["prepareTerrainTextures"]([], [other, bump, spec], [{ ids: [hit], focus: 0 }]);
  expect(world["foregroundTerrainTextures"]).toEqual([hit]);
});

test("streaming focus favors the center at similar range and keeps much closer edges ahead", () => {
  const rank = streetFocusPriority(view);
  expect(rank([25, -1, -1, 26, 1, 1])).toBeLessThan(rank([23, 13, -1, 24, 14, 1]));
  expect(rank([9, 6, -1, 10, 7, 1])).toBeLessThan(rank([25, -1, -1, 26, 1, 1]));
  expect(rank([20, -1, -1, 21, 40, 1])).toBe(400);
});

test("flight replaces visible canopy cards first without reordering ordinary vegetation", () => {
  type Read = Parameters<typeof prioritizeNearbyVegetation>[0][number];
  const tree: VegetationModel = {
    name: "veg_tree_maple",
    hash: 1,
    system: 1,
    streams: [],
    bounds: [-2, -2, 0, 2, 2, 8],
  };
  const models = [tree, { ...tree, name: "veg_debris_leaves" }];
  const make = (x: number, at = 1): Read => ({
    batch: [0, at, 0, 1, 0, 100, x, -1, x + 1, 1, 80, 50, 7n, [-2, 5]],
    source: {
      batches: [],
      system: [0, 1, 1],
      graphics: [],
      lods: new Map([
        [
          1,
          {
            ordinal: 0,
            level: 0,
            children: 0,
            wholeBatch: false,
            instanceSlots: false,
            map: 1n,
            parent: { map: 2n, instance: 0, ordinal: 1 },
          },
        ],
      ]),
    },
    drawRadius: 100,
  });
  const ground = make(20);
  ground.batch[4] = 1;
  const debris = make(25);
  debris.batch[0] = 1;
  const unlinked = make(30, 2);
  const ordinary = make(35);
  ordinary.batch[12] = undefined;
  const behind = make(-50);
  const outside = make(140);
  const close = make(60),
    far = make(90);
  const input = [far, behind, outside, unlinked, ordinary, close, ground, debris];
  const expected = [ground, debris, unlinked, ordinary, close, far, outside, behind];
  for (const flags of [{}, { flying: true }, { flightTerrain: true }]) {
    const jobs = [...input];
    prioritizeNearbyVegetation(jobs, models, { ...view, ...flags });
    expect(jobs).toEqual(expected);
  }
  const flight = [...input];
  prioritizeNearbyVegetation(flight, models, { ...view, flying: true, flightTerrain: true });
  expect(flight).toEqual([close, far, ground, debris, unlinked, ordinary, outside, behind]);
});

test("the center ray can miss the triangles inside a covering bounds and find the visible surface behind them", () => {
  const ray = streetCenterSurface(view);
  const vertices = new Float32Array([
    4, -2, 2, 1, 4, 2, 2, 1, 4, -2, -1, 1, 8, -2, -2, 1, 8, 2, -2, 1, 8, 0, 2, 1,
  ]);
  const indices = new Uint16Array([0, 1, 2, 3, 4, 5]);
  expect(ray.intersects([4, -2, -1, 4, 2, 2], Infinity)).toBe(true);
  expect(ray.boundsEntry([4, -2, -1, 4, 2, 2], Infinity)).toBe(4);
  expect(ray.depth(vertices, indices, 0, 3, Infinity)).toBe(Infinity);
  expect(ray.boundsEntry([8, -2, -2, 8, 2, 2], 8)).toBe(8);
  expect(ray.depth(vertices, indices, 3, 3, Infinity)).toBe(8);
  expect(ray.intersects([8, -2, -2, 8, 2, 2], 4)).toBe(false);
  expect(ray.boundsEntry([8, -2, -2, 8, 2, 2], 4)).toBeUndefined();
});

test("a depth interval skips foreground cutout triangles", () => {
  const ray = streetCenterSurface(view);
  const vertices = [4, -2, -2, 1, 4, 2, -2, 1, 4, 0, 2, 1, 8, -2, -2, 1, 8, 2, -2, 1, 8, 0, 2, 1];
  const indices = [0, 1, 2, 3, 4, 5];
  expect(ray.intersects([4, -2, -2, 4, 2, 2], 9, 7)).toBe(false);
  expect(ray.intersects([4, -2, -2, 8, 2, 2], 9, 7)).toBe(true);
  expect(ray.depth(vertices, indices, 0, 6, 9)).toBe(4);
  expect(ray.depth(vertices, indices, 0, 6, 9, 7)).toBe(8);
});

test("a rigid prop hit keeps scene depth through translation, rotation and scale", () => {
  const halfTurn = Math.SQRT1_2;
  const pose = new Float32Array([6, 0, 0, 0, 0, halfTurn, halfTurn, 2, 3]);
  const local = streetCenterSurface(view).rigidPose(pose, 0)!;
  const vertices = new Float32Array([-1, 1, -1, 1, 1, 1, -1, 1, 0, 1, 1, 1]);
  expect(local.depth(vertices, [0, 1, 2], 0, 3, Infinity)).toBeCloseTo(4);
});

test("an affine prop hit keeps scene depth through mirroring, shear and scale", () => {
  const pose = new Float32Array([8, 0, 0, -2, 1, 0, 0, 3, 1, 0, 0, 4, 0, 0, 0, 0]);
  const ray = streetCenterSurface(view);
  const local = ray.affinePose(pose, 0)!;
  const vertices = new Float32Array([1, -1, -1, 1, 1, 1, -1, 1, 1, 0, 1, 1]);
  expect(local.depth(vertices, [0, 1, 2], 0, 3, Infinity)).toBeCloseTo(6);
  pose[11] = 0;
  expect(ray.affinePose(pose, 0)).toBeUndefined();
});

test("refreshing or losing read priority preserves stock tiers and surviving tie order", () => {
  const stockOrder = ["a", "b", "c", "d", "e", "f"].map((job, index) => ({
    job,
    group: Math.floor(index / 3),
  }));
  const pending = stockOrder.map(({ job }) => job);
  reorderStreetReadPriority(stockOrder, pending, (job) => job === "a" || job === "d");
  expect(pending).toEqual(["b", "c", "a", "e", "f", "d"]);

  pending.shift();
  pending.shift();
  reorderStreetReadPriority(stockOrder, pending, (job) => job === "e");
  expect(pending).toEqual(["a", "d", "f", "e"]);

  reorderStreetReadPriority(stockOrder, pending, () => false);
  expect(pending).toEqual(["a", "d", "e", "f"]);
});

test("the stock prefix can be read before applying an occlusion partition", () => {
  const stockOrder = [
    { job: "front", group: 0 },
    { job: "near", group: 1 },
    { job: "covered", group: 1 },
    { job: "open", group: 1 },
    { job: "far", group: 2 },
  ];
  const waiting = stockOrder.map(({ job }) => job);
  const hidden = (job: string) => job === "covered";
  expect(reorderStreetReadPriority(stockOrder, waiting, hidden, 0)).toBe(false);
  expect(reorderStreetReadPriority(stockOrder, waiting, hidden, 1)).toBe(false);
  expect(waiting).toEqual(["front", "near", "covered", "open", "far"]);

  waiting.shift();
  const eager = waiting.slice();
  reorderStreetReadPriority(stockOrder, eager, hidden);
  expect(reorderStreetReadPriority(stockOrder, waiting, hidden, 1)).toBe(true);
  expect(waiting).toEqual(["near", "open", "covered", "far"]);
  expect(waiting).toEqual(eager);
});

test("only identical confirmed depth and caster coverage reuse a streaming rank proof", () => {
  const axes = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
  ];
  const tiles: StreetDepthTiles = {
    width: 48,
    height: 24,
    columns: 2,
    values: new Float32Array([0.8, 0.9]),
    solid: new Float32Array([0.85, 1]),
    retainSolid: true,
    priorityShadowVolumes: [axes],
    priorityWaveStrength: 1,
  };
  const previous = { camera: view, tiles };
  const unchanged = { ...tiles, solid: tiles.solid!.slice(), values: new Float32Array([1, 1]) };
  expect(sameStreetStreamingDepthProof({ camera: { ...view }, tiles: unchanged }, previous)).toBe(
    true,
  );
  for (const next of [
    { ...tiles, solid: new Float32Array([0.95, 1]) },
    { ...tiles, columns: 3 },
    { ...tiles, retainSolid: undefined },
    { ...tiles, priorityShadowVolumes: undefined },
    { ...tiles, priorityShadowVolumes: [[[1, 0, 0, 1], ...axes.slice(1)]] },
    { ...tiles, priorityWaveStrength: 2 },
    { ...tiles, priorityWaveStrength: undefined },
  ]) {
    expect(sameStreetStreamingDepthProof({ camera: view, tiles: next }, previous)).toBe(false);
  }
  expect(
    sameStreetStreamingDepthProof({ camera: { ...view, farPlane: 180 }, tiles }, previous),
  ).toBe(false);
});

test("geometry ranking needs proof covering the possible animated water bounds", () => {
  const bounds: Bounds = [32, -1, 0, 33, 1, 1];
  const waveHeight = streetWaterReflectionReceiverBounds(bounds, 1)[5];
  const covers = (candidate: Bounds) => candidate[5] < (waveHeight + bounds[5]) / 2;
  expect(covers(bounds)).toBe(true);
  expect(streetWaterExpandedOccluder(covers, 1)?.(bounds)).toBe(false);
  expect(streetWaterExpandedOccluder(covers, 0)?.(bounds)).toBe(true);
  expect(streetWaterExpandedOccluder(covers)).toBeUndefined();
  expect(streetWaterExpandedOccluder(covers, NaN)).toBeUndefined();
});

test("streaming protects an outgoing shadow caster until its sampled weight reaches zero", () => {
  const axes = [
    [0.05, 0, 0, -2],
    [0, 0.05, 0, 0],
    [0, 0, 0.05, 0],
  ];
  const previousAxes = [[0.05, 0, 0, 0], ...axes.slice(1)];
  const caster: Bounds = [-13, -1, -1, -12, 1, 1];
  const near = { axes, previousAxes, layer: 1, previousWeight: 0.01 };
  expect(streetShadowContributionVolumes(near)).toEqual([axes, previousAxes]);
  expect(streetShadowContributionVolumes({ ...near, previousAxes: undefined })).toBeUndefined();
  expect(
    streetShadowContributionVolumes(near)?.some((volume) =>
      streetShadowIntersectsBounds(volume, caster),
    ),
  ).toBe(true);
  const settled = streetShadowContributionVolumes({ ...near, previousWeight: 0 });
  expect(settled).toEqual([axes]);
  expect(settled?.some((volume) => streetShadowIntersectsBounds(volume, caster))).toBe(false);
  const invalid = { ...near, axes: [[NaN, 0, 0, 0], ...axes.slice(1)] };
  expect(streetShadowContributionVolumes(invalid)).toBeUndefined();
});

test("an off-camera asset can still be needed by the retained shadow volume", () => {
  const axes = [
    [0.05, 0, 0, 0],
    [0, 0.05, 0, 0],
    [0, 0, 0.05, 0],
  ];
  const caster: Bounds = [-13, -1, -1, -12, 1, 1];
  const outside: Bounds = [-40, -1, -1, -30, 1, 1];
  expect(streetFrustum(view)(caster)).toBe(false);
  expect(streetShadowIntersectsBounds(axes, caster)).toBe(true);
  expect(streetShadowIntersectsBounds(axes, outside)).toBe(false);
  const job = { bounds: [caster] };
  const gate = { view, visible: streetFrustum(view) };
  expect(allowsStreetGeometry(job, gate)).toBe(false);
  const dependent = (bounds: Bounds) => streetShadowIntersectsBounds(axes, bounds);
  const priority = { contribution: dependent, occludes: (bounds: Bounds) => !dependent(bounds) };
  expect(
    allowsStreetGeometry(job, { ...gate, ...streetGeometryDepthAdmission(undefined, priority) }),
  ).toBe(true);
  expect(
    allowsStreetGeometry(
      { bounds: [outside] },
      { ...gate, ...streetGeometryDepthAdmission(undefined, priority) },
    ),
  ).toBe(false);
  expect(allowsStreetGeometry(job, { ...gate, dependent })).toBe(true);
  expect(isDistantStreetGeometryOccluded(job, view.eye, 10, (bounds) => !dependent(bounds))).toBe(
    false,
  );
});

test("a hidden geometry read becomes eligible when the camera turns toward it", () => {
  const bounds: Bounds = [-20, -1, -1, -18, 1, 1];
  const reverse = { ...view, yaw: Math.PI };
  const job = { bounds: [bounds] };
  expect(allowsStreetGeometry(job, { view, visible: streetFrustum(view) })).toBe(false);
  expect(
    allowsStreetGeometry(job, {
      view: reverse,
      visible: streetFrustum(reverse),
      occludes: () => true,
    }),
  ).toBe(false);
  expect(allowsStreetGeometry(job, { view: reverse, visible: streetFrustum(reverse) })).toBe(true);
});

test("nearby silhouettes can stream just outside the camera before a turn", () => {
  const camera = { ...view, aspect: 1, fov: 60 };
  const visible = streetGeometryFrustum(camera);
  const approach = streetGeometryApproach(camera);
  const gate = { view: camera, visible, approach };
  const edge: Bounds = [40, 31, 0, 46, 35, 8];
  const job = { bounds: [edge] };
  expect(visible(edge)).toBe(false);
  expect(allowsStreetGeometry(job, gate)).toBe(true);
  expect(allowsStreetGeometry({ ...job, detail: edge }, gate)).toBe(false);
  expect(allowsStreetGeometry(job, { ...gate, occludes: () => true })).toBe(false);
  expect(allowsStreetGeometry(job, { ...gate, admits: () => false })).toBe(false);
  expect(approach([40, 31, 0, 41, 32, 1])).toBe(false);
  expect(approach([40, 70, 0, 46, 75, 8])).toBe(false);
  expect(approach([160, 124, 0, 184, 140, 32])).toBe(false);
  expect(approach([-46, 31, 0, -40, 35, 8])).toBe(false);
  expect(streetGeometryApproach({ ...camera, fov: 25 })(edge)).toBe(false);
});

test("projected size chooses detail and material mips before reads", () => {
  const bounds: Bounds = [120, -3, -3, 124, 3, 3];
  const zoomed = { ...view, fov: 15 };
  const detail = { bounds: [bounds], detail: bounds, minimumPixels: 48 };
  expect(allowsStreetGeometry(detail, { view, visible: streetFrustum(view) })).toBe(false);
  expect(allowsStreetGeometry(detail, { view: zoomed, visible: streetFrustum(zoomed) })).toBe(true);
  expect(streetScreenMipSide(bounds, view, 512)).toBe(128);
  expect(streetScreenMipSide(bounds, zoomed, 512)).toBe(512);
  expect(streetScreenMipSide([0, -3, -3, 4, 3, 3], view, 512)).toBe(512);
});

test("streaming ranks only fully proved distant groups behind ordinary work", () => {
  const near: Bounds = [2, -1, -1, 4, 1, 1];
  const hidden: Bounds = [60, -1, -1, 62, 1, 1];
  const uncovered: Bounds = [65, -1, -1, 67, 1, 1];
  const occludes = (bounds: Bounds) => bounds !== uncovered;
  const lowerPriority = (bounds: Bounds[]) =>
    isDistantStreetGeometryOccluded({ bounds }, view.eye, 16, occludes);

  expect(lowerPriority([hidden])).toBe(true);
  expect(lowerPriority([hidden, uncovered])).toBe(false);
  expect(lowerPriority([hidden, near])).toBe(false);
  expect(lowerPriority([])).toBe(false);
  expect(isDistantStreetGeometryOccluded({ bounds: [hidden] }, view.eye, 16, () => false)).toBe(
    false,
  );
  expect(allowsStreetGeometry({ bounds: [hidden] }, { view, visible: streetFrustum(view) })).toBe(
    true,
  );
});

test("geometry admission returns to the stock gate when ranked depth is unavailable", () => {
  const visibleJob: Bounds = [60, -1, -1, 62, 1, 1];
  const visibleCaster: Bounds = [65, -1, -1, 67, 1, 1];
  const offscreenCaster: Bounds = [-20, -1, -1, -18, 1, 1];
  const stock = (bounds: Bounds) => bounds === visibleJob || bounds === visibleCaster;
  const priority = {
    occludes: (bounds: Bounds) => bounds === visibleJob,
    contribution: (bounds: Bounds) => bounds === visibleCaster || bounds === offscreenCaster,
  };
  const camera = { view, visible: streetFrustum(view) };
  const jobs = [
    { bounds: [visibleJob] },
    { bounds: [visibleCaster] },
    { bounds: [offscreenCaster] },
  ];
  const admitted = (gate: ReturnType<typeof streetGeometryDepthAdmission>) =>
    jobs.map((job) => allowsStreetGeometry(job, { ...camera, ...gate }));
  expect(admitted(streetGeometryDepthAdmission(stock))).toEqual([false, false, false]);
  const ranked = { ...camera, ...streetGeometryDepthAdmission(stock, priority) };
  expect(admitted(ranked)).toEqual([false, true, true]);
  expect(allowsStreetGeometry({ bounds: [visibleCaster], detail: visibleCaster }, ranked)).toBe(
    false,
  );
  expect(
    allowsStreetGeometry({ bounds: [visibleCaster] }, { ...ranked, admits: () => false }),
  ).toBe(false);
  expect(admitted(streetGeometryDepthAdmission(undefined))).toEqual([true, true, false]);
  expect(allowsStreetGeometry({ bounds: [offscreenCaster], detail: offscreenCaster }, ranked)).toBe(
    false,
  );
});

import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import {
  allowsStreetGeometry,
  streetFrustum,
  streetGeometryDepthAdmission,
  type StreetStreamView,
} from "../src/explore/streaming/street-priority";
import { streetWaterWave } from "../src/explore/water/street-water-constants";
import {
  streetWaterReflectionCandidate,
  streetWaterReflectionDrawable,
  streetWaterReflectionReceiverBounds,
  streetWaterReflectionSpan,
  streetWaterReflectionStreamCandidate,
  StreetWaterReflectionView,
} from "../src/explore/water/street-water-reflection-view";
import { streetWaterReflection } from "../src/explore/water/street-water-constants";
import { streetWebgpuOcclusion } from "../src/explore/webgpu/street-webgpu-constants";
import {
  streetConfirmedSolidDepth,
  streetOpaqueOccluder,
} from "../src/explore/webgpu/street-webgpu-occlusion";
import { StreetWorld } from "../src/explore/world/street-world";
import type { Chunk } from "../src/explore/world/street-world-types";
import {
  waterReflectionCandidates,
  waterReflectionInputs,
} from "../src/explore/water/street-water-reflection-inputs.hot";

test("reflection projection changes refresh immediately during movement", () => {
  const view = new StreetWaterReflectionView();
  const lighting = {};
  const camera: StreetStreamView = {
    eye: [0, 0, 3],
    yaw: 0,
    pitch: 0,
    fov: 60,
    aspect: 1.6,
    farPlane: 500,
  };
  view.store(camera, "same", lighting, 100);
  expect(view.needsRefresh(camera, "same", lighting, 101, true)).toBe(false);
  for (const projection of [{ aspect: 1.61 }, { fov: 59 }, { farPlane: 600 }, { roll: 0.1 }])
    expect(view.needsRefresh({ ...camera, ...projection }, "same", lighting, 101, true)).toBe(true);
  view.reset();
  expect(view.needsRefresh(camera, "same", lighting, 101, true)).toBe(true);
});

test("a building outside the camera frustum can intersect the reflected frustum", () => {
  const camera: StreetStreamView = {
    eye: [0, 0, 4],
    yaw: 0,
    pitch: -0.5,
    fov: 30,
    aspect: 1,
    farPlane: 500,
  };
  const bounds: Bounds = [10, -1, 2, 12, 1, 4];
  const reflectionCandidate = streetWaterReflectionCandidate(camera, 0);

  expect(streetFrustum(camera)(bounds)).toBe(false);
  expect(reflectionCandidate({ mesh: { kind: "structure" }, bounds })).toBe(true);
  expect(reflectionCandidate({ mesh: { kind: "foliage" }, bounds })).toBe(false);
  expect(
    reflectionCandidate({ mesh: { kind: "structure" }, bounds: [-12, -1, 2, -10, 1, 4] }),
  ).toBe(false);

  const priority = {
    contribution: streetWaterReflectionStreamCandidate(camera, 0),
    occludes: () => false,
  };
  const gate = {
    view: camera,
    visible: streetFrustum(camera),
    ...streetGeometryDepthAdmission(undefined, priority),
  };
  expect(allowsStreetGeometry({ bounds: [bounds] }, gate)).toBe(true);
  expect(
    allowsStreetGeometry(
      { bounds: [bounds] },
      {
        ...gate,
        ...streetGeometryDepthAdmission(undefined),
      },
    ),
  ).toBe(false);
  const instances = { bounds: [bounds], reflectionIneligible: true as const };
  expect(allowsStreetGeometry(instances, gate)).toBe(false);
  expect(allowsStreetGeometry(instances, { ...gate, dependent: () => true })).toBe(true);
});

test("a reflection receiver proof includes the maximum vertex swell", () => {
  const flat: Bounds = [10, -1, 0, 12, 1, 0];
  const swell = 2 * (streetWaterWave.primaryHeight + streetWaterWave.secondaryHeight);
  expect(streetWaterReflectionReceiverBounds(flat, 0)).toEqual(flat);
  expect(streetWaterReflectionReceiverBounds(flat, 2)).toEqual([10, -1, -swell, 12, 1, swell]);
  expect(streetWaterReflectionReceiverBounds(flat, -2)).toEqual([10, -1, -swell, 12, 1, swell]);
});

test("shadow-only residency does not put a mesh into the selected reflection packets", () => {
  const camera: StreetStreamView = {
    eye: [0, 0, 4],
    yaw: 0,
    pitch: -0.5,
    fov: 30,
    aspect: 1,
    farPlane: 500,
  };
  const bounds: Bounds = [10, -1, 2, 12, 1, 4];
  const chunk = {
    bounds,
    drawDistance: 10,
    mesh: { kind: "structure", appearance: { spans: [{ first: 0, count: 6, texture: null }] } },
  };
  const gpu = { frame: 7, viewFrame: 6, instances: 0 };
  const state = { frame: 7, cache: new Map([[chunk, gpu]]) };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as {
    waterReflectionPackets(
      view: StreetStreamView,
      plane: number,
      chunks: (typeof chunk)[],
    ): Iterable<{
      mesh: typeof chunk.mesh;
      first: number;
      count: number;
    }>;
  };
  expect([...world.waterReflectionPackets(camera, 0, [chunk])]).toEqual([]);
  gpu.viewFrame = state.frame;
  expect([...world.waterReflectionPackets(camera, 0, [chunk])]).toMatchObject([
    { mesh: chunk.mesh, first: 0, count: 6 },
  ]);
});

test("only a feasible rigid span can require reflection geometry preparation", () => {
  const span = { first: 0, count: 6, texture: null };
  const excluded = [
    { ...span, overlay: true },
    { ...span, water: true },
    { ...span, count: streetWaterReflection.maximumIndices + 3 },
  ];
  const draw = { appearance: { uv: new Float32Array(), spans: [...excluded, span] } };
  expect(streetWaterReflectionDrawable(draw)).toBe(true);
  expect(
    streetWaterReflectionDrawable({ appearance: { ...draw.appearance, spans: excluded } }),
  ).toBe(false);
  expect(
    streetWaterReflectionDrawable({ ...draw, instances: { poses: new Float32Array(16) } }),
  ).toBe(false);
  expect(streetWaterReflectionSpan(span, 3)).toBe(false);
  expect(streetWaterReflectionSpan({ ...span, cutout: true }, 6)).toBe(true);
});

test("water that can swell across an uncovered depth tile keeps its reflection", () => {
  const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, fov: 90, aspect: 1 };
  const solid = new Float32Array(16).fill(0.8, 0, 8).fill(1, 8);
  const size = 4 * streetWebgpuOcclusion.tilePixels;
  const occluded = streetOpaqueOccluder(
    camera,
    { width: size, height: size, columns: 4, values: solid, solid },
    true,
  );
  const flat: Bounds = [10, -1, 0.4, 11, 1, 0.4];

  expect(occluded(flat)).toBe(true);
  expect(occluded(streetWaterReflectionReceiverBounds(flat, 4))).toBe(false);
});

test("a hole in camera depth keeps the water receiver even when the shell covers it", () => {
  const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, fov: 90, aspect: 1 };
  const solid = new Float32Array(16).fill(0.8);
  const values = solid.slice();
  values[5] = 1;
  const size = 4 * streetWebgpuOcclusion.tilePixels;
  const sample = { width: size, height: size, columns: 4, values, solid };
  const water = streetWaterReflectionReceiverBounds([10, -1, 0, 12, 1, 0], 1);

  expect(streetOpaqueOccluder(camera, sample, true)(water)).toBe(true);
  const confirmed = streetConfirmedSolidDepth(sample);
  expect(streetOpaqueOccluder(camera, { ...sample, solid: confirmed }, true)(water)).toBe(false);
});

test("mirrored input plans retain stable distance order without caching live cutout availability", () => {
  const camera: StreetStreamView = { eye: [0, 0, 4], yaw: 0, pitch: -0.5, fov: 30, aspect: 1 };
  const bounds: Bounds = [10, -1, 2, 12, 1, 4];
  const spanBounds: Bounds = [10, -1, 2, 10.5, 0, 3];
  const mesh = {
    kind: "structure",
    appearance: {
      spans: [
        { first: 0, count: 3, texture: "alpha", cutout: true },
        { first: 3, count: 3, texture: null, overlay: true },
        { first: 6, count: 3, texture: null },
      ],
    },
  };
  const chunk = { mesh, bounds, spanBounds: [spanBounds], drawDistance: 10 } as unknown as Chunk;
  const farther = { ...chunk, drawDistance: 20 };
  const visible = [farther, chunk];
  const first = waterReflectionCandidates(camera, 0, visible);
  expect(first).toEqual([chunk, farther]);
  expect(waterReflectionCandidates({ ...camera }, 0, visible)).toBe(first);
  expect(waterReflectionCandidates(camera, 5, visible)).toEqual([]);
  expect(waterReflectionCandidates({ ...camera, yaw: Math.PI }, 0, visible)).toEqual([]);
  const inputs = waterReflectionInputs(chunk);
  expect(waterReflectionInputs(chunk)).toBe(inputs);
  expect(inputs.map((row) => row.bounds)).toEqual([spanBounds, bounds]);
  const textures = new Map();
  const gpu = { viewFrame: 12, instances: 0 };
  const world = Object.setPrototypeOf(
    { frame: 12, cache: new Map([[chunk, gpu]]), textures },
    StreetWorld.prototype,
  ) as StreetWorld;
  const packets = () => [...world.waterReflectionPackets(camera, 0, visible)].map((p) => p.first);
  expect(packets()).toEqual([6]);
  textures.set("alpha", { webgl: null });
  expect(packets()).toEqual([0, 6]);
  gpu.viewFrame--;
  expect(packets()).toEqual([]);
});

test("reflection stops at the index cap but keeps smaller spans and live cutouts eligible", () => {
  const camera: StreetStreamView = { eye: [0, 0, 4], yaw: 0, pitch: -0.5, fov: 30, aspect: 1 };
  const bounds: Bounds = [10, -1, 2, 12, 1, 4];
  const limit = streetWaterReflection.maximumIndices;
  const chunk = (id: string, distance: number, count: number, cutout = false) =>
    ({
      mesh: {
        id,
        kind: "structure",
        appearance: { spans: [{ first: 0, count, texture: cutout ? "alpha" : null, cutout }] },
      },
      bounds,
      drawDistance: distance,
    }) as unknown as Chunk;
  const base = chunk("base", 1, limit - 6);
  const large = chunk("large", 2, 9);
  const gate = chunk("gate", 3, 6, true);
  const a = chunk("a", 4, 3);
  const b = chunk("b", 5, 3);
  const tail = chunk("tail", 6, 3);
  const visible = [tail, b, gate, base, a, large];
  const textures = new Map();
  const visits: string[] = [];
  const world = Object.setPrototypeOf(
    {
      frame: 1,
      textures,
      cache: {
        get(c: Chunk) {
          visits.push(c.mesh.id);
          return { viewFrame: 1, instances: 0 };
        },
      },
    },
    StreetWorld.prototype,
  ) as StreetWorld;
  const packets = () => {
    visits.length = 0;
    return [...world.waterReflectionPackets(camera, 0, visible)].map((p) => p.mesh.id);
  };
  expect(packets()).toEqual(["base", "a", "b"]);
  expect(visits).toEqual(["base", "large", "gate", "a", "b"]);
  textures.set("alpha", { webgl: null });
  expect(packets()).toEqual(["base", "gate"]);
  expect(visits).toEqual(["base", "large", "gate"]);
});

test("empty and negative reflection ranges never claim a draw or extend the index budget", () => {
  const spans = [0, -3].map((count) => ({ first: 0, count, texture: "unused" }));
  const appearance = { uv: new Float32Array(), spans };
  expect(streetWaterReflectionDrawable({ appearance })).toBe(false);
  const chunk = { mesh: { appearance } } as unknown as Chunk;
  expect(waterReflectionInputs(chunk)).toEqual([]);
});

test("mirrored candidates reject unrelated kinds before reading bounds and keep both height cutoffs", () => {
  const camera: StreetStreamView = { eye: [0, 0, 4], yaw: 0, pitch: -0.5, fov: 30, aspect: 1 };
  const visible = streetWaterReflectionCandidate(camera, 0);
  let reads = 0;
  const bounds = (top: number): Bounds => [10, -1, -5, 12, 1, top];
  expect(
    visible({
      mesh: { kind: "foliage" },
      get bounds() {
        reads++;
        return bounds(4);
      },
    }),
  ).toBe(false);
  expect(reads).toBe(0);
  const { casterPlaneClearanceMeters: minimum, elevatedRoadMeters: road } = streetWaterReflection;
  expect(visible({ mesh: { kind: "structure" }, bounds: bounds(minimum) })).toBe(false);
  expect(visible({ mesh: { kind: "skyline" }, bounds: bounds(minimum + 1) })).toBe(true);
  expect(visible({ mesh: { kind: "road" }, bounds: bounds(road) })).toBe(false);
  expect(visible({ mesh: { kind: "road" }, bounds: bounds(road + 1) })).toBe(true);
});

test("located chunks reuse the installed mesh kind for reflection eligibility", () => {
  const camera: StreetStreamView = { eye: [0, 0, 4], yaw: 0, pitch: -0.5, fov: 30, aspect: 1 };
  const bounds: Bounds = [10, -1, 2, 12, 1, 4];
  const world = Object.setPrototypeOf({ origin: [0, 0, 0] }, StreetWorld.prototype) as StreetWorld;
  const mesh = {
    id: "caster",
    kind: "structure",
    origin: [0, 0, 0],
    bounds,
    vertices: new Float32Array(12),
    indices: new Uint16Array([0, 1, 2]),
  } as Chunk["mesh"];
  const chunk = world.locate(mesh);
  expect(chunk.visibilityKind).toBe(mesh.kind);
  const visible = streetWaterReflectionCandidate(camera, 0);
  expect(visible(chunk)).toBe(visible({ mesh, bounds }));
});

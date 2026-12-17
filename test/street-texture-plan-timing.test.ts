import { expect, test } from "bun:test";
import type { StreetStreamView } from "../src/explore/streaming/street-priority";
import { streetTexturePlanning as limits } from "../src/explore/streaming/street-streaming-constants";
import { streetTexturePlanTiming } from "../src/explore/world/street-texture-plan-timing.hot";
import type { Chunk, StreetDrawSpan } from "../src/explore/world/street-world-types";

const view: StreetStreamView = {
  eye: [0, 0, 0],
  yaw: 0,
  pitch: 0,
  aspect: 16 / 9,
  pixelHeight: 1080,
  fov: 60,
};
const parent = {} as Chunk;
const ready = new Set([parent]);
const small = { ...view, yaw: 0.01 };
const state = (fov = 60): Parameters<typeof streetTexturePlanTiming>[0] => ({
  usesNativeRenderer: true,
  loading: false,
  textureSelectionDirty: false,
  textureView: {
    ...view,
    x: 0,
    y: 0,
    z: 0,
    fov,
    pixelHeight: view.pixelHeight,
    time: 0,
    readyParents: ready,
  },
});

test("small movements keep their place until the moving or settled deadline", () => {
  const world = state();
  const tick = (camera: StreetStreamView, time: number, moving = true) =>
    streetTexturePlanTiming(world, camera, moving, time, ready, undefined, undefined);
  expect(tick(view, 10000).due).toBe(false);
  expect(tick({ ...view, roll: 0 }, 0).due).toBe(false);
  expect(tick({ ...view, roll: Math.PI / 2 }, 0).due).toBe(true);
  expect(tick(small, limits.warmWebgpuMilliseconds - 1)).toEqual({
    interval: limits.warmWebgpuMilliseconds,
    due: false,
  });
  expect(tick(small, limits.warmWebgpuMilliseconds)).toEqual({
    interval: limits.smallMotionMilliseconds,
    due: false,
  });
  expect(world.textureSelectionDirty).toBe("camera");
  expect(tick(view, limits.smallMotionMilliseconds - 1).due).toBe(false);
  expect(tick(view, limits.smallMotionMilliseconds).due).toBe(true);
  expect(tick(small, limits.warmWebgpuMilliseconds, false).due).toBe(true);
  world.textureView!.deferredEdgeSamples = true;
  expect(tick(view, 1, false).due).toBe(true);
});

test("a deferred survey waits during loading and refreshes once the view settles", () => {
  const world = state();
  world.loading = true;
  world.textureView!.deferredEdgeSamples = true;
  const tick = () =>
    streetTexturePlanTiming(world, view, false, 1, ready, undefined, undefined, world.loading);
  expect(tick().due).toBe(false);
  world.loading = false;
  expect(tick().due).toBe(true);
  delete world.textureView!.deferredEdgeSamples;
  expect(tick().due).toBe(false);
});

test("resource arrivals, parent changes, occlusion and zoom bypass camera throttling", () => {
  const now = limits.warmWebgpuMilliseconds;
  const world = state();
  const tick = (camera = small, parents = ready, occlusion?: Set<Chunk>) =>
    streetTexturePlanTiming(world, camera, true, now, parents, occlusion, undefined);
  expect(tick(small, new Set(ready)).due).toBe(false);
  world.textureSelectionDirty = true;
  expect(tick().due).toBe(true);
  world.textureSelectionDirty = false;
  expect(tick(small, new Set([{} as Chunk])).due).toBe(true);
  world.textureSelectionDirty = false;
  expect(tick(small, ready, new Set(ready)).due).toBe(true);
  world.textureSelectionDirty = false;
  expect(tick({ ...small, fov: 61 }).due).toBe(true);
  world.textureSelectionDirty = false;
  world.textureView!.centerCutout = {} as StreetDrawSpan;
  expect(tick().due).toBe(true);
});

test("immediate camera changes, viewport changes and center cutouts refresh at once", () => {
  const world = state();
  const tick = (camera: StreetStreamView, hit?: StreetDrawSpan) =>
    streetTexturePlanTiming(world, camera, true, 1, ready, undefined, hit);
  expect(tick({ ...view, yaw: limits.immediateTurnRadians + 0.1 }).due).toBe(true);
  expect(tick({ ...view, eye: [0, 0, limits.immediateMoveMeters + 1] }).due).toBe(true);
  expect(tick({ ...view, fov: 70 }).due).toBe(true);
  expect(tick({ ...view, aspect: 1 }).due).toBe(true);
  expect(tick({ ...view, pixelHeight: 720 }).due).toBe(true);
  expect(tick(view, {} as StreetDrawSpan).due).toBe(true);
  world.textureView = undefined;
  expect(tick(view).due).toBe(true);
});

test("faster movement, tight zoom, initial streaming and legacy views keep their old cadence", () => {
  const tick = (world = state(), camera: StreetStreamView = small) =>
    streetTexturePlanTiming(
      world,
      camera,
      true,
      limits.warmWebgpuMilliseconds,
      ready,
      undefined,
      undefined,
    );
  expect(tick(state(), { ...small, eye: [limits.smallMoveMeters + 0.5, 0, 0] }).due).toBe(true);
  expect(tick(state(), { ...small, pitch: limits.smallTurnRadians }).due).toBe(true);
  expect(tick(state(10), { ...small, fov: 10, yaw: 0.03 }).due).toBe(true);
  expect(tick({ ...state(), loading: true }).interval).toBe(limits.regularMilliseconds);
  expect(tick({ ...state(), usesNativeRenderer: false }).interval).toBe(limits.regularMilliseconds);
});

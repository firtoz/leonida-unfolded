import { expect, test } from "bun:test";
import type { StreetLighting } from "../src/explore/lighting/street-lighting";
import { streetFrustum, type StreetStreamView } from "../src/explore/streaming/street-priority";
import {
  streetCameraAxes,
  streetReversedDepthProjection,
} from "../src/explore/view/street-camera-projection.hot";
import { streetProjection } from "../src/explore/view/street-destination";
import {
  streetWebgpuFrameFloats,
  streetWebgpuFramePacing,
} from "../src/explore/webgpu/street-webgpu-constants";
import { ExploreMemory, exploreMemory } from "../src/explore/webgpu/street-webgpu-memory";
import type { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import {
  redrawStreetScene,
  releaseStreetScene,
  StreetRetainedScene,
  streetTurnSelectionYaw,
} from "../src/explore/webgpu/street-webgpu-retained-scene.hot";
import {
  streetSelectionView,
  takePreparedVisibility,
} from "../src/explore/world/street-world-preparation.hot";
import { StreetInteriorProjection } from "../src/explore/world/street-interior-projection.hot";
import type { VisibilityPlan } from "../src/explore/world/street-world-types";

const camera: StreetStreamView = { eye: [5, 2, 6], pitch: 0, yaw: 0, fov: 60, aspect: 1.5 };
const moved: StreetStreamView = { ...camera, eye: [6, 2, 6], yaw: 0.05 };

test("turn prediction keeps the four displayed corners inside the selection on every lens", () => {
  for (const aspect of [0.5, 1.5, 2.58, 4])
    for (const fov of [12, 60, 110])
      for (const pitch of [-1.3, 0, 0.6])
        for (const turn of [-0.02, 0.02]) {
          const actual = { ...camera, yaw: -0.3, aspect, fov, pitch };
          const selectionYaw = streetTurnSelectionYaw(actual, turn, 0.01)!;
          expect(Math.sign(selectionYaw - actual.yaw)).toBe(Math.sign(turn));
          const selection = streetSelectionView({ ...actual, selectionYaw });
          const inView = streetFrustum(selection, streetWebgpuFramePacing.frustumMargin);
          const { forward, right, up } = streetCameraAxes(actual);
          for (const x of [-aspect, aspect])
            for (const y of [-1, 1]) {
              const vertex = (i: number) =>
                actual.eye[i] + forward[i] + (right[i] * x + up[i] * y) / streetProjection(fov);
              const a = vertex(0),
                b = vertex(1),
                c = vertex(2);
              expect(inView([a, b, c, a, b, c])).toBeTrue();
            }
        }
});

test("replay and advance selection reject turns that expose a corner outside the padded view", () => {
  for (const [aspect, fov, pitch, yaw] of [
    [0.5, 20, 0, 0.04],
    [4, 95, -0.6, 0.08],
    [2.58, 85, -0.5, 0.085],
  ]) {
    const prior = { ...camera, aspect, pitch, fov };
    const next = { ...prior, yaw };
    const scene = new StreetRetainedScene(prior, 900, 600, undefined, false);
    const plan = { prepared: true, camera: prior } as VisibilityPlan;
    expect(scene.covers(next, 900, 600, true)).toBeFalse();
    expect(takePreparedVisibility(plan, next)).toBeFalse();
  }
});

test("a turn reuses the selected side only, releasing it on reversal or a cut", () => {
  const selectionYaw = streetTurnSelectionYaw(camera, 0.02, 0.01)!;
  const scene = new StreetRetainedScene({ ...camera, selectionYaw }, 900, 600, undefined, false);
  expect(scene.covers({ ...camera, yaw: 0.2 }, 900, 600, true)).toBeTrue();
  expect(scene.covers({ ...camera, yaw: -0.1 }, 900, 600, true)).toBeFalse();
  const plan = { prepared: true, camera: { ...camera, selectionYaw } } as VisibilityPlan;
  expect(takePreparedVisibility(plan, { ...camera, yaw: -0.01 })).toBeFalse();
  expect(streetTurnSelectionYaw(camera, 0.8, 0.01)).toBeUndefined();
  expect(streetTurnSelectionYaw(camera, 0.01, 0)).toBeUndefined();
  expect(streetTurnSelectionYaw({ ...camera, roll: 0.1 }, 0.01, 0.01)).toBeUndefined();
  expect(streetSelectionView(camera)).toBe(camera);
});

test("retained draws expire on a camera cut, settling, zoom or resize", () => {
  const scene = new StreetRetainedScene(camera, 900, 600, undefined, false);
  expect(scene.covers(moved, 900, 600, true)).toBeTrue();
  expect(scene.covers(moved, 900, 600, false)).toBeFalse();
  expect(scene.covers(moved, 450, 300, true)).toBeFalse();
  expect(scene.covers({ ...moved, farPlane: 400 }, 900, 600, true)).toBeFalse();
  for (const change of [
    { yaw: 0.6 },
    { pitch: 0.6 },
    { eye: [100, 0, 0] as const },
    { roll: 0.1 },
    { fov: 40 },
  ])
    expect(scene.covers({ ...moved, ...change }, 900, 600, true)).toBeFalse();
});

test("only continuous high flight extends travel, bounded by altitude, speed and camera cuts", () => {
  const flying = { ...camera, flightSpeed: 2000 };
  const scene = new StreetRetainedScene(flying, 900, 600, undefined, false, undefined, 444);
  const after = { ...flying, eye: [55, 2, 6] as const };
  expect(scene.covers(after, 900, 600, true)).toBeTrue();
  expect(scene.covers({ ...after, flightSpeed: 24 }, 900, 600, true)).toBeFalse();
  expect(scene.covers({ ...after, flightSpeed: undefined }, 900, 600, true)).toBeFalse();
  expect(scene.covers({ ...after, eye: [125, 2, 6] }, 900, 600, true)).toBeFalse();
  const low = new StreetRetainedScene(flying, 900, 600, undefined, false);
  expect(low.covers(after, 900, 600, true)).toBeFalse();
  const interior = new StreetRetainedScene(
    flying,
    900,
    600,
    undefined,
    false,
    new StreetInteriorProjection(),
    444,
  );
  expect(interior.covers(after, 900, 600, true)).toBeFalse();
});

test("prepared visibility can cover one small camera step and never an interior portal or jump", () => {
  const plan = () => ({ prepared: true, camera }) as VisibilityPlan;
  const first = plan();
  expect(takePreparedVisibility(first, moved)).toBeTrue();
  expect(takePreparedVisibility(first, moved)).toBeFalse();
  expect(
    takePreparedVisibility({ ...plan(), interiorClipEdges: [new Float32Array()] }, moved),
  ).toBeFalse();
  expect(takePreparedVisibility(plan(), { ...moved, eye: [8, 2, 6] })).toBeFalse();
  expect(takePreparedVisibility(plan(), { ...moved, yaw: 0.5 })).toBeFalse();
  expect(takePreparedVisibility(plan(), { ...moved, pixelHeight: 400 })).toBeFalse();
  expect(takePreparedVisibility(plan(), { ...moved, farPlane: 400 })).toBeFalse();
});

function retainedFrame(lighting?: StreetLighting, stationary = false) {
  const events: string[] = [];
  const fence = Promise.withResolvers<void>();
  const device = {
    createBuffer() {},
    createTexture() {},
    createCommandEncoder: () => ({
      beginRenderPass: () => ({
        setStencilReference() {},
        executeBundles() {
          events.push("draw");
        },
        end() {
          events.push("end");
        },
      }),
      finish: () => ({}),
    }),
    queue: {
      submit() {
        events.push("submit");
      },
      onSubmittedWorkDone: () => fence.promise,
    },
  } as unknown as GPUDevice;
  ExploreMemory.install(device);
  const memory = exploreMemory(device)!;
  const scene = new StreetRetainedScene(camera, 900, 600, lighting, stationary);
  scene.color.append(4, [{} as GPURenderBundle]);
  const frameUniform = new Float32Array(streetWebgpuFrameFloats);
  const preview = {
    device,
    context: { getCurrentTexture: () => ({ createView: () => ({}) }) },
    depth: {},
    depthView: {},
    cameraGroup: {},
    frame: 12,
    framesInFlight: 1,
    ready: true,
    pacedWorker: true,
    retainedScene: scene,
    pressure: {},
    quality: {},
    frameUniform,
    worldOrigin: [0, 0, 0],
    sky: { prepare() {}, copyIrradiance: () => 0 },
    cameraUpdates: {
      write() {
        events.push("write");
      },
    },
    wakeFrame: () => events.push("wake"),
    workerFrameListener: () => events.push("frame"),
  } as unknown as StreetWebgpuPreview;
  const paint = () =>
    redrawStreetScene(preview, stationary ? camera : moved, 900, 600, lighting, !stationary, false);
  scene.submittedAt = performance.now();
  return { events, fence, frameUniform, memory, paint, preview, scene };
}

test("a retained submission rasterizes at the new pose and drains the same bounded queue", async () => {
  const { events, fence, frameUniform, memory, paint, preview } = retainedFrame();
  expect(paint()).toBeFalse();
  memory.retainScene();
  expect(paint()).toBeTrue();
  expect(events).toEqual(["write", "draw", "end", "submit", "frame"]);
  expect(frameUniform.slice(0, 16)).toEqual(new Float32Array(streetReversedDepthProjection(moved)));
  expect(Array.from(frameUniform.slice(16, 19))).toEqual(moved.eye);
  expect(preview.frame).toBe(12);
  expect(preview.framesInFlight).toBe(2);
  releaseStreetScene(preview);
  expect(paint()).toBeFalse();
  expect(memory.sceneRetained).toBeFalse();
  fence.resolve();
  await fence.promise;
  expect(preview.framesInFlight).toBe(1);
  expect(events.at(-1)).toBe("wake");
});

test("a new camera resolves terrain contacts with no cached AO mask, only in daylight", () => {
  for (const [day, current] of [
    [true, true],
    [false, true],
    [true, false],
  ]) {
    const lighting = { sunDirection: [0, 0, day ? 1 : -1] } as StreetLighting;
    const { events, fence, memory, paint, preview } = retainedFrame(lighting);
    memory.retainScene();
    Object.assign(preview, {
      contactShadows: {
        ground: { view: {}, receiverFrame: preview.frame - Number(!current) },
        paint: (_encoder: unknown, _color: unknown, mask: unknown, ground: boolean) => {
          expect(mask).toBeUndefined();
          expect(ground).toBeTrue();
          return { end: () => events.push("terrain") };
        },
      },
    });
    expect(paint()).toBeTrue();
    expect(events).toEqual([
      "write",
      "draw",
      "end",
      ...(day && current ? ["terrain"] : []),
      "submit",
      "frame",
    ]);
    releaseStreetScene(preview);
    fence.resolve();
  }
});

test("contact shadows follow the new pose after directional ambient samples are ready", () => {
  const lighting = {} as StreetLighting;
  const { events, fence, memory, paint, preview, scene } = retainedFrame(lighting);
  memory.retainScene();
  scene.contactRevision = 0;
  Object.assign(preview, {
    needsDirectionalAmbientFrame: true,
    quality: { ambientOcclusion: "low-height" },
    contactShadows: {
      prepare(...args: unknown[]) {
        expect(args).toEqual([preview.depth, moved, lighting, 0, true, false, "low-height"]);
        events.push("contact");
        return {};
      },
      paint: () => ({ end: () => events.push("composite") }),
    },
  });
  expect(paint()).toBeFalse();
  expect(events).toBeEmpty();
  Object.assign(preview, { needsDirectionalAmbientFrame: false });
  expect(paint()).toBeTrue();
  expect(events).toEqual(["write", "draw", "end", "contact", "composite", "submit", "frame"]);
  releaseStreetScene(preview);
  fence.resolve();
});

test("a stationary redraw enables a gathered ambient field without selecting the scene again", () => {
  const { events, fence, memory, paint, preview } = retainedFrame({} as StreetLighting, true);
  memory.retainScene();
  const ambient = {
    needsFrame: true,
    applied: false,
    prepare(...args: unknown[]) {
      expect(args).toEqual([preview.depth, camera, true]);
      events.push("ambient");
    },
  };
  Object.assign(preview, {
    needsDirectionalAmbientFrame: true,
    quality: { directionalAmbientOcclusion: true },
    directionalAmbient: ambient,
  });
  preview.foliageRayWarmup = true;
  expect(paint()).toBeFalse();
  expect(events).toBeEmpty();
  preview.foliageRayWarmup = false;
  expect(paint()).toBeFalse();
  expect(events).toEqual(["ambient"]);
  ambient.applied = true;
  expect(paint()).toBeTrue();
  expect(events).toEqual(["ambient", "ambient", "write", "draw", "end", "submit", "frame"]);
  expect(preview.frame).toBe(12);
  releaseStreetScene(preview);
  fence.resolve();
});

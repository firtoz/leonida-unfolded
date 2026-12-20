import { expect, test } from "bun:test";
import { motionSettleTime } from "../src/explore/view/street-view-frame-config";
import { streetViewFrameHot } from "../src/explore/view/street-view-frame.hot";
import { StreetWorkerFrameClock } from "../src/explore/view/street-worker-frame-clock.hot";
import { streetWebgpuFramePacing } from "../src/explore/webgpu/street-webgpu-constants";
import { paceStreetTextureSelection } from "../src/explore/world/street-texture-plan-timing.hot";
import type { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";

function blockedView(worker = true) {
  let release!: () => void;
  const calls: string[] = [];
  const view = {
    events: new AbortController(),
    frame: 0,
    sceneDirty: true,
    workerHost: worker ? {} : undefined,
    paused: false,
    backgrounded: false,
    keys: new Set<string>(),
    time: 0,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    moving: false,
    lastMotion: -Infinity,
    nextWaterFrame: Infinity,
    uploadDeferredTextures() {},
    moveVertical() {
      return false;
    },
    world: {
      updateRollers() {
        return false;
      },
      deferNativeFrame(wake: () => void) {
        release = wake;
        return true;
      },
    },
    draw() {
      calls.push("draw");
    },
    cancelRenderFrame() {
      this.frame = 0;
      calls.push("cancel");
    },
    render(now: number) {
      expect(Number.isFinite(now)).toBeTrue();
      expect(this.frame).toBe(0);
      expect(this.sceneDirty).toBeTrue();
      calls.push("render");
    },
  };
  streetViewFrameHot.render.call(view, 1);
  expect(calls).toEqual([]);
  // Another input can schedule a callback while this display tick is waiting.
  view.frame = 42;
  return { view, release, calls };
}

test("a due worker frame resumes on GPU completion and absorbs the pending callback", () => {
  const { release, calls } = blockedView();
  release();
  expect(calls).toEqual(["cancel", "render"]);
});

test("an outstanding completion does not restart an inactive worker", () => {
  for (const reason of ["paused", "backgrounded", "disposed"] as const) {
    const { view, release, calls } = blockedView();
    if (reason === "disposed") view.events.abort();
    else view[reason] = true;
    release();
    expect(calls).toEqual([]);
  }
});

test("main-thread completion continues to request a display-aligned redraw", () => {
  const { release, calls } = blockedView(false);
  release();
  expect(calls).toEqual(["draw"]);
});

test("an idle GPU wake preserves only real invalidations received before or during the wait", () => {
  for (const change of ["none", "before", "during"]) {
    const { view } = blockedView();
    let resume!: () => void;
    let rendered = false;
    const worker = Object.assign(view, {
      sceneDirty: change === "before",
      nextAnimationFrame: 10,
      reducedMotion: { matches: false },
      workerResolution: { wait() {} },
      world: {
        ...view.world,
        webgpuPreview: { interactiveWorker: true, selectionBudget: { streaming: () => false } },
        deferNativeFrame(wake: () => void) {
          resume = wake;
          return true;
        },
      },
      render() {
        rendered = true;
      },
    });
    streetViewFrameHot.render.call(worker, 10);
    if (change === "during") worker.sceneDirty = true;
    resume();
    expect(rendered).toBeTrue();
    expect(worker.nextAnimationFrame).toBe(0);
    expect(worker.sceneDirty).toBe(change !== "none");
  }
});

test("a timer without a render leaves the display callback eligible", () => {
  for (const reason of ["idle", "full", "empty"] as const) {
    const { view } = blockedView();
    const worker = Object.assign(view, {
      sceneDirty: reason !== "idle",
      nextAnimationFrame: 40,
      reducedMotion: { matches: false },
      canvasSize: [0, 0],
      workerFrameClock: new StreetWorkerFrameClock(),
      workerResolution: { scale: 1, wait() {} },
      cancelWaterTimer() {},
      publishFrameHud() {},
      world: {
        ...view.world,
        webgpuPreview: { interactiveWorker: true, selectionBudget: { streaming: () => false } },
        deferNativeFrame: () => reason === "full",
      },
    });
    worker.workerFrameClock.animation(0, 0);
    streetViewFrameHot.render.call(worker, 15, true);
    expect(worker.workerFrameClock.animation(16.7, 17)).toBeTrue();
    if (reason === "full") expect(worker.sceneDirty).toBeTrue();
  }
});

test("single frames cannot leave a texture survey waiting for an idle animation", () => {
  const { view } = blockedView();
  const preview = {
    interactiveWorker: true,
    selectionBudget: { streaming: () => false },
  } as unknown as StreetWebgpuPreview;
  let resume!: () => void;
  const worker = Object.assign(view, {
    reducedMotion: { matches: false },
    workerResolution: { wait() {} },
    world: {
      ...view.world,
      webgpuPreview: preview,
      deferNativeFrame(wake: () => void) {
        resume = wake;
        return true;
      },
    },
    render(now: number) {
      streetViewFrameHot.render.call(worker, now);
    },
  });
  worker.sceneDirty = true;
  worker.render(10);
  expect(paceStreetTextureSelection(worker.world)).toBeTrue();
  worker.reducedMotion.matches = true;
  resume();
  expect(paceStreetTextureSelection(worker.world)).toBeFalse();
  expect(preview.interactiveWorker).toBeTrue();
  worker.reducedMotion.matches = false;
  resume();
  expect(paceStreetTextureSelection(worker.world)).toBeTrue();
  Object.assign(worker, { inspectionCameraLock() {} });
  resume();
  expect(paceStreetTextureSelection(worker.world)).toBeFalse();
});

test("an unsubmitted camera change still counts as motion after a long GPU wait", () => {
  const { view } = blockedView();
  // The display callback can run more than once before a queue slot opens.
  const waiting = Object.assign(view, { motionTimer: 1 });
  const start = 10;
  waiting.x = 2;
  streetViewFrameHot.render.call(waiting, start);
  expect(waiting.moving).toBeTrue();
  const resume = start + motionSettleTime + 1;
  streetViewFrameHot.render.call(waiting, resume);
  expect(waiting.moving).toBeTrue();

  // Input may also return to the last displayed pose during the wait.
  waiting.x = 0;
  streetViewFrameHot.render.call(waiting, resume + motionSettleTime + 1);
  expect(waiting.moving).toBeFalse();
});

test("high refresh streaming never postpones the first idle frame", () => {
  for (const loading of [true, false]) {
    const { view } = blockedView();
    let busy = true;
    const frames: number[] = [];
    const worker = Object.assign(view, {
      nextAnimationFrame: 0,
      reducedMotion: { matches: false },
      canvasSize: [0, 0],
      workerResolution: { scale: 1 },
      cancelWaterTimer() {},
      publishFrameHud(now: number) {
        frames.push(now);
      },
      world: {
        ...view.world,
        loading,
        webgpuPreview: { interactiveWorker: true, selectionBudget: { streaming: () => busy } },
        deferNativeFrame: () => false,
      },
    });
    const interval = streetWebgpuFramePacing.idleMilliseconds;
    const tick = (i: number) => streetViewFrameHot.render.call(worker, i * (interval / 2));
    for (let i = 1; i <= 240; i++) tick(i);
    expect(frames).toHaveLength(240);
    busy = worker.world.loading = false;
    for (let i = 241; i <= 360; i++) tick(i);
    expect(frames).toHaveLength(300);
    expect(frames[240] - frames[239]).toBeCloseTo(interval, 5);
  }
});

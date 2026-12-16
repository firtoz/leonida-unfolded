import { expect, test } from "bun:test";
import { motionSettleTime } from "../src/explore/view/street-view-frame-config";
import { streetViewFrameHot } from "../src/explore/view/street-view-frame.hot";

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

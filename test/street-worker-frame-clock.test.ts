import { expect, test } from "bun:test";
import { StreetWorkerFrameClock } from "../src/explore/view/street-worker-frame-clock.hot";
import { streetWebgpuFramePacing as pacing } from "../src/explore/webgpu/street-webgpu-constants";

const fallback = Math.ceil(pacing.idleMilliseconds);

function atRefresh(hz: number) {
  const clock = new StreetWorkerFrameClock();
  const step = 1000 / hz;
  clock.animation(0, 0);
  clock.animation(step, step + 2);
  clock.animation(2 * step, 2 * step + 1);
  return { clock, step, tick: 2 * step };
}

test("the worker targets a refresh using animation timestamps, independent of callback lag", () => {
  for (const hz of [48, 59.951, 60, 75, 90, 120, 144, 165, 240]) {
    const { clock, step, tick } = atRefresh(hz);
    const delay = clock.delay(tick + 0.05);
    expect(delay).toBe(Math.ceil(step - pacing.canvasLeadMilliseconds - 0.05));
    expect(delay).toBeGreaterThanOrEqual(step * pacing.sameRefreshFraction);
  }
});

test("a single skipped callback cannot turn a 120 Hz display into a 60 Hz display", () => {
  const { clock, step, tick } = atRefresh(120);
  const ordinary = clock.delay(tick);
  clock.animation(tick + 2 * step, tick + 2 * step);
  expect(clock.delay(tick + 2 * step)).toBe(ordinary);
  clock.animation(tick + 4 * step, tick + 4 * step);
  expect(clock.delay(tick + 4 * step)).toBe(Math.ceil(2 * step - pacing.canvasLeadMilliseconds));
  clock.animation(tick + 5 * step, tick + 5 * step);
  clock.animation(tick + 6 * step, tick + 6 * step);
  expect(clock.delay(tick + 6 * step)).toBe(ordinary);
});

test("only a rendered timer frame coalesces the imminent animation callback", () => {
  const { clock, step, tick } = atRefresh(60);
  const first = tick + step;
  expect(clock.animation(first, first)).toBeTrue();
  clock.timerFrame(first + clock.delay(first));
  expect(clock.animation(first + step, first + step + 0.2)).toBeFalse();
  // A long selection can finish after the next display tick. Do not skip again.
  expect(clock.animation(first + 2 * step, first + 2 * step + 12)).toBeTrue();
});

test("late callbacks, repeated timestamps and missing ticks cannot create a timer retry loop", () => {
  for (const hz of [40, 50, 60, 90, 120, 144, 240, 360]) {
    const { clock, step, tick } = atRefresh(hz);
    for (let age = 0; age < step; age += 0.1) {
      const delay = clock.delay(tick + age);
      expect(delay).toBeGreaterThanOrEqual(step * pacing.sameRefreshFraction);
      expect(delay).toBeLessThanOrEqual(Math.ceil(step));
    }
    clock.animation(tick, tick);
    for (const age of [step + 0.1, 34, 68, 150, 1200])
      expect(clock.delay(tick + age)).toBe(fallback);
  }
});

test("resuming a worker starts with an independent display clock", () => {
  const { clock, tick } = atRefresh(144);
  clock.timerFrame(tick);
  clock.reset();
  expect(clock.delay(tick + 0.4)).toBe(fallback);
  expect(clock.animation(tick + 0.5, tick + 1)).toBeTrue();
  expect(clock.delay(tick + 0.5)).toBe(
    Math.ceil(pacing.idleMilliseconds - pacing.canvasLeadMilliseconds),
  );
});

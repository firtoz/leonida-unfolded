import { expect, test } from "bun:test";
import { StreetWebgpuResolution } from "../src/explore/webgpu/street-webgpu-resolution.hot";
import {
  streetWebgpuFramePacing,
  streetWebgpuMaxFramesInFlight,
  streetWebgpuResolution,
} from "../src/explore/webgpu/street-webgpu-constants";

function clock() {
  const budget = new StreetWebgpuResolution();
  let now = 0;
  budget.frame(now);
  return (frames: number, interval: number, wait = 0, inFlight = 0) => {
    for (let i = 0; i < frames; i++) {
      now += interval;
      if (wait) {
        budget.wait(now - wait);
        budget.wait(now - wait / 2);
      }
      budget.frame(now, inFlight);
    }
    return budget.scale;
  };
}

test("a CPU-bound selection, isolated pipeline stall and hidden tab do not reduce resolution", () => {
  const tick = clock();
  tick(30, 12, 4);
  tick(1, 160, 153);
  tick(15, 48, 3);
  tick(1, 10000, 9990);
  expect(tick(20, 16)).toBe(1);
});

test("repeated moderate backpressure drops resolution gradually and recovers after headroom", () => {
  const tick = clock();
  const { scales, regularMinimumScale } = streetWebgpuResolution;
  expect(tick(16, 25, 14)).toBe(scales[1]);
  expect(tick(240, 25, 14)).toBe(regularMinimumScale);
  expect(tick(15, 15, 9)).toBe(regularMinimumScale);
  expect(tick(300, 15, 9)).toBe(1);
});

test("consecutive long waits recover quickly enough to handle a GPU clock drop", () => {
  const tick = clock();
  expect(tick(1, 110, 90)).toBe(1);
  expect(tick(5, 110, 90)).toBe(streetWebgpuResolution.scales.at(-1)!);
  expect(tick(400, 120, 110)).toBe(streetWebgpuResolution.scales.at(-1)!);
  expect(tick(800, 15)).toBe(1);
});

test("a pair of slow queue drains can have one quick redraw between them", () => {
  const tick = clock();
  tick(1, 90, 70);
  tick(2, 12);
  expect(tick(1, 90, 70)).toBe(1);
  tick(1, 12);
  expect(tick(1, 90, 70)).toBeLessThan(streetWebgpuResolution.regularMinimumScale);
});

test("a sudden idle slowdown includes the time before a full queue is first observed", () => {
  const tick = clock();
  const cadence = streetWebgpuFramePacing.idleMilliseconds;
  // The second wait closes a sampling window. The slowdowns continue
  // into the next window even though no individual wait is severe.
  tick(20, cadence);
  const interval = 47;
  const wait = interval - cadence;
  expect(wait).toBeLessThan(streetWebgpuResolution.severeWaitMilliseconds);
  expect(tick(streetWebgpuMaxFramesInFlight, interval, wait)).toBe(1);
  expect(tick(1, interval, wait)).toBeLessThan(streetWebgpuResolution.regularMinimumScale);
  expect(tick(360, cadence)).toBe(1);
});

test("short bursts of late frames clear after a timely drain, a CPU delay or a pause", () => {
  const tick = clock();
  for (const interval of [10, 50, 3000]) {
    tick(streetWebgpuMaxFramesInFlight, 46, 26);
    tick(1, interval);
    expect(tick(1, 48, 29)).toBeGreaterThanOrEqual(streetWebgpuResolution.regularMinimumScale);
    tick(1, 3000);
  }
});

test("sustained queue waits just over 25 ms can cross the ordinary quality floor", () => {
  const tick = clock();
  const { regularMinimumScale, scales } = streetWebgpuResolution;
  expect(tick(120, 27, 18)).toBe(scales.at(-1)!);
  expect(tick(170, 15)).toBe(regularMinimumScale);
  expect(tick(1, 2000)).toBe(1);
});

test("a saturated reduced target holds its scale while just meeting the budget", () => {
  const tick = clock();
  const reduced = tick(2, 85, 71);
  expect(reduced).toBeLessThan(streetWebgpuResolution.regularMinimumScale);
  expect(tick(160, 20, 15)).toBe(reduced);
  expect(tick(70, 23, 15)).toBeLessThan(reduced);
  expect(tick(600, 16, 0)).toBe(1);
});

test("a throttled GPU meeting the idle cadence still needs room for full geometry", () => {
  const tick = clock();
  const reduced = tick(2, 85, 71);
  // These waits are shorter than the late-frame threshold but occupy nearly
  // half the interval. Raising the pixel count here can stall the next frame.
  expect(tick(150, 17, 7)).toBe(reduced);
  expect(tick(150, 17, 0, 1)).toBe(reduced);
  expect(tick(150, 16, 0)).toBe(streetWebgpuResolution.regularMinimumScale);
  expect(tick(250, 16, 0)).toBe(1);
  tick(2, 85, 71);
  expect(tick(250, 28, 0)).toBe(1);
});

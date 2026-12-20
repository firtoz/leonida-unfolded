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

test("a long stall and its tail cannot collapse the image at the normal floor", () => {
  const tick = clock();
  const { regularMinimumScale } = streetWebgpuResolution;
  expect(tick(32, 25, 14)).toBe(regularMinimumScale);
  tick(8, 16);
  tick(1, 231, 219);
  tick(1, 8);
  expect(tick(1, 48, 42)).toBe(regularMinimumScale);
  expect(tick(20, 16)).toBe(regularMinimumScale);
});

test("one blocked frame can span a whole window without proving saturation", () => {
  const tick = clock();
  const { sampleMilliseconds } = streetWebgpuResolution;
  expect(tick(1, sampleMilliseconds + 25, sampleMilliseconds)).toBe(1);
});

test("a gradual step clears the prior queue's long wait", () => {
  const tick = clock();
  const { scales } = streetWebgpuResolution;
  tick(14, 25, 14);
  expect(tick(1, 85, 71)).toBe(scales[1]);
  expect(tick(1, 85, 71)).toBe(scales[1]);
});

test("long CPU frames with a short queue wait are not three slow GPU drains", () => {
  const tick = clock();
  tick(1, 114, 76);
  tick(1, 105, 12);
  expect(tick(1, 60, 10)).toBe(1);
  expect(tick(20, 64, 11)).toBe(1);
});

test("mixed upload stalls and smooth frames do not erode the ordinary floor", () => {
  const tick = clock();
  const { regularMinimumScale } = streetWebgpuResolution;
  expect(tick(32, 25, 14)).toBe(regularMinimumScale);
  // Ten of sixteen frames are late, but most of the time is outside the queue.
  for (let window = 0; window < 8; window++) {
    tick(6, 15);
    expect(tick(10, 33, 14)).toBe(regularMinimumScale);
  }
  tick(1, 367, 294);
  tick(1, 6, 1);
  expect(tick(1, 158, 54)).toBe(regularMinimumScale);
});

test("only pressure continuing after a pixel reduction can cut geometry", () => {
  const budget = new StreetWebgpuResolution();
  budget.frame(0);
  for (let i = 1; i <= 4; i++) {
    budget.wait(85 * i - 71);
    budget.frame(85 * i);
    if (i === 2) expect(budget.scale).toBeLessThan(streetWebgpuResolution.regularMinimumScale);
    expect(budget.overloaded).toBe(i === 4);
  }
  budget.reset();
  expect(budget.overloaded).toBeFalse();
});

test("a severe pair takes one emergency step before further cuts require fresh evidence", () => {
  const { scales, regularMinimumScale, severeStep } = streetWebgpuResolution;
  const first = scales.indexOf(regularMinimumScale) + 1;
  for (const prior of [0, 16, 32]) {
    const tick = clock();
    tick(prior, 25, 14);
    expect(tick(2, 85, 71)).toBe(scales[first]);
    expect(tick(2, 85, 71)).toBe(scales[first + severeStep]);
  }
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
  // Check the first recovery before another four normal sampling windows
  // can raise the scale again.
  expect(tick(125, 16, 0)).toBe(streetWebgpuResolution.regularMinimumScale);
  expect(tick(250, 16, 0)).toBe(1);
  tick(2, 85, 71);
  expect(tick(250, 28, 0)).toBe(1);
});

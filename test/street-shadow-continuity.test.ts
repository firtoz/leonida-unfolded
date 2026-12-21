import { expect, test } from "bun:test";
import {
  streetLocalShadow,
  streetOverheadOcclusion as overhead,
  streetShadowMap,
  streetShadowReceiver,
} from "../src/explore/lighting/street-shadow-constants";
import { StreetShadows, type StreetShadowTarget } from "../src/explore/lighting/street-shadows";

type Vec = readonly [number, number, number];

function fixture(projection?: "overhead", interactive = true) {
  const shadows = new StreetShadows(null, false, undefined, projection);
  shadows.setInteractive(interactive);
  const targets: StreetShadowTarget[] = [];
  const step = (now: number, altitude: number, sun: Vec = overhead.direction, x = 0) =>
    shadows.update(
      [x, 0, 2],
      [0, 0, 0],
      sun,
      1,
      0,
      now,
      false,
      0,
      altitude,
      () => null,
      (_, __, ___, target) => {
        targets.push(target);
      },
    );
  return { shadows, targets, step };
}

test("the moving overhead footprint fits the cached projection including its offset sample", () => {
  for (const interactive of [false, true]) {
    const { step, shadows, targets } = fixture("overhead", interactive);
    step(0, 0);
    const axes = shadows.sample!.axes;
    const extent = 1 / axes[0][0];
    expect(1 / axes[1][1]).toBeCloseTo(extent);
    const texel = (2 * extent) / targets[0].size;
    const snap = streetLocalShadow.centerSnapMeters;
    const drift = Math.floor((extent * streetShadowMap.maximumDriftFraction) / snap) * snap;
    step(1, 0, overhead.direction, drift + 0.49 * snap);
    expect(shadows.sample!.axes).toBe(axes);
    const margin =
      (1 - overhead.fadeEndFraction - streetShadowMap.maximumDriftFraction) * extent -
      streetLocalShadow.centerSnapMeters / 2 -
      texel / 2;
    expect(margin).toBeGreaterThan(2 * extent * streetShadowReceiver.nearBlendInnerUv);
    expect(margin).toBeGreaterThan(
      overhead.sideOffsetMeters +
        streetLocalShadow.normalOffsetMeters +
        overhead.borderTexels * texel,
    );
    expect(overhead.fadeStartFraction).toBeLessThan(overhead.fadeEndFraction);
    if (interactive) expect(texel).toBeCloseTo(0.125);
  }
});

test("a roof-to-ground probe jump fades the cached overhead map without redrawing it", () => {
  const { shadows, targets, step } = fixture("overhead");
  const half = overhead.altitudeFadeMilliseconds / 2;
  const high = streetLocalShadow.maxAltitudeMeters + 30;
  step(0, 15);
  const axes = shadows.sample!.axes;
  expect(shadows.sample!.overheadWeight).toBe(1);
  const start = 5000;
  expect(step(start, high)).toBeDefined();
  expect(shadows.sample!.overheadWeight).toBe(1);
  expect(step(start + half, high)).toBeDefined();
  expect(shadows.sample!.overheadWeight).toBeCloseTo(0.5);
  expect(shadows.sample!.axes).toBe(axes);
  expect(step(start + 2 * half, high)).toBeUndefined();
  expect(shadows.sample).toBeUndefined();
  expect(targets).toHaveLength(1);
  step(start + 3 * half, 10);
  expect(shadows.sample!.overheadWeight).toBe(0);
  step(start + 4 * half, 10);
  expect(shadows.sample!.overheadWeight).toBeCloseTo(0.5);
  step(start + 4 * half + 1, high);
  expect(shadows.sample!.overheadWeight).toBeCloseTo(0.5);
  step(start + 5 * half + 1, high);
  expect(shadows.sample).toBeUndefined();
});

test("initial high flight skips overhead casting and low flight ramps it back in", () => {
  const { shadows, targets, step } = fixture("overhead");
  expect(step(0, streetLocalShadow.maxAltitudeMeters)).toBeUndefined();
  expect(shadows.sample).toBeUndefined();
  expect(targets).toHaveLength(0);
  expect(step(100, 0)).toBeDefined();
  expect(shadows.sample!.overheadWeight).toBe(0);
  step(100 + overhead.altitudeFadeMilliseconds, 0);
  expect(shadows.sample!.overheadWeight).toBe(1);
  expect(targets).toHaveLength(1);
});

test("moving sunlight blends across the redraw threshold and resets on jumps", () => {
  const angle = Math.acos(streetShadowMap.sunReuseCosine);
  const sun = (steps: number): Vec => [
    Math.cos(0.3 + steps * angle),
    0,
    Math.sin(0.3 + steps * angle),
  ];
  for (const altitude of [0, 20]) {
    const { step, shadows, targets } = fixture();
    step(0, altitude, sun(0));
    const first = shadows.sample!;
    step(100, altitude, sun(1.05));
    const second = shadows.sample!;
    expect(targets).toHaveLength(2);
    expect(second.layer).toBe(1 - first.layer);
    expect(second.previousAxes).toBe(first.axes);
    expect(second.previousWeight).toBe(1);
    step(120, altitude, sun(1.55));
    expect(shadows.sample!.previousWeight).toBeCloseTo(0.5, 4);
    step(130, altitude, sun(2.04));
    expect(shadows.sample!.previousWeight).toBeLessThan(0.02);
    expect(targets).toHaveLength(2);
    step(140, altitude, sun(2.1));
    expect(shadows.sample!.previousAxes).toBe(second.axes);
    step(150, altitude, sun(12));
    expect(shadows.sample!.previousWeight).toBe(0);
    step(160, altitude, sun(13.1), 300);
    expect(shadows.sample!.previousWeight).toBe(0);
  }
});

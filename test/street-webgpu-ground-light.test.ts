import { expect, test } from "bun:test";
import { streetFoliageCoverage as coverage } from "../src/explore/foliage/street-foliage-coverage-constants";
import {
  foliageCoverageOrigin,
  foliageCoverageRadius,
} from "../src/explore/webgpu/street-webgpu-foliage-coverage";
import {
  surfacesByKind,
  type SurfaceState,
} from "../src/explore/webgpu/street-webgpu-pipeline-types";
import { groundReceiver } from "../src/explore/world/street-stencil-constants";

test("plant shade fades inside the overlap of consecutive ground fields", () => {
  const { side, texelMeters, tileMeters, snapMeters, fadeMeters } = coverage;
  const width = side * texelMeters;
  expect(width % tileMeters).toBe(0);
  expect(snapMeters % texelMeters).toBe(0);
  expect(fadeMeters).toBeGreaterThan(0);
  expect(foliageCoverageRadius - fadeMeters).toBeGreaterThan(0);

  for (const step of [-3, -1, 0, 2]) {
    const eye = (step + 0.5) * snapMeters;
    const previous = foliageCoverageOrigin(eye - texelMeters);
    const next = foliageCoverageOrigin(eye + texelMeters);
    expect(next - previous).toBe(snapMeters);
    for (const origin of [previous, next]) {
      const first = origin + texelMeters / 2;
      const last = origin + width - texelMeters / 2;
      expect(eye - foliageCoverageRadius).toBeGreaterThanOrEqual(first);
      expect(eye + foliageCoverageRadius).toBeLessThanOrEqual(last);
    }
  }
});

test("ground and its blended overlays use the same sunlight response", () => {
  // The stencil reference is dynamic and is removed from the pipeline key.
  // A road and a prop must still compile distinct fragment specializations.
  for (const state of Object.values<SurfaceState>(surfacesByKind)) {
    expect(Boolean(state.groundSurface)).toBe(Boolean(state.reference & groundReceiver));
  }
  const { reference: roadReference, ...road } = surfacesByKind.road;
  const { reference: objectReference, ...object } = surfacesByKind.object;
  expect(roadReference).not.toBe(objectReference);
  expect(road).not.toEqual(object);
});

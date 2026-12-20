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
import {
  groundReceiver,
  streetSkylineStencil,
  terrainCoverage,
  terrainReceiver,
  waterStencil,
} from "../src/explore/world/street-stencil-constants";

test("base terrain can win against a farther skirt but cannot overwrite a detailed surface", () => {
  const { terrain, terrainFallback: base, groundDecal, overview } = surfacesByKind;
  const sector = streetSkylineStencil(terrainReceiver, false, true, 0, 0, true);
  const replace = (state: SurfaceState, value: number) =>
    (value & ~state.writeMask) | (state.reference & state.writeMask);
  const accepts = (state: SurfaceState, value: number) => {
    const mask = state.readMask ?? 0;
    const equal = (value & mask) === (state.reference & mask);
    if (state.compare === "equal") return equal;
    if (state.compare === "not-equal") return !equal;
    throw new Error("expected a coverage test");
  };
  expect(accepts(base, 0)).toBeTrue();
  expect(accepts(sector, 0)).toBeTrue();
  // The second triangle still has to pass the depth test.
  expect(accepts(base, replace(base, 0))).toBeTrue();
  expect(accepts(base, replace(terrain, 0))).toBeFalse();
  for (const surface of [terrain, base]) {
    const result = replace(surface, waterStencil);
    expect(result & waterStencil).toBe(waterStencil);
    expect(result & terrainCoverage).toBe(terrainCoverage);
    expect(accepts(groundDecal, result)).toBeTrue();
    expect(accepts(sector, result)).toBeFalse();
    expect(accepts(overview, result)).toBeFalse();
  }
});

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

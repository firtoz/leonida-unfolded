import { expect, test } from "bun:test";
import {
  surfacesByKind,
  type SurfaceState,
} from "../src/explore/webgpu/street-webgpu-pipeline-types";
import { groundReceiver } from "../src/explore/world/street-stencil-constants";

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

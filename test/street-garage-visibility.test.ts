import { expect, test } from "bun:test";
import {
  isGarageViewCovered,
  keepNeighborhoodGarageTexture,
  streetGarageOccluder,
  streetGarageOcclusionView,
} from "../src/explore/world/street-garage-visibility";
import type { StreetStreamView } from "../src/explore/streaming/street-priority";
import { streetWebgpuOcclusion } from "../src/explore/webgpu/street-webgpu-constants";

const camera: StreetStreamView = {
  eye: [0, 0, 2.926],
  yaw: 0,
  pitch: 0,
  aspect: 1,
  fov: 72,
  farPlane: 128,
};
const tilePixels = streetWebgpuOcclusion.tilePixels;

test("garage work is scoped to the bookmark and requires a finite render frustum", () => {
  const origin = [-240.387, -1206.047, 0] as const;
  expect(streetGarageOcclusionView(camera, origin)).toBeTrue();
  expect(streetGarageOcclusionView(camera)).toBeFalse();
  expect(streetGarageOcclusionView({ ...camera, eye: [0, 0, 20] }, origin)).toBeFalse();
  expect(streetGarageOcclusionView({ ...camera, farPlane: undefined }, origin)).toBeFalse();
});

test("only opaque shell tiles can hide exterior and unsampled openings stay visible", () => {
  const values = new Float32Array(16).fill(0.5);
  const tiles = { width: tilePixels * 4, height: tilePixels * 4, columns: 4, values };
  const exterior = [18, -1, 2, 20, 1, 4] as const;
  const near = [-1, -1, 2, 1, 1, 4] as const;
  expect(streetGarageOccluder(camera, tiles)).toBeUndefined();
  const solid = new Float32Array(values);
  const hidden = streetGarageOccluder(camera, { ...tiles, solid })!;
  expect(isGarageViewCovered({ ...tiles, solid })).toBeTrue();
  expect(hidden([...exterior])).toBeTrue();
  expect(hidden([...near])).toBeFalse();
  solid[5] = 1;
  expect(isGarageViewCovered({ ...tiles, solid })).toBeFalse();
  expect(hidden([...exterior])).toBeFalse();
});

test("an occluded but nearby texture stays wanted for quick handoff", () => {
  expect(keepNeighborhoodGarageTexture(camera.eye, [6, -2, 2, 10, 2, 4])).toBeTrue();
  expect(keepNeighborhoodGarageTexture(camera.eye, [22, -2, 2, 26, 2, 4])).toBeFalse();
});

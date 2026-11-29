import { expect, test } from "bun:test";
import { streetWebgpuOcclusion } from "../src/street-webgpu-constants";
import { streetOpaqueOccluder } from "../src/street-webgpu-occlusion";
import type { StreetStreamView } from "../src/street-priority";
import {
  objectReceiver,
  skylineCoverageBits,
  streetSkylineStencil,
} from "../src/street-stencil-constants";

const tile = streetWebgpuOcclusion.tilePixels;
const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, fov: 90, aspect: 1 };

test("opaque depth culls only a fully covered distant box", () => {
  const values = new Float32Array(16).fill(0.96);
  const occludes = streetOpaqueOccluder(camera, {
    width: 4 * tile,
    height: 4 * tile,
    columns: 4,
    values,
  });

  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(true);
  expect(occludes([4, -1, -1, 5, 1, 1])).toBe(false);
  expect(occludes([24, 30, 0, 26, 31, 1])).toBe(false);

  values[5] = 1;
  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(false);

  values.fill(0.985);
  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(false);
});

test("near skyline attachments leave detailed object and child coverage intact", () => {
  const [read, write] = skylineCoverageBits;
  const state = streetSkylineStencil(objectReceiver, true, false, read, write, true);
  expect(state.compare).toBe("greater");
  expect(state.reference & state.readMask).toBe(objectReceiver);
  expect(state.readMask).toBe(objectReceiver | read);
  expect(state.writeMask & write).toBe(write);
});

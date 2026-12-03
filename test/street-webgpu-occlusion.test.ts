import { expect, test } from "bun:test";
import { streetWebgpuOcclusion } from "../src/street-webgpu-constants";
import {
  hasStreetOccludingDepth,
  retainsStreetSolidDepth,
  sameStreetOcclusionView,
  streetOpaqueOccluder,
} from "../src/street-webgpu-occlusion";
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

test("far culling requires complete depth from the separate solid pass", () => {
  const values = new Float32Array(16).fill(1);
  const solid = new Float32Array(16).fill(0.985);
  const sample = { width: 4 * tile, height: 4 * tile, columns: 4, values, solid };
  expect(hasStreetOccludingDepth(camera, { ...sample, solid: undefined })).toBe(false);
  expect(hasStreetOccludingDepth(camera, sample)).toBe(true);
  const occludes = streetOpaqueOccluder(camera, sample);
  expect(occludes([40, -1, -1, 42, 1, 1])).toBe(true);
  expect(occludes([26, -1, -1, 27, 1, 1])).toBe(false);
  solid[5] = 1;
  expect(occludes([40, -1, -1, 42, 1, 1])).toBe(false);
});

test("static spans require opaque tile coverage ahead of their actual nearest depth", () => {
  const values = new Float32Array(16).fill(0);
  const solid = new Float32Array(16).fill(0.985);
  const sample = { width: 4 * tile, height: 4 * tile, columns: 4, values, solid };
  const occludesSpan = streetOpaqueOccluder(camera, sample, true);
  expect(occludesSpan([26, -1, -1, 27, 1, 1])).toBe(true);
  expect(occludesSpan([4, -1, -1, 5, 1, 1])).toBe(false);
  const withoutSolid = streetOpaqueOccluder(camera, { ...sample, solid: undefined }, true);
  expect(withoutSolid([26, -1, -1, 27, 1, 1])).toBe(false);
  solid[5] = 1;
  expect(occludesSpan([26, -1, -1, 27, 1, 1])).toBe(false);
});

test("a streamed solid proof requires the exact camera and viewport", () => {
  const view = { ...camera, pixelHeight: 720, farPlane: 150 };
  expect(sameStreetOcclusionView(view, { ...view, eye: [0, 0, 0] })).toBe(true);
  expect(sameStreetOcclusionView(view, { ...view, eye: [0.01, 0, 0] })).toBe(false);
  expect(sameStreetOcclusionView(view, { ...view, pixelHeight: 721 })).toBe(false);
  expect(sameStreetOcclusionView(view, { ...view, farPlane: 151 })).toBe(false);
});

test("a retained solid proof requires the same submitted depth state", () => {
  const vertices = {} as GPUBuffer;
  const indices = {} as GPUBuffer;
  const proof = {
    owner: "wall",
    vertices,
    indices,
    format: "uint32" as const,
    first: 3,
    count: 12,
    singleSided: true,
  };
  const addition = { ...proof, owner: "near-wall", first: 18 };
  expect(retainsStreetSolidDepth([proof], [addition, { ...proof }])).toBe(true);
  expect(retainsStreetSolidDepth([proof], [addition])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [{ ...proof, count: 9 }])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [{ ...proof, singleSided: false }])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [{ ...proof, vertices: {} as GPUBuffer }])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [{ ...proof, material: {} as GPUBindGroup }])).toBe(
    false,
  );
  expect(retainsStreetSolidDepth([proof], [{ ...proof, pipeline: {} as GPURenderPipeline }])).toBe(
    false,
  );
});

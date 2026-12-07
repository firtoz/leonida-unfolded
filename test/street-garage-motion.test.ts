import { expect, test } from "bun:test";
import { prepareGarageMotionOcclusion } from "../src/explore/world/street-garage-motion";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import type { StreetSolidDepthDraw } from "../src/explore/webgpu/street-webgpu-occlusion";

const camera = (eye: readonly [number, number, number]) => ({ eye, aspect: 1.77, fov: 72 });

function opaqueProxy(sideBands: readonly (readonly [number, number])[]) {
  const vertices = new Float32Array(
    sideBands.flatMap(([low, high]) => [
      10,
      low,
      -10,
      0,
      10,
      high,
      -10,
      0,
      10,
      high,
      10,
      0,
      10,
      low,
      10,
      0,
    ]),
  );
  const indices = new Uint16Array(
    sideBands.flatMap((_, index) => [0, 1, 2, 0, 2, 3].map((i) => i + index * 4)),
  );
  const proxy = { id: "opaque synthetic proxy", vertices, indices } as StreetChunk;
  const draw: StreetSolidDepthDraw = {
    owner: proxy.id,
    first: 0,
    count: indices.length,
    vertices: {} as GPUBuffer,
    indices: {} as GPUBuffer,
    format: "uint16",
    singleSided: false,
  };
  return { proxy, draw };
}

test("an exact opaque quad protects the complete small eye box during a panorama", () => {
  const { proxy, draw } = opaqueProxy([[-10, 10]]);
  const proof = prepareGarageMotionOcclusion(proxy, [draw], camera([0, 0, 0]))!;
  expect(proof).toBeDefined();
  for (const yaw of [0, Math.PI / 2, Math.PI, 1.5 * Math.PI, 2 * Math.PI]) {
    const eye = [0.75 * Math.cos(yaw), 0.75 * Math.sin(yaw), 0.12] as const;
    expect(proof.contains(camera(eye))).toBeTrue();
    expect(proof.occludes([19, -1, -1, 21, 1, 1])).toBeTrue();
    expect(proof.occludes([5, -1, -1, 21, 1, 1])).toBeFalse();
    expect(proof.occludes([20, 21, -1, 21, 23, 1])).toBeFalse();
  }
  expect(proof.contains(camera([1.001, 0, 0]))).toBeFalse();
  expect(proof.contains(camera([0, 0, 0.151]))).toBeFalse();
  expect(proof.occludes([19, 1, -1, 18, -1, 1])).toBeFalse();
  expect(proof.contains({ ...camera([0, 0, 0]), fov: 120 })).toBeFalse();
});

test("a visible aperture and a near-clipped wall are admitted", () => {
  const { proxy, draw } = opaqueProxy([
    [-10, -2],
    [2, 10],
  ]);
  const proof = prepareGarageMotionOcclusion(proxy, [draw], camera([0, 0, 0]))!;
  expect(proof.occludes([20, -1, -1, 22, 1, 1])).toBeFalse();
  expect(proof.occludes([20, -8, -1, 22, -7, 1])).toBeTrue();
  const clipped = prepareGarageMotionOcclusion(proxy, [draw], camera([8.99, -5, 0]))!;
  expect(clipped.occludes([12, -6, -1, 13, -5, 1])).toBeFalse();
  expect(
    prepareGarageMotionOcclusion(proxy, [{ ...draw, singleSided: true }], camera([0, 0, 0])),
  ).toBeUndefined();
});

test("replacing or releasing GPU support invalidates an old proof even after returning", () => {
  const { proxy, draw } = opaqueProxy([[-10, 10]]);
  const proof = prepareGarageMotionOcclusion(proxy, [draw], camera([0, 0, 0]))!;
  const geometry = new Map([[proxy, { vertices: draw.vertices, indices: draw.indices }]]);
  const renderer = { geometry };
  const retained = () =>
    Reflect.apply(StreetWebgpuPreview.prototype.retainsGarageShell, renderer, [
      proof.proxy,
      proof.draws,
    ]);
  expect(retained()).toBeTrue();
  expect(proof.contains(camera([1.5, 0, 0]))).toBeFalse();
  geometry.delete(proxy);
  expect(retained()).toBeFalse();
  geometry.set(proxy, { vertices: {} as GPUBuffer, indices: draw.indices });
  expect(proof.contains(camera([0, 0, 0]))).toBeTrue();
  expect(retained()).toBeFalse();
});

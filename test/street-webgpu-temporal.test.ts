import { expect, test } from "bun:test";
import { TemporalCamera } from "../src/explore/webgpu/street-webgpu-temporal.hot";
import { streetWebgpuTemporal } from "../src/explore/webgpu/street-webgpu-constants";
import { streetFarPlane, streetNearPlane } from "../src/explore/world/street-grid";

function sample(camera: TemporalCamera, origin = 0, eye = 0, forward = 1) {
  const uniform = new Float32Array(20);
  uniform[0] = uniform[5] = 1;
  uniform[11] = forward;
  uniform[16] = eye;
  camera.prepare(uniform, [origin, 0, 0], 1.001, 1280, 720);
  return uniform;
}

test("temporal samples center on the original projection and never feed jitter into history", () => {
  const camera = new TemporalCamera();
  let x = 0,
    y = 0;
  for (const [dx, dy] of streetWebgpuTemporal.offsets) {
    const frame = sample(camera);
    expect(camera.data[38]).toBe(dx / streetWebgpuTemporal.unitsPerPixel);
    expect(camera.data[39]).toBe(dy / streetWebgpuTemporal.unitsPerPixel);
    expect(frame[8] * 640).toBeCloseTo(camera.data[38], 6);
    expect(-frame[9] * 360).toBeCloseTo(camera.data[39], 6);
    expect(camera.data[8]).toBe(0);
    expect(camera.data[9]).toBe(0);
    x += frame[8];
    y += frame[9];
  }
  expect(x).toBeCloseTo(0, 9);
  expect(y).toBeCloseTo(0, 9);
});

test("history survives origin shifts and rejects cuts and reversals", () => {
  const camera = new TemporalCamera();
  sample(camera, 100, 1);
  expect(camera.data[36]).toBe(0);
  sample(camera, 101, 0.25);
  expect(camera.data[32]).toBe(0.25);
  expect(camera.data[36]).toBe(0.5);
  sample(camera, 200);
  expect(camera.data[36]).toBe(0);
  sample(camera, 200, 0, -1);
  expect(camera.data[36]).toBe(0);
});

test("temporal projection preserves distant reversed depth at the frame uniform boundary", () => {
  const camera = new TemporalCamera();
  const offset = streetNearPlane / streetFarPlane;
  camera.prepare(new Float32Array(20), [0, 0, 0], 1 + offset, 1920, 1080);
  expect(camera.data[35]).toBe(Math.fround(offset));
  for (const distance of [1, 100, 5000, streetFarPlane]) {
    const depth = Math.fround(streetNearPlane / distance - offset);
    const meters = streetNearPlane / Math.fround(camera.data[35] + depth);
    expect(Math.abs(meters / distance - 1)).toBeLessThan(1e-6);
  }
});

test("changing near clip discards old depth history once, even at a stationary camera", () => {
  const camera = new TemporalCamera();
  for (const [near, weight] of [
    [0.24, 0],
    [0.24, 0.5],
    [0.05, 0],
    [0.05, 0.5],
    [0.24, 0],
  ]) {
    const uniform = new Float32Array(20);
    uniform[11] = 1;
    camera.prepare(uniform, [0, 0, 0], 1 + near / streetFarPlane, 1920, 1080, near);
    expect(camera.data[36]).toBe(weight);
    expect(camera.data[37]).toBe(Math.fround(near));
    const depth = Math.fround(near / 0.09 - near / streetFarPlane);
    expect(camera.data[37] / (camera.data[35] + depth)).toBeCloseTo(0.09, 6);
  }
});

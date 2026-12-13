import { expect, test } from "bun:test";
import { TemporalCamera } from "../src/explore/webgpu/street-webgpu-temporal.hot";
import { streetWebgpuTemporal } from "../src/explore/webgpu/street-webgpu-constants";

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

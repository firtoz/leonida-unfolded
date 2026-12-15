import assert from "node:assert/strict";
import { test } from "bun:test";
import { StreetBufferUpdates } from "../src/explore/webgpu/street-webgpu-buffer-updates.hot";

function recorder() {
  const calls: number[][] = [];
  const queue = {
    writeBuffer(
      target: Uint32Array,
      byteOffset: number,
      source: Uint32Array,
      start: number,
      count: number,
    ) {
      assert.equal(byteOffset, start * Uint32Array.BYTES_PER_ELEMENT);
      target.set(source.subarray(start, start + count), start);
      calls.push([start, count]);
    },
  } as unknown as GPUQueue;
  const updates = new StreetBufferUpdates();
  const write = (target: Uint32Array, source: Float32Array<ArrayBuffer>, count = source.length) =>
    updates.write(queue, target as unknown as GPUBuffer, source, count);
  return { calls, write };
}

test("camera and sampling writes retain the exact prefix and leave the device-owned tail intact", () => {
  const { calls, write } = recorder();
  const values = new Float32Array(12).subarray(2, 10);
  const words = new Uint32Array(values.buffer, values.byteOffset, values.length);
  const device = new Uint32Array(10).fill(42);
  const send = () => {
    write(device, values);
    assert.deepEqual(device.subarray(0, values.length), words);
    assert.deepEqual([...device.subarray(values.length)], [42, 42]);
  };
  send();
  send();
  values[2] = -0;
  values[5] = 1;
  send();
  words[4] = 0x7fc00001;
  send();
  send();
  words[4]++;
  send();
  assert.deepEqual(calls, [
    [0, 8],
    [2, 4],
    [4, 1],
    [4, 1],
  ]);
});

test("atlas growth, shorter views, partial updates and buffer replacement match full uploads", () => {
  const { calls, write } = recorder();
  let device = new Uint32Array(1024);
  let values = new Float32Array(1024);
  for (let frame = 0; frame < 400; frame++) {
    if (frame === 99) device = new Uint32Array(1024).fill(42);
    if (frame === 199) values = values.slice();
    const active = (frame * 37) % (values.length + 1);
    values[(frame * 13) % values.length] += frame;
    write(device, values, active);
    const expected = new Uint32Array(values.buffer, 0, active);
    assert.deepEqual(device.subarray(0, active), expected);
    const before = calls.length;
    write(device, values, active);
    assert.equal(calls.length, before);
  }
  assert.ok(calls.length < 400);
});

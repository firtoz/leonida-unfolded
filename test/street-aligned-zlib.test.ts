import { expect, test } from "bun:test";
import { zlibSync } from "fflate";
import { readAlignedZlib, readCarvedZlib } from "../src/explore/index/street-index-scan";

function aligned(input: Uint8Array) {
  const data = zlibSync(input);
  const bytes = new Uint8Array(9 + Math.ceil(data.length / 16) * 16).subarray(9);
  bytes.set(data);
  return { bytes, stored: data.length };
}

test("aligned pages keep their exact encoded length and decoded bytes across chunk boundaries", async () => {
  let state = 9;
  const expected = Uint8Array.from({ length: 128 * 1024 + 7 }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 24;
  });
  const { bytes, stored } = aligned(expected);
  expect(await readAlignedZlib(bytes, expected.length)).toEqual({ bytes: expected, stored });
  expect(await readAlignedZlib(bytes, expected.length - 1)).toBeUndefined();
  expect(await readAlignedZlib(bytes.subarray(0, stored - 1))).toBeUndefined();
  bytes[stored - 2] ^= 1;
  expect(await readAlignedZlib(bytes)).toBeUndefined();
});

test("an ending zero in the zlib trailer is not padding", async () => {
  const expected = new Uint8Array(65536);
  expected[expected.length - 1] = 255;
  const { bytes, stored } = aligned(expected);
  expect(bytes[stored - 1]).toBe(0);
  expect(await readAlignedZlib(bytes)).toEqual({ bytes: expected, stored });
  bytes.fill(17, stored);
  const reference = readCarvedZlib(bytes);
  expect(reference?.stored).toBe(stored);
  expect(await readAlignedZlib(bytes)).toEqual(reference);
});

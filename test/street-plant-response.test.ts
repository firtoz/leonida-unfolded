import { expect, test } from "bun:test";
import {
  treeWindLayout,
  windResponseLayout as layout,
} from "../src/explore/foliage/street-wind-constants";
import { plantWindResponse, readWindResponse } from "../src/explore/foliage/street-wind-response";
import { streetLighting } from "../src/explore/lighting/street-lighting";

function fixture() {
  const size = layout.knots + 5 * layout.knotBytes;
  const buf = new Uint8Array(size + 16).subarray(16);
  const data = new DataView(buf.buffer, buf.byteOffset);
  data.setUint32(0, treeWindLayout.magic);
  data.setUint32(4, size);
  data.setUint32(8, layout.rootTag, true);
  data.setUint32(12, layout.rootBytes, true);
  data.setUint32(24, layout.knotTag, true);
  data.setUint32(28, size - layout.knots, true);
  let p = layout.knots;
  function add(ref: number, points: number[][]) {
    const link = ((p - layout.knots) << layout.blockOffsetShift) | layout.knotBlock;
    data.setUint32(ref, link, true);
    data.setUint16(ref + 8, points.length, true);
    data.setUint16(ref + 10, points.length, true);
    let prev = 0;
    for (const [x, r, g] of points) {
      data.setFloat32(p, x, true);
      data.setFloat32(p + layout.inverseInterval, x ? 1 / (x - prev) : 0, true);
      data.setFloat32(p + layout.values, r, true);
      data.setFloat32(p + layout.values + 4, g, true);
      prev = x;
      p += layout.knotBytes;
    }
  }
  add(layout.tree, [
    [0, 0, 0],
    [0.25, 0.5, 0.25],
    [1, 1, 1],
  ]);
  add(layout.grass, [
    [0, 0, 0],
    [1, 0.5, 1],
  ]);
  return { buf, data };
}

test("plant motion uses independent clamp-filtered curves and a shorter flutter range", () => {
  const { buf } = fixture();
  const response = readWindResponse(buf)!;
  expect(response.tree.length).toBe(128);
  expect(response.tree[31]).toBe(0.488037109375);
  expect(response.tree[32]).toBe(0.5009765625);
  expect(plantWindResponse(1, response)).toEqual([1, 0.5, 1]);
  expect(plantWindResponse(0, response)).toBeUndefined();
  const setup = streetLighting(
    600,
    0.65,
    { clouds: [], clock: [], windResponse: response },
    { wind: [90, 50] },
  );
  const [tree, grass, tip] = setup.plantWindResponse!;
  expect(tree * setup.plantWind![0]).toBeCloseTo(2 / 3, 3);
  expect(grass).toBeCloseTo(0.25, 3);
  expect(tip).toBeCloseTo(0.752, 3);
  expect(plantWindResponse(0.5)).toEqual([1, 0.5, 0.5]);
});

test("truncated, malformed and non-finite response data fall back to the linear control", () => {
  const { buf, data } = fixture();
  expect(readWindResponse(buf.subarray(0, layout.knots - 1))).toBeUndefined();
  expect(readWindResponse(buf.subarray(0, buf.length - 1))).toBeUndefined();
  for (const [pos, value] of [
    [layout.tree, layout.knotBlock + 1],
    [layout.grass, 0xfff00002],
    [layout.tree + 4, 1],
    [layout.grass + 8, 0xffffffff],
    [layout.knots + layout.values, 0x7fc00000],
    [layout.knots + layout.knotBytes, 0],
    [layout.knots + layout.knotBytes + layout.inverseInterval, 0],
  ]) {
    const before = data.getUint32(pos, true);
    data.setUint32(pos, value, true);
    expect(readWindResponse(buf)).toBeUndefined();
    data.setUint32(pos, before, true);
  }
  expect(readWindResponse(buf)).toBeDefined();
});

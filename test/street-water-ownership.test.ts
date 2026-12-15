import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import { streetWaterOwnership as layout } from "../src/explore/water/street-water-constants";
import { packStreetWaterOwnership } from "../src/explore/water/street-water-ownership";
import { preferAuthoredWater } from "../src/explore/water/street-pause-map-water.hot";
import type { StreetFrameWaterDraw } from "../src/explore/world/street-world-frame-types";

function covered(words: Uint32Array, x: number, y: number) {
  const points = new Float32Array(words.buffer);
  const px = x - points[0],
    py = y - points[1];
  const clamp = (v: number, count: number) =>
    Math.max(0, Math.min(count - 1, Math.floor(v / layout.cellMeters)));
  const offset = layout.headerWords + clamp(py, words[3]) * words[2] + clamp(px, words[2]);
  for (let i = words[offset]; i < words[offset + 1]; i++) {
    const at = words[4] + layout.triangleWords * words[i];
    const [ax, ay, bx, by, cx, cy] = points.subarray(at, at + layout.triangleWords);
    const edge = (a: number, b: number, c: number, d: number) =>
      (c - a) * (py - b) - (d - b) * (px - a);
    const sides = [edge(ax, ay, bx, by), edge(bx, by, cx, cy), edge(cx, cy, ax, ay)];
    if (sides.every((v) => v >= 0) || sides.every((v) => v <= 0)) return true;
  }
  return false;
}

test("only the admitted triangle range owns exact XY across grid boundaries", () => {
  const mesh = {
    indices: new Uint32Array([0, 1, 2, 3, 4, 5, 2, 2, 2]),
    vertices: new Float32Array([
      2, 2, 30, 0, 12, 2, 30, 0, 2, 12, 30, 0, 12, 12, -10, 0, 10, 14, -10, 0, 10, 10, -10, 0,
    ]),
  };
  const bounds: Bounds = [1, 1, 5, 17, 17, 8];
  const words = packStreetWaterOwnership(bounds, [{ mesh, first: 0, count: 3 }], 4096)!;
  expect(covered(words, 3, 4)).toBe(true);
  expect(covered(words, 10, 4)).toBe(true);
  expect(covered(words, 10, 5)).toBe(false);
  expect(covered(words, 11, 12)).toBe(false);
  const both = packStreetWaterOwnership(bounds, [{ mesh, first: 0, count: 9 }], 4096)!;
  expect(covered(both, 11, 12)).toBe(true);
  expect(packStreetWaterOwnership(bounds, [{ mesh, first: 0, count: 9 }], 16)).toBeUndefined();
});

test("only a direct preview overlapping static water can request precise ownership", () => {
  const native = {
    mesh: { kind: "water", inlandWater: { parts: [{ first: 0, count: 3 }] } },
    bounds: [0, 0, 20, 6, 6, 20],
  } as unknown as StreetFrameWaterDraw;
  const preview = () =>
    ({
      mesh: { pauseMapWater: { directFootprintIndices: 3 } },
      bounds: [0, 0, 19, 6, 6, 19],
      directWaterPreview: true,
      first: 0,
      count: 3,
    }) as unknown as StreetFrameWaterDraw;
  const p = preview();
  expect(preferAuthoredWater([p, native], true)).toEqual([p, native]);
  expect(p.nativeWaterOwners).toEqual([native.mesh]);
  expect(preferAuthoredWater([preview(), native])).toEqual([native]);
  const plain = { ...native, mesh: { ...native.mesh, inlandWater: undefined } };
  const plainPreview = preview();
  expect(preferAuthoredWater([plainPreview, plain], true)).toHaveLength(2);
  expect(plainPreview.nativeWaterOwners).toEqual([plain.mesh]);
  expect(preferAuthoredWater([{ ...preview(), count: 6 }, native], true)).toEqual([native]);
  expect(
    preferAuthoredWater([preview(), { ...native, clip: new Float32Array() }], true),
  ).toHaveLength(1);
});

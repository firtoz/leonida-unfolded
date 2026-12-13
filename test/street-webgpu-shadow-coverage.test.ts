import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh-types";
import { coverPlantShadowInstances } from "../src/explore/webgpu/street-webgpu-shadow-coverage.hot";
import type { StreetWebgpuShadowCaster as Caster } from "../src/explore/webgpu/street-webgpu-shadows";
import { streetAffineInstanceLayout } from "../src/explore/world/street-instance-layout";

function fixture() {
  const spans = [
    { first: 0, count: 24, texture: "near" },
    { first: 24, count: 9, texture: "leaf" },
    { first: 33, count: 6, texture: "stem" },
    { first: 39, count: 3, texture: "far" },
  ];
  const poses = new Float32Array(4 * streetAffineInstanceLayout.strideFloats);
  poses[3 * streetAffineInstanceLayout.strideFloats] = 45;
  const mesh = {
    appearance: { spans, uv: new Float32Array() },
    instances: { affine: true, poses, ordinals: Uint16Array.of(3, 2, 0, 1) },
    plantLevels: [
      { firstSpan: 0, endMeters: 10 },
      { firstSpan: 1, endMeters: 20 },
      { firstSpan: 3, endMeters: 40 },
    ],
  } as StreetChunk;
  const near = [{ first: 0, count: 1 }];
  const mid = [{ first: 1, count: 1 }];
  const far = [{ first: 2, count: 2 }];
  const draws: Caster[] = spans.map(({ first, count }, index) => ({
    mesh,
    first,
    count,
    mask: null,
    ranges: [near, mid, mid, far][index],
    range: 40,
  }));
  function cover(selected: Caster[], missing?: Caster) {
    const covered = new Set<number>();
    coverPlantShadowInstances(
      mesh,
      selected,
      covered,
      (poses, at, limit) => poses[at] ** 2 <= limit,
      (draw) => (draw === missing ? undefined : {}),
    );
    return Array.from(covered);
  }
  return { mesh, draws, cover };
}

test("an isolated distant plant level replaces only its in-range canopy ordinals", () => {
  const { cover, draws } = fixture();
  expect(cover([draws[3]])).toEqual([0]);
  expect(cover(draws)).toEqual([3, 2, 0]);
});

test("a missing span or unavailable mask preserves the fallback for that level alone", () => {
  const { cover, draws } = fixture();
  expect(cover([draws[0], draws[2], draws[3]])).toEqual([3, 0]);
  expect(cover(draws, draws[2])).toEqual([3, 0]);
  draws[2].ranges = draws[3].ranges;
  expect(cover(draws)).toEqual([3, 0]);
});

test("a single-level plant can group adjacent spans and still needs all of them", () => {
  const { cover, draws, mesh } = fixture();
  mesh.plantLevels = undefined;
  const grouped = { ...draws[0], count: 42, ranges: undefined };
  expect(cover([grouped])).toEqual([3, 2, 0]);
  expect(cover([{ ...grouped, count: 39 }])).toEqual([]);
});

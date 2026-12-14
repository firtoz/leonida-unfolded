import { expect, test } from "bun:test";
import { indexedPlantLevels } from "../src/explore/assets/street-plant-levels";
import { indexedPartGroup } from "../src/explore/assets/street-drawable-format";
import { drawableLevels } from "../src/explore/assets/street-drawable-constants";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { StreetChunk } from "../src/explore/assets/street-mesh-types";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import {
  grassBatchWindEffect,
  grassBatchLodWindEffect,
  grassBatchFacingWindEffect,
} from "../src/explore/materials/street-material-constants";
import {
  plantProjectionScale,
  residentPlantLevels,
  selectPlantLevels,
} from "../src/explore/world/street-plant-levels.hot";
import { batchPlant } from "../src/explore/index/street-index-placement";
import { encodeFacingGrass } from "../src/explore/assets/street-facing-grass";
import { grassWindEncoding as grass } from "../src/explore/foliage/street-wind-constants";
import { streetAffineInstanceLayout } from "../src/explore/world/street-instance-layout";
import { prepareStreetInstanceRange } from "../src/explore/world/street-visible-instances";

const asset = { drawable: 0, name: "plant" };
function lists() {
  const bytes = new Uint8Array(2048);
  const data = new DataView(bytes.buffer);
  const ptr = (offset: number, address: number) =>
    data.setBigUint64(offset, BigInt(system + address), true);
  const ref = 0xa8;
  ptr(ref + drawableLevels.shaderGroup, 256);
  ptr(256 + drawableLevels.materialTable, 320);
  data.setUint16(256 + drawableLevels.materialCount, 2, true);
  ptr(320, 352);
  ptr(328, 432);
  data.setUint32(352, grassBatchWindEffect, true);
  data.setUint32(432, grassBatchLodWindEffect, true);
  for (let i = 0; i < 4; i++) {
    const group = 512 + i * 256;
    ptr(ref + drawableLevels.models + i * 8, group);
    data.setFloat32(ref + drawableLevels.ranges + i * 4, 10 * (i + 1), true);
    ptr(group, group + 16);
    data.setUint16(group + 8, 1, true);
    data.setUint16(group + 10, 1, true);
    ptr(group + 16, group + 24);
    ptr(group + 32, group + 64);
    data.setUint16(group + 40, 1, true);
    data.setUint16(group + 42, 1, true);
    ptr(group + 56, group + 72);
    ptr(group + 64, group + 80);
    data.setUint16(group + 72, Number(i >= 2), true);
  }
  return { bytes, data, ref };
}

test("flower batches with camera-facing cards retain the distance levels", () => {
  expect(batchPlant.test("veg_flw_fixture_01")).toBe(true);
  expect(batchPlant.test("veg_flw_fixture_01_imposter")).toBe(false);
  expect(batchPlant.test("veg_flw_fixture_01_water")).toBe(false);
  const { bytes, data } = lists();
  data.setUint32(432, grassBatchFacingWindEffect, true);
  expect(indexedPlantLevels(bytes, asset)?.length).toBe(4);
});

test("a camera-facing card stores offsets from its own pivot and preserves the tangent sign", () => {
  const gpu = new DataView(new ArrayBuffer(0xc0));
  gpu.setUint32(0x48, 0x4063, true);
  gpu.setFloat32(0x80, 1, true);
  gpu.setFloat32(0x88, 0.75, true);
  const vertices = [0, 0, 0, 66, 1.125, 0, 0.5, grass.tinted];
  const normals = Int16Array.of(0, 32767, 0);
  const tangent = Int16Array.of(0, 0, 32767, -32767);
  encodeFacingGrass(gpu, 0, 1, 1, vertices, normals, tangent);
  expect(vertices).toEqual([0, 0, 0, 66, 1.125, 0, 0.5, grass.facingTinted]);
  expect(tangent[0] / 32767).toBeCloseTo(0.125, 4);
  expect(tangent[1]).toBe(0);
  expect(tangent[2] / 32767).toBeCloseTo(-0.25, 4);
  expect(tangent[3]).toBeLessThan(0);
  expect((Math.abs(tangent[3]) - 1) / grass.angleSteps).toBeCloseTo(0.75, 4);
  gpu.setUint32(0x48, 0x6063, true);
  vertices[7] = grass.untinted;
  encodeFacingGrass(gpu, 0, 1, 1, vertices, normals, tangent);
  expect(vertices[7]).toBe(grass.untinted);
});

test("plant levels retain per-model material slots alongside single-level lookups", () => {
  const { bytes, data, ref } = lists();
  const levels = indexedPlantLevels(bytes, asset)!;
  expect(levels.map((l) => [l.endMeters, ...l.parts, ...l.ordinals])).toEqual([
    [10, 592, 0],
    [20, 848, 0],
    [30, 1104, 1],
    [40, 1360, 1],
  ]);
  expect(indexedPartGroup(data, ref)?.parts).toEqual(levels[0].parts);
  expect(indexedPartGroup(data, ref, true)?.parts).toEqual(levels[3].parts);
  data.setUint16(768 + 72, 2, true);
  expect(indexedPlantLevels(bytes, asset)).toBeUndefined();
  expect(indexedPartGroup(data, ref)?.parts).toEqual([592]);
});

test("broken cuts and mixed opaque models keep the established single-mesh fallback", () => {
  const { bytes, data, ref } = lists();
  for (const invalid of [NaN, -1, 10, Infinity]) {
    data.setFloat32(ref + drawableLevels.ranges + 4, invalid, true);
    expect(indexedPlantLevels(bytes, asset)).toBeUndefined();
  }
  data.setFloat32(ref + drawableLevels.ranges + 4, 20, true);
  data.setUint32(432, 0, true);
  expect(indexedPlantLevels(bytes, asset)).toBeUndefined();
});

function garden() {
  const stride = streetAffineInstanceLayout.strideFloats;
  const poses = new Float32Array(6 * stride);
  for (const [i, z] of [400, 407.5, 408, 418, 426, 452].entries()) {
    poses[i * stride + 2] = z;
    poses[i * stride + 3] = i;
  }
  return {
    instances: { affine: true, poses },
    plantLevels: [10, 20, 30, 100].map((endMeters, firstSpan) => ({ firstSpan, endMeters })),
    appearance: {
      uv: new Float32Array(),
      spans: ["a", "a", "b", "c", "d"].map((texture, i) => ({ texture, first: i * 3, count: 3 })),
    },
  } as StreetChunk;
}

test("plant cuts use eye-to-pivot XYZ distance and switch at the blend midpoint", () => {
  const mesh = garden();
  const at = (z: number, scale = 1) => selectPlantLevels(mesh, [0, 0, z], scale, undefined, 15);
  const first = at(400);
  expect(first.map((l) => l.count)).toEqual([2, 1, 2, 1]);
  expect(at(400)).toBe(first);
  expect(at(400.1)).toBe(first);
  expect(at(401).map((l) => l.count)).toEqual([3, 1, 1, 1]);
  expect(at(400, 2).map((l) => l.count)).toEqual([3, 2, 1, 0]);
  expect(plantProjectionScale(60)).toBe(1);
  expect(plantProjectionScale(45)).toBe(1);
  expect(plantProjectionScale(22.5)).toBeGreaterThan(2);
});

test("packed detail range applies to both camera and shadow without scaling affine plants", () => {
  const mesh = garden();
  const select = (shadow: boolean) =>
    selectPlantLevels(mesh, [0, 0, 400], 1, undefined, 15, shadow).map((level) => level.count);
  expect(select(false)).toEqual([2, 1, 2, 1]);
  mesh.packedPlantRange = true;
  expect(select(false)).toEqual([1, 2, 1, 2]);
  expect(select(true)).toEqual([1, 2, 1, 2]);
  mesh.packedPlantRange = undefined;
  expect(select(true)).toEqual([2, 1, 2, 1]);
});

test("a missing texture cannot make a level partially replace a complete plant", () => {
  const mesh = garden();
  const handle = {} as StreetTextureHandle;
  const textures = new Map([
    ["a", handle],
    ["c", handle],
  ]);
  const draw = () =>
    selectPlantLevels(mesh, [0, 0, 400], 1, undefined, residentPlantLevels(mesh, textures));
  const first = draw();
  expect(first.map((l) => l.count)).toEqual([2, 4, 0, 0]);
  textures.set("b", handle);
  const second = draw();
  expect(second.map((l) => l.count)).toEqual([2, 1, 3, 0]);
  textures.set("d", handle);
  expect(draw().map((l) => l.count)).toEqual([2, 1, 2, 1]);
  expect(first[1].ranges).toEqual([{ first: 2, count: 4 }]);
  textures.delete("a");
  expect(draw().map((l) => l.count)).toEqual([0, 0, 5, 1]);
});

test("a prepared instance buffer and ordinary ranges partition the same filtered placements", () => {
  const mesh = garden();
  const eye = [0, 0, 418] as const;
  const visible = [
    { first: 1, count: 3 },
    { first: 5, count: 1 },
  ];
  const draws = selectPlantLevels(mesh, eye, 1, visible, 15);
  const poses = mesh.instances!.poses,
    stride = streetAffineInstanceLayout.strideFloats;
  const packed = prepareStreetInstanceRange({ poses, stride, ranges: draws[0].packedRanges })!;
  const ids: number[] = [];
  for (const draw of draws) {
    const selected = draw.ranges.flatMap(({ first, count }) =>
      Array.from({ length: count }, (_, index) => index + first),
    );
    expect(
      Array.from({ length: draw.count }, (_, i) => packed[(draw.first + i) * stride + 3]),
    ).toEqual(selected);
    ids.push(...selected);
  }
  expect(ids.sort()).toEqual([1, 2, 3, 5]);
  const shadows = selectPlantLevels(mesh, eye, 1, undefined, 15, true);
  expect(shadows.reduce((n, draw) => n + draw.count, 0)).toBe(6);
  expect(selectPlantLevels(mesh, eye, 1, visible, 15)).toBe(draws);
  expect(selectPlantLevels(mesh, eye, 1, [], 15).every((l) => !l.count)).toBe(true);
});

test("distant plant selections follow accumulated motion through the first finer cut", () => {
  const mesh = garden();
  const at = (z: number) => selectPlantLevels(mesh, [0, 0, z], 1, undefined, 15);
  const distant = at(300);
  expect(distant.map((l) => l.count)).toEqual([0, 0, 0, 6]);
  for (let z = 301; z <= 372; z++) expect(at(z)).toBe(distant);
  const cut = 372.5,
    step = cut * Number.EPSILON;
  expect(at(cut - step)).toBe(distant);
  expect(at(cut).map((l) => l.count)).toEqual([0, 0, 1, 5]);
  expect(at(cut + step).map((l) => l.count)).toEqual([0, 0, 1, 5]);
  expect(distant[3].ranges).toEqual([{ first: 0, count: 6 }]);
});

test("distant tiers recheck texture readiness, scale and the selected placements", () => {
  const mesh = garden();
  const eye = [0, 0, 350] as const;
  const counts = (scale: number, ready: number, visible?: { first: number; count: number }[]) =>
    selectPlantLevels(mesh, eye, scale, visible, ready).map((l) => l.count);
  expect(counts(1, 15)).toEqual([0, 0, 0, 6]);
  expect(counts(1, 7)).toEqual([0, 0, 6, 0]);
  expect(counts(1, 15)).toEqual([0, 0, 0, 6]);
  expect(counts(2, 15)).toEqual([0, 0, 1, 5]);
  expect(counts(1, 15, [{ first: 2, count: 3 }])).toEqual([0, 0, 0, 3]);
  expect(counts(1, 15, [{ first: 1, count: 1 }])).toEqual([0, 0, 0, 1]);
  expect(counts(1, 15, [])).toEqual([0, 0, 0, 0]);
});

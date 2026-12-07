import { expect, test } from "bun:test";
import type { StreetStreamView } from "../src/explore/streaming/street-priority";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetShadowDecalReceiverGroupTriangles } from "../src/explore/lighting/street-shadow-constants";
import {
  collectStreetShadowReceivers,
  streetCanopyReceiverBounds,
  streetDecalReceiverBounds,
  streetShadowReceiverFootprints,
  trimStreetShadowInstanceRanges,
  type StreetShadowReceiverJob,
} from "../src/explore/lighting/street-shadow-receivers";
import type { StreetDepthTiles } from "../src/explore/webgpu/street-webgpu-occlusion";

const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, fov: 90, aspect: 1 };
const tiles: StreetDepthTiles = {
  width: 24,
  height: 24,
  columns: 1,
  values: new Float32Array([0.88]),
};
const axes = [
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [1, 0, 0, 0],
];

test("shadow range trimming keeps interior holes and removes proven ends", () => {
  const a = { first: 10, count: 10 };
  const b = { first: 40, count: 10 };
  expect(
    trimStreetShadowInstanceRanges([a, b], 60, [
      { first: 0, count: 11 },
      { first: 11, count: 2 },
      { first: 15, count: 1 },
      { first: 18, count: 24 },
      { first: 48, count: 4 },
    ]),
  ).toEqual({
    retained: [
      { first: 13, count: 5 },
      { first: 42, count: 6 },
    ],
    omitted: [
      { first: 10, count: 3 },
      { first: 18, count: 2 },
      { first: 40, count: 2 },
      { first: 48, count: 2 },
    ],
  });
  expect(trimStreetShadowInstanceRanges(undefined, 5, [{ first: 0, count: 5 }])).toEqual({
    retained: [],
    omitted: [{ first: 0, count: 5 }],
  });
  expect(trimStreetShadowInstanceRanges([a], 60, [{ first: 12, count: 2 }])).toBeUndefined();
  expect(
    trimStreetShadowInstanceRanges([a], 60, [
      { first: 0, count: 5 },
      { first: 3, count: 1 },
    ]),
  ).toBeUndefined();
});

test("keeps shadow casters aligned with camera receivers and exceptional receivers", () => {
  const check = streetShadowReceiverFootprints(camera, tiles, tiles.values, [[8, 5, 0, 9, 6, 1]])?.(
    axes,
    2048,
    "near",
  );
  expect(check?.([5, -0.5, 0, 6, 0.5, 1])).toBe(false);
  expect(check?.([5, 4, 0, 6, 4.5, 1])).toBe(true);
  expect(check?.([5, 5.7, 0, 6, 5.8, 1])).toBe(false);
  expect(check?.([6, 9, 0, 5, 10, 1])).toBe(false);
});

test("distant shadow receiver bounds include their larger normal offset", () => {
  const footprint = streetShadowReceiverFootprints(camera, tiles, tiles.values, [
    [8, 5, 0, 9, 6, 1],
  ]);
  expect(footprint?.(axes, 2048, "near")?.([5, 6.06, 0, 6, 6.07, 1])).toBe(true);
  expect(footprint?.(axes, 1024, "distant")?.([5, 6.06, 0, 6, 6.07, 1])).toBe(false);
  expect(footprint?.(axes, 1024, "distant")?.([5, 6.2, 0, 6, 6.21, 1])).toBe(true);
});

test("fails open for unknown camera depth, projection or exceptional bounds", () => {
  expect(streetShadowReceiverFootprints(camera, tiles, new Float32Array([1]), [])).toBeUndefined();
  expect(
    streetShadowReceiverFootprints(camera, tiles, tiles.values, [[0, 0, NaN, 1, 1, 1]]),
  ).toBeUndefined();
  expect(
    streetShadowReceiverFootprints(camera, tiles, tiles.values, [])?.([], 2048, "near"),
  ).toBeUndefined();
});

test("canopy receiver bounds extend the posed card by the shader's depth displacement", () => {
  const mesh = {
    vertices: new Float32Array([1, 2, 3, 0]),
    appearance: { uv: new Float32Array([2, 0]) },
    instances: {
      affine: true,
      poses: new Float32Array([10, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0]),
    },
  } as unknown as StreetChunk;
  const bounds = streetCanopyReceiverBounds(mesh);
  expect(bounds?.raster[3]).toBeGreaterThan(12 + 4 * Math.SQRT2);
  expect(bounds?.shaded[3]).toBeGreaterThan(bounds!.raster[3] + 4);
  expect(bounds?.shaded[0]).toBeLessThan(bounds!.raster[0] - 4);
  mesh.instances!.poses[3] = NaN;
  expect(streetCanopyReceiverBounds(mesh)).toBeUndefined();
});

test("tile bounds keep independent canopy pose groups separate", () => {
  const pose = (x: number) => [x, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0];
  const mesh = {
    vertices: new Float32Array([0, 0, 0, 0]),
    appearance: { uv: new Float32Array([1, 0]) },
    instances: {
      affine: true,
      poses: new Float32Array([...pose(0), ...pose(100)]),
      tiles: [
        { first: 0, count: 1 },
        { first: 1, count: 1 },
      ],
    },
  } as unknown as StreetChunk;
  const bounds = streetCanopyReceiverBounds(mesh)!;
  expect(bounds.groups).toHaveLength(2);
  expect(bounds.groups[0].raster[3]).toBeLessThan(bounds.groups[1].raster[0]);
  expect(bounds.groups[1].shaded).toEqual(bounds.poseBounds(1).shaded);
  mesh.instances!.tiles![1].first = 0;
  expect(streetCanopyReceiverBounds(mesh)?.groups).toHaveLength(1);
});

test("decal receiver groups use the indexed triangles within the span", () => {
  const repeated = Array.from({ length: streetShadowDecalReceiverGroupTriangles }, () => [
    0, 1, 2,
  ]).flat();
  const mesh = {
    vertices: new Float32Array([
      0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 100, 0, 0, 0, 101, 0, 0, 0, 101, 1, 0, 0,
    ]),
    indices: new Uint16Array([3, 4, 5, ...repeated, 3, 4, 5]),
  } as unknown as StreetChunk;
  expect(streetDecalReceiverBounds(mesh, 3, repeated.length + 3)).toEqual([
    [0, 0, 0, 1, 1, 0],
    [100, 0, 0, 101, 1, 0],
  ]);
  mesh.indices[4] = 9;
  expect(streetDecalReceiverBounds(mesh, 3, repeated.length)).toBeUndefined();
});

test("a cloned receiver job preserves placed and indexed decal bounds", () => {
  const placed: StreetShadowReceiverJob["decalFallback"][number] = [2, 0, 0, 3, 1, 1];
  const job: StreetShadowReceiverJob = {
    camera,
    tiles,
    confirmed: tiles.values,
    canopy: [],
    decalFallback: [placed],
    cachedDecals: [],
    decals: [
      {
        vertices: new Float32Array([4, 0, 0, 0, 5, 0, 0, 0, 5, 1, 0, 0]),
        indices: new Uint16Array([0, 1, 2]),
        ranges: [{ first: 0, count: 3, bounds: [4, 0, 0, 5, 1, 0] }],
      },
    ],
  };
  const first = collectStreetShadowReceivers(structuredClone(job))!;
  expect(first.exceptional).toEqual([placed, [4, 0, 0, 5, 1, 0]]);
  const cached = { ...job, decals: [], cachedDecals: first.decalGroups.flat() };
  expect(collectStreetShadowReceivers(structuredClone(cached))?.exceptional).toEqual(
    first.exceptional,
  );
  const turned = { ...camera, yaw: Math.PI };
  expect(collectStreetShadowReceivers({ ...cached, camera: turned })?.exceptional).toEqual(
    collectStreetShadowReceivers({ ...job, camera: turned })?.exceptional,
  );
  job.canopy.push({ vertices: new Float32Array() });
  expect(collectStreetShadowReceivers(structuredClone(job))).toBeUndefined();
});

import { expect, test } from "bun:test";
import { finishStreetWorldFrame } from "../src/explore/world/street-world-composite.hot";
import type { StreetWorld } from "../src/explore/world/street-world";

type Frame = Parameters<typeof finishStreetWorldFrame>[0];

// Stop after terrain fills so no occlusion data or device is needed.
function fillPass(ready: "pending" | "unpacked" | "packed", legacy = false) {
  const blocks: number[] = [];
  const fallback: number[][] = [];
  const triangles: number[][] = [];
  const chunk = { mesh: { id: "terrain", origin: [0, 0, 0] } };
  const texture = {};
  const gpu = {};
  const fills = [0, 3, 9, 15, 21].map((first) => ({ chunk, gpu, first, count: 3, texture }));
  const next = { mesh: { id: "next", origin: [0, 0, 0] } };
  fills.push({ chunk: next, gpu, first: 36, count: 3, texture });
  const stop = new Error("after terrain");
  const preview: Partial<NonNullable<Frame["preview"]>> = {
    flushOrderedMeshBatch() {},
    drawTerrainRanges(_mesh, ranges) {
      blocks.push(ranges.length);
      return ready === "packed";
    },
    draw(mesh, first, count) {
      fallback.push([first, count]);
      return mesh.id === "next" || ready === "unpacked";
    },
    captureFocusCutouts() {
      throw stop;
    },
  };
  const world = {
    drawTriangles(_gpu: unknown, first: number, count: number) {
      triangles.push([first, count]);
    },
  };
  const inputs = {
    fills,
    preview,
    groundDraws: 0,
    drawLegacyOpaque: legacy,
    coveredOverviewCells: new Map(),
    visibility: { interiorClips: new Map() },
    finishTerrainCellBatch() {},
    useInteriorClip() {},
    cullBackFaces() {},
    useFoliageLighting() {},
    useDetailNormal() {},
    uniform: () => null,
  };
  expect(() => finishStreetWorldFrame.call(world as StreetWorld, inputs as Frame)).toThrow(stop);
  return { blocks, fallback, triangles, draws: inputs.groundDraws };
}

const ranges = [
  [0, 6],
  [9, 3],
  [15, 3],
  [21, 3],
  [36, 3],
];
test("a missing terrain texture tries the native ranges once, then proceeds to the next chunk", () => {
  expect(fillPass("pending")).toEqual({ blocks: [4], fallback: ranges, triangles: [], draws: 1 });
});
test("terrain fills keep packed and individual native draws", () => {
  expect(fillPass("packed")).toEqual({ blocks: [4], fallback: [[36, 3]], triangles: [], draws: 2 });
  expect(fillPass("unpacked")).toEqual({ blocks: [4], fallback: ranges, triangles: [], draws: 5 });
});
test("all original ranges remain available for legacy terrain fallback", () => {
  const result = fillPass("pending", true);
  expect(result.triangles).toEqual([
    [0, 3],
    [3, 3],
    [9, 3],
    [15, 3],
    [21, 3],
  ]);
  expect(result.draws).toBe(6);
});

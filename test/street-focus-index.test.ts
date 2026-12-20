import { expect, test } from "bun:test";
import { StreetFocusTriangleRange } from "../src/explore/streaming/street-focus-index";
import { streetCenterSurface } from "../src/explore/streaming/street-priority";
import { streetStreamingFocus } from "../src/explore/streaming/street-streaming-constants";
import { streetCameraClipDepths } from "../src/explore/view/street-camera-projection.hot";
import { streetNearPlane } from "../src/explore/world/street-grid";
import { StreetWorld } from "../src/explore/world/street-world";
import type { StreetDrawSpan } from "../src/explore/world/street-world-types";

type Triangle = readonly [number, number, number, number, number, number, number, number, number];

function geometry(triangles: readonly Triangle[]) {
  const vertices = Float32Array.from(
    triangles.flatMap((t) => [t[0], t[1], t[2], 0, t[3], t[4], t[5], 0, t[6], t[7], t[8], 0]),
  );
  const indices = Uint16Array.from({ length: triangles.length * 3 }, (_, i) => i);
  return { vertices, indices };
}

const view = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1, fov: 70 };
const panel = (x: number, left: number, right: number): Triangle => [
  x,
  left,
  -1,
  x,
  right,
  -1,
  x,
  (left + right) / 2,
  1,
];

test("focus triangle ranges match the full ray through a doorway and at an overhang", () => {
  const count = streetStreamingFocus.minimumIndexedTriangles;
  const scene = [
    panel(1, -4, 4), // Excluded by the span's index offset.
    ...Array.from({ length: count }, (_, index) =>
      panel(2, index % 2 ? 1 : -5, index % 2 ? 5 : -1),
    ),
    panel(7, -3, 3),
    [4, -2, 2, 8, 2, 2, 8, -2, 2] as const,
  ];
  const { vertices, indices } = geometry(scene);
  const first = 3;
  const length = indices.length - first;
  const index = new StreetFocusTriangleRange(vertices, indices, first, length);
  for (const [x, y] of [
    [0, 0],
    [0.72, 0],
    [0, 0.68],
    [-0.5, 0.9],
    [0.65, -0.46],
  ]) {
    const ray = streetCenterSurface(view, x, y);
    for (const [minimum, limit] of [
      [0.1, Infinity],
      [4, 30],
      [0.1, 5],
      [7, 7.001],
    ]) {
      expect(index.depth(ray, limit, minimum)).toBe(
        ray.depth(vertices, indices, first, length, limit, minimum),
      );
    }
  }
  expect(index.depth(streetCenterSurface(view), Infinity)).toBe(7);
});

test("focus triangle ranges preserve depth under scaled, sheared and mirrored poses", () => {
  const count = streetStreamingFocus.minimumIndexedTriangles;
  const { vertices, indices } = geometry([
    ...Array.from({ length: count }, (_, i) => panel(3, 4 + (i % 5), 10 + (i % 5))),
    panel(2, -2, 2),
  ]);
  const index = new StreetFocusTriangleRange(vertices, indices, 0, indices.length);
  const rigid = new Float32Array([5, 0, 0, 0, 0, 0, 1, 2, 3]);
  const affine = new Float32Array([8, 0, 0, -2, 0.5, 0, 0, 1.5, 0.25, 0, 0, 2, 0, 0, 0, 0]);
  for (const offset of [0, -0.12, 0.12, -0.38, 0.38]) {
    const cameraRay = streetCenterSurface(view, offset);
    for (const local of [cameraRay.rigidPose(rigid, 0)!, cameraRay.affinePose(affine, 0)!])
      expect(index.depth(local, Infinity)).toBe(
        local.depth(vertices, indices, 0, indices.length, Infinity),
      );
  }
  const cameraRay = streetCenterSurface(view);
  expect(index.depth(cameraRay.rigidPose(rigid, 0)!, Infinity)).toBe(9);
  expect(index.depth(cameraRay.affinePose(affine, 0)!, Infinity)).toBe(4);
});

test("flat focus trees visit every leaf of uneven spans and skip incomplete triangles", () => {
  const leaf = streetStreamingFocus.triangleLeafSize;
  for (const size of [leaf * 3, leaf * 4 + 1, leaf * 7 - 1, leaf * 11 + 7]) {
    const faces = [panel(0.5, -10, 10)];
    for (let i = 0; i < size; i++) {
      const y = (Math.floor(i / leaf) - 5) * 2;
      faces.push(panel(20 + (i % leaf), y - 0.9, y + 0.9));
    }
    faces.push(panel(1, -10, 10));
    const { vertices, indices } = geometry(faces);
    const words = Uint32Array.from(indices);
    const length = size * 3 + 2;
    const index = new StreetFocusTriangleRange(vertices, words, 3, length);
    index.depth(streetCenterSurface(view), Infinity);
    for (let group = 0; group < Math.ceil(size / leaf); group++) {
      const yaw = Math.atan2((group - 5) * 2, 20);
      const ray = streetCenterSurface({ ...view, yaw });
      const expected = ray.depth(vertices, words, 3, length, Infinity);
      expect(expected).toBeFinite();
      expect(index.depth(ray, Infinity)).toBe(expected);
      expect(index.depth(ray, 10)).toBe(10);
    }
  }
});

test("center focus skips masked spans and preserves the opaque span index across placements", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const faces = [1, 2, 3, 4, 6];
  for (const instanced of [false, true]) {
    const spans: StreetDrawSpan[] = faces.map((x, index) => ({
      first: index * 3,
      count: 3,
      texture: String(x),
      textureBounds: [x, -1, -1, x, 1, 1],
      overlay: index === 0,
      water: index === 1,
      cutout: index === 2,
    }));
    const chunk = world.locate({
      id: "surface",
      kind: "prop",
      origin: [0, 0, 0],
      ...geometry(faces.map((x) => panel(x, -1, 1))),
      bounds: [1, -1, -1, 18, 1, 1],
      appearance: { uv: new Float32Array(faces.length * 6), spans },
      instances: instanced
        ? { poses: new Float32Array([12, 0, 0, 0, 0, 0, 1, 1, 1, 2, 0, 0, 0, 0, 0, 1, 1, 1]) }
        : undefined,
    });
    world.textureProjector(view);
    const candidates = world.centerSurfaceCandidates([chunk]);
    const ray = streetCenterSurface(view);
    const result = world.closestCenterSurface(candidates, ray, 0);
    expect(result?.span).toBe(spans[3]);
    expect(result?.depth).toBe(instanced ? 6 : 4);
    expect(world.closestCenterSurface(candidates, ray, 0)).toBe(result);
  }
});

test("a partial cutout match keeps the centre and a settled readback restores the other hits", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const span = { first: 0, count: 3, texture: "leaves", cutout: true };
  const chunk = world.locate({
    id: "screen",
    kind: "prop",
    origin: [0, 0, 0],
    ...geometry([panel(2, -10, 10)]),
    bounds: [2, -10, -1, 2, 10, 1],
    appearance: { uv: new Float32Array(6), spans: [span] },
  });
  const depth = streetCameraClipDepths(view).scale - streetNearPlane / 2;
  const tiles = {
    width: 801,
    height: 801,
    columns: 1,
    values: new Float32Array(1),
    focus: new Float32Array(streetStreamingFocus.surfaceSamples.length).fill(depth),
  };
  const draws = new Map([[chunk, [{ first: 0, count: 3 }]]]);
  const partial = world.matchFocusCutouts(view, [chunk], draws, tiles, true);
  expect(partial[0]?.span).toBe(span);
  expect(partial.filter(Boolean)).toHaveLength(1);
  const complete = world.matchFocusCutouts(view, [chunk], draws, tiles, false);
  expect(complete[0]?.span).toBe(span);
  expect(complete[1]?.span).toBe(span);
  expect(complete[2]?.span).toBe(span);
});

import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import { streetCanopyShadowPriority } from "../src/explore/foliage/street-canopy-shadow-priority";
import { hiddenExteriorFoliage } from "../src/explore/foliage/street-indoor-foliage";
import {
  streetCenterSurface,
  streetFrustum,
  streetGeometryFrustum,
  streetScreenBounds,
  streetScreenProjector,
  streetTerrainFrustum,
  type StreetStreamView,
} from "../src/explore/streaming/street-priority";
import { streetStreamingFocus } from "../src/explore/streaming/street-streaming-constants";
import {
  streetWebgpuProjection,
  streetReversedDepthProjection,
  streetCameraClipDepths,
} from "../src/explore/view/street-camera-projection.hot";
import { sameStreetOcclusionView } from "../src/explore/webgpu/street-webgpu-occlusion";
import { visibleInteriorRooms, type InteriorScene } from "../src/explore/world/street-interior";
import { StreetWorld } from "../src/explore/world/street-world";
import type { Chunk } from "../src/explore/world/street-world-types";

const level: StreetStreamView = {
  eye: [0, 0, 0],
  yaw: 0,
  pitch: 0,
  aspect: 16 / 9,
  fov: 90,
  farPlane: 150,
};
const rolled = { ...level, roll: Math.PI / 2 };
const high: Bounds = [24, -0.2, 31, 25, 0.2, 31.2];
const side: Bounds = [24, -31.2, -0.2, 25, -31, 0.2];

function screen(view: StreetStreamView) {
  const m = streetWebgpuProjection(view);
  return (x: number, y: number, z: number) => {
    const clip = (i: number) => m[i] * x + m[i + 4] * y + m[i + 8] * z + m[i + 12];
    return [clip(0) / clip(3), clip(1) / clip(3)] as const;
  };
}

test("camera, packed tiles and terrain use the same rotated side planes", () => {
  for (const [view, visible, hidden] of [
    [level, side, high],
    [rolled, high, side],
  ] as const) {
    const frustum = streetFrustum(view);
    for (const inside of [frustum, streetGeometryFrustum(view), streetTerrainFrustum(view)]) {
      expect(inside(visible)).toBeTrue();
      expect(inside(hidden)).toBeFalse();
    }
    expect(frustum.contains(visible)).toBeTrue();
    expect(frustum.visibleTile(Float64Array.of(...hidden, ...visible), Infinity, 6)).toBeTrue();
    expect(streetCanopyShadowPriority(view, 31, [0, 0, 1])(high) > 0).toBe(view === rolled);
  }
});

test("screen bounds and streaming focus rays match the WebGPU clip transform", () => {
  const bounds: Bounds = [23, -4, 3, 27, 3, 8];
  for (const [roll, aspect] of [
    [0, 16 / 9],
    [Math.PI / 2, 16 / 9],
    [-Math.PI / 3, 0.75],
    [Math.PI, 1],
  ]) {
    const view = { ...level, eye: [1, 2, 3] as const, roll, aspect, yaw: 0.2, pitch: -0.15 };
    const project = screen(view);
    const corners = Array.from({ length: 8 }, (_, i) =>
      project(bounds[i & 1 ? 3 : 0], bounds[i & 2 ? 4 : 1], bounds[i & 4 ? 5 : 2]),
    );
    const xs = corners.map(([x]) => x),
      ys = corners.map(([, y]) => y);
    const expected = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    for (const actual of [
      streetScreenBounds(bounds, view),
      streetScreenProjector(view)(bounds),
      streetScreenProjector(view, true)(bounds),
    ])
      expected.forEach((value, i) => expect(actual?.[i]).toBeCloseTo(value, 5));
    for (const [x, y] of streetStreamingFocus.surfaceSamples) {
      const [dx, dy, dz] = streetCenterSurface(view, x, y).direction;
      const [a, b] = project(view.eye[0] + dx * 20, view.eye[1] + dy * 20, view.eye[2] + dz * 20);
      expect(a).toBeCloseTo(x, 5);
      expect(b).toBeCloseTo(y, 5);
    }
  }
});

test("roll changes refresh the plan, streaming camera and projected bounds", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const plan = (camera: StreetStreamView) =>
    world.visibleChunks(camera, streetFrustum(camera), true);
  const first = plan(level);
  const flat = { ...level, roll: 0 };
  expect(plan(flat)).toBe(first);
  expect(sameStreetOcclusionView(level, flat)).toBeTrue();
  expect(sameStreetOcclusionView(level, rolled)).toBeFalse();
  expect(plan(rolled)).not.toBe(first);
  expect(world.textureProjector(rolled)).not.toBe(world.textureProjector(level));
  const published: StreetStreamView[] = [];
  world.reportView = (view) => published.push(view);
  for (const camera of [level, flat, rolled]) world.update(0, 0, false, camera);
  expect(published.map((view) => view.roll ?? 0)).toEqual([0, Math.PI / 2]);
});

test("an aperture outside the unrolled frame can reveal a room and its distant foliage", () => {
  const room: Bounds = [-2, -2, -2, 2, 2, 2];
  const scene: InteriorScene = {
    id: "rooms",
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    bounds: room,
    rooms: [room, room],
    portals: [
      {
        from: 0,
        to: 1,
        plane: [1, 0, 0, -10],
        corners: [
          [10, -1, 11],
          [10, -1, 14],
          [10, 1, 14],
          [10, 1, 11],
        ],
      },
    ],
  };
  expect(visibleInteriorRooms(scene, level, [0]).has(1)).toBeFalse();
  const openings = visibleInteriorRooms(scene, rolled, [0]).get(1);
  expect(openings).toHaveLength(1);
  const hidden = hiddenExteriorFoliage(
    { bounds: room, scene, openings: openings! },
    rolled,
    1920,
    1080,
  );
  expect(hidden?.(high)).toBeFalse();
  expect(hidden?.([24, -1, 5, 25, 1, 6])).toBeTrue();
});

test("a garage control follows its projected position when the view is rolled", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.rollers.set("door", {
    mesh: { roller: { anchor: [6, 0, 7], back: [1, 0, 0], radius: 0.4, travel: 0, up: [0, 0, 1] } },
  } as Chunk);
  world.rollerOccluded = () => false;
  expect(world.rollerButton(level)).toBeUndefined();
  const actual = world.rollerButton(rolled);
  const [x, y] = screen(rolled)(6, 0, 7);
  expect(actual?.id).toBe("door");
  expect(actual?.x).toBeCloseTo((x + 1) * 50, 5);
  expect(actual?.y).toBeCloseTo((1 - y) * 50, 5);
});

test("close-up bounds, focus rays and depth buffers use the active near plane", () => {
  const bounds: Bounds = [0.09, -0.01, -0.01, 0.1, 0.01, 0.01];
  for (const roll of [0, 0.3]) {
    const view = { ...level, roll, farPlane: 1000 };
    const macro = { ...view, nearPlane: 0.05 };
    expect(sameStreetOcclusionView(view, macro)).toBe(false);
    for (const [camera, visible] of [
      [view, false],
      [macro, true],
    ] as const) {
      const expected = streetScreenBounds(bounds, camera);
      expect(Boolean(expected)).toBe(visible);
      expect(streetScreenProjector(camera, true)(bounds)).toEqual(expected);
      expect(Boolean(streetCenterSurface(camera).intersects(bounds, 1))).toBe(visible);
      const standard = streetWebgpuProjection(camera);
      const reversed = streetReversedDepthProjection(camera);
      const { near, far } = streetCameraClipDepths(camera);
      for (const d of [near, 0.09, far]) {
        const z = standard[2] + standard[14] / d;
        const reverse = reversed[2] + reversed[14] / d;
        expect(z + reverse).toBeCloseTo(1, 5);
        if (d === near) expect(reverse).toBeCloseTo(1, 5);
        if (d === far) expect(reverse).toBeCloseTo(0, 6);
        if (d === 0.09) expect(reverse < 1).toBe(visible);
      }
    }
  }
});

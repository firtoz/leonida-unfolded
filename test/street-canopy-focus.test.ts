import { expect, test } from "bun:test";
import { nativeCanopyModel } from "../src/explore/foliage/street-canopy-atlas";
import {
  streetCanopyCardDepth,
  streetCanopyFocusPlacement,
} from "../src/explore/foliage/street-canopy-focus";
import {
  streetImposterExtentLayout,
  streetImposterShapeMode,
} from "../src/explore/foliage/street-imposter-constants";
import { streetCenterSurface } from "../src/explore/streaming/street-priority";

const eye = [0, 0, 0] as const;
const model = nativeCanopyModel(
  { textures: [0n, 0n, 0n], center: [9, 0, 0], radius: 2, axis: 2 },
  "fixture",
)!;

test("canopy cards intersect the posed camera-facing plane at scene depth", () => {
  const ray = streetCenterSurface({ eye, yaw: 0, pitch: 0, aspect: 1 });
  const pose = new Float32Array([4, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0]);
  const local = ray.affinePose(pose, 0)!;
  const shape = { mode: streetImposterShapeMode.full };
  expect(streetCanopyCardDepth(local.eye, local.direction, model, 0, shape, 21, 23)).toBe(22);
  expect(streetCanopyCardDepth(local.eye, local.direction, model, 0, shape, 23, 25)).toBe(25);
  expect(streetCanopyCardDepth(eye, [1, 1, 0], model, 0, shape, 8, 10)).toBe(10);
});

test("canopy depth honors crop extents, individual bands and packed draw ranges", () => {
  const layout = streetImposterExtentLayout;
  const canopyExtents = new Uint8Array(layout.views * layout.viewBytes);
  for (let view = 0; view < layout.views; view++) {
    const start = view * layout.viewBytes;
    canopyExtents.set([0, 255, 64, 192], start);
    for (let band = 0; band < layout.bands; band++)
      canopyExtents.set(
        band === 4 ? [160, 192] : [64, 192],
        start + layout.bandsOffsetBytes + band * 2,
      );
  }
  const mesh = { ...model, canopyExtents, packedSlodCenter: [0, 0, 0] as const };
  const ray = [1, 0, 0] as const;
  expect(
    streetCanopyCardDepth(eye, ray, mesh, 0, { mode: streetImposterShapeMode.crop }, 8, 10),
  ).toBe(9);
  expect(
    streetCanopyCardDepth(eye, ray, mesh, 0, { mode: streetImposterShapeMode.bands }, 8, 10),
  ).toBe(10);
  const overhead = nativeCanopyModel(
    { textures: [0n, 0n, 0n], center: [0, 0, 9], radius: 2, axis: 2 },
    "overhead",
  )!;
  expect(
    streetCanopyCardDepth(
      eye,
      [0, 0, 1],
      { ...overhead, canopyExtents },
      0,
      { mode: streetImposterShapeMode.crop },
      8,
      10,
    ),
  ).toBe(9);
  const pose = new Float32Array([20, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 40, 15, 5, 60]);
  expect(
    streetCanopyFocusPlacement(mesh, pose, 0, eye, { mode: streetImposterShapeMode.full }),
  ).toBe(true);
  expect(
    streetCanopyFocusPlacement(mesh, pose, 0, [10, 0, 0], { mode: streetImposterShapeMode.full }),
  ).toBe(false);
});

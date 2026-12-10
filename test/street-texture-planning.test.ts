import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import {
  streetScreenBounds,
  streetScreenMipSide,
  streetScreenProjector,
} from "../src/explore/streaming/street-priority";

test("a reused camera projector preserves fractional view bounds and mip choices", () => {
  const view = {
    eye: [1, -3, 2] as const,
    yaw: 0.15,
    pitch: -0.25,
    aspect: 1.7,
    fov: 38,
    pixelHeight: 720,
  };
  const project = streetScreenProjector(view);
  const boxes: Bounds[] = [
    [10, 0, -1, 13, 2, 3],
    [180, 7, -1, 183, 9, 3],
    [0, -5, -3, 4, 5, 5],
  ];
  for (const bounds of boxes) {
    expect(project(bounds)).toEqual(streetScreenBounds(bounds, view));
    expect(streetScreenMipSide(bounds, view, 512, project)).toEqual(
      streetScreenMipSide(bounds, view, 512),
    );
  }
  expect(project(boxes[2])).toBeUndefined();
});

test("pairing the corner basis keeps exact projected boxes and near-plane rejection", () => {
  const view = { eye: [1, 2, -3] as const, yaw: 0, pitch: 0, aspect: 1.7, fov: 73 };
  for (let index = 0; index < 256; index++) {
    const camera = {
      ...view,
      yaw: (index * Math.PI) / 64,
      pitch: (Math.sin(index) * Math.PI) / 3,
    };
    const x = Math.cos(index) * 20;
    const y = Math.sin(index) * 20;
    const z = Math.cos(index * 2) * 4;
    const bounds: Bounds = [x, y, z, x + 3, y + 4, z + 5];
    const expected = streetScreenProjector(camera)(bounds);
    expect(streetScreenProjector(camera, true)(bounds)).toEqual(expected);
  }
});

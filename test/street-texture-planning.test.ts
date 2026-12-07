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

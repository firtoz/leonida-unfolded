import { expect, test } from "bun:test";
import type { Bounds } from "../src/native-spatial";
import { allowsStreetGeometry, streetFrustum, streetScreenMipSide } from "../src/street-priority";

const view = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1.5, pixelHeight: 900 };

test("a hidden geometry read becomes eligible when the camera turns toward it", () => {
  const bounds: Bounds = [-20, -1, -1, -18, 1, 1];
  const reverse = { ...view, yaw: Math.PI };
  const job = { bounds: [bounds] };
  expect(allowsStreetGeometry(job, { view, visible: streetFrustum(view) })).toBe(false);
  expect(
    allowsStreetGeometry(job, {
      view: reverse,
      visible: streetFrustum(reverse),
      occludes: () => true,
    }),
  ).toBe(false);
  expect(allowsStreetGeometry(job, { view: reverse, visible: streetFrustum(reverse) })).toBe(true);
});

test("projected size chooses detail and material mips before reads", () => {
  const bounds: Bounds = [120, -3, -3, 124, 3, 3];
  const zoomed = { ...view, fov: 15 };
  const detail = { bounds: [bounds], detail: bounds, minimumPixels: 48 };
  expect(allowsStreetGeometry(detail, { view, visible: streetFrustum(view) })).toBe(false);
  expect(allowsStreetGeometry(detail, { view: zoomed, visible: streetFrustum(zoomed) })).toBe(true);
  expect(streetScreenMipSide(bounds, view, 512)).toBe(128);
  expect(streetScreenMipSide(bounds, zoomed, 512)).toBe(512);
  expect(streetScreenMipSide([0, -3, -3, 4, 3, 3], view, 512)).toBe(512);
});

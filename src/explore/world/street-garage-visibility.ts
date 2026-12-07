import type { Bounds } from "../../map/native-spatial";
import type { StreetStreamView } from "../streaming/street-priority";
import { streetWebgpuOcclusion } from "../webgpu/street-webgpu-constants";
import { streetOpaqueOccluder, type StreetDepthTiles } from "../webgpu/street-webgpu-occlusion";

export const streetGarageDepthOwners = [
  "native:20ae06010-374", // Main garage shell.
  "native:20ae06010-a4", // Opaque floor proxy.
] as const;
export const streetGarageBookmarkEye = [-240.387, -1206.047, 2.926] as const;
const scopeRadiusMeters = 32;
const altitudeToleranceMeters = 5;

export function streetGarageOcclusionView(
  camera: StreetStreamView,
  origin: readonly [number, number, number] = [0, 0, 0],
) {
  const [x, y, z] = camera.eye;
  return (
    camera.farPlane !== undefined &&
    Number.isFinite(camera.farPlane) &&
    camera.farPlane > 0 &&
    Math.abs(z + origin[2] - streetGarageBookmarkEye[2]) <= altitudeToleranceMeters &&
    Math.hypot(
      x + origin[0] - streetGarageBookmarkEye[0],
      y + origin[1] - streetGarageBookmarkEye[1],
    ) <= scopeRadiusMeters
  );
}

export function streetGarageOccluder(camera: StreetStreamView, tiles: StreetDepthTiles) {
  return tiles.solid && streetOpaqueOccluder(camera, tiles, true);
}

export function isGarageViewCovered({ width, height, columns, solid }: StreetDepthTiles) {
  const { tilePixels } = streetWebgpuOcclusion;
  return Boolean(
    solid &&
    width > 0 &&
    height > 0 &&
    columns === Math.ceil(width / tilePixels) &&
    solid.length === columns * Math.ceil(height / tilePixels) &&
    solid.every((depth) => depth >= 0 && depth < 1),
  );
}

export function keepNeighborhoodGarageTexture(
  eye: StreetStreamView["eye"],
  [left, bottom, low, right, top, high]: Bounds,
) {
  return (
    Math.hypot(
      Math.max(left - eye[0], eye[0] - right, 0),
      Math.max(bottom - eye[1], eye[1] - top, 0),
      Math.max(low - eye[2], eye[2] - high, 0),
    ) < streetWebgpuOcclusion.minimumObjectDepthMeters
  );
}

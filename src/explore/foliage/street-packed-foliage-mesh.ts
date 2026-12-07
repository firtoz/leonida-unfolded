import { streetAffineInstanceLayout } from "../world/street-instance-layout";
import type { StreetChunk } from "../assets/street-mesh";

export function samePackedFoliage(
  before: StreetChunk,
  after: StreetChunk,
  worldOrigin: readonly [number, number, number],
) {
  if (
    !before.packedSlodCenter ||
    !after.packedSlodCenter ||
    !before.geometryKey ||
    before.geometryKey !== after.geometryKey ||
    before.vegetation !== after.vegetation ||
    before.origin.some((value, index) => value !== after.origin[index]) ||
    before.packedSlodCenter.some((value, index) => value !== after.packedSlodCenter![index])
  )
    return false;
  const a = before.instances,
    b = after.instances;
  if (
    !a?.tiles ||
    !b?.tiles ||
    a.poses.length !== b.poses.length ||
    a.tiles.length !== b.tiles.length
  )
    return false;
  for (let i = 0; i < a.tiles.length; i++) {
    const old = a.tiles[i],
      fresh = b.tiles[i];
    if (
      old.first !== fresh.first ||
      old.count !== fresh.count ||
      old.bounds.some((value, axis) => value !== fresh.bounds[axis])
    )
      return false;
  }
  // The installed buffer has already been rebased by locate().
  const [dx, dy, dz] = after.origin.map((value, axis) => value - worldOrigin[axis]);
  const { strideFloats } = streetAffineInstanceLayout;
  for (let at = 0; at < a.poses.length; at += strideFloats) {
    if (
      a.poses[at] !== Math.fround(b.poses[at] + dx) ||
      a.poses[at + 1] !== Math.fround(b.poses[at + 1] + dy) ||
      a.poses[at + 2] !== Math.fround(b.poses[at + 2] + dz)
    )
      return false;
    for (let component = 3; component < strideFloats; component++)
      if (a.poses[at + component] !== b.poses[at + component]) return false;
  }
  return true;
}

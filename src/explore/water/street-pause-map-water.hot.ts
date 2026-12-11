import type { StreetFrameWaterDraw } from "../world/street-world-frame-types";

export function preferAuthoredWater(water: StreetFrameWaterDraw[], allowExactNear = false) {
  if (!water.some(({ mesh }) => mesh.pauseMapWater)) return water;
  const authored = water.filter(({ mesh, ocean }) => !ocean && !mesh.pauseMapWater);
  if (!authored.length) return water;
  return water.filter((entry) => {
    const {
      mesh,
      bounds: [left, bottom, , right, top],
    } = entry;
    const preview = mesh.pauseMapWater;
    if (!preview) return true;
    const owners = authored.filter(
      ({ bounds: [l, b, , r, t] }) => left < r && right > l && bottom < t && top > b,
    );
    if (!owners.length) return true;
    if (
      !allowExactNear ||
      !entry.directWaterPreview ||
      entry.clip ||
      mesh.instances ||
      entry.first + entry.count > preview.directFootprintIndices ||
      owners.some(({ mesh, clip }) => clip || mesh.instances || mesh.kind !== "water")
    )
      return false;
    // Any static draw in the same unmasked water pass already has precedence
    // here, including authored overlay geometry without typed inland metadata.
    // The backend keeps the exact admitted triangle ranges from these owners.
    // A missing owner must preserve the coarse fallback decision until it uploads.
    entry.nativeWaterOwners = owners.map(({ mesh }) => mesh);
    return true;
  });
}

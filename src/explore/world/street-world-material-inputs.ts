import type {
  StaticMaterialLayers,
  StaticLayerDetail,
  StreetRoomMaterial,
} from "../assets/street-mesh";
import {
  authoredDiffusePrefix,
  materialMaskChainPrefix,
  terrainTexturePrefix,
} from "../terrain/street-terrain-material";

export function staticLayerTextures(layers: StaticMaterialLayers) {
  const diffuse =
    layers.normals || layers.secondaryScale
      ? authoredDiffusePrefix
      : terrainTexturePrefix + "diffuse:";
  const [, , mask0, mask1] = layers.textures;
  return layers.textures.map(
    (key, index) =>
      (index < 2
        ? diffuse
        : index === 4 && key !== mask0 && key !== mask1
          ? terrainTexturePrefix + "layer-control:"
          : materialMaskChainPrefix) + key,
  );
}
export function staticDetailSlice(
  detail: StaticLayerDetail | undefined,
  maskIndex: number | null | undefined,
  allowRemap: boolean,
) {
  if (!detail) return;
  const [, , , , slice, remap] = detail;
  if (remap && !allowRemap) return;
  return slice ?? (maskIndex == null ? undefined : (remap?.[maskIndex] ?? maskIndex));
}
const roomGlassRoles = [
  "diffuse",
  "room-glass",
  "material-mask",
  "material-mask",
  "material-mask",
] as const;
export function roomGlassTextures(glass: NonNullable<StreetRoomMaterial["glass"]>) {
  return glass.textures.map(
    (key, index) => terrainTexturePrefix + roomGlassRoles[index] + ":" + key,
  );
}

type RoomOptics = NonNullable<StreetRoomMaterial["optics"]>;
const roomTextureKeys = new WeakMap<RoomOptics, readonly string[]>();
export function roomSurfaceTextures(optics: RoomOptics): readonly string[] {
  const cached = roomTextureKeys.get(optics);
  if (cached) return cached;
  // Both color layers need their own alpha at mip zero. The mask textures
  // contain linear data even when the corresponding colors use sRGB.
  const keys = optics.textures.map(
    (key, i) => (i < 2 ? authoredDiffusePrefix : materialMaskChainPrefix) + key,
  );
  if (optics.coatingTint) keys.push(materialMaskChainPrefix + optics.coatingTint);
  roomTextureKeys.set(optics, keys);
  return keys;
}

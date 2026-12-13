import { findTextureDescriptor } from "../../map/layers";
import { linearBc16 } from "../../textures/texture";
import { terrainVegetationNoise as field } from "./street-material-constants";
import type { StreetSystemTextures } from "./street-system-textures.disk";
import { decodeBc7Level } from "./street-texture-decode-memory";

// The terrain shader samples this field at mip zero. It lives in the system
// dictionary alongside the wind field, outside the per-sector material pool.
export async function readTerrainNoise({ metadata, readSlice }: StreetSystemTextures) {
  const { width, height, depth, format, dimension, layout, start, elements } =
    findTextureDescriptor(metadata, field.name);
  const blocks = (field.side / field.blockSide) ** 2;
  if (
    width !== field.side ||
    height !== field.side ||
    depth !== 1 ||
    dimension !== field.dimension ||
    format !== field.format ||
    layout !== field.tileMode ||
    start < 0 ||
    elements !== blocks
  )
    return;
  const length = blocks * field.blockBytes;
  const tiled = await readSlice(start, start + length);
  if (tiled.byteLength !== length) return;
  const image = await decodeBc7Level({ width, height, blocks: linearBc16(tiled, width, height) });
  return new Uint8Array(image.rgba.buffer, image.rgba.byteOffset, image.rgba.byteLength);
}

import { findTextureDescriptor } from "../../map/layers";
import { blockOffset } from "../../textures/texture";
import type { StreetSystemTextures } from "../materials/street-system-textures.disk";
import { streetMotionField as field } from "./street-wind-constants";

export async function readStreetMotionField({ metadata, readSlice }: StreetSystemTextures) {
  const { width, height, layout, depth, format, dimension, start, elements } =
    findTextureDescriptor(metadata, field.name);
  if (
    width !== field.width ||
    height !== field.height ||
    layout !== field.tileMode ||
    format !== field.format ||
    depth !== 1 ||
    dimension !== field.dimension ||
    start < 0
  )
    return;
  const stride = field.tileSide;
  const padded = width * Math.ceil(height / stride) * stride;
  if (elements < padded) return;
  const source = await readSlice(start, start + padded * field.texelBytes);
  if (source.byteLength !== padded * field.texelBytes) return;
  return untileStreetMotionField(source);
}

// Keep the original BGRA byte order. The WebGPU texture reads linear UNORM
// values and handles the channel order without a second copy.
export function untileStreetMotionField(source: Uint8Array) {
  const { width, height, texelBytes } = field;
  const pixels = new Uint8Array(width * height * texelBytes);
  for (let y = 0, to = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = blockOffset(x, y, width, texelBytes);
      for (let c = 0; c < texelBytes; c++) pixels[to++] = source[from + c];
    }
  }
  return pixels;
}

import type { StreetBlockTexture, StreetTextureImage } from "../terrain/street-terrain-material";
import { staticDetailSliceLayout } from "./street-material-constants";

// For 8-bit green the clamped floor(g * 16 / 255) is exactly the high
// nibble. Linear interpolation cannot cross a slice boundary if every
// texel in every mip is in the same bin.
export function uniformMaskSlice(rgba: Uint8ClampedArray, expected?: number): number | null {
  const { greenSliceShift } = staticDetailSliceLayout;
  const slice = expected ?? rgba[1] >>> greenSliceShift;
  for (let i = 1; i < rgba.length; i += 4) if (rgba[i] >>> greenSliceShift !== slice) return null;
  return rgba.length ? slice : null;
}

export function decodedMaskSlice(image: StreetTextureImage): number | null {
  const slice = uniformMaskSlice(image.rgba);
  if (slice !== null && image.authoredMips)
    for (const mip of image.authoredMips)
      if (uniformMaskSlice(mip.rgba, slice) === null) return null;
  return slice;
}

export async function classifiedMaskBlocks(
  chain: StreetBlockTexture,
  classify: (
    level: StreetBlockTexture["levels"][number],
    expected?: number,
  ) => Promise<number | null>,
): Promise<StreetBlockTexture> {
  const { maskSlice, levels } = chain;
  if (
    maskSlice === null ||
    (maskSlice !== undefined &&
      Number.isInteger(maskSlice) &&
      maskSlice >= 0 &&
      maskSlice < staticDetailSliceLayout.indexCount)
  )
    return chain;

  // Reject mixed masks as soon as two different bins are seen. Start at
  // the smallest mip, but require agreement all the way through the base.
  let slice: number | undefined;
  for (let i = levels.length - 1; i >= 0; i--) {
    const next = await classify(levels[i], slice);
    if (next === null) return { ...chain, maskSlice: null };
    slice = next;
  }
  return { ...chain, maskSlice: slice };
}

import type { StreetTerrainInput, StreetTerrainSampleImage } from "./street-terrain-material";

function shareImage(image: StreetTerrainSampleImage): StreetTerrainSampleImage {
  if (!(image.rgba.buffer instanceof ArrayBuffer)) return image;
  const rgba = new Uint8ClampedArray(new SharedArrayBuffer(image.rgba.byteLength));
  rgba.set(image.rgba);
  return { width: image.width, height: image.height, rgba };
}

export function shareTerrainInput(image: StreetTerrainInput): StreetTerrainInput {
  try {
    return {
      ...shareImage(image),
      authoredMips: image.authoredMips?.map(shareImage),
      baseLevelOnly: image.baseLevelOnly,
    };
  } catch {
    return image;
  }
}

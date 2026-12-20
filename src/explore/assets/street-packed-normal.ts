import { streetPlacedNormals as encoding } from "./street-drawable-constants";
import type { AppearanceBuilder } from "./street-mesh-types";

export function octahedralDirection(x: number, y: number, out: Float64Array) {
  const z = 1 - Math.abs(x) - Math.abs(y);
  if (z < 0) {
    const folded = (1 - Math.abs(y)) * Math.sign(x);
    y = (1 - Math.abs(x)) * Math.sign(y);
    x = folded;
  }
  out[0] = x;
  out[1] = y;
  out[2] = z;
}

const longMask = (1 << encoding.longBits) - 1;
const shortMask = (1 << encoding.shortBits) - 1;

// Skyline meshes can store three unsigned 10-bit components mapped to
// [-1, 1]. The upper two bits are independent of the normal direction.
export function xyzNormal(packed: number, out: Float64Array) {
  const half = longMask * 0.5;
  out[0] = (packed & longMask) / half - 1;
  out[1] = ((packed >>> encoding.longBits) & longMask) / half - 1;
  out[2] = ((packed >>> (2 * encoding.longBits)) & longMask) / half - 1;
}

export function packedNormal(packed: number, out: Float64Array) {
  // The high bit selects a 10:10 normal plus tangent angle, or an 8:8
  // normal followed by a separate 7:7 octahedral tangent.
  if (packed >>> 31)
    octahedralDirection(
      (packed & longMask) / (longMask * 0.5) - 1,
      ((packed >>> encoding.longBits) & longMask) / (longMask * 0.5) - 1,
      out,
    );
  else
    octahedralDirection(
      (packed & shortMask) / (shortMask * 0.5) - 1,
      ((packed >>> encoding.shortBits) & shortMask) / (shortMask * 0.5) - 1,
      out,
    );
}

// Host uploads may still be needed for small shapes and devices that cannot
// fit the packing dispatch. The instance placement follows this decode.
export function expandPlacedNormals(words: Uint32Array) {
  const result = new Int16Array(words.length * 3);
  const direction = new Float64Array(3);
  let previous = -1;
  for (let i = 0, at = 0; i < words.length; i++, at += 3) {
    const word = words[i];
    if (word === previous) {
      result[at] = result[at - 3];
      result[at + 1] = result[at - 2];
      result[at + 2] = result[at - 1];
      continue;
    }
    previous = word;
    packedNormal(word, direction);
    const x = direction[0],
      y = direction[1],
      z = direction[2];
    const factor = encoding.signedScale / Math.sqrt(x * x + y * y + z * z);
    result[at] = Math.round(x * factor);
    result[at + 1] = Math.round(y * factor);
    result[at + 2] = Math.round(z * factor);
  }
  return result;
}

export function collectPlacedNormals(appearance: AppearanceBuilder, count: number) {
  const ranges = appearance.placedNormals;
  if (!ranges?.length) return;
  let end = 0;
  const complete = ranges.every(({ first, words }) => {
    if (first !== end) return false;
    end += words.length;
    return true;
  });
  if (
    complete &&
    end === count &&
    !appearance.normals?.length &&
    count >= encoding.minimumVertices
  ) {
    const packed = new Uint32Array(count);
    for (const { first, words } of ranges) packed.set(words, first);
    return packed;
  }
  // Material analysis or an auxiliary stream can require a decoded segment.
  // Merge the remaining ranges with it in the original signed layout.
  const decoded = (appearance.normals ??= []);
  for (const { first, words } of ranges)
    decoded.push({ first, values: expandPlacedNormals(words) });
}

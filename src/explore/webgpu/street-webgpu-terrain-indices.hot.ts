import type { StreetChunk } from "../assets/street-mesh";
import { terrainIndexExtent } from "../terrain/street-terrain-index-bounds";
import type { StreetTerrainIndexRange } from "./street-webgpu-terrain-batch.hot";

// Batches and the material table revisit the same source spans on each
// selection. The indices are immutable. A replacement gets its own cache,
// and a different length at the same offset replaces the old result.
const rangeExtents = new WeakMap<
  StreetChunk["indices"],
  Map<number, { count: number; low: number; high: number }>
>();

export function terrainRangeExtent(
  { indices, terrainIndexBounds }: StreetChunk,
  { first, count }: StreetTerrainIndexRange,
) {
  let extents = rangeExtents.get(indices);
  if (!extents) rangeExtents.set(indices, (extents = new Map()));
  const cached = extents.get(first);
  if (cached?.count === count) return cached;
  const { low, high } = terrainIndexExtent(indices, first, count, terrainIndexBounds);
  const extent = { count, low, high };
  extents.set(first, extent);
  return extent;
}

export function terrainIndexScratch(
  batch: { indices: GPUBuffer; indexScratch?: Uint32Array<ArrayBuffer> },
  count: number,
) {
  if (!batch.indexScratch || batch.indexScratch.length < count) {
    const capacity = batch.indices.size / Uint32Array.BYTES_PER_ELEMENT;
    batch.indexScratch = new Uint32Array(Math.min(capacity, 2 ** Math.ceil(Math.log2(count))));
  }
  return batch.indexScratch;
}

// Keep the GPU's common prefix. A common suffix is reusable only when it
// still starts at the same byte offset. Uint16 writes need whole words,
// so include adjacent ranges up to a word boundary on either side.
export function terrainIndexPatch<T>(
  previous: readonly T[] | undefined,
  previousCount: number,
  inputs: readonly T[],
  indexCount: number,
  same: (a: T, b: T) => boolean,
  countOf: (input: T) => number,
  alignment = 1,
) {
  let start = 0;
  let end = inputs.length;
  let offset = 0;
  let limit = indexCount;
  if (previous) {
    while (start < end && start < previous.length && same(previous[start], inputs[start])) {
      offset += countOf(inputs[start++]);
    }
    if (start === end) return { start, end, offset, count: 0 };
    while (offset % alignment) offset -= countOf(inputs[--start]);
    if (previousCount === indexCount) {
      let oldEnd = previous.length;
      while (end > start && oldEnd > start && same(previous[oldEnd - 1], inputs[end - 1])) {
        limit -= countOf(inputs[--end]);
        oldEnd--;
      }
      while (end < inputs.length && limit % alignment) limit += countOf(inputs[end++]);
    }
  }
  return { start, end, offset, count: limit - offset };
}

export function sameTerrainIndexRange(a: StreetTerrainIndexRange, b: StreetTerrainIndexRange) {
  return a.first === b.first && a.count === b.count;
}

export function terrainRangeCount(range: StreetTerrainIndexRange) {
  return range.count;
}

export function writeTerrainIndexPatch(
  device: GPUDevice,
  uploads: () => GPUCommandEncoder,
  buffer: GPUBuffer,
  original: GPUBuffer,
  indices: Uint16Array | Uint32Array,
  ranges: readonly StreetTerrainIndexRange[],
  patch: ReturnType<typeof terrainIndexPatch>,
) {
  const width = indices.BYTES_PER_ELEMENT;
  const word = Uint32Array.BYTES_PER_ELEMENT;
  const { start, end, offset, count } = patch;
  let copy = Boolean(original.usage & GPUBufferUsage.COPY_SRC);
  if (width !== word) {
    for (let i = start; copy && i < end; i++) {
      const range = ranges[i];
      copy = (range.first * width) % word === 0 && (range.count * width) % word === 0;
    }
  }
  // Use a single path per patch. Queue writes run before the encoded
  // copies, and an odd Uint16 range can share a word with its neighbour.
  if (copy) {
    const encoder = uploads();
    let to = offset * width;
    for (let i = start; i < end; i++) {
      const range = ranges[i];
      const bytes = range.count * width;
      encoder.copyBufferToBuffer(original, range.first * width, buffer, to, bytes);
      to += bytes;
    }
    return;
  }
  const data = new Uint8Array(Math.ceil((count * width) / word) * word);
  let to = 0;
  for (let i = start; i < end; i++) {
    const range = ranges[i];
    const bytes = range.count * width;
    data.set(new Uint8Array(indices.buffer, indices.byteOffset + range.first * width, bytes), to);
    to += bytes;
  }
  device.queue.writeBuffer(buffer, offset * width, data);
}

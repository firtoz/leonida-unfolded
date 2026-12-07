import { streetTerrainIndexBlockSize as blockSize } from "../streaming/street-streaming-constants";

type Indices = Uint16Array | Uint32Array;

export function prepareTerrainIndexBounds(indices: Indices) {
  const blocks = Math.floor(indices.length / blockSize);
  if (!blocks) return;
  const bounds = new Uint32Array(blocks * 2);
  for (let block = 0; block < blocks; block++) {
    const { low, high } = terrainIndexExtent(indices, block * blockSize, blockSize);
    bounds[block * 2] = low;
    bounds[block * 2 + 1] = high;
  }
  return bounds;
}

export function terrainIndexExtent(
  indices: Indices,
  first: number,
  count: number,
  bounds?: Uint32Array,
) {
  let low = Infinity;
  let high = -1;
  const end = first + count;
  let next = first;
  if (bounds) {
    const aligned = Math.min(end, Math.ceil(first / blockSize) * blockSize);
    for (; next < aligned; next++) {
      const index = indices[next];
      low = Math.min(low, index);
      high = Math.max(high, index);
    }
    const fullEnd = Math.min(Math.floor(end / blockSize), bounds.length / 2);
    for (let block = next / blockSize; block < fullEnd; block++, next += blockSize) {
      low = Math.min(low, bounds[block * 2]);
      high = Math.max(high, bounds[block * 2 + 1]);
    }
  }
  for (; next < end; next++) {
    const index = indices[next];
    low = Math.min(low, index);
    high = Math.max(high, index);
  }
  return { low, high };
}

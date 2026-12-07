import assert from "node:assert/strict";
import { test } from "bun:test";
import { streetTerrainIndexBlockSize as blockSize } from "../src/explore/streaming/street-streaming-constants";
import {
  prepareTerrainIndexBounds,
  terrainIndexExtent,
} from "../src/explore/terrain/street-terrain-index-bounds";

test("worker-prepared terrain bounds preserve exact results for clipped and merged spans", () => {
  for (const Index of [Uint16Array, Uint32Array]) {
    const indices = Index.from({ length: blockSize * 4 + 19 }, (_, i) => (i * 13_333) % 78_001);
    const bounds = prepareTerrainIndexBounds(indices);
    assert.ok(bounds);
    for (const first of [0, 3, blockSize - 1, blockSize, blockSize + 1, blockSize * 4 + 1])
      for (const count of [0, 1, 17, blockSize - 1, blockSize + 13, indices.length - first]) {
        if (first + count > indices.length) continue;
        assert.deepEqual(
          terrainIndexExtent(indices, first, count, bounds),
          terrainIndexExtent(indices, first, count),
        );
      }
  }
  assert.equal(prepareTerrainIndexBounds(new Uint16Array(blockSize - 1)), undefined);
});

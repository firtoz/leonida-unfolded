import assert from "node:assert/strict";
import { test } from "bun:test";
import { StreetWebgpuPreview } from "../src/street-webgpu-preview";
import { terrainArrayLayerBytes } from "../src/street-webgpu-terrain-batch";
import {
  streetWebgpuOrderedMeshBatch as layout,
  streetWebgpuTerrainCellBatch as cells,
} from "../src/street-webgpu-constants";

test("visible instance packing keeps submitted order and protects earlier span draws", () => {
  const uploads: number[][] = [];
  const gpu = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    frame: 4,
    geometryUploadBytes: 0,
    geometryBytes: 64,
    residency: { geometryBytes: 128 },
    device: {
      queue: {
        writeBuffer: (_buffer: unknown, _offset: number, data: Float32Array) =>
          uploads.push([...data]),
      },
    },
  });
  const buffer = { size: 64 };
  const geometry = { visiblePoses: { frame: 3, ranges: [], count: 0, buffer } };
  const poses = new Float32Array([0, 10, 1, 11, 2, 12, 3, 13]);
  const ranges = [
    { first: 2, count: 1 },
    { first: 0, count: 1 },
  ];
  const packed = gpu.packVisiblePoses(geometry, poses, 2, ranges);
  assert.equal(packed.count, 2);
  assert.deepEqual(uploads, [[2, 12, 0, 10]]);
  assert.equal(gpu.packVisiblePoses(geometry, poses, 2, ranges), packed);
  assert.equal(gpu.packVisiblePoses(geometry, poses, 2, [...ranges].reverse()), undefined);
  assert.equal(uploads.length, 1);
});

test("texture arrays account for whole compressed blocks in the final mips", () => {
  assert.equal(
    terrainArrayLayerBytes({ width: 8, height: 8, mips: 4, format: "bc1-rgba-unorm" }),
    56,
  );
  assert.equal(
    terrainArrayLayerBytes({ width: 8, height: 8, mips: 4, format: "bc7-rgba-unorm" }),
    112,
  );
});

test("ordered mesh material rows preserve the bank while remapping a shared layer", () => {
  const arrays = Array.from({ length: layout.textureBanks }, (_, i) => ({
    width: 8 << i,
    height: 8,
    format: "bc1-rgba-unorm",
    mips: 1,
    sources: [{ texture: {}, mip: 0 }],
  }));
  const resident = arrays.map((array) => ({
    shape: [array.format, array.width, array.height, array.mips].join("/"),
    references: 1,
    capacity: 2,
    sources: [{ texture: {}, mip: 0 }, array.sources[0]],
  }));
  const gpu = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    orderedMeshPages: new Set(resident),
    textureBytes: 0,
    orderedMeshTextureBytes: 0,
    residentTextureLimit: () => Infinity,
  });
  const blocks = arrays.map((_, bank) => ({ material: bank << layout.bankShift }));
  assert.deepEqual(
    gpu.prepareOrderedMeshPages({ arrays, vertexBlocks: blocks }, () => {
      throw Error("Resident layers should not be uploaded again");
    }),
    resident,
  );
  assert.deepEqual(
    blocks.map(({ material }) => [
      material >> cells.layerShift,
      (material >> layout.bankShift) & layout.bankMask,
    ]),
    arrays.map((_, bank) => [1, bank]),
  );
  assert.ok(resident.every((page) => page.references === 2));
});

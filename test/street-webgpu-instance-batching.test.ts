import assert from "node:assert/strict";
import { test } from "bun:test";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import { streetGarageBookmarkEye } from "../src/explore/world/street-garage-visibility";
import { terrainArrayLayerBytes } from "../src/explore/webgpu/street-webgpu-terrain-batch.hot";
import {
  streetWebgpuGeometryUploadBytesPerFrame,
  streetWebgpuOrderedMeshBatch as layout,
  streetWebgpuTerrainCellBatch as cells,
} from "../src/explore/webgpu/street-webgpu-constants";

test("visible instance packing keeps submitted order and protects earlier span draws", () => {
  const uploads: number[][] = [];
  const gpu = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    frame: 4,
    instanceDrawStats: { uploadedBytes: 0, uploads: 0, hits: 0, savedDraws: 0 },
    visiblePoseRevision: 0,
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
  Object.defineProperty(gpu, "usesAsyncInstancePreparation", { value: false });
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

test("worker packing keeps original ranges pending and never uploads with a fast camera", () => {
  const uploads: number[][] = [];
  const stats = { uploadedBytes: 0, uploads: 0, hits: 0, savedDraws: 0 };
  let staged = 0;
  let requestedRedraw = 0;
  let ready: { data: Float32Array } | undefined;
  const gpu = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    frame: 4,
    geometryUploadBytes: 0,
    geometryBytes: 64,
    residency: { geometryBytes: 128 },
    instanceDrawStats: stats,
    instancePreparation: {
      get: () => ready,
      consume: () => {
        ready = undefined;
      },
      stage: () => staged++,
    },
    prepareInstancesThisFrame: true,
    instancePreparationWake: () => requestedRedraw++,
    visiblePoseRevision: 0,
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
  const previous = rendererReview.asyncInstanceRanges;
  rendererReview.asyncInstanceRanges = true;
  try {
    gpu.geometryUploadBytes = streetWebgpuGeometryUploadBytesPerFrame;
    assert.equal(gpu.packVisiblePoses(geometry, poses, 2, ranges), undefined);
    assert.equal(staged, 1);
    assert.deepEqual(uploads, []);
    ready = { data: Float32Array.from([2, 12, 0, 10]) };
    assert.equal(gpu.packVisiblePoses(geometry, poses, 2, ranges), undefined);
    assert.equal(requestedRedraw, 1);
    assert.equal(staged, 1);
    assert.deepEqual(uploads, []);
    gpu.geometryUploadBytes = 0;
    gpu.prepareInstancesThisFrame = false;
    assert.equal(gpu.packVisiblePoses(geometry, poses, 2, ranges), undefined);
    assert.deepEqual(uploads, []);
    gpu.prepareInstancesThisFrame = true;
    const packed = gpu.packVisiblePoses(geometry, poses, 2, ranges);
    assert.equal(packed.count, 2);
    assert.equal(packed.revision, 1);
    assert.equal(ready, undefined);
    assert.deepEqual(uploads, [[2, 12, 0, 10]]);
    assert.equal(gpu.packVisiblePoses(geometry, poses, 2, [...ranges].reverse()), undefined);
    gpu.prepareInstancesThisFrame = false;
    assert.equal(gpu.packVisiblePoses(geometry, poses, 2, ranges), packed);
    assert.deepEqual(stats, { uploadedBytes: 16, uploads: 1, hits: 1, savedDraws: 2 });
  } finally {
    rendererReview.asyncInstanceRanges = previous;
  }
});

test("garage-only instance preparation follows the world-space scope and stops at exit", () => {
  let stops = 0;
  const gpu = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    instancePreparation: { stop: () => stops++ },
    prepareInstancesThisFrame: true,
    instanceMotionSample: { frame: 7, time: 10 },
    previousInstanceView: {},
  });
  const origin = streetGarageBookmarkEye;
  const camera = { eye: [1, 1, 0], yaw: 0, pitch: 0, aspect: 1, farPlane: 100 };
  const outside = { ...camera, eye: [40, 0, 0] };
  const { asyncInstanceRanges, garageInstanceRanges } = rendererReview;
  rendererReview.asyncInstanceRanges = false;
  rendererReview.garageInstanceRanges = true;
  try {
    gpu.updateInstancePreparationScope(camera, origin, true);
    assert.equal(gpu.usesAsyncInstancePreparation, true);
    assert.equal(gpu.garageInstancePreparation, true);
    gpu.updateInstancePreparationScope(outside, origin, true);
    assert.equal(gpu.usesAsyncInstancePreparation, false);
    assert.equal(stops, 1);
    assert.equal(gpu.prepareInstancesThisFrame, false);
    assert.equal(gpu.instanceMotionSample, undefined);
    assert.equal(gpu.previousInstanceView, undefined);
    gpu.updateInstancePreparationScope(outside, origin, true);
    assert.equal(stops, 1);
    gpu.updateInstancePreparationScope(camera, origin, true);
    assert.equal(gpu.usesAsyncInstancePreparation, true);
    gpu.updateInstancePreparationScope(camera, origin, false);
    assert.equal(gpu.usesAsyncInstancePreparation, false);
    assert.equal(stops, 2);
    rendererReview.asyncInstanceRanges = true;
    gpu.updateInstancePreparationScope(outside, origin, true);
    assert.equal(gpu.usesAsyncInstancePreparation, true);
    assert.equal(gpu.garageInstancePreparation, false);
    assert.equal(stops, 2);
    gpu.prepareInstancesThisFrame = true;
    gpu.previousInstanceView = { camera: outside, time: 10 };
    rendererReview.asyncInstanceRanges = false;
    rendererReview.garageInstanceRanges = false;
    gpu.updateInstancePreparationScope(outside, origin, true);
    assert.equal(stops, 3);
    assert.equal(gpu.prepareInstancesThisFrame, false);
    assert.equal(gpu.previousInstanceView, undefined);
  } finally {
    rendererReview.asyncInstanceRanges = asyncInstanceRanges;
    rendererReview.garageInstanceRanges = garageInstanceRanges;
  }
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

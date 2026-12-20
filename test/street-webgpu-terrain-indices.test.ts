import assert from "node:assert/strict";
import { test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import {
  streetWebgpuGeometryUploadBytesPerFrame as budget,
  streetWebgpuOverviewBatch as overview,
  streetWebgpuVertexLayout as vertex,
} from "../src/explore/webgpu/street-webgpu-constants";
import type {
  GpuGeometry,
  PreparedLayeredTerrain,
  ResidentTerrainBatch,
  ResidentTerrainTable,
} from "../src/explore/webgpu/street-webgpu-resources";
import {
  packTerrainBatchIndices,
  planTerrainCellBatch,
  residentTerrainBlock,
} from "../src/explore/webgpu/street-webgpu-terrain-batch.hot";
import type {
  StreetTerrainBatchInput,
  StreetTerrainIndexRange,
} from "../src/explore/webgpu/street-webgpu-terrain-batch.hot";
import { streetWebgpuTerrainPassesHot as terrain } from "../src/explore/webgpu/street-webgpu-terrain-passes.hot";
import { terrainRangeExtent } from "../src/explore/webgpu/street-webgpu-terrain-indices.hot";
import {
  planTerrainTable,
  type TerrainTableInput,
} from "../src/explore/webgpu/street-webgpu-terrain-table.hot";

function withBufferUsage(run: () => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  const texture = Object.getOwnPropertyDescriptor(globalThis, "GPUTextureUsage");
  Object.defineProperty(globalThis, "GPUTextureUsage", {
    configurable: true,
    value: { COPY_SRC: 1, COPY_DST: 2 },
  });
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { COPY_SRC: 1, COPY_DST: 2, VERTEX: 4, INDEX: 8, STORAGE: 16 },
  });
  try {
    run();
  } finally {
    if (texture) Object.defineProperty(globalThis, "GPUTextureUsage", texture);
    else Reflect.deleteProperty(globalThis, "GPUTextureUsage");
    if (original) Object.defineProperty(globalThis, "GPUBufferUsage", original);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
}

type Buffer = GPUBuffer & { bytes: Uint8Array<ArrayBuffer>; released: boolean };

// Model the upload ordering of submitStreetFrame. Queue writes update bytes
// immediately and copies run in order before the scene reads its indices.
function recordingDevice() {
  const writes: { buffer: Buffer; offset: number; size: number }[] = [];
  const copies: (() => void)[] = [];
  const buffer = (size: number, usage = 0) => {
    const result = {
      bytes: new Uint8Array(size),
      size,
      usage,
      released: false,
      destroy() {
        result.released = true;
      },
    };
    return result as Buffer;
  };
  function write(target: Buffer, offset: number, bytes: Uint8Array) {
    assert.ok(!target.released);
    assert.equal(offset % 4, 0);
    assert.equal(bytes.length % 4, 0);
    target.bytes.set(bytes, offset);
  }
  const device = {
    limits: { maxStorageBufferBindingSize: budget, maxBufferSize: budget },
    createBuffer: ({ size, usage }: GPUBufferDescriptor) => buffer(size, usage),
    createBindGroup: () => ({}),
    createCommandEncoder: () => ({
      copyBufferToBuffer(from: Buffer, start: number, to: Buffer, offset: number, size: number) {
        assert.ok(from.usage & GPUBufferUsage.COPY_SRC);
        assert.ok(to.usage & GPUBufferUsage.COPY_DST);
        assert.equal(start % 4, 0);
        assert.ok(start + size <= from.size);
        copies.push(() => {
          assert.ok(!from.released);
          write(to, offset, from.bytes.subarray(start, start + size));
        });
      },
    }),
    queue: {
      writeBuffer(
        target: Buffer,
        offset: number,
        data: Uint8Array | Uint32Array | ArrayBuffer,
        start = 0,
        size?: number,
      ) {
        const view = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
        const source = view.subarray(start, size === undefined ? undefined : start + size);
        write(target, offset, new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
        writes.push({ buffer: target, offset, size: source.byteLength });
      },
    },
  };
  function submit() {
    for (const copy of copies) copy();
    copies.length = 0;
  }
  return { buffer, device, writes, copies, submit };
}

test("terrain range patches preserve order for aligned and odd 16-bit boundaries", () => {
  withBufferUsage(() => {
    for (const Index of [Uint16Array, Uint32Array]) {
      const { buffer, device, copies, submit, writes } = recordingDevice();
      const indices = new Index(Array.from({ length: 49 }, (_, i) => i + 1)).subarray(1);
      const original = buffer(indices.byteLength, GPUBufferUsage.COPY_SRC);
      original.bytes.set(new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength));
      const mesh = { indices } as StreetChunk;
      const geometry: GpuGeometry = {
        vertices: buffer(0),
        indices: original,
        indexFormat: Index === Uint16Array ? "uint16" : "uint32",
        frame: 1,
        bytes: 0,
      };
      const state = {
        device,
        frame: 1,
        geometryBytes: 0,
        geometryUploadBytes: 0,
        terrainBatchesMayBuild: true,
        residency: { geometryBytes: budget },
        accountGeometryUpload(geometry: GpuGeometry, bytes: number) {
          geometry.bytes += bytes;
          state.geometryBytes += bytes;
        },
      };
      const pack = (ranges: StreetTerrainIndexRange[]) =>
        terrain.packTerrainIndices.call(
          state,
          geometry,
          mesh,
          ranges,
          ranges.reduce((sum, range) => sum + range.count, 0),
          "fillIndices",
        ) as Buffer | undefined;
      const head = { first: 0, count: 6 };
      const tail = { first: 36, count: 6 };
      const initial = [head, { first: 12, count: 6 }, tail];
      const packed = pack(initial)!;
      assert.equal(copies.length, 3);
      assert.equal(writes.length, 0);
      assert.equal(pack([head]), packed);
      assert.equal(pack([tail]), undefined);
      assert.equal(copies.length, 3);
      submit();
      state.frame++;
      assert.equal(pack([head, { first: 18, count: 6 }, tail]), packed);
      assert.equal(copies.length, 1);
      submit();
      state.frame++;
      assert.equal(pack([head, { first: 19, count: 6 }, tail]), packed);
      if (Index === Uint16Array) {
        assert.equal(copies.length, 0);
        assert.deepEqual(writes, [{ buffer: packed, offset: 12, size: 12 }]);
      } else {
        assert.equal(copies.length, 1);
        assert.equal(writes.length, 0);
      }
      submit();
      for (const left of [3, 6])
        for (const right of [3, 6])
          for (const count of [3, 6, 9])
            for (const first of [12, 15]) {
              state.frame++;
              const ranges = [
                { first: 0, count: left },
                { first, count },
                { first: 36, count: right },
              ];
              const next = pack(ranges)!;
              submit();
              const expected = ranges.flatMap(({ first, count }) => [
                ...indices.subarray(first, first + count),
              ]);
              assert.deepEqual([...new Index(next.bytes.buffer, 0, expected.length)], expected);
            }
      assert.ok(packed.released);
      assert.equal(state.geometryBytes, geometry.fillIndices!.buffer.size);
      state.frame++;
      state.terrainBatchesMayBuild = false;
      assert.equal(pack([tail, head]), undefined);
      state.terrainBatchesMayBuild = true;
      geometry.indices = buffer(indices.byteLength);
      const fallback = pack([tail, head])!;
      assert.equal(copies.length, 0);
      assert.deepEqual(
        [...new Index(fallback.bytes.buffer, 0, 12)],
        [...indices.subarray(36, 42), ...indices.subarray(0, 6)],
      );
    }
  });
});

test("table and cell batches patch just the changed middle and validate dirty blocks", () => {
  const { buffer, device, writes } = recordingDevice();
  const state = { device, frame: 7, geometryUploadBytes: budget - 12 };
  const meshes = Array.from(
    { length: 3 },
    () => ({ indices: new Uint16Array([0, 1, 2, 2, 1, 0]) }) as StreetChunk,
  );
  const indices = buffer(36);
  const values = new Uint32Array(indices.bytes.buffer);
  const inputs: TerrainTableInput[] = meshes.map((mesh) => ({
    mesh,
    vertices: buffer(0),
    material: { words: new Uint32Array(), textures: [] },
    projected: false,
    first: 0,
    count: 3,
  }));
  const plan = planTerrainTable(inputs, { banks: 1, layersPerBank: 8 });
  assert.ok(plan);
  const table = {
    frame: 6,
    inputs,
    indices,
    indexCount: 9,
    indexRevision: 0,
    materials: plan.materials,
    byVertices: plan.byVertices,
  } as unknown as ResidentTerrainTable;
  const initial = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const changed = [0, 1, 2, 5, 4, 3, 6, 7, 8];
  values.set(initial);
  const next = [inputs[0], { ...inputs[1], first: 3 }, inputs[2]];
  assert.ok(terrain.updateTerrainTableDraw.call(state, table, next));
  assert.equal(table.indexScratch?.length, 4);
  assert.deepEqual([...values], changed);
  assert.deepEqual(writes, [{ buffer: indices, offset: 12, size: 12 }]);
  assert.equal(state.geometryUploadBytes, budget);
  assert.ok(terrain.updateTerrainTableDraw.call(state, table, next.slice(0, 2)));
  assert.equal(table.indexCount, 6);
  assert.equal(writes.length, 1);
  state.geometryUploadBytes = 0;
  table.frame = state.frame;
  assert.equal(terrain.updateTerrainTableDraw.call(state, table, inputs), undefined);
  assert.equal(writes.length, 1);

  const cells: StreetTerrainBatchInput[] = inputs.map(({ mesh, vertices }) => ({
    mesh,
    vertices,
    texture: {} as GPUTexture,
    mip: 0,
    atlasIndex: 0,
    singleSided: false,
    ranges: [{ first: 0, count: 3 }],
  }));
  const batch = {
    indices,
    inputs: cells,
    indexCount: 9,
    indexRevision: 0,
    vertexBlocks: cells.map((input, i) => ({ input, offset: i * 3, first: 0, count: 3 })),
  } as unknown as ResidentTerrainBatch;
  values.set(initial);
  writes.length = 0;
  const selected = [cells[0], { ...cells[1], ranges: [{ first: 3, count: 3 }] }, cells[2]];
  assert.equal(terrain.updateTerrainCellBatchIndices.call(state, batch, selected), batch);
  assert.equal(batch.indexScratch?.length, 4);
  assert.deepEqual([...values], changed);
  assert.deepEqual(writes, [{ buffer: indices, offset: 12, size: 12 }]);
  batch.indexInputsDirty = true;
  batch.vertexBlocks = batch.vertexBlocks.slice(1);
  assert.equal(terrain.updateTerrainCellBatchIndices.call(state, batch, selected), undefined);
  assert.equal(writes.length, 1);
  assert.equal(batch.indexRevision, 1);
  const admitted = { input: cells[0], material: 0, offset: 9, first: 0, count: 3 };
  batch.vertexBlocks.push(admitted);
  assert.equal(residentTerrainBlock(batch.vertexBlocks, cells[0]), admitted);
});

test("terrain extent reuse distinguishes span length and replacement index buffers", () => {
  const mesh = {
    indices: new Uint16Array([6, 5, 7, 2, 5, 11]),
    terrainIndexBounds: new Uint32Array(),
  } as StreetChunk;
  const part = { first: 0, count: 3 };
  const extent = terrainRangeExtent(mesh, part);
  assert.deepEqual(extent, { count: 3, low: 5, high: 7 });
  assert.equal(terrainRangeExtent(mesh, { ...part }), extent);
  assert.deepEqual(terrainRangeExtent(mesh, { first: 0, count: 6 }), {
    count: 6,
    low: 2,
    high: 11,
  });
  assert.deepEqual(terrainRangeExtent(mesh, part), extent);
  const replacement = { ...mesh, indices: new Uint32Array([8, 9, 10]) };
  assert.deepEqual(terrainRangeExtent(replacement, part), { count: 3, low: 8, high: 10 });
});

test("base terrain batches copy and remap only each material's vertex interval", () => {
  withBufferUsage(() => {
    const { buffer, device, submit } = recordingDevice();
    const mesh = {
      indices: new Uint16Array([200, 202, 201, 4, 6, 5, 203, 201, 200]),
    } as StreetChunk;
    const source = buffer(300 * vertex.strideBytes, GPUBufferUsage.COPY_SRC);
    source.bytes.fill(10, 4 * vertex.strideBytes, 7 * vertex.strideBytes);
    const texture = {
      width: 32,
      height: 32,
      mipLevelCount: 1,
      format: "rgba8unorm",
      usage: GPUTextureUsage.COPY_SRC,
    } as GPUTexture;
    const input: StreetTerrainBatchInput = {
      mesh,
      vertices: source,
      texture,
      mip: 0,
      atlasIndex: 0,
      singleSided: false,
      ranges: [
        { first: 0, count: 3 },
        { first: 6, count: 3 },
      ],
    };
    const next = { ...input, ranges: [{ first: 3, count: 3 }] };
    const plan = planTerrainCellBatch([input, { ...next, texture: { ...texture } as GPUTexture }]);
    assert.ok(plan);
    assert.equal(plan.vertexBytes, 7 * vertex.strideBytes);
    const indices = new Uint32Array(plan.indexCount);
    packTerrainBatchIndices(indices, plan.draws);
    assert.deepEqual([...indices], [0, 2, 1, 3, 1, 0, 4, 6, 5]);
    assert.equal(residentTerrainBlock(plan.vertexBlocks, next), undefined);
    assert.equal(
      residentTerrainBlock(plan.vertexBlocks, {
        ...input,
        ranges: input.ranges.slice(1),
      }),
      plan.vertexBlocks[0],
    );

    // The same material becomes visible in another part of the source mesh.
    const vertices = buffer(plan.vertexBytes, GPUBufferUsage.COPY_DST);
    const batch = {
      inputs: [input],
      vertexBlocks: [plan.vertexBlocks[0]],
      vertexCount: 4,
      vertices,
      textures: [{ ...texture, depthOrArrayLayers: 1 }],
      arraySources: [[{ texture, mip: 0 }]],
      atlasOriginCount: 0,
      atlasOrigins: buffer(0),
      materials: buffer(plan.materialBytes),
    } as unknown as ResidentTerrainBatch;
    const state = {
      device,
      geometryUploadBytes: 0,
      textureUploadBytes: 0,
      vertexPacker: { flushBaseBatch() {} },
    };
    assert.equal(residentTerrainBlock(batch.vertexBlocks, next), undefined);
    assert.equal(
      terrain.appendTerrainCellBlock.call(state, batch, {
        ...next,
        kind: "batch",
        handle: {},
      } as Parameters<typeof terrain.appendTerrainCellBlock>[1]),
      true,
    );
    submit();
    assert.equal(batch.vertexCount, 7);
    assert.equal(residentTerrainBlock(batch.vertexBlocks, next)?.first, 4);
    assert.ok(vertices.bytes.subarray(4 * vertex.strideBytes).every((value) => value === 10));
    assert.equal(
      planTerrainCellBatch([
        { ...input, vertices: buffer(vertex.strideBytes, GPUBufferUsage.COPY_SRC) },
      ]),
      undefined,
    );
  });
});

test("a material miss keeps the next resident run available exactly once during movement", () => {
  withBufferUsage(() => {
    const { buffer } = recordingDevice();
    const vertices = buffer(0, GPUBufferUsage.COPY_SRC);
    const road = buffer(0, GPUBufferUsage.COPY_SRC);
    const mesh = { indices: new Uint16Array([0, 1, 2, 2, 1, 0, 0, 2, 1]) } as StreetChunk;
    const origin = [0, 0, 0] as const;
    const sampler = {};
    const texture = {} as GPUTexture;
    const inputs: TerrainTableInput[] = [0, 3, 6].map((first) => ({
      mesh,
      first,
      count: 3,
      vertices,
      road,
      projected: false,
      material: { words: new Uint32Array(), textures: [] },
    }));
    const resident = inputs.slice(1);
    const plan = planTerrainTable(resident, { banks: 1, layersPerBank: 8 });
    assert.ok(plan);
    const table = {
      frame: 1,
      origin,
      surfaceSampler: sampler,
      indexCount: 6,
      inputs: resident,
      materials: plan.materials,
      byVertices: plan.byVertices,
    };
    const layers = inputs.map(({ first, material }) => ({
      kind: "layered",
      mesh,
      first,
      count: 3,
      spans: 1,
      singleSided: false,
      atlasIndex: 0,
      geometry: { vertices, road },
      material: { texture },
      bindings: {
        surfaceSampler: sampler,
        views: [],
        tableRows: new WeakMap([[texture, material]]),
      },
    })) as unknown as PreparedLayeredTerrain[];
    const draws: string[] = [];
    const state = {
      ...terrain,
      worldOrigin: origin,
      frame: 2,
      terrainTableBatches: new Set([table]),
      terrainTableSurface: {},
      terrainTablePipeline: { variants: [{}, {}] },
      bindInteriorClip() {},
      bindAuxiliaryVertexBuffer() {},
      cameraBindings: () => ({}),
      createCameraBindings: () => ({}),
      pass: {
        setBindGroup() {},
        setPipeline() {},
        setVertexBuffer() {},
        setIndexBuffer() {},
        setStencilReference() {},
        drawIndexed(count: number) {
          draws.push("batch " + count);
        },
      },
      submitPreparedLayeredTerrain(layer: PreparedLayeredTerrain) {
        draws.push("layer " + layer.first);
      },
    };
    state.drawPartialTerrainCellBatch(
      [...layers, { kind: "fallback", paint: () => draws.push("fallback") }, ...layers.slice(1)],
      false,
    );
    assert.deepEqual(draws, ["layer 0", "batch 6", "fallback", "layer 3", "layer 6"]);
    assert.equal(table.frame, 2);
  });
});

test("overview spans retain order, inactive coverage rows and bounded allocations", () => {
  withBufferUsage(() => {
    const { buffer, device, writes, submit } = recordingDevice();
    const tile = (x: number) =>
      ({
        vertices: new Float32Array(12),
        indices: new Uint16Array([1, 2, 0]),
        origin: [x, 8, 0],
      }) as StreetChunk;
    const [a, b, c, d] = [10, 20, 30, 40].map(tile);
    const rendered: number[] = [];
    let bound: Buffer;
    const state = {
      ...terrain,
      device,
      frame: 0,
      geometryBytes: 0,
      geometryUploadBytes: 0,
      worldOrigin: [1, 2, 0],
      residency: { geometryBytes: budget },
      overviewBatchPipeline: { pipeline: {} },
      overviewBatch: undefined as { coverage: Buffer; indices: Buffer } | undefined,
      mesh: () => ({ vertices: buffer(3 * vertex.strideBytes, GPUBufferUsage.COPY_SRC) }),
      vertexPacker: { flushBaseBatch() {} },
      bindInteriorClip() {},
      bindAuxiliaryVertexBuffer() {},
      bindDrawSurface() {},
      fallback: {},
      pass: {
        setPipeline() {},
        setVertexBuffer() {},
        setBindGroup() {},
        setIndexBuffer(buffer: Buffer) {
          bound = buffer;
        },
        drawIndexed(count: number, instances = 1, first = 0) {
          assert.equal(instances, 1);
          rendered.push(...new Uint32Array(bound.bytes.buffer, first * 4, count));
        },
      },
    };
    const draw = (meshes: StreetChunk[], masks: number[]) => {
      writes.length = rendered.length = 0;
      state.frame++;
      state.geometryUploadBytes = 0;
      assert.ok(state.drawOverviewBatch(meshes, masks));
      submit();
    };
    const high = 0x80000001;
    draw([a, b, c], [1, high, 4]);
    const { coverage, indices } = state.overviewBatch!;
    const stride = overview.coverageStrideBytes;
    const words = new Uint32Array(coverage.bytes.buffer);
    const masks = () => [0, 1, 2, 3].map((row) => words[(row * stride) / 4 + 2]);
    assert.deepEqual(rendered, [1, 2, 0, 4, 5, 3, 7, 8, 6]);
    assert.deepEqual(masks(), [1, high, 4, 0]);
    assert.equal(state.drawOverviewBatch([b, c], [high, 4]), false);
    draw([c, a], [4, 1]);
    assert.deepEqual(rendered, [7, 8, 6, 1, 2, 0]);
    assert.equal(writes.length, 0);
    draw([a, d, c], [1, 8, 4]);
    assert.deepEqual(rendered, [1, 2, 0, 10, 11, 9, 7, 8, 6]);
    assert.deepEqual(
      writes.filter((write) => write.buffer === indices),
      [{ buffer: indices, offset: 36, size: 12 }],
    );
    assert.deepEqual(writes.at(-1), { buffer: coverage, offset: 3 * stride, size: stride });
    draw([a, c], [2, 0]);
    assert.deepEqual(writes, [{ buffer: coverage, offset: 0, size: 3 * stride }]);
    assert.deepEqual(masks(), [2, high, 0, 8]);
    draw([a, b, c, d], [2, high, 0, 8]);
    assert.equal(writes.length, 0);
    state.frame++;
    state.geometryUploadBytes = budget;
    assert.equal(state.drawOverviewBatch([a, b], [1, 2]), false);
    assert.deepEqual(masks(), [2, high, 0, 8]);
    draw([a, b], [2, 2]);
    assert.deepEqual(writes, [{ buffer: coverage, offset: stride, size: stride }]);
    draw([a, b], [2, 2]);
    assert.equal(writes.length, 0);
    draw([a, b], [2, 4]);
    assert.deepEqual(writes, [{ buffer: coverage, offset: stride, size: stride }]);
    state.worldOrigin[0]++;
    draw([a, b], [2, 2]);
    assert.ok(coverage.released && indices.released);
    assert.equal(new Float32Array(state.overviewBatch!.coverage.bytes.buffer)[0], 8);
    const current = state.overviewBatch;
    const dense = { ...c, indices: new Uint16Array([1, 2, 0, 2, 1, 0, 0, 1, 2]) };
    draw([a, dense], [2, 4]);
    assert.equal(state.overviewBatch, current);
    assert.deepEqual(rendered, [1, 2, 0, 7, 8, 6, 8, 7, 6, 6, 7, 8]);
    draw([b, a], [2, 2]);
    assert.equal(state.overviewBatch, current);
    assert.deepEqual(rendered, [4, 5, 3, 1, 2, 0]);
    state.releaseOverviewBatch();
    assert.equal(state.geometryBytes, 0);
  });
});

import assert from "node:assert/strict";
import { test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import {
  streetWebgpuDecalVertexLayout,
  streetWebgpuRoadVertexLayout,
  streetWebgpuVertexLayout,
  streetWebgpuVertexPacking,
} from "../src/explore/webgpu/street-webgpu-constants";
import {
  packOverviewTerrainCoverage,
  packOverviewTerrainIndices,
  planSeabedGeometryBatch,
} from "../src/explore/webgpu/street-webgpu-terrain-batch.hot";
import { streetWebgpuGeometryHot } from "../src/explore/webgpu/street-webgpu-geometry.hot";
import type { GeometryAdmission } from "../src/explore/webgpu/street-webgpu-geometry-admission.hot";
import type { GpuGeometry } from "../src/explore/webgpu/street-webgpu-resources";
import { StreetWebgpuVertexPacker } from "../src/explore/webgpu/street-webgpu-vertex-packing";

test("small terrain meshes retain separate blend, water and normal channels across adjacent vertices", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { COPY_SRC: 1, COPY_DST: 2, VERTEX: 4 },
  });
  try {
    const {
      strideBytes,
      terrainWetnessOffsetBytes,
      terrainNormalMaskOffsetBytes,
      decalBlendOffsetBytes,
    } = streetWebgpuRoadVertexLayout;
    const pack = (terrainControls?: Uint16Array<ArrayBuffer>) => {
      let bytes = new Uint8Array(0);
      const renderer = {
        geometryRoom: () => true,
        vertexPacker: { encodeRoad: () => undefined },
        accountGeometryUpload: () => {},
        device: {
          createBuffer: () => ({}),
          queue: {
            writeBuffer(_buffer: unknown, _offset: number, data: ArrayBuffer) {
              bytes = new Uint8Array(data);
            },
          },
        },
      };
      const mesh = {
        vertices: new Float32Array(12),
        decalBlend: Uint8Array.of(32, 4, 0),
        terrainControls,
      } as StreetChunk;
      type Geometry = Parameters<typeof streetWebgpuGeometryHot.ensureRoadGeometry>[0];
      assert.ok(streetWebgpuGeometryHot.ensureRoadGeometry.call(renderer, {} as Geometry, mesh));
      assert.equal(bytes.byteLength, 3 * strideBytes);
      const lane = (offset: number) => [0, 1, 2].map((i) => bytes[offset + i * strideBytes]);
      assert.deepEqual(lane(decalBlendOffsetBytes), [32, 4, 0]);
      return [lane(terrainWetnessOffsetBytes), lane(terrainNormalMaskOffsetBytes)];
    };
    assert.deepEqual(pack(Uint16Array.of(0xb100, 0x0080, 0x7cff)), [
      [0, 128, 255],
      [177, 0, 124],
    ]);
    assert.deepEqual(pack(), [
      [0, 0, 0],
      [0, 0, 0],
    ]);
  } finally {
    if (previous) Object.defineProperty(globalThis, "GPUBufferUsage", previous);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

test("base vertex flushes keep their inputs until the shared submission", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { COPY_SRC: 1, COPY_DST: 2, STORAGE: 4, VERTEX: 8 },
  });

  class Buffer {
    readonly data: Uint8Array;
    destroyed = false;
    constructor(readonly size: number) {
      this.data = new Uint8Array(size);
    }
    destroy() {
      this.destroyed = true;
    }
  }
  type Group = { entries: { resource: { buffer: Buffer } }[] };
  const commands: (() => void)[] = [];
  const inputWrites: Buffer[] = [];
  const device = {
    limits: { maxStorageBufferBindingSize: 1 << 24, maxComputeWorkgroupsPerDimension: 65535 },
    createShaderModule: () => ({}),
    createComputePipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
    createBuffer: ({ size }: { size: number }) => new Buffer(size),
    createBindGroup: (group: Group) => group,
    queue: {
      writeBuffer(buffer: Buffer, offset: number, data: ArrayBufferView) {
        inputWrites.push(buffer);
        buffer.data.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset);
      },
    },
  };
  const encoder = {
    beginComputePass() {
      let group: Group;
      return {
        setPipeline() {},
        setBindGroup(_index: number, bindings: Group) {
          group = bindings;
        },
        dispatchWorkgroups() {
          const [metadata, source, output] = group.entries.map(({ resource }) => resource.buffer);
          // Execute at submit time. For one mesh, the first position is the first source word.
          commands.push(() => {
            assert(!metadata.destroyed && !source.destroyed && !output.destroyed);
            output.data.set(source.data.subarray(0, Float32Array.BYTES_PER_ELEMENT));
          });
        },
        end() {},
      };
    },
    copyBufferToBuffer(
      source: Buffer,
      first: number,
      target: Buffer,
      offset: number,
      size: number,
    ) {
      commands.push(() => target.data.set(source.data.subarray(first, first + size), offset));
    },
  };

  try {
    const packer = await StreetWebgpuVertexPacker.create(device as unknown as GPUDevice);
    const encode = () => encoder as unknown as GPUCommandEncoder;
    const flush = (position: number, count: number) => {
      const vertices = new Float32Array(count * 4);
      vertices[0] = position;
      const output = packer.encodeBase(encode, { vertices } as StreetChunk, count, undefined);
      assert(output);
      packer.flushBaseBatch(encode);
      return output as unknown as Buffer;
    };
    const submit = () => {
      for (const run of commands.splice(0)) run();
      packer.releaseSubmitted();
    };
    const min = streetWebgpuVertexPacking.minimumBatchedBaseVertices;
    const first = flush(13, min);
    const second = flush(29, min);
    const larger = flush(47, min * 3);
    submit();
    const firstPosition = (buffer: Buffer) => new DataView(buffer.data.buffer).getFloat32(0, true);
    assert.deepEqual([first, second, larger].map(firstPosition), [13, 29, 47]);

    const nextFrame = flush(61, min);
    assert.equal(inputWrites[0], inputWrites.at(-2));
    assert.equal(inputWrites[1], inputWrites.at(-1));
    submit();
    assert.equal(firstPosition(nextFrame), 61);
    packer.dispose();
  } finally {
    if (original) Object.defineProperty(globalThis, "GPUBufferUsage", original);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

test("mixed vertex uploads share aligned lanes, skip cancelled jobs and retain exact source bits", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { COPY_SRC: 1, COPY_DST: 2, STORAGE: 4, VERTEX: 8 },
  });
  const config = streetWebgpuVertexPacking;
  const writes: Uint8Array[] = [];
  const copies: { target: GPUBuffer; offset: number; bytes: number }[] = [];
  const dispatches: number[] = [];
  const limits = {
    maxBufferSize: 1 << 25,
    maxStorageBufferBindingSize: 1 << 24,
    maxComputeWorkgroupsPerDimension: 65535,
  };
  const device = {
    limits,
    createShaderModule() {},
    async createComputePipelineAsync() {
      return { getBindGroupLayout() {} };
    },
    createBuffer({ size, usage }: GPUBufferDescriptor) {
      assert(size > 0 && size <= limits.maxBufferSize);
      return { size, usage, destroy() {} };
    },
    createBindGroup() {},
    queue: {
      writeBuffer(_: GPUBuffer, offset: number, data: ArrayBufferView) {
        assert.equal(offset, 0);
        writes.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice());
      },
    },
  };
  const encode = () =>
    ({
      beginComputePass() {
        return {
          setPipeline() {},
          setBindGroup() {},
          dispatchWorkgroups(n: number) {
            dispatches.push(n);
          },
          end() {},
        };
      },
      copyBufferToBuffer(
        _: GPUBuffer,
        offset: number,
        target: GPUBuffer,
        destination: number,
        bytes: number,
      ) {
        assert.equal(destination, 0);
        assert.equal(bytes, target.size);
        copies.push({ target, offset, bytes });
      },
    }) as unknown as GPUCommandEncoder;
  try {
    const packer = await StreetWebgpuVertexPacker.create(device as unknown as GPUDevice);
    const count =
      Math.max(config.minimumBatchedRoadVertices, config.minimumBatchedDecalVertices) + 1;
    const vertices = new Float32Array(count * 4).fill(-0.625);
    const uv = new Float32Array(count * 2).fill(129.75);
    const weights = new Uint8Array(count * 4).fill(0xe1);
    const tangent = new Int16Array(count * 4).fill(-32768);
    tangent[tangent.length - 1] = 32767;
    const blend = new Uint8Array(count + 3).subarray(3);
    blend[count - 1] = 0xb1;
    const controls = new Uint16Array(count).fill(0x7cff);
    controls[count - 1] = 0xe103;
    const mesh = {
      vertices,
      road: { uv, weights },
      terrainTangents: tangent,
      decalBlend: blend,
      terrainControls: controls,
    } as StreetChunk;
    const base = packer.encodeBase(encode, mesh, count, uv)!;
    const discarded = packer.encodeRoad(encode, mesh, count)!;
    const road = packer.encodeRoad(encode, mesh, count)!;
    const decal = packer.encodeDecal(mesh, count)!;
    packer.cancelBaseBatch(discarded);
    packer.flushBaseBatch(encode);
    assert.equal(writes.length, 2);
    const jobs = new Uint32Array(writes[0].buffer);
    const groupCount = Math.ceil(count / config.workgroupSize);
    assert.deepEqual(dispatches, [3 * groupCount]);
    assert.equal(jobs[0], config.batchHeaderWords + 3 * config.batchJobWords);
    const layouts = [
      {
        kind: config.batchKind.base,
        buffer: base,
        stride: streetWebgpuVertexLayout.strideBytes,
        lanes: [vertices, uv, undefined, undefined, undefined],
      },
      {
        kind: config.batchKind.road,
        buffer: road,
        stride: streetWebgpuRoadVertexLayout.strideBytes,
        lanes: [uv, undefined, weights, tangent, undefined, blend, controls],
      },
      {
        kind: config.batchKind.decal,
        buffer: decal,
        stride: streetWebgpuDecalVertexLayout.strideBytes,
        lanes: [uv, blend],
      },
    ];
    let offset = 0,
      input = 0;
    for (const [i, { kind, buffer, stride, lanes }] of layouts.entries()) {
      const job = config.batchHeaderWords + i * config.batchJobWords;
      assert.equal(jobs[job], count);
      assert.equal(jobs[job + config.batchKindWord], kind);
      assert.equal(jobs[job + config.batchOutputWord] * 4, offset);
      assert.equal(jobs[job + config.batchFirstWorkgroupWord], i * groupCount);
      assert(
        jobs
          .subarray(jobs[0] + i * groupCount, jobs[0] + (i + 1) * groupCount)
          .every((v) => v === job),
      );
      for (const [lane, source] of lanes.entries()) {
        const address = jobs[job + 1 + lane];
        if (!source) {
          assert.equal(address, config.missingLane);
          continue;
        }
        assert.equal(address * 4, input);
        const actual = writes[1].subarray(input, input + source.byteLength);
        assert.deepEqual(
          actual,
          new Uint8Array(source.buffer, source.byteOffset, source.byteLength),
        );
        input += Math.ceil(source.byteLength / 4) * 4;
      }
      assert.equal(copies[i].target, buffer);
      assert.equal(copies[i].offset, offset);
      assert.equal(copies[i].bytes, count * stride);
      offset += count * stride;
    }
    assert.equal(writes[1].length, input);
    assert.equal(copies.length, 3);
    packer.releaseSubmitted();

    assert.equal(
      packer.encodeRoad(encode, {} as StreetChunk, config.minimumBatchedRoadVertices - 1),
      undefined,
    );
    assert.equal(
      packer.encodeDecal({} as StreetChunk, config.minimumBatchedDecalVertices - 1),
      undefined,
    );
    assert.equal(
      packer.encodeRoad(encode, { ...mesh, terrainControls: controls.subarray(1) }, count),
      undefined,
    );
    assert.equal(packer.encodeDecal({ ...mesh, decalBlend: blend.subarray(1) }, count), undefined);
    limits.maxComputeWorkgroupsPerDimension = groupCount - 1;
    assert.equal(packer.encodeRoad(encode, mesh, count), undefined);
    limits.maxComputeWorkgroupsPerDimension = groupCount;
    limits.maxBufferSize = count * streetWebgpuDecalVertexLayout.strideBytes - 1;
    assert.equal(packer.encodeDecal(mesh, count), undefined);
    limits.maxBufferSize = 1 << 25;
    assert.ok(packer.encodeRoad(encode, {} as StreetChunk, count));
    packer.flushBaseBatch(encode);
    assert.equal(writes.length, 3); // Only metadata for the all-default stream.
    assert.deepEqual(dispatches, [3 * groupCount, groupCount]);
    // A large road shares the base mesh's resident index buffer. Its ticket
    // stages only the road inputs, and a pending admission cannot dispatch.
    const large = config.minimumRoadVertices;
    limits.maxComputeWorkgroupsPerDimension = Math.ceil(large / config.workgroupSize);
    const roadUV = new Float32Array(large * 2);
    const roadMesh = { road: { uv: roadUV } } as StreetChunk;
    const geometry = {} as GpuGeometry;
    let ready = false;
    const take: GeometryAdmission["take"] = (key, _frame, descriptors, transfers) => {
      assert.equal(key, geometry);
      assert.equal(descriptors.length, 3);
      assert.equal(transfers?.length, 1);
      assert.equal(transfers?.[0].lanes[0], roadUV);
      return ready ? descriptors.map((d) => device.createBuffer(d) as GPUBuffer) : null;
    };
    const request = {
      admission: { take } as GeometryAdmission,
      road: geometry,
      staged: true,
      frame: 1,
    };
    assert.equal(packer.encodeRoad(encode, roadMesh, large, request), null);
    assert.equal(dispatches.length, 2);
    ready = true;
    assert.ok(packer.encodeRoad(encode, roadMesh, large, request));
    assert.equal(dispatches.length, 3);
    assert.equal(writes.length, 4); // Dispatch parameters alone.
    packer.dispose();
  } finally {
    if (previous) Object.defineProperty(globalThis, "GPUBufferUsage", previous);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

test("seabed batch preserves distinct tile index order and refuses invalid geometry", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  const copySource = 1;
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { COPY_SRC: copySource },
  });
  try {
    const stride = streetWebgpuVertexLayout.strideBytes;
    const tile = (vertexCount: number, indices: Uint16Array | Uint32Array) => ({
      mesh: { vertices: new Float32Array(vertexCount * 4), indices } as StreetChunk,
      vertices: { size: vertexCount * stride, usage: copySource } as GPUBuffer,
    });
    const a = tile(3, new Uint16Array([2, 0, 1]));
    const b = tile(4, new Uint32Array([1, 2, 3, 0, 2, 1]));
    const budget = 7 * stride + 9 * Uint32Array.BYTES_PER_ELEMENT;
    const plan = planSeabedGeometryBatch([a, b], budget);
    assert.ok(plan);
    assert.deepEqual([...plan.indices], [2, 0, 1, 4, 5, 6, 3, 5, 4]);
    assert.deepEqual(
      plan.blocks.map((block) => block.byteOffset),
      [0, 3 * stride],
    );
    assert.equal(plan.geometryBytes, budget);
    assert.equal(planSeabedGeometryBatch([a, b], budget - 1), undefined);
    assert.equal(
      planSeabedGeometryBatch([tile(3, new Uint32Array([0, 1, 3])), b], budget),
      undefined,
    );
  } finally {
    if (original) Object.defineProperty(globalThis, "GPUBufferUsage", original);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

test("overview batches change visible order without moving the resident tile rows", () => {
  const a = { indices: new Uint16Array([2, 1, 0]) };
  const b = { indices: new Uint32Array([3, 0, 2]) };
  const blocks = new Map<typeof a | typeof b, { base: number }>([
    [a, { base: 0 }],
    [b, { base: 8 }],
  ]);
  const packed = new Uint32Array(6);
  packOverviewTerrainIndices(packed, [b, a], blocks);
  assert.deepEqual([...packed], [11, 8, 10, 2, 1, 0]);
  packOverviewTerrainIndices(packed, [a], blocks);
  assert.deepEqual([...packed.subarray(0, 3)], [2, 1, 0]);

  const data = packOverviewTerrainCoverage(
    [
      { row: 2, origin: [512, 1024], mask: 0x80000001 },
      { row: 0, origin: [0, 512], mask: 16 },
    ],
    3,
    [128, 256],
  );
  const floats = new Float32Array(data);
  const words = new Uint32Array(data);
  assert.deepEqual([...floats.slice(0, 2)], [-128, 256]);
  assert.equal(words[2], 16);
  assert.deepEqual([...words.slice(4, 8)], [0, 0, 0, 0]);
  assert.deepEqual([...floats.slice(8, 10)], [384, 768]);
  assert.equal(words[10], 0x80000001);
});

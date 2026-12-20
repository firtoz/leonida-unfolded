import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  normalStream,
  placedNormalWords,
  terrainTangentStream,
} from "../src/explore/assets/street-drawable-vertices";
import {
  collectPlacedNormals,
  expandPlacedNormals,
} from "../src/explore/assets/street-packed-normal";
import { streetPlacedNormals as encoding } from "../src/explore/assets/street-drawable-constants";
import type { AppearanceBuilder, StreetChunk } from "../src/explore/assets/street-mesh-types";
import type { Placement } from "../src/explore/assets/street-placement";
import {
  streetWebgpuVertexLayout as layout,
  streetWebgpuVertexPacking as config,
} from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWebgpuVertexPacker } from "../src/explore/webgpu/street-webgpu-vertex-packing";
import { streetWebgpuGeometryHot } from "../src/explore/webgpu/street-webgpu-geometry.hot";

const identity: Placement = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] };
const count = encoding.minimumVertices;
const stream = (n: number, alignment = 0) => {
  const offset = 0x80 + n * 8;
  const view = new DataView(new ArrayBuffer(offset + 4 * n + alignment), alignment);
  view.setUint32(0, 0x4042, true);
  view.setUint32(8, ((offset / 2) << 8) | 0x21, true);
  for (let i = 0; i < n; i++)
    view.setUint32(offset + i * 4, i < 2 ? 0xffffffff : Math.imul(i, 0xb5297a4d), true);
  return view;
};
const appearance = (): AppearanceBuilder => ({ uv: [], spans: [], normals: [], placedNormals: [] });

test("only aligned identity normal streams can defer decoding until upload", () => {
  const gpu = stream(count);
  const words = placedNormalWords(gpu, 0, count, identity)!;
  assert.equal(words.buffer, gpu.buffer);
  assert.equal(words.length, count);
  assert.deepEqual(expandPlacedNormals(words), normalStream(gpu, 0, count, identity));
  assert.deepEqual(
    [...expandPlacedNormals(new Uint32Array([0, 0xffffffff]))],
    [0, 0, -32767, 0, 0, -32767],
  );
  assert.equal(placedNormalWords(stream(count, 1), 0, count, identity), undefined);
  assert.equal(placedNormalWords(gpu, 0, count - 1, identity), undefined);
  assert.equal(placedNormalWords(gpu, 0, count, { ...identity, scale: [2, 1] }), undefined);
  assert.equal(
    placedNormalWords(gpu, 0, count, { ...identity, rotation: [0, 0, 1, 0] }),
    undefined,
  );
  assert.equal(
    placedNormalWords(gpu, 0, count, { ...identity, linear: [1, 0, 0, 0, 1, 0, 0, 0, 1] }),
    undefined,
  );
});

test("skyline XYZ normals keep all three components and stay out of octahedral streams", () => {
  const n = 5;
  const gpu = stream(n);
  const words = placedNormalWords(gpu, 0, n, identity)!;
  assert.deepEqual(normalStream(gpu, 0, n, identity, true), normalStream(gpu, 0, n, identity));
  gpu.setUint8(8, 0x27);
  const xyz = (x: number, y: number, z: number) => x | (y << 10) | (z << 20);
  words.set([
    xyz(512, 512, 1023),
    xyz(512, 512, 0),
    xyz(512, 512, 0) | 0xc0000000,
    xyz(1023, 512, 512),
    xyz(873, 512, 873),
  ]);
  assert.equal(placedNormalWords(gpu, 0, n, identity), undefined);
  assert.equal(terrainTangentStream(gpu, 0, n, identity), undefined);
  assert.equal(normalStream(gpu, 0, n, identity), undefined);
  assert.equal(normalStream(gpu, 0, n - 1, identity, true), undefined);
  const normals = normalStream(gpu, 0, n, { ...identity, scale: [1, 2] }, true)!;
  assert.deepEqual(
    [...normals.slice(0, 12)],
    [64, 64, 32767, 64, 64, -32767, 64, 64, -32767, 32767, 32, 16],
  );
  assert.ok(Math.abs(normals[12] - 2 * normals[14]) <= 1);
  gpu.setUint8(8, 0x28);
  assert.equal(normalStream(gpu, 0, n, identity, true), undefined);
});

test("the compact stream owns its bytes and mixed shape ranges retain decoded normals", () => {
  const gpu = stream(count),
    words = placedNormalWords(gpu, 0, count, identity)!;
  const shape = appearance();
  const half = count / 2;
  shape.placedNormals!.push(
    { first: 0, words: words.subarray(0, half) },
    { first: half, words: words.subarray(half) },
  );
  const full = collectPlacedNormals(shape, count)!;
  assert.equal(full.byteLength, 4 * count);
  assert.notEqual(full.buffer, words.buffer);
  assert.deepEqual(full, words);
  assert.equal(shape.normals!.length, 0);
  const mixed = appearance();
  mixed.normals!.push({ first: half, values: new Int16Array(3 * half) });
  mixed.placedNormals!.push({ first: 0, words: words.subarray(0, half) });
  assert.equal(collectPlacedNormals(mixed, count), undefined);
  assert.deepEqual(mixed.normals![1], {
    first: 0,
    values: expandPlacedNormals(words.subarray(0, half)),
  });
  const small = appearance();
  small.placedNormals!.push({ first: 0, words: words.subarray(0, half) });
  assert.equal(collectPlacedNormals(small, half), undefined);
  assert.equal(small.normals![0].values.length, half * 3);
  const gap = appearance();
  gap.placedNormals!.push({ first: 1, words: words.subarray(1) });
  assert.equal(collectPlacedNormals(gap, count), undefined);
  assert.equal(gap.normals![0].first, 1);
});

test("batched base packing uploads four bytes per packed normal with no decoded lane", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { STORAGE: 1, COPY_DST: 2, COPY_SRC: 4, VERTEX: 8 },
  });
  try {
    const packedNormals = placedNormalWords(stream(count), 0, count, identity)!.slice();
    const mesh = { vertices: new Float32Array(count * 4), packedNormals } as StreetChunk;
    const writes: Uint32Array[] = [];
    const device = {
      limits: {
        maxStorageBufferBindingSize: 1 << 25,
        maxBufferSize: 1 << 26,
        maxComputeWorkgroupsPerDimension: 65535,
      },
      createShaderModule: () => ({}),
      createComputePipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
      createBuffer: ({ size }: GPUBufferDescriptor) => ({ size, destroy() {} }),
      createBindGroup: () => ({}),
      queue: {
        writeBuffer(_buffer: unknown, _offset: number, data: ArrayBufferView | ArrayBuffer) {
          const words =
            data instanceof ArrayBuffer
              ? new Uint32Array(data)
              : new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
          writes.push(words.slice());
        },
      },
    } as unknown as GPUDevice;
    const packer = await StreetWebgpuVertexPacker.create(device);
    const encoder = () =>
      ({
        beginComputePass: () => ({
          setPipeline() {},
          setBindGroup() {},
          dispatchWorkgroups() {},
          end() {},
        }),
        copyBufferToBuffer() {},
      }) as unknown as GPUCommandEncoder;
    assert.ok(packer.encodeBase(encoder, mesh, count, undefined));
    assert.equal(
      packer.encodeBase(
        encoder,
        { ...mesh, packedNormals: packedNormals.subarray(1) },
        count,
        undefined,
      ),
      undefined,
    );
    packer.flushBaseBatch(encoder);
    const [jobs, source] = writes;
    assert.equal(jobs[config.batchHeaderWords + 3], config.missingLane);
    assert.equal(jobs[config.batchHeaderWords + 6], mesh.vertices.length);
    assert.deepEqual(source.subarray(mesh.vertices.length), packedNormals);
    packer.dispose();
    const renderer = { device } as unknown as ThisParameterType<
      typeof streetWebgpuGeometryHot.uploadBaseVertices
    >;
    streetWebgpuGeometryHot.uploadBaseVertices.call(
      renderer,
      mesh,
      undefined,
      count,
      count * layout.strideBytes,
    );
    const expanded = normalStream(stream(count), 0, count, identity)!;
    const actual = new Int16Array(writes.at(-1)!.buffer);
    for (let i = 0; i < count; i++) {
      const at = (i * layout.strideBytes + layout.normalOffsetBytes) / 2;
      assert.deepEqual(actual.subarray(at, at + 3), expanded.subarray(i * 3, i * 3 + 3));
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, "GPUBufferUsage", previous);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

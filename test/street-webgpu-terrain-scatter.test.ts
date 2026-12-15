import assert from "node:assert/strict";
import { test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import {
  streetWebgpuGeometryUploadBytesPerFrame,
  streetWebgpuTerrainScatter as layout,
} from "../src/explore/webgpu/street-webgpu-constants";
import type { ResidentTerrainTable } from "../src/explore/webgpu/street-webgpu-resources";
import { streetWebgpuTerrainPassesHot } from "../src/explore/webgpu/street-webgpu-terrain-passes.hot";
import { createTerrainScatterPipeline } from "../src/explore/webgpu/street-webgpu-terrain-scatter";
import { StreetTerrainIndexScatter } from "../src/explore/webgpu/street-webgpu-terrain-scatter.hot";
import {
  planTerrainTable,
  updateTerrainTableIndices,
  type TerrainTableInput,
} from "../src/explore/webgpu/street-webgpu-terrain-table.hot";

type Buffer = GPUBuffer & { values: Uint32Array };
const usage = { STORAGE: 1, UNIFORM: 2, COPY_DST: 4 };
const word = Uint32Array.BYTES_PER_ELEMENT;
function buffer(bytes: number, flags = usage.STORAGE) {
  const values = new Uint32Array(Math.ceil(bytes / word));
  return { values, size: values.byteLength, usage: flags, destroy() {} } as unknown as Buffer;
}

function scene() {
  const frame = 8;
  const geometry = new Map<
    StreetChunk,
    { vertices: GPUBuffer; indices: GPUBuffer; frame: number }
  >();
  const inputs: TerrainTableInput[] = [];
  const length = Math.ceil(layout.minimumIndicesPerDispatch / 6) * 6;
  for (const Index of [Uint16Array, Uint32Array]) {
    const data = new Index(length * 2 + 9);
    const bias = Index === Uint16Array ? 301 : 100001;
    for (let i = 0; i < data.length; i++) data[i] = bias + ((i * 7) % 103);
    const mesh = { indices: data } as StreetChunk;
    const indices = buffer(data.byteLength);
    new Uint8Array(indices.values.buffer).set(new Uint8Array(data.buffer));
    const vertices = buffer(4);
    geometry.set(mesh, { vertices, indices, frame });
    const material = { words: new Uint32Array(), textures: [] };
    for (const [first, count] of [
      [0, 3],
      [3, length + 3],
      [length + 6, length],
    ])
      inputs.push({ mesh, vertices, material, projected: false, first, count });
  }
  const plan = planTerrainTable(inputs, { banks: 1, layersPerBank: 1 })!;
  const target = buffer(plan.indexCount * word);
  const batch = {
    frame: frame - 1,
    indices: target,
    materials: plan.materials,
    byVertices: plan.byVertices,
    inputs,
    indexCount: plan.indexCount,
    indexRevision: 0,
  } as unknown as ResidentTerrainTable;
  updateTerrainTableIndices(target.values, batch, inputs);
  const next = [inputs[0], inputs[2], inputs[1], inputs[4], inputs[3], inputs[5]];
  const expected = new Uint32Array(plan.indexCount);
  updateTerrainTableIndices(expected, batch, next);
  const writes: Buffer[] = [];
  const offsets: number[] = [];
  let bindings = 0;
  const device = {
    limits: {
      minUniformBufferOffsetAlignment: 512,
      maxStorageBufferBindingSize: 1 << 27,
      maxComputeWorkgroupsPerDimension: 65535,
    },
    createBuffer({ size }: GPUBufferDescriptor) {
      return buffer(size);
    },
    createBindGroup({ entries }: GPUBindGroupDescriptor) {
      bindings++;
      return Array.from(entries, ({ resource }) => (resource as GPUBufferBinding).buffer);
    },
    queue: {
      writeBuffer(target: Buffer, offset: number, data: Uint32Array, start: number, count: number) {
        writes.push(target);
        target.values.set(data.subarray(start, start + count), offset / word);
      },
    },
  } as unknown as GPUDevice;
  let descriptor: Buffer, source: Buffer, destination: Buffer, start: number;
  const uploads = () =>
    ({
      beginComputePass() {
        return {
          setPipeline() {},
          setBindGroup(_: number, group: Buffer[], dynamic: Uint32Array, index: number) {
            [descriptor, source, destination] = group;
            offsets.push(dynamic[index]);
            start = dynamic[index] / word;
          },
          dispatchWorkgroups(width: number, ranges: number) {
            for (let i = 0; i < ranges; i++) {
              const at = start + i * layout.wordsPerRange;
              const [first, mode, out, base] = descriptor.values.subarray(
                at,
                at + layout.wordsPerRange,
              );
              const indices =
                mode & layout.packed16Bit ? new Uint16Array(source.values.buffer) : source.values;
              const count = mode & ~layout.packed16Bit;
              assert.ok(width * layout.workgroup >= count);
              for (let j = 0; j < count; j++)
                destination.values[out + j] = indices[first + j] + base;
            }
          },
          end() {},
        };
      },
    }) as unknown as GPUCommandEncoder;
  const scatter = new StreetTerrainIndexScatter(device, {
    getBindGroupLayout() {
      return {};
    },
  } as unknown as GPUComputePipeline);
  const state = { frame, geometry, geometryUploadBytes: 0, device, terrainIndexScatter: scatter };
  const update = (items = next) =>
    streetWebgpuTerrainPassesHot.updateTerrainTableDraw.call(state, batch, items);
  return {
    batch,
    state,
    scatter,
    update,
    inputs,
    next,
    uploads,
    expected,
    target,
    offsets,
    writes,
    bindings: () => bindings,
  };
}

function run(check: (fixture: ReturnType<typeof scene>) => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", { value: usage, configurable: true });
  try {
    check(scene());
  } finally {
    if (previous) Object.defineProperty(globalThis, "GPUBufferUsage", previous);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
}

test("GPU terrain patches preserve both index widths, odd starts, order and untouched ends", () => {
  run(
    ({
      batch,
      state,
      scatter,
      update,
      inputs,
      uploads,
      expected,
      target,
      offsets,
      writes,
      bindings,
    }) => {
      const original = target.values.slice();
      assert.ok(update());
      assert.equal(batch.indexScratch, undefined);
      assert.equal(writes.length, 0);
      assert.deepEqual(target.values, original);
      const changed = inputs.slice(1, -1).reduce((n, i) => n + i.count, 0);
      assert.equal(state.geometryUploadBytes, changed * word);
      scatter.encode(uploads);
      assert.equal(writes.length, 1);
      assert.deepEqual(offsets, [0, 512]);
      assert.deepEqual(target.values, expected);
      assert.equal(bindings(), 2);
      state.frame++;
      for (const item of state.geometry.values()) item.frame = state.frame;
      assert.ok(update(inputs));
      scatter.encode(uploads);
      assert.deepEqual(target.values, original);
      assert.equal(bindings(), 2);
      assert.equal(batch.indexRevision, 2);
      scatter.dispose();
    },
  );
});

test("a declined terrain patch never leaves partial GPU work behind a queue write", () => {
  run(({ batch, state, scatter, update, next, uploads, expected, target, offsets, writes }) => {
    state.geometryUploadBytes = streetWebgpuGeometryUploadBytesPerFrame;
    assert.equal(update(), undefined);
    state.geometryUploadBytes = 0;
    batch.frame = state.frame;
    assert.equal(update(), undefined);
    batch.frame--;
    const changed = next.slice();
    changed[3] = { ...changed[3], projected: true };
    assert.equal(update(changed), undefined);
    assert.equal(writes.length, 0);
    // The second source expires after the first source passed validation.
    state.geometry.get(next[3].mesh)!.frame--;
    assert.ok(update());
    assert.deepEqual(writes, [target]);
    scatter.encode(uploads);
    assert.deepEqual(offsets, []);
    assert.deepEqual(target.values, expected);
  });
});

test("terrain patches use direct writes without compute support or storage bindings", async () => {
  const limited = {
    limits: { maxStorageBuffersPerShaderStage: 1 },
  } as unknown as GPUDevice;
  assert.equal(await createTerrainScatterPipeline(limited), undefined);
  for (const noPipeline of [true, false]) {
    run(({ batch, state, scatter, update, target, uploads, writes, expected }) => {
      if (noPipeline) Object.assign(state, { terrainIndexScatter: undefined });
      else Object.assign(batch.indices, { usage: usage.COPY_DST });
      assert.ok(update());
      scatter.encode(uploads);
      assert.deepEqual(writes, [target]);
      assert.deepEqual(target.values, expected);
    });
  }
});

test("terrain scatter bounds descriptor slots and restarts at zero on the next upload", () => {
  run(({ batch, state, scatter, inputs, uploads, offsets, writes }) => {
    const input = inputs[1];
    const patch = { start: 0, end: 1, offset: 0, count: input.count };
    assert.equal(
      scatter.queue(state.frame, state.geometry, batch, [inputs[0]], {
        ...patch,
        count: inputs[0].count,
      }),
      false,
    );
    const submit = () =>
      scatter.queue(
        state.frame,
        state.geometry,
        { ...batch, indices: buffer(input.count * word) },
        [input],
        patch,
      );
    for (let i = 0; i < layout.maxDispatches; i++) assert.ok(submit());
    assert.equal(submit(), false);
    scatter.encode(uploads);
    assert.equal(writes.length, 1);
    assert.equal(offsets.length, layout.maxDispatches);
    const repeated = Array.from({ length: layout.rangesPerDispatch + 1 }, () => input);
    const count = repeated.length * input.count;
    const indices = buffer(count * word);
    assert.ok(
      scatter.queue(state.frame, state.geometry, { ...batch, indices }, repeated, {
        ...patch,
        end: repeated.length,
        count,
      }),
    );
    scatter.encode(uploads);
    assert.deepEqual(offsets.slice(-2), [0, 512]);
    assert.equal(writes.length, 2);
    const expected = new Uint32Array(count);
    assert.equal(updateTerrainTableIndices(expected, batch, repeated), count);
    assert.deepEqual(indices.values, expected);
    scatter.dispose();
  });
});

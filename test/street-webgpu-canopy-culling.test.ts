import { expect, test } from "bun:test";
import { streetFrustum } from "../src/explore/streaming/street-priority";
import { StreetCanopyCulling } from "../src/explore/webgpu/street-webgpu-canopy-culling.hot";
import { streetWebgpuCanopyCulling as layout } from "../src/explore/webgpu/street-webgpu-constants";
import { streetWebgpuObjectPassHot } from "../src/explore/webgpu/street-webgpu-object-pass.hot";
import type { GpuGeometry } from "../src/explore/webgpu/street-webgpu-resources";
import { streetTileVisibilityLayout } from "../src/explore/world/street-instance-layout";
import type { Chunk } from "../src/explore/world/street-world-types";
import { StreetCanopyTiles } from "../src/explore/world/street-world-visibility.hot";

function fixture() {
  const destroyed: string[] = [];
  const writes: { offset: number; values: Float32Array }[] = [];
  const dispatches: number[] = [];
  const device = {
    limits: { maxStorageBufferBindingSize: 4096 },
    createBuffer: ({ label, size, usage }: GPUBufferDescriptor) => ({
      size,
      usage,
      destroy: () => destroyed.push(label!),
    }),
    createBindGroup: () => ({}),
    queue: {
      writeBuffer(
        _buffer: GPUBuffer,
        offset: number,
        values: Float32Array,
        first = 0,
        count = values.length,
      ) {
        writes.push({ offset, values: values.slice(first, first + count) });
      },
    },
  } as unknown as GPUDevice;
  const pipeline = { getBindGroupLayout: () => ({}) } as unknown as GPUComputePipeline;
  const uploads = () =>
    ({
      beginComputePass: () => ({
        setPipeline() {},
        setBindGroup() {},
        dispatchWorkgroups(n: number) {
          dispatches.push(n);
        },
        end() {},
      }),
    }) as unknown as GPUCommandEncoder;
  const cull = new StreetCanopyCulling(device, pipeline);
  const parameters = {} as GPUBuffer;
  const bind = {} as GPUBindGroupLayout;
  const add = (batch: StreetCanopyTiles, geometry: GpuGeometry) =>
    cull.add(batch, geometry, parameters, bind, 7, 6);
  const geometry = () => ({ poses: { size: 256, usage: GPUBufferUsage.STORAGE } }) as GpuGeometry;
  return {
    device,
    pipeline,
    cull,
    geometry,
    add,
    writes,
    dispatches,
    destroyed,
    encode: () => cull.encode(uploads),
  };
}

function withCulling(run: (gpu: ReturnType<typeof fixture>) => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { STORAGE: 1, VERTEX: 2, INDIRECT: 4, UNIFORM: 8, COPY_DST: 16 },
  });
  try {
    run(fixture());
  } finally {
    if (previous) Object.defineProperty(globalThis, "GPUBufferUsage", previous);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
}

function view(far = Infinity) {
  const camera = { eye: [2, 3, 1] as const, aspect: 1.6, yaw: 0, pitch: 0 };
  return { x: 2, y: 3, frustum: streetFrustum(camera, 1, far) };
}
function tiles(
  camera: ReturnType<typeof view>,
  data: Float64Array = new Float64Array([5, 2, 1, 7, 3, 2, 0, 3, -5, 2, 1, -2, 3, 2, 3, 1]),
  instances = 4,
) {
  return new StreetCanopyTiles(
    { visibilityTiles: data, packedCanopy: { instances } } as Chunk,
    camera,
    80,
    50,
  );
}

test("indirect destinations follow draw order and unchanged tile bounds stay resident", () =>
  withCulling((gpu) => {
    const { geometry, add, encode, writes, dispatches } = gpu;
    const a = geometry(),
      b = geometry();
    const first = tiles(view(250));
    encode();
    expect(writes).toHaveLength(0);
    const group = add(first, a)!.group;
    expect(add(first, b)!.offset).toBe(layout.commandBytes);
    expect(add(tiles(view(250)), a)).toBeUndefined();
    encode();
    expect(writes).toHaveLength(3);
    const packed = writes[2].values;
    expect([...packed.subarray(0, 3)]).toEqual([5, 2, 1]);
    expect([...packed.subarray(4, 7)]).toEqual([7, 3, 2]);
    const integers = new Uint32Array(packed.buffer);
    expect(integers[layout.tile.count]).toBe(3);
    expect(integers[layout.tile.words + layout.tile.first]).toBe(3);
    const second = tiles(view(), first.data);
    expect(add(second, b)!.offset).toBe(layout.commandBytes);
    expect(add(second, a)!.group).toBe(group);
    encode();
    encode();
    expect(dispatches).toEqual([2, 2]);
    expect(writes).toHaveLength(5);
    expect([...writes[3].values.slice(-8)]).toEqual([0, 0, 0, 0, 2, 3, 0, 0]);
    const batches = new Uint32Array(writes[4].values.buffer);
    expect([...batches.slice(0, 5)]).toEqual([2, 2, 0, 7, 6]);
    expect([...batches.slice(layout.batch.words, layout.batch.words + 5)]).toEqual([0, 2, 4, 7, 6]);
    expect(batches[layout.batch.command]).toBe(1);
    expect(batches[layout.batch.words + layout.batch.command]).toBe(0);
    expect(writes[4].values[layout.batch.horizon]).toBe(80);
    expect(writes[4].values[layout.batch.radius]).toBe(50);
    gpu.cull.forget(a);
    expect(add(second, a)!.group).not.toBe(group);
    encode();
    expect(writes[7].offset).toBe(packed.byteLength);
    gpu.cull.dispose();
    expect(gpu.destroyed).toHaveLength(5);
  }));

test("the pool falls back without overwriting pending draws and reclaims retired slots between frames", () =>
  withCulling((gpu) => {
    const { add, encode, geometry, dispatches, writes } = gpu;
    const camera = view(),
      batch = tiles(camera),
      a = geometry(),
      b = geometry();
    expect(add(tiles(camera, batch.data, layout.maxInstances + 1), a)).toBeUndefined();
    expect(
      add(batch, { poses: { size: 8192, usage: GPUBufferUsage.STORAGE } } as GpuGeometry),
    ).toBeUndefined();
    expect(
      add(batch, { poses: { size: 256, usage: GPUBufferUsage.VERTEX } } as GpuGeometry),
    ).toBeUndefined();
    const large = tiles(
      camera,
      new Float64Array(layout.maxTiles * streetTileVisibilityLayout.stride),
    );
    expect(add(large, a)!.offset).toBe(0);
    expect(add(batch, b)).toBeUndefined();
    gpu.cull.forget(a);
    expect(add(batch, b)).toBeUndefined();
    encode();
    expect(add(batch, b)!.offset).toBe(0);
    encode();
    expect(dispatches).toEqual([1, 1]);
    expect(writes[5].offset).toBe(0);
    expect(writes[5].values).toHaveLength(2 * layout.tile.words);
    const offsets = new Set<number>();
    for (let i = 0; i < layout.maxBatches; i++) offsets.add(add(batch, b)!.offset);
    expect(offsets.size).toBe(layout.maxBatches);
    expect(Math.max(...offsets)).toBe((layout.maxBatches - 1) * layout.commandBytes);
    expect(add(batch, b)).toBeUndefined();
    encode();
    expect(dispatches.at(-1)).toBe(layout.maxBatches);
    expect(add(batch, b)?.offset).toBe(0);
  }));

test("the canopy draw remaps poses lazily and falls back to exact ranges when full", () =>
  withCulling((gpu) => {
    type Args = Parameters<typeof streetWebgpuObjectPassHot.drawCanopy>;
    const draws: number[][] = [],
      indirect: number[] = [];
    const geometry = gpu.geometry();
    const state = {
      ...streetWebgpuObjectPassHot,
      pass: {
        setPipeline() {},
        setVertexBuffer() {},
        setIndexBuffer() {},
        setBindGroup() {},
        drawIndexed(...args: number[]) {
          draws.push(args);
        },
        drawIndexedIndirect(buffer: GPUBuffer, offset: number) {
          expect(buffer).toBe(gpu.cull.commands);
          indirect.push(offset);
        },
      },
      device: gpu.device,
      canopyRemap: { layout: {}, pipeline: {}, cull: gpu.pipeline },
      canopyCulling: gpu.cull,
      canopyPipeline: {},
      canopyParameters: new WeakMap(),
      bindInteriorClip() {},
      bindAuxiliaryVertexBuffer() {},
      useTextureInput: () => true,
      textureForDraw: () => ({}),
      mesh: () => geometry,
      ensurePropGeometry: () => true,
      colorMipMaterial: () => ({ group: {} }),
      textureFirstMip: () => 0,
      canopyShape: () => undefined,
    };
    const mesh: Args[0] = {
      id: "canopy",
      kind: "foliage",
      origin: [0, 0, 0],
      bounds: [-5, 2, 1, 7, 3, 2],
      vertices: new Float32Array(16),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      packedSlodCenter: [0, 0, 0],
      instances: { affine: true, poses: new Float32Array(64) },
    };
    const camera = view(),
      batch = tiles(camera);
    let resolved = 0;
    const ranges = batch.ranges.bind(batch);
    batch.ranges = () => {
      resolved++;
      return ranges();
    };
    const draw = () =>
      state.drawCanopy(mesh, 0, 6, {} as Args[3], undefined, undefined, 0, 0, false, false, batch);
    expect(draw()).toBeTrue();
    expect(indirect).toEqual([0]);
    expect(resolved).toBe(0);
    gpu.encode();
    const full = tiles(camera, batch.data, layout.maxInstances);
    gpu.add(full, geometry);
    expect(draw()).toBeTrue();
    expect(draws).toEqual([[6, 3, 0, 0, 0]]);
    expect(resolved).toBe(1);
    gpu.encode();
    // Focus draws still need exact CPU ranges even on an indirect frame.
    const focused: unknown[] = [];
    Object.assign(state, {
      recordFocusCutout: (_mesh: unknown, cutout: { ranges: unknown }) =>
        focused.push(cutout.ranges),
    });
    expect(draw()).toBeTrue();
    expect(indirect).toEqual([0, 0]);
    expect(focused).toEqual([[{ first: 0, count: 3 }]]);
  }));

test("mixed canopy batches mask covered parent poses and never reuse a previous mask", () =>
  withCulling(({ add, encode, writes, geometry }) => {
    const camera = { ...view(1), regular: view().frustum };
    const inverse = Uint32Array.from({ length: 65 }, (_, i) => 65 - i);
    const chunk = {
      visibilityTiles: new Float64Array([5, 2, 1, 7, 3, 2, 0, 65]),
      parentCanopy: { instances: 65, witness: 0, poseByOrdinal: inverse },
    } as Chunk;
    const first = geometry(),
      second = geometry(),
      packed = geometry();
    const selected = (covered?: Set<number>) =>
      new StreetCanopyTiles(chunk, camera, 80, 50, covered);
    expect(add(selected(new Set([0, 32, 33, 60, 64, 999])), first)).toBeDefined();
    expect(add(tiles(camera), packed)).toBeDefined();
    expect(add(selected(new Set([1, 63])), second)).toBeDefined();
    encode();
    const { batch } = layout;
    const words = new Uint32Array(writes[1].values.buffer);
    expect(words[batch.planes]).toBe(camera.regular.planes.length);
    expect(words[batch.mask]).toBe(1);
    expect(words[batch.words + batch.planes]).toBe(layout.planes);
    expect(words[batch.words + batch.mask]).toBe(0);
    expect(words[2 * batch.words + batch.mask]).toBe(4);
    expect(writes[2].offset).toBe(layout.maxBatches * batch.words * 4);
    expect([...new Uint32Array(writes[2].values.buffer)]).toEqual([
      0x80000011, 1, 1, 2, 0x80000000, 0,
    ]);
    writes.length = 0;
    expect(add(selected(), first)).toBeDefined();
    encode();
    expect(writes).toHaveLength(2);
    expect(new Uint32Array(writes[1].values.buffer)[batch.mask]).toBe(0);
    writes.length = 0;
    expect(add(selected(new Set([0])), first)).toBeDefined();
    encode();
    expect([...new Uint32Array(writes[2].values.buffer)]).toEqual([0, 0, 1]);
    delete chunk.parentCanopy!.poseByOrdinal;
    expect(add(selected(new Set([0])), first)).toBeUndefined();
  }));

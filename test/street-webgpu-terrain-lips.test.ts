import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import {
  streetTerrainLipSelection as layout,
  streetTerrainLipShadow as settings,
} from "../src/explore/lighting/street-shadow-constants";
import type { StreetShadowTarget } from "../src/explore/lighting/street-shadows";
import {
  terrainLipSource,
  type StreetTerrainLipGeometry,
  type StreetTerrainLipSource,
} from "../src/explore/terrain/street-terrain-lip-geometry";
import {
  StreetWebgpuShadows,
  type StreetWebgpuShadowCaster,
} from "../src/explore/webgpu/street-webgpu-shadows";
import { StreetTerrainLipSelection } from "../src/explore/webgpu/street-webgpu-terrain-lips.hot";
import { appendTerrainReliefCasters } from "../src/explore/world/street-world-shadows.hot";
import { StreetWorld } from "../src/explore/world/street-world";
import type { Chunk, Resident } from "../src/explore/world/street-world-types";

const eye = [0, 0, 3] as const;
const axes = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
];
const target = { size: 1024, layer: 0, distant: false, detail: true } as const;

function geometry(count: number) {
  const vertices = new Float32Array(count * 16);
  const indices: number[] = [];
  for (let i = 0; i < count; i++) {
    const first = i * 4;
    const x = i === 0 ? settings.radiusMeters + 1 : i === 1 ? settings.radiusMeters : 3;
    // Separate heights prevent two distinct edges from being welded together.
    vertices.set([x, 0, i, 0, x + 1, 0, i, 0, x, 0.2, i, 0, x, 0, i - 0.2, 0], first * 4);
    indices.push(first, first + 1, first + 2, first + 1, first, first + 3);
    if (i === layout.lanes - 1) indices.push(first + 1, first, first + 3);
  }
  return {
    vertices,
    indices: new Uint16Array(indices),
    spans: [{ first: 0, count: indices.length }],
  };
}

test("the terrain worker retains sparse edges and packs only dense opaque pairs", () => {
  const sparse = terrainLipSource(geometry(3));
  expect(Array.from(sparse.offsets)).toEqual([0, 3, 6, 9, 12, 15]);
  expect(sparse.packed).toBeUndefined();
  const dense = geometry(layout.lanes + 1);
  const source = terrainLipSource(dense);
  const { edge } = layout;
  expect(source.offsets).toHaveLength((layout.lanes + 2) * edge.words);
  const boundary = layout.lanes * edge.words + edge.top;
  expect(source.offsets[boundary - edge.words]).toBe(source.offsets[boundary]);
  const pairs = source.packed!;
  expect(pairs.length).toBe((source.offsets.length / edge.words) * layout.pair.words);
  const start = layout.pair.words;
  expect(Array.from(pairs.slice(start, start + 4))).toEqual([6, 4, 5, 6]);
  const xy = new Float32Array(pairs.buffer);
  expect(xy[start + layout.pair.top]).toBe(settings.radiusMeters);
  expect(xy[start + layout.pair.wall]).toBe(settings.radiusMeters + 1);
  expect(
    terrainLipSource({ ...dense, spans: [{ ...dense.spans[0], overlay: true }] }).offsets,
  ).toBeEmpty();
});

function fixture() {
  const writes: { label: string; offset: number; words: Uint32Array }[] = [];
  const calls: string[] = [];
  const destroyed: string[] = [];
  const device = {
    createBuffer: ({ label, size }: GPUBufferDescriptor) => ({
      label,
      size,
      destroy: () => destroyed.push(label!),
    }),
    createBindGroup: () => ({}),
    queue: {
      writeBuffer: (
        buffer: GPUBuffer,
        offset: number,
        data: Uint32Array,
        first = 0,
        count = data.length,
      ) => {
        if (buffer.label?.startsWith("Terrain lip"))
          writes.push({ label: buffer.label, offset, words: data.slice(first, first + count) });
      },
    },
  } as unknown as GPUDevice;
  const encoder = {
    beginComputePass: () => ({
      setPipeline() {},
      setBindGroup() {},
      dispatchWorkgroups: (n: number) => calls.push("dispatch " + n),
      end() {},
    }),
    beginRenderPass: () => ({
      setPipeline() {},
      setBindGroup() {},
      setVertexBuffer() {},
      setIndexBuffer: (_buffer: GPUBuffer, format: string) => calls.push(format),
      drawIndexed: (count: number, _n: number, first: number) =>
        calls.push("direct " + first + " " + count),
      drawIndexedIndirect: (_buffer: GPUBuffer, offset: number) => calls.push("indirect " + offset),
      end() {},
    }),
  } as unknown as GPUCommandEncoder;
  const pipeline = { getBindGroupLayout: () => ({}) } as unknown as GPUComputePipeline;
  const selector = new StreetTerrainLipSelection(device, pipeline);
  return { device, selector, pipeline, encoder, writes, calls, destroyed };
}

function withGpu(run: (gpu: ReturnType<typeof fixture>) => void) {
  const prior = new Map(
    ["GPUBufferUsage", "Worker"].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]),
  );
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { STORAGE: 1, INDEX: 2, INDIRECT: 4, UNIFORM: 8, COPY_DST: 16 },
  });
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: class {
      onmessage!: (event: MessageEvent<StreetTerrainLipSource>) => void;
      postMessage(data: StreetTerrainLipGeometry) {
        const result = terrainLipSource(data);
        const transfer = [result.offsets.buffer];
        if (result.packed) transfer.push(result.packed.buffer);
        const copy = structuredClone(result, { transfer });
        expect(result.offsets.byteLength).toBe(0);
        if (result.packed) expect(result.packed.byteLength).toBe(0);
        this.onmessage({ data: copy } as MessageEvent<StreetTerrainLipSource>);
      }
      terminate() {}
    },
  });
  try {
    run(fixture());
  } finally {
    for (const [k, d] of prior)
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
  }
}

test("terrain lip cells share resident topology but use separate destinations and witnesses", () =>
  withGpu(({ selector, writes, calls, encoder, destroyed }) => {
    const packed = terrainLipSource(geometry(layout.lanes + 1)).packed!;
    const expanded = [8192.0001, -1, 20] as const;
    const a = selector.add(packed, eye, 6)!;
    const b = selector.add(packed, expanded, 12)!;
    expect(a.commands).toBe(b.commands);
    expect(a.indices).toBe(b.indices);
    expect([a.offset, b.offset]).toEqual([0, layout.commandBytes]);
    selector.encode(encoder);
    selector.encode(encoder);
    expect(calls).toEqual(["dispatch 2"]);
    expect(writes.map((w) => w.label)).toEqual(["Terrain lip pairs", "Terrain lip cells"]);
    const words = writes[1].words;
    const { cell, pair } = layout;
    expect(words[cell.witness]).toBe(6);
    expect(words[cell.words + cell.witness]).toBe(12);
    expect(words[cell.words + cell.source]).toBe(0);
    expect(words[cell.words + cell.destination]).toBe((3 * packed.length) / pair.words);
    const f = new Float32Array(words.buffer);
    expect(f[cell.words + cell.eye] + f[cell.words + cell.eyeTail]).toBeCloseTo(expanded[0], 9);
    expect(selector.add(packed, eye, 6)?.offset).toBe(0);
    selector.encode(encoder);
    expect(writes.filter((w) => w.label === "Terrain lip pairs")).toHaveLength(1);
    selector.dispose();
    expect(new Set(destroyed).size).toBe(4);
  }));

test("full and oversized terrain edge tables preserve the direct route until safe reuse", () =>
  withGpu(({ selector, encoder, writes }) => {
    const block = layout.maxCellPairs * layout.pair.words;
    expect(selector.add(new Uint32Array(1), eye, 0)).toBeUndefined();
    expect(selector.add(new Uint32Array(block + layout.pair.words), eye, 0)).toBeUndefined();
    for (let used = 0; used < layout.maxPairs; used += layout.maxCellPairs)
      expect(selector.add(new Uint32Array(block), eye, 0)).toBeDefined();
    selector.encode(encoder);
    const fresh = new Uint32Array(block);
    expect(selector.add(fresh, eye, 0)).toBeUndefined();
    selector.encode(encoder);
    expect(selector.add(fresh, eye, 0)?.offset).toBe(0);
    expect(writes.at(-1)?.offset).toBe(0);
  }));

test("a declined terrain pipeline keeps direct draws available without repeated compilation", async () => {
  let attempts = 0;
  const device = {
    createShaderModule: () => ({}),
    async createComputePipelineAsync() {
      attempts++;
      throw new Error("Unavailable");
    },
  };
  const shadows: StreetWebgpuShadows = Object.assign(Object.create(StreetWebgpuShadows.prototype), {
    device,
  });
  const pairs = terrainLipSource(geometry(layout.lanes + 1)).packed!;
  expect(shadows.terrainLipDraw(pairs, eye, 6)).toBeUndefined();
  await Promise.resolve();
  expect(shadows.terrainLipDraw(pairs, eye, 6)).toBeUndefined();
  expect(attempts).toBe(1);
  expect(shadows.lipSelection).toBeUndefined();
});

test("only a resident terrain cell with an accepted top can publish an indirect shadow map", () =>
  withGpu(({ selector, device, pipeline, encoder, calls }) => {
    const world = new StreetWorld(
      null,
      [0, 0, 0],
      () => {},
      () => {},
    );
    const { vertices, indices, spans } = geometry(layout.lanes + 1);
    const mesh = {
      kind: "terrain",
      id: "cell:detail",
      indices,
      vertices,
      appearance: { spans },
    } as StreetChunk;
    const chunk = { mesh, bounds: [-32, -32, 0, 32, 32, 64] } as Chunk;
    world.cache.set(chunk, {} as Resident);
    const depth = { size: target.size, layers: [{}], axes: [] as (number[][] | undefined)[] };
    const shadows = Object.assign(Object.create(StreetWebgpuShadows.prototype), {
      device,
      lipSelection: selector,
      lipPipeline: pipeline,
      terrainLips: depth,
      projectionStride: 256,
      motionField: { entries: [] },
      selection: { beginFrame() {} },
      pending: new Map(),
      nearRestorations: new Map(),
      scopedNearOmissions: new Map(),
      pipelines: new Map([["ordinary", { depth: {} }]]),
    });
    const geometryResource = { vertices: {}, indices: {}, indexFormat: "uint16" };
    const residents = new Map([[mesh, geometryResource]]);
    const preview = {
      shadows,
      usesTerrainLipShadows: true,
      usesLocalShadowDetail: false,
      geometry: residents,
      queueShadowCascade: (
        target: StreetShadowTarget,
        axes: number[][],
        eye: readonly number[],
        casters: StreetWebgpuShadowCaster[],
      ) => shadows.queue({ target, axes, eye, casters }),
    };
    Object.assign(world, { webgpuPreview: preview });
    const paint = (p: readonly [number, number, number]) => {
      calls.length = 0;
      world.paintShadows(
        p,
        () => true,
        false,
        () => null,
        false,
        undefined,
        {
          target,
          axes,
          eye: p,
          camera: { eye: p, yaw: 0, pitch: 0, aspect: 1 },
        },
      );
      shadows.paint(encoder, () => ({ geometry: geometryResource }), false);
    };
    paint(eye);
    expect(calls).toBeEmpty();
    expect(world.shadowRevision).toBe(1);
    paint(eye);
    expect(calls).toEqual(["dispatch 1", "uint32", "indirect 0"]);
    expect(depth.axes[0]).toBe(axes);
    paint([-30, 0, 3]);
    expect(calls).toBeEmpty();
    expect(depth.axes[0]).toBeUndefined();
    Object.assign(preview, { inspection: { active: true } });
    paint(eye);
    expect(calls[0]).toBe("uint16");
    expect(calls).toHaveLength(1 + layout.lanes);
    Object.assign(preview, { inspection: undefined });
    residents.clear();
    paint(eye);
    expect(calls[0]).toBe("uint16");
    expect(calls[1]).toBe("direct 6 3");
    expect(calls).toHaveLength(1 + layout.lanes);
    world.terrainLipShadows.stop();
  }));

test("terrain relief uses opaque resident surface ranges within the local shadow footprint", () => {
  const mesh = {
    kind: "terrain",
    id: "ridge:detail",
    appearance: {
      spans: [
        { first: 0, count: 3, terrain: { parallax: {} } },
        { first: 3, count: 6, terrain: { projectedDetail: true } },
        { first: 9, count: 3, terrain: { parallax: {} }, overlay: true },
        { first: 12, count: 3, terrain: { parallax: {} }, cutout: true },
        { first: 15, count: 3, terrain: { parallax: {} }, water: true },
        { first: 18, count: 3, terrain: { parallax: {} }, noDecalColor: true },
        { first: 21, count: 3, road: {} },
        { first: 24, count: 6, terrain: { parallax: {} } },
        { first: 30, count: 9, terrain: { parallax: {} } },
      ],
    },
  } as unknown as StreetChunk;
  const chunk = { mesh, spanBounds: [] } as unknown as Chunk;
  const r = settings.radiusMeters;
  chunk.spanBounds![7] = [r + 1, 0, 0, r + 2, 0, 4];
  chunk.spanBounds![8] = [r, 0, 0, r + 2, 0, 4];
  const casters: StreetWebgpuShadowCaster[] = [];
  appendTerrainReliefCasters(casters, chunk, eye);
  expect(casters).toEqual([
    { mesh, first: 0, count: 9, mask: null, range: 0 },
    { mesh, first: 30, count: 9, mask: null, range: 0 },
  ]);
});

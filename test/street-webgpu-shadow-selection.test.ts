import { expect, test } from "bun:test";
import type { Bounds } from "../src/map/native-spatial";
import type { InstanceTile, StreetChunk } from "../src/explore/assets/street-mesh";
import { streetShadowSelection as layout } from "../src/explore/lighting/street-shadow-constants";
import { streetShadowIntersectsBounds } from "../src/explore/lighting/street-shadows";
import { streetRigidInstanceLayout } from "../src/explore/world/street-instance-layout";
import type { Chunk, Resident } from "../src/explore/world/street-world-types";
import { StreetWorld } from "../src/explore/world/street-world";
import {
  StreetShadowSelection,
  shadowSelectionCoverage,
} from "../src/explore/webgpu/street-webgpu-shadow-selection.hot";
import {
  StreetWebgpuShadows,
  type StreetWebgpuShadowCaster,
} from "../src/explore/webgpu/street-webgpu-shadows";
import type { GpuGeometry } from "../src/explore/webgpu/street-webgpu-resources";

const axes = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
];
const eye = [8, 0, 0] as const;
const target = { size: 1024, layer: 0, distant: false };
const box = (x: number): Bounds => [x, 0, 0, x + 0.25, 0.25, 0.25];
const tiles: InstanceTile[] = [
  { bounds: box(-1.25), first: 0, count: 2 },
  { bounds: box(0), first: 2, count: 1 },
  { bounds: box(2), first: 3, count: 1 },
  { bounds: box(1), first: 4, count: 2 },
];
const stride = streetRigidInstanceLayout.strideFloats;
const mask = { webgl: null };
const caster = (x: number, tiled = false): StreetWebgpuShadowCaster => {
  const bounds = tiled ? ([-2, 0, 0, 3, 1, 1] as Bounds) : box(x);
  const instances = tiled ? { poses: new Float32Array(stride * 6), tiles } : undefined;
  return {
    mesh: {
      kind: "prop",
      id: "prop",
      bounds,
      instances,
      indices: new Uint16Array(6),
    } as StreetChunk,
    first: 0,
    count: 6,
    range: 0,
    mask: null,
    selection: {
      bounds,
      instances: tiled ? 6 : 1,
      stride: tiled ? stride : 0,
      tiles: tiled ? tiles : undefined,
    },
  };
};

test("resident shadows use light volume cells even when the camera sees no member", () => {
  const world = new StreetWorld(
    null,
    eye,
    () => {},
    () => {},
  );
  const hiddenCell = { bounds: [-2, 0, 0, 10, 1, 1], visible: false, count: 3 };
  const building = caster(0);
  const batch = caster(0, true);
  const group = caster(0, true);
  delete group.mesh.instances!.tiles;
  batch.mesh.appearance = {
    spans: [
      { first: 0, count: 3, texture: "screen", cutout: true },
      { first: 3, count: 3 },
    ],
  } as StreetChunk["appearance"];
  batch.mesh.vegetationFadeStart = 10;
  batch.mesh.vegetation = 50;
  const geometry = new Map();
  let selected: StreetWebgpuShadowCaster[] = [];
  const preview = {
    shadows: { selection: {} },
    pressure: { limit: Infinity },
    acceptsShadows: true,
    geometry,
    modelLodScaleAt: () => 0.5,
    queueShadowCascade(
      _target: unknown,
      _axes: unknown,
      _eye: unknown,
      casters: StreetWebgpuShadowCaster[],
    ) {
      selected = casters;
    },
  };
  Object.assign(world, { webgpuPreview: preview });
  for (const { mesh } of [building, batch, group]) {
    geometry.set(mesh, mesh.instances ? { poses: {} } : {});
    const chunk = {
      mesh,
      bounds: mesh.bounds,
      tiles: mesh.instances?.tiles,
      visibilityCell: hiddenCell,
    } as unknown as Chunk;
    world.cache.set(chunk, { count: 6, instances: mesh.instances ? 6 : 0 } as Resident);
  }
  function paint(volume = axes) {
    world.paintShadows(
      eye,
      (bounds) => streetShadowIntersectsBounds(volume, bounds),
      false,
      () => null,
      false,
      undefined,
      { target, axes: volume, eye, camera: { eye, yaw: 0, pitch: 0, aspect: 1 } },
    );
    return selected;
  }
  const first = paint();
  expect(first.map((c) => c.first)).toEqual([0, 3, 0]);
  expect(first[0].mesh).toBe(building.mesh);
  expect(first[1].range).toBe(25);
  expect(first[2].selection?.instances).toBe(6);
  expect(first[2].selection?.tiles).toBeUndefined();
  world.textures.set("screen", mask);
  const ready = paint();
  expect(ready[0]).toBe(first[0]);
  expect(ready[1].selection).toBe(first[1].selection);
  expect(ready[1].mask).toBe(mask);
  expect(ready[1].maskDistance).toBe(25);
  expect(ready[1].range).toBe(25);
  const away = [[1, 0, 0, -9], axes[1], axes[2]];
  expect(paint(away).some((c) => c.mask)).toBeFalse();
  expect(paint(away).length).toBeGreaterThan(0);
  preview.pressure.limit = 1 << 24;
  expect(paint(away)).toBeEmpty();
  expect(paint()[0].selection).toBeUndefined();
  expect(paint()[1].selection?.tiles).toBe(tiles);
  // A nonresident batch still uses the exact host ranges for admission.
  geometry.delete(batch.mesh);
  expect(paint()[1].ranges).toEqual([
    { first: 0, count: 3 },
    { first: 4, count: 2 },
  ]);
});

test("the first contributing tile establishes readiness and direct fallback retains gaps", () => {
  const { selection } = caster(0, true);
  expect(shadowSelectionCoverage(selection!, axes, true)).toBeTrue();
  expect(shadowSelectionCoverage(selection!, axes, false)).toEqual([
    { first: 0, count: 3 },
    { first: 4, count: 2 },
  ]);
  expect(shadowSelectionCoverage({ ...selection!, tiles: [tiles[2]] }, axes, true)).toBeFalse();
  expect(shadowSelectionCoverage(caster(-2).selection!, axes, true)).toBeFalse();
});

function fixture() {
  const buffers: string[] = [],
    destroyed: string[] = [];
  const writes: { label: string; buffer: GPUBuffer; values: Uint32Array }[] = [];
  const calls: string[] = [];
  const indirect: number[] = [];
  const direct: number[][] = [];
  const offsets: number[] = [];
  const poseBuffers: GPUBuffer[] = [];
  const device = {
    limits: { maxStorageBufferBindingSize: 1 << 24, minUniformBufferOffsetAlignment: 256 },
    createBuffer({ label, size, usage }: GPUBufferDescriptor) {
      buffers.push(label!);
      return {
        label,
        size,
        usage,
        getMappedRange: () => new ArrayBuffer(size),
        unmap() {},
        destroy: () => destroyed.push(label!),
      };
    },
    createBindGroup: () => ({}),
    queue: {
      writeBuffer(
        buffer: GPUBuffer,
        _offset: number,
        data: Float32Array | Uint32Array,
        first = 0,
        count = data.length,
      ) {
        writes.push({
          label: buffer.label,
          buffer,
          values: new Uint32Array(data.slice(first, first + count).buffer),
        });
      },
    },
  } as unknown as GPUDevice;
  const encoder = {
    beginComputePass: () => ({
      setPipeline() {},
      setBindGroup(slot: number, _group: unknown, data: Uint32Array, index: number) {
        if (slot === 1) offsets.push(data[index]);
      },
      dispatchWorkgroups: (groups: number) => calls.push("dispatch " + groups),
      end() {},
    }),
    beginRenderPass: () => ({
      setPipeline() {},
      setVertexBuffer(slot: number, buffer: GPUBuffer) {
        if (slot === 1) poseBuffers.push(buffer);
      },
      setIndexBuffer() {},
      setBindGroup() {},
      drawIndexed: (...args: number[]) => direct.push(args),
      drawIndexedIndirect: (_buffer: unknown, offset: number) => indirect.push(offset),
      end: () => calls.push("render"),
    }),
  } as unknown as GPUCommandEncoder;
  const selection = new StreetShadowSelection(
    device,
    {} as ConstructorParameters<typeof StreetShadowSelection>[1],
  );
  const depth = () => ({ size: target.size, layers: [{}], axes: [] });
  const shadows = Object.assign(Object.create(StreetWebgpuShadows.prototype), {
    device,
    selection,
    projectionStride: 256,
    motionField: { entries: [] },
    pending: new Map(),
    near: depth(),
    distant: depth(),
    nearLayers: [],
    nearRestorations: new Map(),
    scopedNearOmissions: new Map(),
    pipelines: new Map([
      ["rigid", { depth: {}, cutout: {} }],
      ["ordinary", { depth: {} }],
    ]),
  });
  const residents = new Map<StreetChunk, GpuGeometry>();
  function add(c: StreetWebgpuShadowCaster, storage = true) {
    residents.set(c.mesh, {
      vertices: {},
      indices: {},
      indexFormat: "uint16",
      poses: c.mesh.instances
        ? {
            size: c.selection!.instances * c.selection!.stride * 4,
            usage: storage ? GPUBufferUsage.STORAGE : 0,
          }
        : undefined,
    } as GpuGeometry);
    return c;
  }
  function paint(casters: StreetWebgpuShadowCaster[], second?: StreetWebgpuShadowCaster[]) {
    shadows.queue({ target, axes, eye, casters, residents });
    if (second)
      shadows.queue({
        target: { ...target, distant: true },
        axes: [axes[1], axes[0], axes[2]],
        eye,
        casters: second,
        residents,
      });
    shadows.paint(
      encoder,
      (c: StreetWebgpuShadowCaster) => (c.mask ? undefined : { geometry: residents.get(c.mesh) }),
      false,
    );
  }
  return {
    buffers,
    destroyed,
    writes,
    calls,
    indirect,
    direct,
    offsets,
    selection,
    shadows,
    residents,
    poseBuffers,
    add,
    paint,
  };
}

function withSelection(run: (gpu: ReturnType<typeof fixture>) => void) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { STORAGE: 1, VERTEX: 2, INDIRECT: 4, UNIFORM: 8, COPY_DST: 16 },
  });
  try {
    run(fixture());
  } finally {
    if (prior) Object.defineProperty(globalThis, "GPUBufferUsage", prior);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
}

test("separate cascades keep distinct inputs and one tile compaction per shared mesh", () =>
  withSelection((gpu) => {
    const { add, paint, calls, indirect, writes, offsets, selection } = gpu;
    const one = add(caster(0));
    const tiled = add(caster(0, true));
    const last = add(caster(0, true));
    const packets = [one, { ...tiled, count: 3 }, { ...tiled, first: 3, count: 3 }, last];
    paint(packets, [one]);
    expect(calls).toEqual([
      "dispatch 1",
      "dispatch 1",
      "dispatch 1",
      "render",
      "dispatch 1",
      "render",
    ]);
    expect(offsets).toEqual([256, 3 * 256]);
    expect(indirect).toEqual([0, 1, 2, 3, 0].map((i) => i * layout.commandBytes));
    const inputs = writes.filter((w) => w.label === "Shadow caster draws");
    expect(inputs[0].buffer).not.toBe(inputs[1].buffer);
    const rows = inputs[0].values;
    expect(rows[layout.draw.words + layout.draw.spans]).toBe(2);
    expect(rows[2 * layout.draw.words + layout.draw.first]).toBe(3);
    expect(rows[3 * layout.draw.words + layout.draw.output]).toBe(stride * 6);
    const recorded = writes.filter((w) => w.label === "Shadow caster bounds");
    expect(recorded).toHaveLength(1);
    const firstTile = 2 * layout.tile.words;
    expect(recorded[0].values[firstTile + layout.tile.count]).toBe(2);
    expect(recorded[0].values[firstTile + layout.tile.words + layout.tile.first]).toBe(2);
    paint(packets);
    expect(writes.filter((w) => w.label === "Shadow caster bounds")).toHaveLength(1);
    expect(selection.poseOffset(1)).toBe(0);
    expect(selection.poseOffset(3)).toBe(stride * 6 * 4);
    selection.dispose();
    expect(gpu.destroyed.sort()).toEqual(
      gpu.buffers.filter((name) => name.startsWith("Shadow ")).sort(),
    );
  }));

test("untiled instance groups reuse their resident poses between compacted draws", () =>
  withSelection(({ add, paint, poseBuffers, residents, selection, indirect, writes }) => {
    const tiled = add(caster(0, true));
    const group = caster(0, true);
    delete group.mesh.instances!.tiles;
    delete group.selection!.tiles;
    add(group, false);
    paint([tiled, group, tiled]);
    expect(indirect).toHaveLength(3);
    expect(poseBuffers[0]).toBe(selection.poses);
    expect(poseBuffers[1]).toBe(residents.get(group.mesh)!.poses!);
    expect(poseBuffers[2]).toBe(selection.poses);
    const rows = writes.find((w) => w.label === "Shadow caster draws")!.values;
    expect(rows[layout.draw.words + layout.draw.instances]).toBe(6);
    expect(rows[layout.draw.words + layout.draw.tiles]).toBe(0);
  }));

test("off-volume and missing mask packets cannot make a cascade ready", () =>
  withSelection(({ add, paint, indirect, shadows }) => {
    const outside = add(caster(2));
    const absent = add({ ...caster(0), mask });
    paint([outside, absent]);
    expect(indirect).toBeEmpty();
    expect(shadows.retainedNearLayer(0)).toBeUndefined();
    const inside = add(caster(0));
    paint([outside, absent, inside]);
    expect(indirect).toEqual([2 * layout.commandBytes]);
    expect(shadows.retainedNearLayer(0).axes).toBe(axes);
  }));

test("unsupported storage and oversized requests fall back to original tile offsets", () =>
  withSelection(({ add, paint, indirect, direct }) => {
    const noStorage = add(caster(0, true), false);
    const tooLarge = caster(0, true);
    tooLarge.selection!.instances = Math.floor(layout.maxPoseWords / stride) + 1;
    add(tooLarge);
    paint([noStorage, tooLarge]);
    expect(indirect).toBeEmpty();
    expect(direct).toEqual([
      [6, 3, 0, 0, 0],
      [6, 2, 0, 0, 4],
      [6, 3, 0, 0, 0],
      [6, 2, 0, 0, 4],
    ]);
  }));

test("a full draw table preserves its indirect rows and directly submits the overflow", () =>
  withSelection(({ add, paint, indirect, direct }) => {
    const one = add(caster(0));
    paint(new Array(layout.maxDraws + 1).fill(one));
    expect(indirect.length).toBe(layout.maxDraws);
    expect(indirect.at(-1)).toBe((layout.maxDraws - 1) * layout.commandBytes);
    expect(direct).toEqual([[one.count, 1, one.first]]);
  }));

test("a full bounds table is recycled only after all cascades have finished", () =>
  withSelection(({ add, paint, indirect, direct, writes }) => {
    const batch = caster(0, true);
    const bounds = box(0);
    const count = layout.maxBounds - 1;
    const all = Array.from({ length: count }, (_, first) => ({ bounds, first, count: 1 }));
    batch.mesh.instances = { poses: new Float32Array(count * stride), tiles: all };
    batch.selection = { bounds, instances: count, stride, tiles: all };
    const extra = add(caster(0));
    paint([add(batch)], [extra]);
    expect(indirect).toEqual([0]);
    expect(direct).toEqual([[extra.count, 1, extra.first]]);
    paint([extra]);
    expect(indirect).toEqual([0, 0]);
    const records = writes.filter((w) => w.label === "Shadow caster bounds");
    expect(records.map((w) => w.values.length / layout.tile.words)).toEqual([layout.maxBounds, 1]);
  }));

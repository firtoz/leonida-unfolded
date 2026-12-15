import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { plantLevelSelection as layout } from "../src/explore/foliage/street-plant-level-constants";
import { streetDrawColorRoute } from "../src/explore/materials/street-material-constants";
import { StreetPlantSelection } from "../src/explore/webgpu/street-webgpu-plant-levels.hot";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import type { StreetWebgpuPropInputs } from "../src/explore/webgpu/street-webgpu-resources";
import type { StreetWebgpuShadowCaster } from "../src/explore/webgpu/street-webgpu-shadows";
import { streetAffineInstanceLayout } from "../src/explore/world/street-instance-layout";
import { StreetWorld } from "../src/explore/world/street-world";
import { prepareStreetChunkPainter } from "../src/explore/world/street-world-chunk-pass.hot";
import { residentPlantDraws } from "../src/explore/world/street-world-plant-selection.hot";
import { nativeMeshFoliage } from "../src/explore/world/street-world-render-inputs.hot";
import type { Chunk, Resident } from "../src/explore/world/street-world-types";

const stride = streetAffineInstanceLayout.strideFloats;
const eye = [8192.0001, 0, 0] as const;
const gaps = [
  { first: 0, count: 2 },
  { first: 3, count: 2 },
];
function plant(oneMask = true) {
  const poses = new Float32Array(5 * stride);
  for (const [i, x] of [0, 7.5, 11, 20, 60].entries()) poses[i * stride] = 8192 + x;
  return {
    id: "plant",
    kind: "foliage",
    vegetation: 80,
    vegetationFadeStart: 65,
    bounds: [0, 0, 0, 1, 1, 1],
    instances: { poses, affine: true },
    plantLevels: [10, 20, 100].map((endMeters, firstSpan) => ({ firstSpan, endMeters })),
    appearance: {
      spans: [0, 1, 2].map((i) => ({
        first: i * 6,
        count: 6,
        texture: oneMask || !i ? "leaves" : "distant",
        cutout: true,
      })),
    },
  } as StreetChunk;
}

function fixture() {
  const destroyed: string[] = [],
    copies: number[][] = [],
    dispatches: number[] = [];
  const writes: { label: string; words: Uint32Array }[] = [];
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
        _offset: number,
        data: Uint32Array | Float32Array,
        first = 0,
        size = data.length,
      ) => {
        writes.push({
          label: buffer.label,
          words: new Uint32Array(data.slice(first, first + size).buffer),
        });
      },
    },
  } as unknown as GPUDevice;
  const encoder = {
    copyBufferToBuffer: (_from: unknown, a: number, _to: unknown, b: number, n: number) =>
      copies.push([a, b, n]),
    beginComputePass: () => ({
      setPipeline() {},
      setBindGroup() {},
      dispatchWorkgroups: (count: number) => dispatches.push(count),
      end() {},
    }),
  } as unknown as GPUCommandEncoder;
  const pipeline = { getBindGroupLayout: () => ({}) } as unknown as GPUComputePipeline;
  const selector = new StreetPlantSelection(device, pipeline);
  const resident = (poses: Float32Array, copy = true) =>
    ({ size: poses.byteLength, usage: copy ? GPUBufferUsage.COPY_SRC : 0 }) as GPUBuffer;
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const mask = { webgl: null };
  world.textures.set("leaves", mask);
  const preview = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    device,
    quality: {},
    plantSelection: selector,
    plantLevelPipeline: pipeline,
    geometry: new Map(),
    textures: new Map([[mask, {}]]),
    shadows: { selection: {} },
    residency: { textureBytes: Infinity, geometryBytes: Infinity },
    pressure: { limit: Infinity },
    pass: { drawIndexedIndirect() {} },
    initialSceneReady: true,
    modelLodScaleAt: () => 1,
  });
  Object.assign(world, { webgpuPreview: preview });
  const install = (mesh: StreetChunk) =>
    preview.geometry.set(mesh, {
      poses: resident(mesh.instances!.poses),
      poseSource: mesh.instances!.poses,
    });
  return {
    selector,
    resident,
    install,
    world,
    preview,
    mask,
    writes,
    dispatches,
    copies,
    destroyed,
    encode: () => selector.encode(() => encoder),
  };
}

function withPlant(run: (f: ReturnType<typeof fixture>) => void) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { STORAGE: 1, VERTEX: 2, INDIRECT: 4, COPY_SRC: 8, COPY_DST: 16 },
  });
  try {
    run(fixture());
  } finally {
    if (prior) Object.defineProperty(globalThis, "GPUBufferUsage", prior);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
}

test("plant groups share pose residency across two independent visibility selections", () =>
  withPlant((f) => {
    const { selector, resident, writes, copies, dispatches, encode } = f;
    const input = plant().instances!.poses;
    const source = resident(input);
    const cuts = new Float64Array([7.5 ** 2, 17.5 ** 2]);
    const first = selector.add(input, source, eye, cuts, gaps, 3)!;
    const a = first(0, 0, 3),
      b = first(2, 9, 6);
    const second = selector.add(input, source, [8192, 0, 1], cuts, undefined, 1)!;
    const c = second(1, 6, 3);
    expect(a.commands).toBe(c.commands);
    expect(a.poses).toBe(c.poses);
    expect([a.offset, b.offset, c.offset]).toEqual([0, 1, 3].map((i) => i * layout.commandBytes));
    encode();
    expect(copies).toEqual([[0, 0, input.byteLength]]);
    expect(dispatches).toEqual([2]);
    const get = (name: string) => writes.find((w) => w.label === name)!.words;
    const data = get("Plant batches"),
      floats = new Float32Array(data.buffer);
    expect(floats[layout.batch.eye] + floats[layout.batch.eyeTail]).toBeCloseTo(eye[0], 9);
    expect(floats[layout.batch.cuts]).toBe(cuts[0]);
    expect(data[layout.batch.draws]).toBe(2);
    expect(data[layout.batch.words + layout.batch.destination]).toBe(4);
    expect(data[layout.batch.words + layout.batch.source]).toBe(0);
    expect(Array.from(get("Plant visibility ranges"))).toEqual([0, 2, 3, 2, 0, 5]);
    expect(get("Plant material runs")[layout.draw.words + layout.draw.level]).toBe(2);
    const reuse = selector.add(input, source, eye, cuts, gaps, 1)!;
    expect(reuse(0, 0, 3).offset).toBe(0);
    encode();
    encode();
    expect(copies).toHaveLength(1);
    expect(dispatches).toEqual([2, 1]);
    selector.dispose();
    expect(new Set(f.destroyed).size).toBe(6);
  }));

test("held plant tiers reuse the dispatch until a single input changes", () =>
  withPlant(({ selector, resident, encode, copies, writes, dispatches }) => {
    const input = plant().instances!.poses;
    const source = resident(input);
    const cuts = new Float64Array([7.5 ** 2, 17.5 ** 2]);
    const submit = (x: number, ranges = gaps, first = 0) => {
      const reserve = selector.add(input, source, [x, 0, 0], cuts, ranges, 1)!;
      reserve(0, first, 3);
      encode();
    };
    submit(eye[0]);
    submit(
      eye[0],
      gaps.map((r) => ({ ...r })),
    );
    expect(dispatches).toEqual([1]);
    expect(writes).toHaveLength(3);
    submit(8192);
    expect(writes.at(-1)?.label).toBe("Plant batches");
    cuts[0] += 0.0000001;
    submit(8192);
    expect(writes.at(-1)?.label).toBe("Plant batches");
    const shifted = [{ first: 1, count: 2 }, gaps[1]];
    submit(8192, shifted);
    expect(writes.at(-1)?.label).toBe("Plant visibility ranges");
    submit(8192, shifted, 3);
    expect(writes.at(-1)?.label).toBe("Plant material runs");
    submit(8192, shifted, 3);
    expect(dispatches).toEqual([1, 1, 1, 1, 1]);
    expect(writes).toHaveLength(7);
    expect(copies).toHaveLength(1);
  }));

test("invalid or oversized groups retain the host path without consuming draw addresses", () =>
  withPlant(({ selector, resident, writes, encode }) => {
    const input = plant().instances!.poses;
    const source = resident(input, false);
    const cuts = new Float64Array([16]);
    expect(selector.add(input, source, eye, cuts, [], 1)).toBeUndefined();
    expect(selector.add(input, source, eye, cuts, [{ first: 4, count: 2 }], 1)).toBeUndefined();
    expect(selector.add(input, source, eye, cuts, [gaps[1], gaps[0]], 1)).toBeUndefined();
    expect(selector.add(input, source, eye, cuts, undefined, layout.maxDraws + 1)).toBeUndefined();
    const many = new Float32Array((layout.maxGroup + 1) * stride);
    expect(selector.add(many, resident(many), eye, cuts, undefined, 1)).toBeUndefined();
    const add = selector.add(input, source, eye, cuts, undefined, 1)!;
    expect(add(0, 0, 6).offset).toBe(0);
    encode();
    expect(writes.filter((w) => w.label === "Resident plant poses")).toHaveLength(1);
  }));

test("resident tier gates preserve incomplete material, pressure and canopy handoffs", () =>
  withPlant((f) => {
    const { world, preview, install } = f;
    const mesh = plant(false);
    const select = (shadow = false, ready = 7) =>
      residentPlantDraws(world, preview, mesh, eye, 1, gaps, ready, shadow);
    expect(select()).toBeUndefined();
    install(mesh);
    expect(select(false, 3)).toBeUndefined();
    const second = { webgl: null };
    world.textures.set("distant", second);
    expect(select()).toBeUndefined();
    preview.textures.set(second, {});
    expect(select(true)).toBeUndefined();
    expect(select()?.command).toBeFunction();
    preview.geometry.get(mesh).poseSource = new Float32Array(mesh.instances!.poses);
    expect(select()).toBeUndefined();
    install(mesh);
    preview.pressure.limit = 512;
    expect(select()).toBeUndefined();
    preview.pressure.limit = Infinity;
    const paired = plant();
    paired.vegetationLod = { key: "leaf", parent: "canopy", level: 0, count: 5 };
    install(paired);
    expect(residentPlantDraws(world, preview, paired, eye, 1, gaps, 7)).toBeUndefined();
    const far = residentPlantDraws(world, preview, mesh, [0, 0, 0], 1, gaps, 7);
    expect(far).toEqual({ first: 2, last: 2 });
  }));

test("the accepted pivot boxes exclude invisible tiers and retain transition ties", () =>
  withPlant(({ world, preview, install, dispatches, encode }) => {
    const mesh = plant();
    mesh.instances!.tiles = [
      { first: 0, count: 2, bounds: mesh.bounds },
      { first: 2, count: 1, bounds: mesh.bounds },
      { first: 3, count: 2, bounds: mesh.bounds },
    ];
    install(mesh);
    const at = (x: number, visible: typeof gaps, scale = 1) =>
      residentPlantDraws(world, preview, mesh, [x, 0, 0], scale, visible, 7);
    expect(at(8192, [gaps[0]])).toEqual({ first: 0, last: 0 });
    expect(at(8192, [{ first: 2, count: 1 }])).toEqual({ first: 1, last: 1 });
    expect(at(8192, [gaps[1]])).toEqual({ first: 2, last: 2 });
    // Repeated small moves must accumulate from the last full test. At
    // the exact 17.5m cut the nearest pivot switches back to level one.
    expect(at(8193, [gaps[1]])).toEqual({ first: 2, last: 2 });
    expect(at(8194, [gaps[1]])).toEqual({ first: 2, last: 2 });
    expect(at(8194.5, [gaps[1]])?.first).toBe(1);
    expect(at(8194.5, [gaps[0]])).toEqual({ first: 0, last: 0 });
    expect(at(8192, [{ first: 2, count: 1 }], 2)).toEqual({ first: 0, last: 0 });
    encode();
    expect(dispatches).toEqual([1]);
    const transition = at(8192 - 0.0001, [gaps[0]])!;
    expect([transition.first, transition.last]).toEqual([0, 1]);
    expect(transition.command).toBeFunction();
  }));

test("a saturated resident pool cannot recycle poses inside one submission", () =>
  withPlant(({ selector, resident, encode, copies, dispatches }) => {
    const full = new Float32Array(layout.maxInstances * stride);
    const next = plant().instances!.poses;
    const cuts = new Float64Array([36]);
    const accepted = selector.add(full, resident(full), eye, cuts, gaps, 1)!;
    expect(accepted(1, 0, 6).offset).toBe(0);
    expect(selector.add(next, resident(next), eye, cuts, gaps, 1)).toBeUndefined();
    encode();
    selector.add(next, resident(next), eye, cuts, gaps, 1)!(1, 0, 6);
    encode();
    expect(dispatches).toEqual([1, 1]);
    expect(copies).toEqual([
      [0, 0, full.byteLength],
      [0, 0, next.byteLength],
    ]);
  }));

test("the color painter forwards only emitted level runs and preserves packed fades", () =>
  withPlant(({ world, preview, install, writes, encode }) => {
    const mesh = plant();
    mesh.packedPlantFade = true;
    mesh.packedPlantRange = true;
    install(mesh);
    const inputs: StreetWebgpuPropInputs[] = [];
    preview.drawProp = (
      _mesh: unknown,
      _first: number,
      _count: number,
      _texture: unknown,
      _single: boolean,
      _cutout: boolean,
      prop: StreetWebgpuPropInputs,
    ) => {
      inputs.push(prop);
      return true;
    };
    const chunk = {
      mesh,
      nativeFoliage: nativeMeshFoliage(mesh),
      drawDistance: 0,
      drawColorRoutes: new Uint8Array(3).fill(streetDrawColorRoute.refined),
    };
    const draw = prepareStreetChunkPainter({
      preview,
      placedCanopyChildren: new Set(),
      eye,
      plantProjection: 1,
      draws: 0,
      textured: 0,
      vegetationDraws: 0,
    } as Parameters<typeof prepareStreetChunkPainter>[0]);
    const paint = () =>
      draw.call(world, {
        chunk,
        foliage: true,
        gpu: { instanceMode: 1 },
        colorRanges: gaps,
        from: 65,
        to: 80,
      } as unknown as Parameters<typeof draw>[0]);
    paint();
    expect(inputs.map((i) => i.plantCommand?.offset)).toEqual([
      0,
      layout.commandBytes,
      2 * layout.commandBytes,
    ]);
    expect(
      inputs.every((i) => i.vegetationFade?.[0] === 65 && i.vegetationFade?.[1] === 80),
    ).toBeTrue();
    encode();
    const batch = writes.find((w) => w.label === "Plant batches")!;
    expect(new Float32Array(batch.words.buffer)[layout.batch.cuts]).toBe(6 ** 2);
    // A focus ray must only see the poses assigned to this material's tier.
    preview.recordFocusCutout = () => {};
    inputs.length = 0;
    paint();
    expect(inputs.every((i) => !i.plantCommand)).toBeTrue();
    expect(inputs.map((i) => i.ranges)).toEqual([
      [{ first: 0, count: 1 }],
      [{ first: 1, count: 1 }],
      [{ first: 3, count: 2 }],
    ]);
  }));

test("an independent shadow group uses one resident mask and its own light ranges", () =>
  withPlant(({ world, preview, install, mask, encode, writes }) => {
    const mesh = plant();
    install(mesh);
    const chunk = {
      mesh,
      bounds: mesh.bounds,
      tiles: gaps.map(({ first, count }) => ({ first, count, bounds: mesh.bounds })),
    } as unknown as Chunk;
    world.cache.set(chunk, { count: 18, instances: 5 } as Resident);
    let selected: StreetWebgpuShadowCaster[] = [];
    preview.queueShadowCascade = (
      _target: unknown,
      _axes: unknown,
      _eye: unknown,
      casters: StreetWebgpuShadowCaster[],
    ) => {
      selected = casters;
    };
    const target = { size: 1024, layer: 0, distant: false };
    world.paintShadows(
      eye,
      () => true,
      false,
      () => null,
      false,
      undefined,
      { target, axes: [], eye, camera: { eye, yaw: 0, pitch: 0, aspect: 1, fov: 45 } },
    );
    expect(selected).toHaveLength(3);
    expect(selected.every((c) => c.mask === mask && c.range === 80)).toBeTrue();
    expect(selected.map((c) => c.plantCommand?.offset)).toEqual([
      0,
      layout.commandBytes,
      2 * layout.commandBytes,
    ]);
    encode();
    const ranges = writes.find((w) => w.label === "Plant visibility ranges")!;
    expect(Array.from(ranges.words)).toEqual([0, 2, 3, 2]);
  }));

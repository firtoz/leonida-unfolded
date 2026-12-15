import { afterEach, beforeEach, expect, test } from "bun:test";
import { streetWebgpuTextureFeedback as plan } from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWebgpuTextureFeedback } from "../src/explore/webgpu/street-webgpu-texture-feedback.hot";
import {
  streetFocusPriority,
  streetFrustum,
  type StreetStreamView,
} from "../src/explore/streaming/street-priority";
import { streetTexturePlanning } from "../src/explore/streaming/street-streaming-constants";
import { streetTexturePriority } from "../src/explore/world/street-texture-priority.hot";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { nativeCanopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";
import {
  streetAffineInstanceLayout,
  streetTileVisibilityLayout,
} from "../src/explore/world/street-instance-layout";
import type { Chunk } from "../src/explore/world/street-world-types";
import { StreetWorld } from "../src/explore/world/street-world";
import { emptyBounds, extendBounds, type Bounds } from "../src/map/native-spatial";

const globals = {
  GPUBufferUsage: { STORAGE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 },
  GPUMapMode: { READ: 1 },
};
const original = new Map<string, PropertyDescriptor | undefined>();
beforeEach(() => {
  for (const [name, value] of Object.entries(globals)) {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
});
afterEach(() => {
  for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

const view: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1.6, fov: 55 };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

// Decode the actual uploads. Use ordinary JS distances and signed coordinates
// here, independent of WGSL vector arithmetic.
function compute([groups, bounds, masks]: Uint32Array[], count: number) {
  const interval = (word: number) => [(word & 65535) - 32768, (word >>> 16) - 32768];
  const eye = Array.from(groups.slice(0, 3), interval);
  for (let i = 1; i <= count; i++) {
    const [first, tiles, offset, radius] = groups.subarray(4 * i, 4 * i + 4);
    masks.fill(0, offset, offset + Math.ceil(tiles / 32));
    for (let tile = 0; tile < tiles; tile++) {
      const distance = eye.map(([min, max], axis) => {
        const [lo, hi] = interval(bounds[4 * (first + tile) + axis]);
        return Math.max(0, lo - max, min - hi);
      });
      if (Math.hypot(...distance) <= radius)
        masks[offset + Math.floor(tile / 32)] |= 1 << (tile % 32);
    }
  }
}

function standIn() {
  const state = {
    buffers: [] as Uint32Array[],
    writes: [] as number[],
    copies: [] as number[],
    destroyed: 0,
    maps: 0,
    unmapped: 0,
    map: () => Promise.resolve(),
    allocationError: false,
  };
  const device = {
    limits: {
      maxStorageBuffersPerShaderStage: 8,
      maxBindingsPerBindGroup: 1000,
      maxBufferSize: 1 << 28,
      maxStorageBufferBindingSize: 1 << 27,
      maxComputeWorkgroupsPerDimension: 65535,
      maxComputeWorkgroupSizeX: 256,
      maxComputeInvocationsPerWorkgroup: 256,
    },
    createShaderModule() {},
    async createComputePipelineAsync() {
      return { getBindGroupLayout() {} };
    },
    pushErrorScope() {},
    async popErrorScope() {
      return state.allocationError ? Error() : null;
    },
    createBuffer({ size }: GPUBufferDescriptor) {
      const words = new Uint32Array(size / 4);
      state.buffers.push(words);
      return {
        words,
        mapAsync() {
          state.maps++;
          return state.map();
        },
        getMappedRange(start: number, bytes: number) {
          return words.buffer.slice(start, start + bytes);
        },
        unmap() {
          state.unmapped++;
        },
        destroy() {
          state.destroyed++;
        },
      };
    },
    createBindGroup() {},
    queue: {
      writeBuffer(
        { words }: { words: Uint32Array },
        offset: number,
        data: Uint32Array,
        start: number,
        count: number,
      ) {
        words.set(data.subarray(start, start + count), offset / 4);
        state.writes.push(count * 4);
      },
    },
  } as unknown as GPUDevice;
  const encoder = {
    beginComputePass() {
      return {
        setPipeline() {},
        setBindGroup() {},
        end() {},
        dispatchWorkgroups(count: number) {
          compute(state.buffers, count);
        },
      };
    },
    copyBufferToBuffer(
      src: { words: Uint32Array },
      _: number,
      dst: { words: Uint32Array },
      __: number,
      bytes: number,
    ) {
      dst.words.set(src.words.subarray(0, bytes / 4));
      state.copies.push(bytes);
    },
  } as unknown as GPUCommandEncoder;
  return { device, encoder, state };
}

function group(count: number, offset: number) {
  const visibilityTiles = new Float64Array(count * streetTileVisibilityLayout.stride);
  const tiles = Array.from({ length: count }, (_, i) => {
    const x = i === 31 || i === 32 ? 14 : 100 + i;
    const y = i === 31 ? -1.5 : i === 32 ? 1.5 : (i % 5) - 2;
    const bounds: Bounds = [x + offset, y - 0.1, -1, x + offset + 0.5, y + 0.1, 1];
    visibilityTiles.set(bounds, i * streetTileVisibilityLayout.stride);
    return { bounds, first: i, count: 1 };
  });
  const packedTileCells = tiles.map(({ bounds }) => ({ bounds, minimumPriority: 0 }));
  return {
    tiles,
    visibilityTiles,
    packedTileCells,
    horizon: 7000,
    bounds: [0, -100, -5, 5000, 100, 5],
  } as Chunk;
}

test("moving texture priority agrees with exhaustive projection, even across mask words and replacement", async () => {
  const { device, encoder, state } = standIn();
  const feedback = new StreetWebgpuTextureFeedback(device);
  const batches = [group(65, -0.05), group(plan.minimumPlanTiles, 0.3)];
  const world = {
    webgpuPreview: { device, textureFeedback: feedback },
    packedTileCells: {
      size: plan.minimumCells,
      values() {
        return batches.flatMap((b) => b.packedTileCells!);
      },
    },
  } as unknown as StreetWorld;
  const rank = (camera: StreetStreamView) => {
    const visible = streetFrustum(camera, 1.18);
    const focus = streetFocusPriority(camera);
    const priority = streetTexturePriority(world, camera, visible, focus, true);
    for (const chunk of batches) {
      const scores = chunk.tiles!.map((t) =>
        visible(t.bounds, chunk.horizon) ? focus(t.bounds) : Infinity,
      );
      const best = Math.min(...scores);
      expect(priority(chunk)).toBeCloseTo(Number.isFinite(best) ? best : focus(chunk.bounds), 8);
      if (Number.isFinite(best)) expect(focus(chunk.focusTile!.bounds)).toBeCloseTo(best, 8);
    }
  };
  await flush();
  rank({ ...view, eye: [0, -1, 0] });
  expect(batches[0].focusTile).toBe(batches[0].tiles![31]);
  const collect = feedback.encode(encoder)!;
  expect(state.maps).toBe(0);
  expect(feedback.begin(view)).toBeUndefined();
  expect(feedback.encode(encoder)).toBeUndefined();
  collect();
  expect(state.maps).toBe(1);
  await flush();
  expect(state.unmapped).toBe(1);
  expect(state.copies).toEqual([(3 + Math.ceil(plan.minimumPlanTiles / 32)) * 4]);
  expect(feedback.masks[0]).toBe(0x80000000);
  expect(feedback.masks[1]).toBe(1);
  rank({ ...view, eye: [0, 1, 0] });
  expect(feedback.ready).toBe(true);
  expect(batches[0].focusTile).toBe(batches[0].tiles![32]);
  feedback.encode(encoder)!();
  expect(state.writes).toHaveLength(3); // Static bounds once and two descriptor updates.
  await flush();
  batches[0] = group(65, -13.95);
  rank({ ...view, eye: [0, -1.5, 0] });
  expect(batches[0].focusTile).toBe(batches[0].tiles![31]);
  for (let i = 1; i <= 16; i++) {
    feedback.encode(encoder)?.();
    await flush();
    rank({ ...view, yaw: i * 0.12, pitch: Math.sin(i) * 0.2, eye: [i * 2, -1.5 + i, -1.5] });
  }
  feedback.dispose();
  expect(state.destroyed).toBe(4);
});

test("late feedback never overrides a cut, an expired view or a larger reprojected priority", async () => {
  const { device, encoder } = standIn();
  const feedback = new StreetWebgpuTextureFeedback(device);
  const data = group(plan.minimumPlanTiles, 0).visibilityTiles!;
  await flush();
  let time = 0;
  const {
    immediateMoveMeters,
    immediateTurnRadians,
    smallMotionMilliseconds,
    warmWebgpuMilliseconds,
  } = streetTexturePlanning;
  for (const [camera, age] of [
    [{ ...view, eye: [0, 0, immediateMoveMeters + 1] }, 1],
    [{ ...view, yaw: immediateTurnRadians + 0.01 }, 1],
    [{ ...view, fov: 80 }, 1],
    [view, -1],
    [view, smallMotionMilliseconds + warmWebgpuMilliseconds + 1],
  ] as const) {
    feedback.begin(view, time);
    feedback.stage(data, 400);
    feedback.encode(encoder)!();
    await flush();
    feedback.begin(camera, time + age);
    expect(feedback.ready).toBe(false);
    expect(feedback.maskIndex(data, 400)).toBeUndefined();
    time += 1000;
  }
  feedback.begin(view, time);
  feedback.stage(data, 400);
  feedback.encode(encoder)!();
  await flush();
  feedback.begin(view, time + 1);
  expect(feedback.maskIndex(data, 400)).toBe(0);
  expect(feedback.maskIndex(data.slice(), 400)).toBeUndefined();
  expect(feedback.maskIndex(data, 40000)).toBeUndefined();
  expect(feedback.maskIndex(data, Infinity)).toBeUndefined();
  feedback.dispose();
});

test("unsupported limits, failed setup and disposal during setup leave the CPU path available", async () => {
  const { device, state } = standIn();
  const limits = { ...device.limits, maxStorageBufferBindingSize: 1024 };
  const unsupported = new StreetWebgpuTextureFeedback({ ...device, limits });
  const aborted = new StreetWebgpuTextureFeedback(device);
  aborted.dispose();
  await flush();
  expect(state.buffers).toHaveLength(0);
  expect(unsupported.begin(view)).toBeUndefined();
  state.allocationError = true;
  const failed = new StreetWebgpuTextureFeedback(device);
  await flush();
  expect(failed.begin(view)).toBeUndefined();
  expect(state.destroyed).toBe(4);
});

test("only one readback can be pending and failed maps or device disposal retire every buffer once", async () => {
  for (const reject of [false, true]) {
    const { device, state, encoder } = standIn();
    const feedback = new StreetWebgpuTextureFeedback(device);
    let release!: () => void;
    state.map = () =>
      new Promise<void>((resolve, fail) => {
        release = reject ? () => fail(Error()) : resolve;
      });
    await flush();
    feedback.begin(view);
    feedback.stage(group(plan.minimumPlanTiles, 0).visibilityTiles!, 400);
    feedback.encode(encoder)!();
    expect(feedback.begin(view)).toBeUndefined();
    if (!reject) feedback.dispose();
    release();
    await flush();
    expect(feedback.begin(view)).toBeUndefined();
    feedback.dispose();
    expect(state.destroyed).toBe(4);
    expect(state.unmapped).toBe(0);
  }
});

test("outward integer bounds retain edge candidates and never wrap unrepresentable coordinates", async () => {
  const { device, encoder } = standIn();
  const feedback = new StreetWebgpuTextureFeedback(device);
  const { stride } = streetTileVisibilityLayout;
  const data = new Float64Array(stride * (plan.minimumPlanTiles + 1));
  const radius = Math.ceil(10 * plan.radiusScale) + streetTexturePlanning.immediateMoveMeters;
  const xs = [0, radius + 0.9, radius + 1.1, -radius - 0.9, -radius - 1.1, -40000, 40000];
  xs.forEach((x, i) => data.set([x, 0, 0, x, 0, 0], stride * i));
  data.set([radius, radius, 0, radius, radius, 0], stride * xs.length);
  await flush();
  feedback.begin(view);
  feedback.stage(data, 100);
  feedback.encode(encoder)!();
  await flush();
  expect(feedback.masks[0] & 255).toBe(0b01101011);
  expect(feedback.masks[Math.floor(plan.minimumPlanTiles / 32)]).toBe(1);
  feedback.dispose();
});

test("cold bounds uploads are capped and oversized or missing chunks never borrow another mask", async () => {
  const { device, state, encoder } = standIn();
  const feedback = new StreetWebgpuTextureFeedback(device);
  const { stride } = streetTileVisibilityLayout;
  const full = new Float64Array(stride * plan.uploadTiles);
  const next = new Float64Array(stride * plan.minimumPlanTiles);
  const oversized = new Float64Array(stride * (plan.maximumTiles + 1));
  await flush();
  feedback.begin(view);
  feedback.stage(oversized, 100);
  feedback.stage(full, 100);
  feedback.stage(next, 100);
  feedback.encode(encoder)!();
  await flush();
  expect(state.writes).toEqual([plan.uploadTiles * 16, 32]);
  expect(feedback.maskIndex(full, 100)).toBeUndefined();
  feedback.begin(view);
  expect(feedback.maskIndex(next, 100)).toBeUndefined();
  expect(feedback.maskIndex(oversized, 100)).toBeUndefined();
  expect(feedback.maskIndex(full, 100)).toBe(0);
  feedback.stage(next, 100);
  feedback.encode(encoder)!();
  await flush();
  feedback.begin(view);
  expect(feedback.maskIndex(full, 100)).toBeUndefined();
  expect(feedback.maskIndex(next, 100)).toBe(0);
  feedback.dispose();
});

test("texture planning keeps sampled canopies first and prefetches hidden resident groups after visible ones", async () => {
  const { device, encoder } = standIn();
  const feedback = new StreetWebgpuTextureFeedback(device);
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const count = 97;
  const meshes = Array.from({ length: 27 }, (_, n): StreetChunk => {
    const id = nativeCanopyAtlasPrefix + n;
    const bounds = emptyBounds();
    const tiles = Array.from({ length: count }, (_, first) => {
      const x = (first % 10) * 260 + n * 3 + 10;
      const y = Math.floor(first / 10) * 256 - 1024;
      const tile: Bounds = [x, y, -1, x + 2, y + 2, 1];
      extendBounds(bounds, tile);
      return { first, count: 1, bounds: tile };
    });
    return {
      id,
      kind: "foliage",
      origin: [0, 0, 0],
      bounds,
      vegetation: 6000,
      packedSlodCenter: [0, 0, 0],
      textureDemand: { canopy: [id] },
      instances: {
        tiles,
        poses: new Float32Array(streetAffineInstanceLayout.strideFloats * count),
        affine: true,
      },
      vertices: new Float32Array(),
      indices: new Uint16Array(),
    };
  });
  world.install(null, meshes);
  Object.assign(world, {
    webgpuPreview: {
      device,
      textureFeedback: feedback,
      residency: { textureBytes: Infinity },
      setGroundTextureDemand() {},
      setPlacedDecalSources() {},
      setSurfaceSourceKeys() {},
    },
  });
  const visible = [...world.chunks.values()];
  const hidden = visible.pop()!;
  const sampled = visible.at(-1)!;
  const prepare = (moving: boolean) =>
    world.prepareTextures(visible, view, streetFrustum(view, 1.18), [], moving);
  await flush();
  prepare(true);
  feedback.encode(encoder)!();
  await flush();
  world.closestCenterSurface = (_, __, i) =>
    i === 0
      ? {
          chunk: sampled,
          span: { first: 0, count: 1, texture: sampled.mesh.id },
          depth: 45,
        }
      : null;
  prepare(true);
  expect(feedback.ready).toBe(true);
  expect([...world.canopyWanted]).toEqual([
    sampled.mesh.id,
    ...visible.slice(0, -1).map((c) => c.mesh.id),
    hidden.mesh.id,
  ]);
  feedback.encode(encoder)!();
  await flush();
  prepare(false);
  expect(feedback.encode(encoder)).toBeUndefined();
  feedback.dispose();
});

test("consecutive fast moves pause dispatch and a stable view accepts fresh feedback", async () => {
  const { device, encoder, state } = standIn();
  const feedback = new StreetWebgpuTextureFeedback(device);
  const data = group(plan.minimumPlanTiles, 0).visibilityTiles!;
  await flush();
  for (const [i, x] of [0, 100, 200, 300, 301, 302].entries()) {
    const active = feedback.begin({ ...view, eye: [x, 0, 0] }, i * 100);
    expect(feedback.ready).toBe(i === 5);
    active?.stage(data, 400);
    feedback.encode(encoder)?.();
    await flush();
  }
  expect(state.copies).toHaveLength(4);
  feedback.dispose();
});

import { expect, test } from "bun:test";
import {
  ExploreMemory,
  exploreMemory,
  texturePayloadBytes,
} from "../src/explore/webgpu/street-webgpu-memory";
import { GeometryAdmission } from "../src/explore/webgpu/street-webgpu-geometry-admission.hot";
import { streetWebgpuGeometryHot } from "../src/explore/webgpu/street-webgpu-geometry.hot";
import { streetWebgpuTextureResidencyHot } from "../src/explore/webgpu/street-webgpu-texture-residency.hot";
import { ResidencyPressure } from "../src/explore/webgpu/street-webgpu-pressure";
import type { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { StreetWebgpuTextureAdmission } from "../src/explore/webgpu/street-webgpu-texture-admission";
import { streetWebgpuFramePacing } from "../src/explore/webgpu/street-webgpu-constants";
import { streetWorldGeometryHot } from "../src/explore/world/street-world-geometry.hot";
import { streetBudgets } from "../src/explore/streaming/street-capacity";

test("recent meshes survive distance changes within byte, count and pressure limits", () => {
  const { recentMeshBytes, recentMeshes } = streetWebgpuFramePacing;
  const extra = recentMeshes + 2;
  const total = streetBudgets.residentMeshes + extra + 1;
  function trim(bytes: number, geometryBytes = Infinity, failures = 0) {
    const chunks = Array.from({ length: total }, (_, i) => ({ mesh: { id: String(i) } }));
    const geometry = new Map(chunks.map(({ mesh }) => [mesh, { bytes }]));
    const cache = new Map(chunks.map((chunk, frame) => [chunk, { frame }]));
    const state = {
      webgpuPreview: {
        pacedWorker: true,
        geometry,
        residency: { geometryBytes },
        pressure: { failures },
      },
      frame: total - 1,
      meshBytes: 0,
      cache,
      release() {},
    };
    streetWorldGeometryHot.trimMeshCache.call(state, 1, 0);
    expect(cache.has(chunks.at(-1)!)).toBeTrue();
    expect(cache.has(chunks[0])).toBeFalse();
    return [...cache.keys()].map(({ mesh }) => Number(mesh.id));
  }
  expect(trim(1)[0]).toBe(extra - recentMeshes);
  expect(trim(recentMeshBytes)[0]).toBe(extra - 1);
  expect(trim(recentMeshBytes + 1)[0]).toBe(extra);
  expect(trim(1, recentMeshBytes)[0]).toBe(extra);
  expect(trim(1, Infinity, 1)[0]).toBe(extra);
});

test("retired scene resources stay valid until release and invalidate the scene at the byte limit", () => {
  let destroyed = 0;
  const device = {
    createTexture() {},
    createBuffer({ size }: GPUBufferDescriptor) {
      return {
        size,
        destroy() {
          destroyed++;
        },
      };
    },
  } as unknown as GPUDevice;
  ExploreMemory.install(device);
  const live = exploreMemory(device)!;
  const retire = (size: number) => {
    const buffer = device.createBuffer({ size, usage: 1 });
    buffer.destroy();
    buffer.destroy();
  };
  live.retainScene();
  retire(512);
  expect(destroyed).toBe(0);
  expect(live.total).toBe(512);
  live.releaseScene();
  live.releaseScene();
  expect(destroyed).toBe(1);
  expect(live.total).toBe(0);
  live.retainScene();
  retire(512);
  retire(streetWebgpuFramePacing.maximumRetiredBytes);
  expect(live.sceneRetained).toBeFalse();
  expect(destroyed).toBe(3);
  expect(live.total).toBe(0);
  retire(32);
  expect(destroyed).toBe(4);
});

test("memory counts compressed mip tails, array layers, 3D mips and multisampled targets", () => {
  const info = {
    width: 8,
    height: 8,
    depthOrArrayLayers: 2,
    format: "bc1-rgba-unorm",
    mipLevelCount: 4,
    sampleCount: 1,
    dimension: "2d",
  } as const;
  expect(texturePayloadBytes(info)).toBe((4 + 1 + 1 + 1) * 8 * 2);
  expect(texturePayloadBytes({ ...info, format: "bc7-rgba-unorm-srgb" })).toBe(224);
  expect(texturePayloadBytes({ ...info, dimension: "3d", format: "r8unorm" })).toBe(
    128 + 16 + 4 + 1,
  );
  expect(
    texturePayloadBytes({ ...info, format: "rgba16float", mipLevelCount: 1, sampleCount: 4 }),
  ).toBe(4096);
});
test("memory counts live buffers once and preserves peak after repeated destroy", () => {
  const device = {
    createTexture() {},
    createBuffer({ size }: GPUBufferDescriptor) {
      return { size, destroy() {} };
    },
  } as unknown as GPUDevice;
  ExploreMemory.install(device);
  ExploreMemory.install(device);
  const live = exploreMemory(device)!;
  const a = device.createBuffer({
    label: "Explore base vertex packing input",
    size: 512,
    usage: 1,
  });
  const b = device.createBuffer({ size: 64, usage: 1 });
  expect(live.packing).toBe(512);
  a.destroy();
  a.destroy();
  expect(live.total).toBe(64);
  expect(live.peak).toBe(576);
  b.destroy();
  expect(live.total).toBe(0);
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
function oom() {
  if (!globalThis.GPUOutOfMemoryError)
    Object.assign(globalThis, { GPUOutOfMemoryError: class extends Error {} });
  return new GPUOutOfMemoryError("test");
}
test("unconfirmed packing buffers never escape, including a late failure after a view change", async () => {
  let destroyed = 0,
    requested = 0,
    wakes = 0;
  const scopes = [oom(), null, null];
  const device = {
    pushErrorScope() {},
    popErrorScope: async () => scopes.shift(),
    createBuffer: () => ({
      destroy() {
        destroyed++;
      },
    }),
  } as unknown as GPUDevice;
  const admission = new GeometryAdmission(
    device,
    async (bytes) => {
      requested += bytes;
      return true;
    },
    () => wakes++,
    (e) => {
      throw e;
    },
  );
  const mesh = {} as StreetChunk;
  const descriptors = [
    { size: 64, usage: 1 },
    { size: 128, usage: 1 },
  ];
  expect(admission.take(mesh, 1, descriptors)).toBeNull();
  expect(admission.take(mesh, 1, descriptors)).toBeNull();
  admission.sweep(2);
  await settle();
  expect([destroyed, requested, wakes, admission.pending]).toEqual([2, 192, 1, 0]);
  expect(admission.take(mesh, 3, descriptors)).toBeNull();
  await settle();
  expect(admission.take(mesh, 4, descriptors)?.length).toBe(2);
  admission.take(mesh, 5, descriptors);
  admission.dispose();
  await settle();
  expect([destroyed, wakes, admission.pending]).toEqual([4, 2, 0]);
});
test("large uploads yield between slices and publish only after aligned indices and lanes are ready", async () => {
  const size = streetWebgpuFramePacing.meshTransferSliceBytes;
  const writes: number[] = [];
  const buffers: Uint8Array[] = [];
  let destroyed = 0;
  const mesh = {} as StreetChunk;
  const device = {
    pushErrorScope() {},
    popErrorScope: async () => null,
    createBuffer({ size }: GPUBufferDescriptor) {
      const data = new Uint8Array(size);
      buffers.push(data);
      return {
        data,
        destroy() {
          destroyed++;
        },
      };
    },
    queue: {
      writeBuffer(
        target: { data: Uint8Array },
        offset: number,
        source: ArrayBuffer | Uint8Array,
        start?: number,
        length?: number,
      ) {
        const bytes = source instanceof Uint8Array ? source : new Uint8Array(source, start, length);
        writes.push(bytes.byteLength);
        target.data.set(bytes, offset);
      },
    },
  } as unknown as GPUDevice;
  const descriptors = [
    { size: size + 8, usage: 1 },
    { size: 8, usage: 1 },
  ];
  const input = new Uint8Array(size + 9).fill(23);
  const requests = [
    { buffer: 0, lanes: [undefined, input.subarray(4, size + 5), new Uint8Array([9, 8])] },
    { buffer: 1, lanes: [new Uint16Array([2, 3, 4])] },
  ];
  const ready = Promise.withResolvers<void>();
  const gate = new GeometryAdmission(device, async () => false, ready.resolve, ready.reject);
  expect(gate.take(mesh, 1, descriptors, requests)).toBeNull();
  expect(writes).toHaveLength(0);
  await ready.promise;
  expect(gate.pending).toBe(size + 16);
  expect(writes).toEqual([size, 4, 4, 4, 4]);
  expect([...buffers[0].slice(size - 1)]).toEqual([23, 23, 0, 0, 0, 9, 8, 0, 0]);
  expect([...new Uint16Array(buffers[1].buffer)]).toEqual([2, 3, 4, 0]);
  expect(gate.take(mesh, 2, descriptors, requests)?.length).toBe(2);
  expect(gate.pending).toBe(0);
  expect(destroyed).toBe(0);
  expect(gate.take(mesh, 3, descriptors, requests)).toBeNull();
  await Promise.resolve();
  gate.dispose();
  await settle();
  expect(destroyed).toBe(2);
  expect(writes).toHaveLength(5);
});

test("pressure protects this frame and frees the farthest inactive mesh before touching textures", async () => {
  const mesh = (x: number) => ({ origin: [x, 0, 0], bounds: [0, 0, 0, 1, 1, 1] });
  const near = mesh(1),
    far = mesh(100),
    active = mesh(200);
  const geometry = new Map([
    [near, { bytes: 10, frame: 1 }],
    [far, { bytes: 20, frame: 2 }],
    [active, { bytes: 30, frame: 3 }],
  ]);
  const view = {
    geometry,
    geometryBytes: 60,
    textureBytes: 40,
    frame: 3,
    worldOrigin: [0, 0, 0],
    frameUniform: new Float32Array(20),
    deleteGeometry: (key: typeof far) => geometry.delete(key),
    device: { queue: { onSubmittedWorkDone: async () => {} } },
  } as unknown as StreetWebgpuPreview;
  const pressure = new ResidencyPressure();
  expect(pressure.limit).toBe(Infinity);
  expect(await pressure.recover(view, 15)).toBe(true);
  expect([...geometry.keys()]).toEqual([near, active]);
  expect([pressure.reclaimed, pressure.limit]).toEqual([20, 100]);
  view.reclaimForegroundTextureBytes = 10;
  expect(pressure.rebalance(view)).toBe(true);
  expect([...geometry.keys()]).toEqual([active]);
  view.reclaimForegroundTextureBytes = 0;
  view.reclaimGeometryBytes = 5;
  view.reclaimTextureAdmission = async (bytes) => {
    view.textureBytes -= bytes;
  };
  expect(pressure.rebalance(view)).toBe(true);
  expect([view.textureBytes, pressure.failures, pressure.reclaimed, pressure.limit]).toEqual([
    35, 1, 35, 100,
  ]);
});

test("uncapped geometry preserves first-use order when pressure first breaks a distance tie", async () => {
  const meshes = Array.from(
    { length: 4 },
    (_, id) => ({ id, origin: [0, 0, 0], bounds: [0, 0, 0, 1, 1, 1] }) as unknown as StreetChunk,
  );
  const [a, b, c, d] = meshes;
  const geometry = new Map(
    meshes.map((mesh, i) => [mesh, { frame: 1, bytes: 1, useOrder: i + 1 }]),
  );
  const released: StreetChunk[] = [];
  const view = {
    geometry,
    geometrySequence: meshes.length,
    frame: 2,
    geometryBytes: meshes.length,
    textureBytes: 0,
    worldOrigin: [0, 0, 0],
    frameUniform: new Float32Array(20),
    deleteGeometry(mesh: StreetChunk) {
      released.push(mesh);
      geometry.delete(mesh);
    },
    device: { queue: { onSubmittedWorkDone: async () => {} } },
  } as unknown as StreetWebgpuPreview;
  const touch = (mesh: StreetChunk) => streetWebgpuGeometryHot.mesh.call(view, mesh, false);
  touch(c);
  touch(a);
  touch(c);
  touch(b);
  // Ordinary draws leave the uncapped map in insertion order.
  expect([...geometry.keys()]).toEqual(meshes);
  view.frame++;
  touch(d);
  const pressure = new ResidencyPressure();
  expect(await pressure.recover(view, 1)).toBeTrue();
  expect(released).toEqual([c]);
  expect([...geometry.keys()]).toEqual([a, b, d]);
  expect(view.geometrySequence).toBeUndefined();
  touch(a);
  expect([...geometry.keys()]).toEqual([b, d, a]);
});

test("texture recency keeps category victims ordered before a global reclaim", () => {
  const color = { webgl: null };
  const handles = [
    color,
    { shadowOf: color },
    { skylineOf: color },
    { webgl: null },
    { shadowOf: color },
    { skylineOf: color },
    { webgl: null },
  ];
  const textures = new Map(
    handles.map((h, i) => [
      h,
      { frame: 0, bytes: 4, useOrder: i + 1, coarseProp: i === 6 ? true : undefined },
    ]),
  );
  const released: number[] = [];
  const view = {
    ...streetWebgpuTextureResidencyHot,
    frame: 1,
    textures,
    textureSequence: handles.length,
    textureSources: new Map(),
    coarsePropKeys: new Set([undefined]),
    textureInputChangeFrame: 0,
    canopyAtlasReclaims: new Map(),
    terrainTableBatches: [],
    detailArrays: new Map(),
    selectedShadowMask: () => false,
    evictTexture(handle: typeof color) {
      released.push(handles.indexOf(handle));
      textures.delete(handle);
    },
  } as unknown as StreetWebgpuPreview;
  const ids = () => Array.from(textures.keys(), (h) => handles.indexOf(h));
  for (const i of [2, 0, 1, 6, 0]) view.textureForDraw(handles[i]);
  expect(ids()).toEqual([0, 3, 4, 5, 2, 1, 6]);
  view.frame++;
  view.reclaimShadowMaskBytes = 4;
  view.reclaimSkylineAtlasBytes = 8;
  expect(view.reclaimTextureSpace()).toBeTrue();
  expect(released).toEqual([4, 5]);
  expect(view.textureSequence).toBe(handles.length + 4);
  view.reclaimShadowMaskBytes = view.reclaimSkylineAtlasBytes = 0;
  view.reclaimTextureBytes = 8;
  expect(view.reclaimTextureSpace()).toBeTrue();
  expect(released).toEqual([4, 5, 3, 2]);
  expect(ids()).toEqual([0, 1, 6]);
  expect(view.textureSequence).toBeUndefined();
  view.textureForDraw(color);
  expect(ids()).toEqual([1, 6, 0]);
});

test("no safe texture victims defers the batch without publishing invalid resources", async () => {
  const device = { pushErrorScope() {}, popErrorScope: async () => oom() } as unknown as GPUDevice;
  const key = {},
    events: string[] = [];
  const admission = new StreetWebgpuTextureAdmission(
    device,
    async () => false,
    () => events.push("wake"),
    () => events.push("fatal"),
    () => events.push("defer"),
  );
  admission.enqueue({
    key,
    bytes: 64,
    allocate: () => ({ destroy: () => events.push("discard") }) as unknown as GPUTexture,
    upload: () => events.push("upload"),
    publish: () => events.push("publish"),
  });
  admission.allocate();
  await settle();
  expect(events).toEqual(["discard", "defer", "wake"]);
  expect(admission.pending(key)).toBe(false);
});
test("a mesh without safe victims waits until it leaves and re-enters the view", async () => {
  let calls = 0;
  const device = {
    pushErrorScope() {},
    popErrorScope: async () => oom(),
    createBuffer() {
      calls++;
      return { destroy() {} };
    },
  } as unknown as GPUDevice;
  const gate = new GeometryAdmission(
    device,
    async () => false,
    () => {},
    (e) => {
      throw e;
    },
  );
  const mesh = {} as StreetChunk,
    descriptors = [{ size: 32, usage: 1 }];
  gate.take(mesh, 1, descriptors);
  await settle();
  gate.take(mesh, 2, descriptors);
  gate.sweep(2);
  expect([calls, gate.deferredCount]).toEqual([1, 1]);
  gate.sweep(3);
  gate.take(mesh, 4, descriptors);
  expect(calls).toBe(2);
  gate.dispose();
});

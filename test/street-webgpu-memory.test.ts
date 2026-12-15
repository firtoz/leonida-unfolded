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

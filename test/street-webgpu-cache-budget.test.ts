import { expect, test } from "bun:test";
import {
  streetWebgpuMemory,
  streetWebgpuResidency,
} from "../src/explore/webgpu/street-webgpu-constants";
import {
  streetWebgpuCacheLimits,
  streetWebgpuCompanionBytes,
  streetWebgpuFixedTextureBudget,
  validStreetWebgpuBudget,
} from "../src/explore/webgpu/street-webgpu-cache-budget";

const MiB = streetWebgpuMemory.bytesPerMiB;

function usage() {
  return {
    geometryBytes: 0,
    textureBytes: 0,
    textureAdmission: { reservedBytes: 0, unallocatedBytes: 0 },
    geometryAdmission: { pending: 0 },
  };
}

test("custom cache shares free space across resident meshes and texture uploads", () => {
  const view = usage();
  const limit = streetWebgpuCacheLimits({ limitMiB: 7168 }, view);
  expect(limit.sharedBytes).toBe(7 * 1024 * MiB);
  expect(streetWebgpuFixedTextureBudget(limit)).toBeFalse();
  view.textureBytes = 6000 * MiB;
  view.geometryBytes = 800 * MiB;
  view.textureAdmission.reservedBytes = 48 * MiB;
  view.geometryAdmission.pending = 16 * MiB;
  expect(limit.geometryBytes).toBe(1104 * MiB);
  expect(limit.textureBytes).toBe(6304 * MiB);
  // Transfer reservations to the resident maps.
  view.geometryBytes += view.geometryAdmission.pending;
  view.geometryAdmission.pending = 0;
  view.textureBytes += view.textureAdmission.reservedBytes;
  view.textureAdmission.reservedBytes = 0;
  expect(limit.geometryBytes).toBe(1120 * MiB);
  expect(limit.textureBytes).toBe(6352 * MiB);
  view.textureBytes = 64 * MiB;
  expect(limit.geometryBytes).toBe(7104 * MiB);
  view.geometryBytes = 7104 * MiB;
  expect(limit.textureBytes).toBe(view.textureBytes);
  view.geometryAdmission.pending = 72 * MiB;
  expect(limit.textureBytes).toBe(0);
});

test("joint terrain allocations reserve only new bytes in the other cache", () => {
  const view = usage();
  const shared = streetWebgpuCacheLimits({ limitMiB: 512 }, view);
  const high = streetWebgpuCacheLimits("high", view);
  view.textureBytes = 300 * MiB;
  view.geometryBytes = 180 * MiB;
  expect(shared.geometryBytes - streetWebgpuCompanionBytes(shared, 20 * MiB)).toBe(192 * MiB);
  expect(shared.textureBytes - streetWebgpuCompanionBytes(shared, 12 * MiB)).toBe(320 * MiB);
  expect(streetWebgpuCompanionBytes(shared, -8 * MiB)).toBe(0);
  expect(streetWebgpuCompanionBytes(high, 64 * MiB)).toBe(0);
  for (const name of ["standard", "extended", "high", "uncapped"] as const) {
    const preset = streetWebgpuCacheLimits(name, view);
    expect(preset).toBe(streetWebgpuResidency[name]);
    expect(streetWebgpuFixedTextureBudget(preset)).toBe(name !== "uncapped");
  }
});

test("limits require whole MiB, safe byte counts and room for the standard working set", () => {
  const minimum = streetWebgpuMemory.minimumBytes / MiB;
  expect(validStreetWebgpuBudget(minimum)).toBeTrue();
  for (const limitMiB of [minimum - 1, -1, 0, 512.5, Infinity, NaN, Number.MAX_SAFE_INTEGER]) {
    expect(() => streetWebgpuCacheLimits({ limitMiB }, usage())).toThrow(RangeError);
  }
});

test("render target changes and waiting uploads change room without double charging candidates", () => {
  const view = usage(),
    memory = { total: 640 * MiB };
  view.geometryBytes = 128 * MiB;
  view.textureBytes = 384 * MiB;
  const limit = streetWebgpuCacheLimits({ limitMiB: 1024 }, view, memory);
  expect(limit.geometryBytes - view.geometryBytes).toBe(384 * MiB);
  view.textureAdmission.unallocatedBytes = view.textureAdmission.reservedBytes = 64 * MiB;
  expect(limit.textureBytes - view.textureBytes).toBe(320 * MiB);
  memory.total += 64 * MiB;
  view.textureAdmission.unallocatedBytes = 0;
  expect(limit.textureBytes - view.textureBytes).toBe(320 * MiB);
  view.textureAdmission.reservedBytes = 0;
  view.textureBytes += 64 * MiB;
  expect(limit.textureBytes - view.textureBytes).toBe(320 * MiB);
  // A larger frame and shadow map use part of the remaining space.
  memory.total += 128 * MiB;
  expect(limit.textureBytes - view.textureBytes).toBe(192 * MiB);
  expect(limit.geometryBytes - view.geometryBytes).toBe(192 * MiB);
  memory.total = 1400 * MiB;
  expect(limit.geometryBytes).toBe(0);
  expect(limit.textureBytes).toBe(72 * MiB);
  memory.total = 600 * MiB;
  expect(limit.geometryBytes - view.geometryBytes).toBe(424 * MiB);
});

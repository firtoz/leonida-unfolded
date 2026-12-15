import {
  streetWebgpuMemory,
  streetWebgpuResidency,
  type StreetWebgpuResidency,
} from "./street-webgpu-constants";

export type StreetWebgpuCacheLimits = {
  readonly geometryBytes: number;
  readonly textureBytes: number;
  readonly sharedBytes?: number;
};

type Usage = {
  readonly geometryBytes: number;
  readonly textureBytes: number;
  readonly textureAdmission?: { readonly reservedBytes: number; readonly unallocatedBytes: number };
  readonly geometryAdmission?: { readonly pending: number };
};

export function validStreetWebgpuBudget(limitMiB: number) {
  const bytes = limitMiB * streetWebgpuMemory.bytesPerMiB;
  return (
    Number.isSafeInteger(limitMiB) &&
    Number.isSafeInteger(bytes) &&
    bytes >= streetWebgpuMemory.minimumBytes
  );
}

// Each cache may use the remaining space. Hold room for scoped uploads
// until they enter the resident maps or release their allocations.
export function streetWebgpuCacheLimits(
  setting: StreetWebgpuResidency,
  usage: Usage,
  memory?: { readonly total: number },
): StreetWebgpuCacheLimits {
  if (typeof setting === "string") return streetWebgpuResidency[setting];
  if (!validStreetWebgpuBudget(setting.limitMiB))
    throw new RangeError("Invalid WebGPU cache budget");
  const sharedBytes = setting.limitMiB * streetWebgpuMemory.bytesPerMiB;
  function freeBytes() {
    // The device ledger already counts render targets, transient buffers and
    // scoped allocations. Add only tickets still waiting for an allocation.
    const tracked = (memory?.total ?? 0) + (usage.textureAdmission?.unallocatedBytes ?? 0);
    const accounted =
      usage.geometryBytes +
      usage.textureBytes +
      (usage.geometryAdmission?.pending ?? 0) +
      (usage.textureAdmission?.reservedBytes ?? 0);
    return sharedBytes - Math.max(tracked, accounted);
  }
  return {
    sharedBytes,
    get geometryBytes() {
      return Math.max(0, usage.geometryBytes + freeBytes());
    },
    get textureBytes() {
      return Math.max(0, usage.textureBytes + freeBytes());
    },
  };
}

// A terrain batch can install buffers and textures in the same operation.
export function streetWebgpuCompanionBytes(limits: StreetWebgpuCacheLimits, delta: number) {
  return limits.sharedBytes === undefined ? 0 : Math.max(0, delta);
}

// Only fixed presets partition the cache and cap individual atlas groups.
export function streetWebgpuFixedTextureBudget(limits: StreetWebgpuCacheLimits) {
  return limits.sharedBytes === undefined && Number.isFinite(limits.textureBytes);
}

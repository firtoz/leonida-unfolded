import { streetDistance } from "../streaming/street-priority";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";

// Until the first general reclaim, an uncapped cache only needs a stamp on each
// frame's first use. Restore the exact order once, including distance ties.
// Subsequent frames maintain it incrementally, just like a capped cache.
function restoreOrder<K, V extends { useOrder?: number }>(cache: Map<K, V>) {
  const ordered = [...cache].sort((a, b) => a[1].useOrder! - b[1].useOrder!);
  cache.clear();
  for (const [key, entry] of ordered) cache.set(key, entry);
}

export function texturesInUseOrder(view: StreetWebgpuPreview) {
  if (view.textureSequence !== undefined) {
    restoreOrder(view.textures);
    view.textureSequence = undefined;
  }
  return view.textures;
}

export function geometryForReclaim(view: StreetWebgpuPreview) {
  const { geometry } = view;
  if (view.geometrySequence !== undefined) {
    restoreOrder(geometry);
    view.geometrySequence = undefined;
  }
  return geometry;
}

// Learn a combined cache target only after an actual allocation failure.
// Geometry and textures can trade space as the working set changes.
export class ResidencyPressure {
  readonly deferred = new Map<object, number>();
  failures = 0;
  limit = Infinity;
  reclaimed = 0;
  recovery?: Promise<boolean>;
  recover(view: StreetWebgpuPreview, bytes: number) {
    this.failures++;
    if (this.recovery) return this.recovery;
    this.recovery = this.release(view, bytes).finally(() => {
      this.recovery = undefined;
    });
    return this.recovery;
  }

  // After ordinary category-specific replacement runs out of victims, let
  // foreground demand borrow from the other cache. Never lower the learned
  // target here, since this is a cache miss rather than a failed allocation.
  rebalance(view: StreetWebgpuPreview) {
    if (
      (!Number.isFinite(this.limit) && view.residency?.sharedBytes === undefined) ||
      this.recovery
    )
      return false;
    if (view.reclaimForegroundTextureBytes) {
      const freed = this.releaseMeshes(view, view.reclaimForegroundTextureBytes);
      this.reclaimed += freed;
      return freed > 0;
    }
    if (!view.reclaimGeometryBytes) return false;
    const before = view.textureBytes;
    const drain = view.reclaimTextureAdmission(view.reclaimGeometryBytes);
    const freed = before - view.textureBytes;
    this.reclaimed += freed;
    void drain.catch((error) => {
      if (!(error instanceof GPUOutOfMemoryError)) view.fail(String(error));
    });
    return freed > 0;
  }

  private releaseMeshes(view: StreetWebgpuPreview, bytes: number) {
    let freed = 0;
    // Sort only on pressure, using the camera in each chunk's local space.
    const candidates = [];
    const { frameUniform: eye, worldOrigin: origin } = view;
    for (const [mesh, geometry] of geometryForReclaim(view)) {
      if (geometry.frame === view.frame) continue;
      const distance = streetDistance(mesh.bounds, [
        eye[16] + origin[0] - mesh.origin[0],
        eye[17] + origin[1] - mesh.origin[1],
        eye[18] + origin[2] - mesh.origin[2],
      ]);
      candidates.push({ mesh, geometry, distance });
    }
    candidates.sort((a, b) => b.distance - a.distance || a.geometry.frame - b.geometry.frame);
    for (const { mesh, geometry } of candidates) {
      if (freed >= bytes) break;
      freed += geometry.bytes;
      view.deleteGeometry(mesh);
    }
    return freed;
  }

  private async release(view: StreetWebgpuPreview, bytes: number) {
    const before = view.geometryBytes + view.textureBytes;
    view.releaseInactiveTerrain?.();
    let freed = before - view.geometryBytes - view.textureBytes;
    if (freed < bytes) freed += this.releaseMeshes(view, bytes - freed);
    const prior = view.textureBytes;
    try {
      if (freed < bytes) {
        const drain = view.reclaimTextureAdmission(bytes - freed);
        freed += prior - view.textureBytes;
        await drain;
      } else await view.device.queue.onSubmittedWorkDone();
      return !view.disposed;
    } catch (error) {
      if (!(error instanceof GPUOutOfMemoryError)) throw error;
      await view.device.queue.onSubmittedWorkDone();
      return false;
    } finally {
      if (freed >= bytes) this.limit = Math.min(this.limit, before);
      this.reclaimed += freed;
    }
  }
}

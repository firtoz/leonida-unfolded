import {
  streetWebgpuInteractiveRanges as ranges,
  streetWebgpuOverloadRange,
  streetWebgpuSelectionBudget as budget,
} from "./street-webgpu-constants";

export type StreetInteractiveRange = (typeof ranges)[number] | typeof streetWebgpuOverloadRange;

// Observe only frames which select and encode the scene. Retained frames
// would otherwise drive the estimate down even in the densest areas.
export class StreetSelectionBudget {
  private average?: number;
  private inexpensive = 0;
  private level = 0;
  private revision?: number;
  private streamingUntil = -Infinity;
  private uploadingUntil = -Infinity;
  overloaded = false;

  // The initial region can finish well before its textures and detail
  // meshes arrive. Keep presenting through that work even at a fixed pose.
  streaming(now: number) {
    return now < this.streamingUntil || now < this.uploadingUntil;
  }

  range(moving: boolean, revision?: number, now = performance.now()) {
    // Terrain and plants continue arriving after the initial region has
    // finished. Give uploads headroom until the last installation settles.
    if (revision !== this.revision) {
      if (this.revision !== undefined)
        this.streamingUntil = now + budget.streamingGraceMilliseconds;
      this.revision = revision;
    }
    if (this.overloaded) return streetWebgpuOverloadRange;
    if (moving) return ranges[this.level];
    return ranges[now < this.streamingUntil ? Math.min(1, this.level) : 0];
  }

  record(milliseconds: number, uploadedBytes = 0, now = performance.now()) {
    // Uploads alone must not change the draw range. Restoring full detail
    // can itself require uploads and would otherwise demote the view again.
    if (uploadedBytes > budget.activeUploadBytes)
      this.uploadingUntil = now + budget.streamingGraceMilliseconds;
    const sample = Math.min(budget.maximumSampleMilliseconds, milliseconds);
    this.average = (this.average ?? sample) * (1 - budget.weight) + sample * budget.weight;
    if (this.average > budget.reduceMilliseconds)
      this.level = Math.min(this.level + 1, ranges.length - 1);
    if (!this.level || this.average >= budget.restoreMilliseconds) this.inexpensive = 0;
    else if (++this.inexpensive >= budget.recoverySamples) {
      this.level--;
      this.inexpensive = 0;
    }
  }
}

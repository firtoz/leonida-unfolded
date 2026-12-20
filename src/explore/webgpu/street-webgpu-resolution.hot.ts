import {
  streetWebgpuFramePacing as pacing,
  streetWebgpuMaxFramesInFlight,
  streetWebgpuResolution as resolution,
} from "./street-webgpu-constants";

const regularFloor = resolution.scales.indexOf(resolution.regularMinimumScale);

// Measure time actually blocked on a full GPU queue. A single region decode
// or a slow CPU selection is not a reason to make the image blurrier.
export class StreetWebgpuResolution {
  private level = 0;
  private start?: number;
  private last?: number;
  private blockedSince?: number;
  private blockedMs = 0;
  private drained = 0;
  private late = 0;
  private samples = 0;
  private sinceLongWait = Infinity;
  private slowDrains = 0;
  private headroom = 0;

  get scale() {
    return resolution.scales[this.level];
  }

  // Give a pixel-only reduction a chance before changing the visible
  // terrain, shadows and water. A second slowdown confirms the overload.
  get overloaded() {
    return this.level > regularFloor + 1;
  }

  wait(now: number) {
    this.blockedSince ??= now;
  }

  reset() {
    this.level = 0;
    this.last = this.start = this.blockedSince = undefined;
    this.sinceLongWait = Infinity;
    this.slowDrains = 0;
    this.blockedMs = this.drained = this.late = this.samples = this.headroom = 0;
  }

  frame(now: number, inFlight = 0) {
    if (this.last === undefined || now - this.last > resolution.maximumGapMilliseconds) {
      this.reset();
      this.last = this.start = now;
      return this.scale;
    }
    const wait = this.blockedSince === undefined ? 0 : Math.max(0, now - this.blockedSince);
    this.blockedSince = undefined;
    // Cap each sample's contribution. A long pipeline compile and one
    // ordinary late frame should not count as a saturated sampling window.
    this.blockedMs += Math.min(wait, resolution.severeWaitMilliseconds);
    if (!inFlight) this.drained++;
    const intervalMs = now - this.last;
    const blocked =
      wait >= resolution.minimumWaitMilliseconds &&
      wait >= intervalMs * resolution.saturatedFraction;
    if (blocked && intervalMs >= resolution.recoverMilliseconds) this.late++;
    // At rest the first display interval passes before we even check the
    // queue. A GPU taking 47 ms can therefore register only a 30 ms wait.
    // Require the slowdown to outlast the entire queue, including the next
    // submission, so an isolated long frame cannot trigger this path.
    this.slowDrains =
      blocked &&
      wait >= pacing.targetMilliseconds &&
      intervalMs >= pacing.idleMilliseconds + pacing.targetMilliseconds
        ? this.slowDrains + 1
        : 0;
    this.last = now;
    this.samples++;
    // Two queued frames can complete together. Count another long wait
    // within one queue depth even when a short redraw comes between them.
    const long =
      wait > resolution.severeWaitMilliseconds &&
      wait > intervalMs * resolution.emergencySaturatedFraction;
    const overload =
      (long && this.sinceLongWait < streetWebgpuMaxFramesInFlight) ||
      this.slowDrains > streetWebgpuMaxFramesInFlight;
    this.sinceLongWait = long ? 0 : this.sinceLongWait + 1;
    const elapsed = now - this.start!;
    if (!overload && elapsed < resolution.sampleMilliseconds) return this.scale;
    const interval = elapsed / this.samples;
    const pressure = this.late / this.samples;
    const reduced = this.scale < resolution.regularMinimumScale;
    // A single stall can itself span a whole sampling window.
    const saturated =
      this.late > 1 &&
      (this.level >= regularFloor
        ? pressure > resolution.emergencySaturatedFraction &&
          this.blockedMs > elapsed * resolution.emergencySaturatedFraction
        : pressure > resolution.saturatedFraction ||
          this.blockedMs > elapsed * resolution.saturatedFraction);
    const limit =
      this.scale === resolution.regularMinimumScale
        ? pacing.targetMilliseconds
        : resolution.slowMilliseconds;
    const previousLevel = this.level;
    if (overload || (saturated && interval > limit)) {
      // Start an emergency just below the normal floor, even when an
      // earlier sample already lowered the resolution. Only skip additional
      // levels after another queue of slow frames at the smaller size.
      const next = overload
        ? reduced
          ? this.level + resolution.severeStep
          : regularFloor + 1
        : this.level + 1;
      this.level = Math.min(resolution.scales.length - 1, next);
      this.headroom = 0;
    } else if (
      this.level &&
      pressure < resolution.recoveredFraction &&
      (!reduced ||
        interval < resolution.emergencyRecoveryMilliseconds ||
        (this.blockedMs < elapsed * resolution.emergencyRecoveredWaitFraction &&
          this.drained >= this.samples * resolution.emergencyDrainedFraction))
    ) {
      // A throttled GPU can manage 60 FPS at half scale with a full queue.
      // Crossing the normal floor also restores shadows, water and geometry.
      // At the idle frame cap, require the GPU to finish ahead of the display.
      const windows = reduced ? resolution.emergencyRecoveryWindows : resolution.recoveryWindows;
      if (++this.headroom >= windows) {
        this.level = reduced
          ? Math.max(regularFloor, this.level - resolution.emergencyRecoveryStep)
          : this.level - 1;
        this.headroom = 0;
      }
    } else this.headroom = 0;
    this.blockedMs = this.drained = this.late = this.samples = 0;
    if (overload || previousLevel !== this.level) {
      this.sinceLongWait = Infinity;
      this.slowDrains = 0;
    }
    this.start = now;
    return this.scale;
  }
}

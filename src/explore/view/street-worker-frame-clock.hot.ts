import { streetWebgpuFramePacing as pacing } from "../webgpu/street-webgpu-constants";

// Animation timestamps describe the display cadence. Callback arrival also
// includes time spent in JavaScript and waiting for the GPU queue.
export class StreetWorkerFrameClock {
  private tick = -Infinity;
  private previousInterval = 0;
  private interval: number = pacing.idleMilliseconds;
  private lastTimerFrame = -Infinity;

  reset() {
    this.tick = this.lastTimerFrame = -Infinity;
    this.previousInterval = 0;
    this.interval = pacing.idleMilliseconds;
  }

  timerFrame(now: number) {
    this.lastTimerFrame = now;
  }

  animation(timestamp: number, now: number) {
    const delta = timestamp - this.tick;
    this.tick = timestamp;
    // A missed callback can make a single sample look like a slower display.
    // Require two comparable samples before changing the prediction.
    if (
      delta >= pacing.minimumRefreshMilliseconds &&
      delta <= pacing.targetMilliseconds &&
      Math.abs(delta - this.previousInterval) <= delta * pacing.refreshToleranceFraction
    )
      this.interval = (delta + this.previousInterval) / 2;
    this.previousInterval = delta;
    return now - this.lastTimerFrame >= this.interval * pacing.sameRefreshFraction;
  }

  delay(now: number) {
    const age = now - this.tick;
    // When the clock is late or missing, resume at the normal worker cadence.
    // Scheduling against a past deadline would send a burst of catch-up frames.
    if (age < 0 || age >= this.interval) return Math.ceil(pacing.idleMilliseconds);
    const minimum = this.interval * pacing.sameRefreshFraction;
    const lead = Math.min(pacing.canvasLeadMilliseconds, minimum);
    const until = this.interval - lead - age;
    const next = until < minimum ? until + this.interval : until;
    return Math.ceil(Math.min(this.interval, next));
  }
}

export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
export const jumpSpeed = 5.4,
  gravity = 15,
  headHeight = 1.7;
export const streetTimers = globalThis as WindowOrWorkerGlobalScope;
export const movingPixelBudget = 1920 * 1080;
export const motionSettleTime = 160;
export const movementSpeedFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export const compassPoints = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

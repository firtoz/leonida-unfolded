export function streetWheelSteps({ deltaY, deltaMode }: Pick<WheelEvent, "deltaY" | "deltaMode">) {
  const units = deltaMode === 0 ? 100 : deltaMode === 1 ? 3 : 1;
  return Math.max(-4, Math.min(4, -deltaY / units));
}

type LogarithmicRange = { minimum: number; standard: number; maximum: number };

export function streetControlValue(
  position: number,
  { minimum, standard, maximum }: LogarithmicRange,
) {
  const normalized = Math.max(0, Math.min(1, position));
  if (normalized < 0.5) return minimum * (standard / minimum) ** (2 * normalized);
  return standard * (maximum / standard) ** (2 * normalized - 1);
}

export function streetControlPosition(
  value: number,
  { minimum, standard, maximum }: LogarithmicRange,
) {
  if (value < standard) return Math.log(value / minimum) / Math.log(standard / minimum) / 2;
  return 0.5 + Math.log(value / standard) / Math.log(maximum / standard) / 2;
}

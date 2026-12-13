// Static comparison controls. Bearings are degrees clockwise from north.
// Wind is an effective bend amount, not a calibrated speed or a simulation.
export type StreetConditions = {
  sun?: readonly [azimuth: number, elevation: number];
  wind?: readonly [toward: number, percent: number];
  // A fixed sample in the motion field keeps captured camera links repeatable.
  windPhase?: number;
  wetness?: number;
  // Explicit exposure in stops selects the filmic display curve. No value
  // keeps the original viewer response, including on old camera links.
  exposure?: number;
};

export const conditionRanges = {
  bearing: 360,
  elevation: 90,
  percent: 100,
  exposureStops: 3,
  windPhaseSeconds: 60,
} as const;

const radians = Math.PI / 180;
export function lightDirection([azimuth, elevation]: NonNullable<StreetConditions["sun"]>) {
  const horizontal = Math.cos(elevation * radians);
  return [
    Math.sin(azimuth * radians) * horizontal,
    Math.cos(azimuth * radians) * horizontal,
    Math.sin(elevation * radians),
  ] as const;
}

export function plantWindField([heading, strength]: NonNullable<StreetConditions["wind"]>) {
  if (!strength) return;
  const scale = strength / conditionRanges.percent;
  return [scale * Math.sin(heading * radians), scale * Math.cos(heading * radians)] as const;
}

// Plant model blends precede the next radial cut. The snap path switches
// halfway through each band. The final tier lasts to the batch fade.
export const plantLevelSettings = {
  maximumBlendMeters: [5, 5, 20],
  referenceVerticalDegrees: 45,
  // Packed groups without the full-range flag scale the distance bands
  // separately from affine foliage. Use the standard detail preset.
  packedRangeFlagsOffset: 0x150,
  packedFullRangeMask: 1,
  packedRangeScale: 0.8,
  // Packed batches vary the start of the fade per placement. Its width
  // is a separate view setting in metres, independent of the LOD bands.
  packedFadeMode: 2,
  fadeOnsetBias: 0.25,
  fadeOnsetPower: 4,
  fadeWidthMeters: 10,
  minimumVisibility: 1 / 32,
  fadeByteMaximum: 255,
} as const;

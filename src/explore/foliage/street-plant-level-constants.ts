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

// Keep the authored instance set. Smaller groups let WebGPU reject expensive
// offscreen trees and rocks without splitting lightweight atlas batches.
export const vegetationTileMeters = {
  grass: 8,
  distantGrass: 24,
  woody: 32,
  detailedWoody: 6,
} as const;
export const detailedWoodyMinimumIndices = 600;

// One workgroup classifies a batch and packs its levels in source order.
// The resident and compact affine buffers are each bounded to 8 MiB.
export const plantLevelSelection = {
  levels: 4,
  lanes: 64,
  maxGroup: 1024,
  maxBatches: 1024,
  maxInstances: 128 * 1024,
  maxRanges: 8192,
  maxDraws: 4096,
  // Use compensated products near a cut, including rebased eye roundoff.
  relativeTolerance: 16 * 2 ** -23,
  highBits: 0xfffff000,
  batch: {
    words: 20,
    eye: 0,
    levels: 3,
    eyeTail: 4,
    source: 7,
    cuts: 8,
    firstRange: 11,
    cutTails: 12,
    ranges: 15,
    instances: 16,
    destination: 17,
    firstDraw: 18,
    draws: 19,
  },
  draw: { words: 3, first: 0, count: 1, level: 2 },
  range: { words: 2, first: 0, count: 1 },
  commandBytes: 5 * Uint32Array.BYTES_PER_ELEMENT,
} as const;

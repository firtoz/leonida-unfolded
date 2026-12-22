// Rigid placements share this packed pose layout in both renderers.
export const streetRigidInstanceLayout = {
  strideFloats: 9,
  strideBytes: 9 * Float32Array.BYTES_PER_ELEMENT,
  positionOffsetBytes: 0,
  rotationOffsetBytes: 3 * Float32Array.BYTES_PER_ELEMENT,
  scaleOffsetBytes: 7 * Float32Array.BYTES_PER_ELEMENT,
} as const;

// Translation, three matrix rows, then optional per-instance controls.
export const streetAffineInstanceLayout = {
  strideFloats: 16,
  strideBytes: 16 * Float32Array.BYTES_PER_ELEMENT,
  positionOffsetBytes: 0,
  rowOffsetBytes: [3, 6, 9].map((offset) => offset * Float32Array.BYTES_PER_ELEMENT),
  extrasOffsetBytes: 12 * Float32Array.BYTES_PER_ELEMENT,
} as const;

// The native woody vegetation record stores basis columns in three 16-byte lanes.
export const nativeWoodyInstanceLayout = {
  strideBytes: 64,
  positionOffsetsBytes: [12, 28, 44],
  regionTintRgbOffsetBytes: 0x34,
  batchTintControlOffsetBytes: 0x37,
  layerWeightOffsetBytes: 0x3e,
  layerDirtOffsetBytes: 0x3f,
  layerWeightShift: 8,
  layerDirtShift: 16,
  layerControlMask: 0x00ffff00,
  batchStrengthFlag: 0x80,
  batchStrengthMask: 0x7f,
  basisRowOffsetsBytes: [0, 16, 32, 4, 20, 36, 8, 24, 40],
} as const;

// CPU visibility tests read each tile's exact six bounds followed by
// its instance span. Keep the source precision for frustum boundaries.
export const streetTileVisibilityLayout = { stride: 8, first: 6, count: 7 } as const;

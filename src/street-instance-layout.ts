// Rigid placements share this packed pose layout in both renderers.
export const streetRigidInstanceLayout={
  strideFloats:9,
  strideBytes:9*Float32Array.BYTES_PER_ELEMENT,
  positionOffsetBytes:0,
  rotationOffsetBytes:3*Float32Array.BYTES_PER_ELEMENT,
  scaleOffsetBytes:7*Float32Array.BYTES_PER_ELEMENT,
} as const;

// Translation, three matrix rows, then optional per-instance controls.
export const streetAffineInstanceLayout={
  strideFloats:16,
  strideBytes:16*Float32Array.BYTES_PER_ELEMENT,
  positionOffsetBytes:0,
  rowOffsetBytes:[3,6,9].map(offset=>offset*Float32Array.BYTES_PER_ELEMENT),
  extrasOffsetBytes:12*Float32Array.BYTES_PER_ELEMENT,
} as const;

export const streetPlacedNormals = {
  minimumVertices: 512,
  shortBits: 8,
  longBits: 10,
  signedScale: 32767,
} as const;

// Offsets relative to the name reference in a drawable. Each list owns
// its own set of model descriptors and material slots.
export const drawableLevels = {
  shaderGroup: -0x98,
  shaderGroupBytes: 28,
  materialTable: 16,
  materialCount: 24,
  models: -0x58,
  ranges: -0x38,
  pointerBytes: 8,
  count: 4,
} as const;

export const streetTerrainMaterial = 65;

export const streetNormalChannels = { octahedral: 0x21, xyz: 0x27 } as const;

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
  // The second byte of each level's flags summarizes the model masks.
  renderMasks: -0x27,
  renderMaskBytes: 4,
  pointerBytes: 8,
  count: 4,
  // These fields are relative to each model in a level.
  modelRenderMask: 0x34,
  modelPartCount: 0x36,
  cameraMask: 1,
} as const;

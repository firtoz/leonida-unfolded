// Shared clump and branch motion field. The repeated final row belongs
// to the texture and participates in the vertical filter at the wrap.
export const streetMotionField = {
  name: "tree_branch_motion_texture",
  width: 512,
  height: 513,
  format: 87,
  dimension: 1,
  tileMode: 5,
  tileSide: 32,
  texelBytes: 4,
} as const;

// Default plant responses in data.rpf. References encode a one-based
// block and a byte offset within its payload. Only the first two channels
// drive the branch and blade comparison controls.
export const windResponseLayout = {
  member: "data/vegetationwindresponse",
  rootTag: 0x182ecbf6,
  knotTag: 0x99517c91,
  rootBytes: 0x68,
  knots: 0xa0,
  blockMask: 0xfffff,
  blockOffsetShift: 20,
  knotBlock: 2,
  tree: 0x30,
  grass: 0x58,
  knotBytes: 32,
  inverseInterval: 4,
  // Stored reciprocals and serialized knot locations round independently.
  maxInverseError: 0.001,
  values: 16,
  samples: 128,
  bendSpan: 30,
  flutterSpan: 20,
} as const;

// Tree wind PSIN. A drawable's COLOR0.R indexes the flattened rows,
// followed by the default link embedded in the root record.
export const treeWindLayout = {
  magic: 0x5053494e,
  rootTag: 0x5a236345,
  branchTag: 0xa5884a52,
  headerBytes: 0x30,
  rootBytes: 0x80,
  countOffset: 4,
  arrayReferenceOffset: 8,
  arrayBlock: 2,
  defaultOffset: 0x10,
  stride: 0x70,
  parentCount: 0,
  response: 0xe,
  length: 0x10,
  selector: 0x14,
  projectedGain: 0x24,
  axisX: 0x28,
  axisY: 0x34,
  heightRow: 0x60,
  colorDescriptor: 4,
  colorBytes: 4,
  minimumLength: 0.0001,
} as const;

// Vertex material is redundant on these unpaletted cutouts. Use a finite
// negative float to carry all three phase bytes and the response profile.
// The top bytes keep every value normal, including a completely still root.
export const flowLinkEncoding = {
  branch: 0xbf,
  fallback: 0xc0,
  ordinaryResponse: 0.349853515625,
  fallbackResponse: 1,
  projectedGain: 3.609375,
  highByteShift: 24,
} as const;

// Phase hashes mix entire words for placement, then wrap the high byte
// out of the multiply operands to produce the field coordinates.
export const windSampling = {
  multiplier: "0xc083c5",
  increment: "0x3c6ef35f",
  placementMultiplier: "0x915f77f5",
  branchIncrement: "0x4cdf5a75",
  phaseMask: "0xffffff",
  phaseUnit: 1 / 16777216,
  placementUnits: 10,
  branchRates: [0.01, 0.1],
  flutterRates: [0.15, 0.35],
  flutterMeters: 0.01,
  branchLowGain: 0.0099945068359375,
  branchHighGain: 8,
} as const;

// Coefficients for displacement at t², t⁴ and its derivative at t, t³.
export const branchBendCurves = [
  [0.221875, 0.754029, 0.44375, 3.016116],
  [0.3326, 0.398924, 0.6652, 1.595696],
  [0.374571, 0.129428, 0.749142, 0.517712],
  [0.364816, 0.024577, 0.729632, 0.098308],
  [0.3, 0, 0.6, 0],
  [0.22, -0.01, 0.44, -0.04],
  [0.12, -0.02, 0.24, 0.08],
  [0, 0, 0, 0],
] as const;

// The packed grass and tree streams use different meanings for COLOR0.
// Reserve vertex tags only while uploading wind-enabled grass. The vertex
// stage restores the ordinary material before any fragment work.
export const grassWindEncoding = {
  tinted: 86,
  untinted: 87,
  facingTinted: 88,
  facingUntinted: 89,
  // Store pivot offsets in metres in the signed tangent lanes. Magnitude
  // of W encodes one turn, with zero reserved for a missing tangent.
  offsetMeters: 1,
  angleSteps: 32766,
  rateEnd: 0x8c,
  rateScale: 0.01,
  gainStart: 0x90,
  gainEnd: 0x94,
  phase: 0x98,
  curve: 0x9c,
  // Midpoint of the unsigned field sample for the static wind preview.
  fieldMean: 0.5,
} as const;

// Viewer vertex format for independently rooted, textured cutouts. The
// vertex tint holds a frame and displacement. The opacity byte holds slope.
export const branchWindEncoding = {
  material: 85,
  ordinaryMaterial: 66,
  byteMaximum: 255,
  axisTolerance: 0.002,
  slopeThreshold: 0.001,
} as const;

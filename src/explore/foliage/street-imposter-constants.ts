// TreeInfo also describes packed plants that have no canopy atlas.
export const treeInfoScale = {
  nameHashOffset: 0,
  flagsOffset: 0x5d,
  heightOnlyMask: 1,
} as const;

export const streetImposterExtentLayout = {
  rowBytes: 0x510,
  modelKeyOffsetBytes: 8,
  payloadOffsetBytes: 16,
  views: 64,
  viewBytes: 20,
  verticalOffsetBytes: 0,
  horizontalOffsetBytes: 2,
  bandsOffsetBytes: 4,
  bands: 8,
  endpointMaximum: 255,
} as const;

export const streetImposterShapeMode = { full: 0, crop: 1, bands: 2 } as const;
export const streetImposterBandGeometry = {
  verticesPerBand: 4,
  indicesPerBand: 6,
  distanceFloorMeters: 96,
  heightMultiplier: 8,
} as const;

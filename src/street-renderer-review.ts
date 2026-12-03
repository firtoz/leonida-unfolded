const options =
  typeof location === "undefined"
    ? []
    : (new URLSearchParams(location.search).get("rendererReview") ?? "").split(",");

export const rendererReview = {
  opaque: options.includes("opaque"),
  shadows: options.includes("shadows"),
  lod: options.includes("lod"),
  occlusion: options.includes("occlusion"),
  foliageOcclusion: options.includes("foliageOcclusion"),
  solidDepthOcclusion:
    options.includes("solidDepthOcclusion") || options.includes("solidDepthStreaming"),
  solidDepthStreaming: options.includes("solidDepthStreaming"),
  spanDepthOcclusion: options.includes("spanDepthOcclusion"),
  canopyCrop: options.includes("canopyCrop"),
  canopyBands: options.includes("canopyBands"),
  canopyShadowMips: options.includes("canopyShadowMips"),
  roadTrilinear: options.includes("roadTrilinear"),
  layeredTerrainTable: !options.includes("noLayeredTerrainTable"),
  terrainFillBatch: !options.includes("noTerrainFillBatch"),
  terrainDecalBatch: options.includes("terrainDecalBatch"),
  terrainOpaqueBatch: options.includes("terrainOpaqueBatch"),
  layeredTerrainBatch: options.includes("layeredTerrainBatch"),
  terrainWorkerBounds: options.includes("terrainWorkerBounds"),
  canopyInstanceRemap: options.includes("canopyInstanceRemap"),
  instanceRangeBatch: options.includes("instanceRangeBatch"),
  orderedMeshBatch: options.includes("orderedMeshBatch"),
  ambientOcclusion: options.includes("ambientOcclusion"),
  waterHeightCoverage: options.includes("waterHeightCoverage"),
};

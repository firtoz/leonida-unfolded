const options =
  typeof location === "undefined"
    ? []
    : (new URLSearchParams(location.search).get("rendererReview") ?? "").split(",");

const occlusionStreamPriority = options.includes("occlusionStreamPriority");
const explicitSolidDepthStreaming = options.includes("solidDepthStreaming");

export const rendererReview = {
  opaque: options.includes("opaque"),
  shadows: options.includes("shadows"),
  lod: options.includes("lod"),
  occlusion: options.includes("occlusion"),
  foliageOcclusion: options.includes("foliageOcclusion"),
  garageOcclusion: options.includes("garageOcclusion"),
  garageShadowReceivers: options.includes("garageShadowReceivers"),
  garageMotionOcclusion: options.includes("garageMotionOcclusion"),
  garageStreaming: options.includes("garageStreaming"),
  garageStreamingHandoff:
    options.includes("garageStreaming") && options.includes("garageStreamingHandoff"),
  solidDepthOcclusion: options.includes("solidDepthOcclusion") || explicitSolidDepthStreaming,
  solidDepthStreaming: explicitSolidDepthStreaming || occlusionStreamPriority,
  occlusionStreamPriority,
  spanDepthOcclusion: options.includes("spanDepthOcclusion"),
  canopyCrop: options.includes("canopyCrop"),
  canopyBands: options.includes("canopyBands"),
  canopyShadowMips: options.includes("canopyShadowMips"),
  canopySourceBudget: options.includes("canopySourceBudget"),
  canopyCompactReload: options.includes("canopyCompactReload"),
  canopyRankedResidency: options.includes("canopyRankedResidency"),
  roadTrilinear: options.includes("roadTrilinear"),
  terrainNormalBlocksOnly: options.includes("terrainNormalBlocksOnly"),
  layeredTerrainTable: !options.includes("noLayeredTerrainTable"),
  terrainFillBatch: !options.includes("noTerrainFillBatch"),
  terrainDecalBatch: options.includes("terrainDecalBatch"),
  terrainOpaqueBatch: options.includes("terrainOpaqueBatch"),
  layeredTerrainBatch: options.includes("layeredTerrainBatch"),
  terrainWorkerBounds: options.includes("terrainWorkerBounds"),
  canopyInstanceRemap: options.includes("canopyInstanceRemap"),
  instanceRangeBatch: options.includes("instanceRangeBatch"),
  asyncInstanceRanges:
    options.includes("asyncInstanceRanges") || options.includes("stableAsyncInstanceRanges"),
  stableAsyncInstanceRanges: options.includes("stableAsyncInstanceRanges"),
  garageInstanceRanges: options.includes("garageInstanceRanges"),
  orderedMeshBatch: options.includes("orderedMeshBatch"),
  ambientOcclusion: options.includes("ambientOcclusion"),
  waterHeightCoverage: options.includes("waterHeightCoverage"),
};

const params = typeof location === "undefined" ? undefined : new URLSearchParams(location.search);
const options = (params?.get("rendererReview") ?? "").split(",");

const opaqueSelection = options.includes("opaqueSelection");
const occlusionStreamPriority = options.includes("occlusionStreamPriority");
const explicitSolidDepthStreaming = options.includes("solidDepthStreaming");
const instanceRangeBatch = options.includes("instanceRangeBatch");
const garageInstanceRanges = options.includes("garageInstanceRanges");
const stableAsyncInstanceRanges = options.includes("stableAsyncInstanceRanges");
const settledInstancePacking =
  !instanceRangeBatch && !garageInstanceRanges && !options.includes("noAsyncInstanceRanges");

const fastShaderEdits = import.meta.hot && import.meta.env.MODE === "shaders";
export const editingShaders =
  fastShaderEdits || (import.meta.hot && import.meta.env.MODE === "shaders-full");

export const rendererReview = {
  // The worker URL does not contain the page's review options.
  active: options.some(Boolean),
  // Keep the usual scheduling and scene retention for this lighting comparison.
  groundCones: params?.get("groundCones") === "1",
  groundContacts: params?.get("groundContacts") !== "0",
  opaque: options.includes("opaque"),
  shadows: options.includes("shadows"),
  shadowSelection: !options.includes("noShadowSelection"),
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
  terrainBlockUpload: !options.includes("noTerrainBlockUpload"),
  terrainUntile: !options.includes("noTerrainUntile"),
  terrainMaskUpload: !options.includes("noTerrainMaskUpload"),
  // Fast shader editing uses the ordinary material draws to avoid compiling
  // a large texture switch for each sample in the table shader.
  layeredTerrainTable: !fastShaderEdits && !options.includes("noLayeredTerrainTable"),
  terrainIndexScatter: !options.includes("noTerrainIndexScatter"),
  terrainFillBatch: !options.includes("noTerrainFillBatch"),
  terrainDecalBatch: options.includes("terrainDecalBatch"),
  terrainOpaqueBatch: options.includes("terrainOpaqueBatch"),
  layeredTerrainBatch: options.includes("layeredTerrainBatch"),
  terrainWorkerBounds: !options.includes("noTerrainWorkerBounds"),
  canopyInstanceRemap: options.includes("canopyInstanceRemap"),
  instanceRangeBatch,
  asyncInstanceRanges:
    options.includes("asyncInstanceRanges") || stableAsyncInstanceRanges || settledInstancePacking,
  stableAsyncInstanceRanges,
  garageInstanceRanges,
  orderedMeshBatch: options.includes("orderedMeshBatch"),
  opaqueSelection,
  // Opaque selection only consumes static draws. Keep the usual GPU pose
  // and canopy paths unless another review option needs the reference path.
  onlyOpaqueSelection:
    opaqueSelection && options.every((option) => !option || option === "opaqueSelection"),
  staticSpanCache: !options.includes("noStaticSpanCache"),
  ambientOcclusion: options.includes("ambientOcclusion"),
  waterHeightCoverage: options.includes("waterHeightCoverage"),
  oceanCompute: !options.includes("noOceanCompute"),
  waterReflectionSelection: options.includes("waterReflectionSelection"),
};

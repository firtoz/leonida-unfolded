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
  canopyCrop: options.includes("canopyCrop"),
  canopyBands: options.includes("canopyBands"),
  canopyShadowMips: options.includes("canopyShadowMips"),
  roadTrilinear: options.includes("roadTrilinear"),
  ambientOcclusion: options.includes("ambientOcclusion"),
  waterHeightCoverage: options.includes("waterHeightCoverage"),
};

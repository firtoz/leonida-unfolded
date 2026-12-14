// Production paths stay stable across source-module renames.
export const viewerWorkers = {
  worker: "viewer/viewer.disk.worker",
  "street-render-worker": "explore/webgpu/street-render.hot.worker",
  "pause-map-decode-worker": "map/pause-map-decode.disk.worker",
  "street-scan-worker": "explore/index/street-scan.disk.worker",
  "street-cloud-worker": "explore/environment/street-cloud.disk.worker",
  "street-ocean-worker": "explore/water/street-ocean.disk.worker",
  "street-terrain-lip-worker": "explore/terrain/street-terrain-lip.worker",
  "street-terrain-pages-worker": "explore/terrain/street-terrain-pages.disk.worker",
  "street-terrain-bcpack-worker": "explore/terrain/street-terrain-bcpack.disk.worker",
  "street-terrain-shade-worker": "explore/terrain/street-terrain-shade.worker",
  "street-archive-read-worker": "explore/streaming/street-archive-read.disk.worker",
  "street-visible-instances-worker": "explore/world/street-visible-instances.worker",
  "street-shadow-receivers-worker": "explore/lighting/street-shadow-receivers.worker",
} as const;

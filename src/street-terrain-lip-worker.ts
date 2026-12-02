import {
  findStreetTerrainLips,
  type StreetTerrainLipGeometry,
} from "./street-terrain-lip-geometry";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data }: MessageEvent<StreetTerrainLipGeometry>) => {
  worker.postMessage(findStreetTerrainLips(data));
};

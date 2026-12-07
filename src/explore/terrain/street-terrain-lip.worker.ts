import {
  beginExploreWorkerJob,
  installExploreWorkerTrace,
  type WorkerTraceInit,
} from "../inspection/street-worker-tracing";
import {
  findStreetTerrainLips,
  type StreetTerrainLipGeometry,
} from "./street-terrain-lip-geometry";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data }: MessageEvent<StreetTerrainLipGeometry | WorkerTraceInit>) => {
  if ("kind" in data) return installExploreWorkerTrace(data);
  const end = beginExploreWorkerJob("Find terrain lips", "Geometry batch");
  try {
    worker.postMessage(findStreetTerrainLips(data));
  } finally {
    end();
  }
};

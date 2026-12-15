import {
  beginExploreWorkerJob,
  installExploreWorkerTrace,
  type WorkerTraceInit,
} from "../inspection/street-worker-tracing";
import { terrainLipSource, type StreetTerrainLipGeometry } from "./street-terrain-lip-geometry";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data }: MessageEvent<StreetTerrainLipGeometry | WorkerTraceInit>) => {
  if ("kind" in data) return installExploreWorkerTrace(data);
  const end = beginExploreWorkerJob("Find terrain lips", "Geometry batch");
  try {
    const result = terrainLipSource(data);
    const transfer = [result.offsets.buffer];
    if (result.packed) transfer.push(result.packed.buffer);
    worker.postMessage(result, transfer);
  } finally {
    end();
  }
};

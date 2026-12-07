import {
  beginExploreWorkerJob,
  installExploreWorkerTrace,
  type WorkerTraceInit,
} from "../inspection/street-worker-tracing";
import {
  collectStreetShadowReceivers,
  type StreetShadowReceiverJob,
} from "./street-shadow-receivers";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data }: MessageEvent<StreetShadowReceiverJob | WorkerTraceInit>) => {
  if ("kind" in data) return installExploreWorkerTrace(data);
  const end = beginExploreWorkerJob("Collect shadow receivers", "Geometry batch");
  try {
    worker.postMessage(collectStreetShadowReceivers(data));
  } finally {
    end();
  }
};

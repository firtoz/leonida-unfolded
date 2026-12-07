import {
  beginExploreWorkerJob,
  installExploreWorkerTrace,
  type WorkerTraceInit,
} from "../inspection/street-worker-tracing";
import {
  prepareStreetInstanceBatch,
  type StreetInstanceJob,
  type StreetInstanceWorkerJob,
  type StreetInstanceReply,
} from "./street-visible-instances";

const worker = self as unknown as DedicatedWorkerGlobalScope;
const sources = new Map<number, StreetInstanceJob["poses"]>();
worker.onmessage = ({ data: jobs }: MessageEvent<StreetInstanceWorkerJob[] | WorkerTraceInit>) => {
  if (!Array.isArray(jobs)) return installExploreWorkerTrace(jobs);
  const end = beginExploreWorkerJob("Cull and pack instances", jobs.length);
  try {
    const start = performance.now();
    const { data, evictedSources } = prepareStreetInstanceBatch(jobs, sources);
    worker.postMessage(
      {
        data,
        evictedSources: evictedSources.length ? evictedSources : undefined,
        workerMilliseconds: performance.now() - start,
      } satisfies StreetInstanceReply,
      data.flatMap((poses) => (poses ? [poses.buffer] : [])),
    );
  } finally {
    end();
  }
};

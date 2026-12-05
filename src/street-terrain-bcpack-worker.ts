import { decodeBcpackLocally } from "./bcpack";
import { openStreetPipelineTrace } from "./street-pipeline-trace";
import type { TerrainBcpackMessage, TerrainBcpackResult } from "./street-terrain-bcpack";
import {
  beginExploreWorkerJob,
  bindExploreWorkerTrace,
  reportExploreWorkerState,
} from "./street-worker-tracing";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data }: MessageEvent<TerrainBcpackMessage>) => {
  if (data.kind === "open") {
    bindExploreWorkerTrace(
      openStreetPipelineTrace(data.pipelineTrace, data.lane, reportExploreWorkerState),
      data.lane,
    );
    return;
  }
  const end = beginExploreWorkerJob("BCPack job", data.expected);
  void decodeBcpackLocally(data.input, data.expected, data.codec)
    .then((bytes) => {
      worker.postMessage(bytes satisfies TerrainBcpackResult, bytes ? [bytes.buffer] : []);
    })
    .catch(() => worker.postMessage(undefined satisfies TerrainBcpackResult))
    .finally(end);
};

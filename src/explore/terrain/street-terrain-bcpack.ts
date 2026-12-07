import type { BcpackCodec, BcpackExecutor } from "../../textures/bcpack";
import type {
  StreetPipelineConnection,
  StreetPipelineTrace,
} from "../inspection/street-pipeline-trace";
import { reportStoppedExploreWorker } from "../inspection/street-worker-tracing";

export type TerrainBcpackLane = "Terrain unpack" | "Center unpack";
export type TerrainBcpackMessage =
  | { kind: "open"; lane: TerrainBcpackLane; pipelineTrace?: StreetPipelineConnection }
  | { kind: "expand"; input: Uint8Array<ArrayBuffer>; expected: number; codec: BcpackCodec };
export type TerrainBcpackResult = Uint8Array<ArrayBuffer> | null | undefined;

export function terrainBcpackExecutor(
  createWorker: () => Worker,
  lane: TerrainBcpackLane,
  pipelineTrace?: StreetPipelineConnection,
  trace?: StreetPipelineTrace,
): BcpackExecutor {
  let worker: Worker | undefined;
  let unavailable = false;
  let pending: ReturnType<typeof Promise.withResolvers<TerrainBcpackResult>> | undefined;
  let tail = Promise.resolve();

  function stop() {
    unavailable = true;
    const retired = worker;
    worker = undefined;
    retired?.terminate();
    pending?.resolve(undefined);
    pending = undefined;
    if (retired) reportStoppedExploreWorker(pipelineTrace, lane);
  }

  function open() {
    const target = createWorker();
    worker = target;
    target.onmessage = ({ data }: MessageEvent<TerrainBcpackResult>) => {
      const recipient = pending;
      pending = undefined;
      if (data === undefined) stop();
      recipient?.resolve(data);
    };
    target.onerror = (event) => {
      event.preventDefault();
      stop();
    };
    target.onmessageerror = stop;
    target.postMessage({ kind: "open", lane, pipelineTrace } satisfies TerrainBcpackMessage);
    return target;
  }

  return (bytes, expected, codec) => {
    const label = `${codec} · ${expected} B`;
    const endQueue = trace?.enabled ? trace("Wait for BCPack slot", label) : undefined;
    const result = tail.then(() => {
      endQueue?.();
      if (unavailable) return;
      const endHandoff = trace?.enabled ? trace("Wait for BCPack result", label) : undefined;
      try {
        const target = worker ?? open();
        const endPost = trace?.enabled ? trace("Post BCPack input", label) : undefined;
        try {
          // Keep the original range attached for retry if the worker goes away.
          // Only the active request needs a handoff copy.
          const input = new Uint8Array(bytes);
          pending = Promise.withResolvers<TerrainBcpackResult>();
          const reply = pending.promise;
          target.postMessage(
            { kind: "expand", input, expected, codec } satisfies TerrainBcpackMessage,
            [input.buffer],
          );
          return endHandoff ? reply.finally(endHandoff) : reply;
        } finally {
          endPost?.();
        }
      } catch {
        endHandoff?.();
        stop();
      }
    });
    tail = result.then(() => {});
    return result;
  };
}

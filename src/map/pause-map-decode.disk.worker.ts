import { decodePauseMapResource, type PauseMapDecoded, type PauseMapJob } from "./native-map.disk";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data: { index, metadata, graphics } }: MessageEvent<PauseMapJob>) => {
  try {
    const parts = decodePauseMapResource(metadata, graphics);
    worker.postMessage(
      { index, parts } satisfies PauseMapDecoded,
      parts.flatMap((part) => [part.vertices.buffer, part.indices.buffer]) as ArrayBuffer[],
    );
  } catch (error) {
    worker.postMessage({ index, error: (error as Error).message } satisfies PauseMapDecoded);
  }
};

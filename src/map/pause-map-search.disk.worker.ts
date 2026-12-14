import {
  searchPauseMap,
  type PauseMapFound,
  type PauseMapResource,
  type PauseMapSearch,
} from "./native-map.disk";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data: { index, bytes, stop } }: MessageEvent<PauseMapSearch>) => {
  try {
    const found: PauseMapResource[] = [];
    searchPauseMap(
      bytes,
      16,
      stop,
      () => true,
      (resource) => found.push(resource),
    );
    worker.postMessage(
      { index, found } satisfies PauseMapFound,
      found.flatMap(({ parts }) =>
        parts.flatMap((part) => [part.vertices.buffer, part.indices.buffer]),
      ) as ArrayBuffer[],
    );
  } catch (error) {
    worker.postMessage({ index, error: (error as Error).message } satisfies PauseMapFound);
  }
};

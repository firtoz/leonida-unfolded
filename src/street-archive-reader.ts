import type { ArchiveReader } from "./archive";
import type { StreetPipelineConnection, StreetPipelineTrace } from "./street-pipeline-trace";

export type ArchiveReadRequest = { id: number; path: string; offset: number; length: number };
export type ArchiveReadResult = { id: number; bytes: ArrayBuffer | null };
export type ArchiveReadWorkerRequest =
  | { kind: "open"; files: Record<string, File>; pipelineTrace?: StreetPipelineConnection }
  | { kind: "connect"; connection: number; foreground: boolean; ports: MessagePort[] }
  | { kind: "disconnect"; connection: number };

export function archiveReaderFromPort(
  port: MessagePort | undefined,
  trace?: StreetPipelineTrace,
): ArchiveReader | undefined {
  if (!port) return;
  let serial = 0;
  const pending = new Map<number, ReturnType<typeof Promise.withResolvers<ArrayBuffer>>>();
  port.onmessage = ({ data }: MessageEvent<ArchiveReadResult>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.bytes) request.resolve(data.bytes);
    else request.reject(new Error("Archive range read failed"));
  };
  return (path, offset, length) => {
    const id = ++serial;
    const request = Promise.withResolvers<ArrayBuffer>();
    pending.set(id, request);
    const endWait = trace?.enabled
      ? trace("Wait for archive", `${path} · ${offset} · ${length} B`)
      : undefined;
    try {
      port.postMessage({ id, path, offset, length } satisfies ArchiveReadRequest);
    } catch (error) {
      pending.delete(id);
      request.reject(error);
    }
    return endWait ? request.promise.finally(endWait) : request.promise;
  };
}

import type { ArchiveReader } from "../../archives/archive";
import type {
  StreetPipelineArchiveTiming,
  StreetPipelineConnection,
  StreetPipelineTrace,
} from "../inspection/street-pipeline-trace";

export type ArchiveReadRequest = {
  id: number;
  path: string;
  offset: number;
  length: number;
  profile?: true;
};
export type ArchiveReadResult = {
  id: number;
  bytes: ArrayBuffer | null;
  timing?: StreetPipelineArchiveTiming;
};
export type ArchiveReadWorkerRequest =
  | { kind: "open"; files: Record<string, File>; pipelineTrace?: StreetPipelineConnection }
  | { kind: "connect"; connection: number; foreground: boolean; ports: MessagePort[] }
  | { kind: "disconnect"; connection: number };

export type ArchiveBrokerRead = {
  key: string;
  path: string;
  offset: number;
  length: number;
  foreground: boolean;
  waiters: { id: number; port: MessagePort; connection: number; acceptedAt?: number }[];
  endQueue?: () => void;
  timing?: { brokerReadId: number; startedAt?: number };
};

export function disconnectArchiveBrokerReads(
  waiting: Map<string, ArchiveBrokerRead>,
  queued: ArchiveBrokerRead[],
  disconnected: number,
  foregroundConnections: ReadonlySet<number>,
) {
  for (const read of waiting.values()) {
    const remaining = read.waiters.filter(({ connection }) => connection !== disconnected);
    if (remaining.length === read.waiters.length) continue;
    read.waiters = remaining;
    read.foreground = remaining.some(({ connection }) => foregroundConnections.has(connection));
  }
  for (let index = queued.length - 1; index >= 0; index--) {
    const read = queued[index];
    if (read.waiters.length) continue;
    queued.splice(index, 1);
    waiting.delete(read.key);
    read.endQueue?.();
  }
  // Active reads remain available for another client to join before delivery.
}

export function archiveReaderFromPort(
  port: MessagePort | undefined,
  trace?: StreetPipelineTrace,
): ArchiveReader | undefined {
  if (!port) return;
  let serial = 0;
  const pending = new Map<
    number,
    ReturnType<typeof Promise.withResolvers<ArrayBuffer>> & {
      endWait?: ReturnType<StreetPipelineTrace>;
    }
  >();
  port.onmessage = ({ data }: MessageEvent<ArchiveReadResult>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    request.endWait?.(undefined, data.timing);
    if (data.bytes) request.resolve(data.bytes);
    else request.reject(new Error("Archive range read failed"));
  };
  return (path, offset, length) => {
    const id = ++serial;
    const endWait = trace?.enabled
      ? trace("Wait for archive", `${path} · ${offset} · ${length} B`)
      : undefined;
    const request = Promise.withResolvers<ArrayBuffer>();
    pending.set(id, endWait ? { ...request, endWait } : request);
    try {
      const message: ArchiveReadRequest = { id, path, offset, length };
      if (endWait) message.profile = true;
      port.postMessage(message);
    } catch (error) {
      pending.delete(id);
      endWait?.();
      request.reject(error);
    }
    return request.promise;
  };
}

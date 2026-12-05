import { openStreetPipelineTrace } from "./street-pipeline-trace";
import type {
  ArchiveReadRequest,
  ArchiveReadResult,
  ArchiveReadWorkerRequest,
} from "./street-archive-reader";
import { streetTerrainArchiveReads } from "./street-streaming-constants";

type Waiter = { id: number; port: MessagePort; connection: number };
type Read = {
  key: string;
  path: string;
  offset: number;
  length: number;
  foreground: boolean;
  waiters: Waiter[];
  endQueue?: () => void;
};

const worker = self as unknown as DedicatedWorkerGlobalScope;
const reportFailure = (event: Event) => {
  event.preventDefault();
  signalFailure();
};
function signalFailure() {
  worker.postMessage({ kind: "failed" });
}
worker.addEventListener("error", reportFailure);
worker.addEventListener("unhandledrejection", reportFailure);

let files: Record<string, File> = {};
const connections = new Map<number, MessagePort[]>();
const foregroundConnections = new Set<number>();
const waiting = new Map<string, Read>();
const queued: Read[] = [];
let trace: ReturnType<typeof openStreetPipelineTrace>;
let active = 0;
let background = 0;
let activeBytes = 0;
let readBytes = 0;
let rangeRequests = 0;
let joinedRequests = 0;
const backgroundLimit = () =>
  foregroundConnections.size
    ? streetTerrainArchiveReads.backgroundInFlight
    : streetTerrainArchiveReads.inFlight;

function reportQueue() {
  if (!trace?.snapshot || !trace.enabled) return;
  const limit = backgroundLimit();
  trace.snapshot({
    queue: "archive",
    state: queued.length
      ? active >= streetTerrainArchiveReads.inFlight
        ? "reader-limit"
        : "foreground-reserved"
      : active
        ? "reading"
        : "no-requests",
    active,
    activeBackground: background,
    queued: queued.length,
    queuedForeground: queued.filter((read) => read.foreground).length,
    readLimit: streetTerrainArchiveReads.inFlight,
    backgroundLimit: limit,
    activeBytes,
    queuedBytes: queued.reduce((total, read) => total + read.length, 0),
    readBytes,
    rangeRequests,
    joinedRequests,
  });
}

function pump() {
  while (active < streetTerrainArchiveReads.inFlight) {
    let index = queued.findIndex((read) => read.foreground);
    if (index < 0 && background < backgroundLimit() && queued.length) index = 0;
    if (index < 0) break;
    const [read] = queued.splice(index, 1);
    read.endQueue?.();
    if (!read.waiters.length) {
      waiting.delete(read.key);
      continue;
    }
    const wasIdle = active === 0;
    const lowPriority = !read.foreground;
    if (lowPriority) background++;
    active++;
    activeBytes += read.length;
    // End the idle state before tracing the first read, even when it finishes quickly.
    if (wasIdle) reportQueue();
    const endRead = trace?.("Read range", read.key);
    const finish = (bytes: ArrayBuffer | null) => {
      endRead?.();
      waiting.delete(read.key);
      readBytes += bytes?.byteLength ?? 0;
      const recipients = read.waiters.filter(({ connection }) => connections.has(connection));
      const endForward = trace?.("Forward range bytes", read.key);
      for (let i = 0; i < recipients.length; i++) {
        const { id, port } = recipients[i];
        const payload = bytes && (i === recipients.length - 1 ? bytes : bytes.slice(0));
        port.postMessage(
          { id, bytes: payload } satisfies ArchiveReadResult,
          payload ? [payload] : [],
        );
      }
      endForward?.();
      active--;
      activeBytes -= read.length;
      if (lowPriority) background--;
      pump();
    };
    const file = files[read.path];
    void file
      .slice(read.offset, read.offset + read.length)
      .arrayBuffer()
      .then(finish, () => finish(null));
  }
  reportQueue();
}

worker.onmessage = ({ data }: MessageEvent<ArchiveReadWorkerRequest>) => {
  if (data.kind === "open") {
    files = data.files;
    trace = openStreetPipelineTrace(data.pipelineTrace, "Archive reader");
    reportQueue();
    return;
  }
  if (data.kind === "disconnect") {
    for (const port of connections.get(data.connection) ?? []) port.close();
    connections.delete(data.connection);
    foregroundConnections.delete(data.connection);
    pump();
    return;
  }
  const { connection, foreground, ports } = data;
  connections.set(connection, ports);
  if (foreground) foregroundConnections.add(connection);
  reportQueue();
  for (const port of ports) {
    port.onmessage = ({ data: { id, path, offset, length } }: MessageEvent<ArchiveReadRequest>) => {
      try {
        if (!connections.has(connection)) return;
        const file = Object.hasOwn(files, path) && files[path];
        if (
          !file ||
          !Number.isSafeInteger(offset) ||
          !Number.isSafeInteger(length) ||
          offset < 0 ||
          length < 1 ||
          offset + length > file.size
        ) {
          port.postMessage({ id, bytes: null } satisfies ArchiveReadResult);
          return;
        }
        const key = JSON.stringify([path, offset, length]);
        const existing = waiting.get(key);
        const waiter = { id, port, connection };
        rangeRequests++;
        if (existing) {
          joinedRequests++;
          existing.foreground ||= foreground;
          existing.waiters.push(waiter);
        } else {
          const read = {
            key,
            path,
            offset,
            length,
            foreground,
            waiters: [waiter],
            endQueue: trace?.("Read queued", key),
          };
          waiting.set(key, read);
          queued.push(read);
        }
        pump();
      } catch {
        signalFailure();
      }
    };
  }
};

import { expect, test } from "bun:test";
import { Archive } from "../src/archives/archive.disk";
import {
  archiveReaderFromPort,
  disconnectArchiveBrokerReads,
  type ArchiveBrokerRead,
  type ArchiveReadWorkerRequest,
} from "../src/explore/streaming/street-archive-reader";
import {
  streetPipelineClock,
  type StreetPipelineArchiveTiming,
  type StreetPipelineMessage,
  type StreetPipelineQueueEvent,
  type StreetPipelineTrace,
} from "../src/explore/inspection/street-pipeline-trace";

test("workers receive independent transferable buffers for the same archive range", async () => {
  const worker = new Worker(
    new URL("../src/explore/streaming/street-archive-read.disk.worker.ts", import.meta.url),
  );
  const file = new File([new Uint8Array([1, 2, 3, 4, 5, 6])], "levels.rpf");
  worker.postMessage({
    kind: "open",
    files: { "levels.rpf": file },
  } satisfies ArchiveReadWorkerRequest);
  const first = new MessageChannel(),
    second = new MessageChannel();
  const ports = [first.port2, second.port2];
  worker.postMessage(
    { kind: "connect", connection: 1, foreground: false, ports } satisfies ArchiveReadWorkerRequest,
    ports,
  );
  try {
    const a = new Archive("levels.rpf", file, archiveReaderFromPort(first.port1));
    const b = new Archive("levels.rpf", file, archiveReaderFromPort(second.port1));
    const [left, right] = await Promise.all([a.read(1, 3), b.read(1, 3)]);
    expect(left).toEqual(new Uint8Array([2, 3, 4]));
    expect(right).toEqual(left);
    left[0] = 20;
    expect(right[0]).toBe(2);
    expect(a.bytesRead).toBe(3);
    await expect(a.read(5, 2)).rejects.toThrow("outside the file");
    await expect(
      new Archive("missing", file, archiveReaderFromPort(first.port1)).read(1, 1),
    ).rejects.toThrow("Archive range read failed");
  } finally {
    first.port1.close();
    second.port1.close();
    worker.terminate();
  }
}, 3000);

test("profiled waits include broker and receipt boundaries", async () => {
  const worker = new Worker(
    new URL("../src/explore/streaming/street-archive-read.disk.worker.ts", import.meta.url),
  );
  const file = new File([new Uint8Array([1, 2, 3])], "levels.rpf");
  worker.postMessage({
    kind: "open",
    files: { "levels.rpf": file },
    pipelineTrace: { channel: crypto.randomUUID(), enabled: true },
  } satisfies ArchiveReadWorkerRequest);
  const { port1, port2 } = new MessageChannel();
  worker.postMessage(
    {
      kind: "connect",
      connection: 1,
      foreground: false,
      ports: [port2],
    } satisfies ArchiveReadWorkerRequest,
    [port2],
  );
  let requestedAt = 0;
  let receivedAt = 0;
  let timing: StreetPipelineArchiveTiming | undefined;
  const trace = Object.assign(
    (stage: Parameters<StreetPipelineTrace>[0]) => {
      expect(stage).toBe("Wait for archive");
      requestedAt = streetPipelineClock();
      return (_decode: unknown, archive?: StreetPipelineArchiveTiming) => {
        receivedAt = streetPipelineClock();
        timing = archive;
      };
    },
    { enabled: true },
  ) satisfies StreetPipelineTrace;
  try {
    const read = archiveReaderFromPort(port1, trace)!;
    await read("levels.rpf", 1, 2);
    expect(timing).toBeDefined();
    const boundaries = [
      requestedAt,
      timing!.acceptedAt,
      timing!.startedAt,
      timing!.readyAt,
      timing!.sentAt,
      receivedAt,
    ];
    for (const [index, at] of boundaries.entries())
      if (index) expect(at).toBeGreaterThanOrEqual(boundaries[index - 1]);
    trace.enabled = false;
    await read("levels.rpf", 1, 2);
    expect(receivedAt).toBe(boundaries.at(-1)!);
  } finally {
    port1.close();
    worker.terminate();
  }
}, 3000);

test("disconnect drops orphaned queue entries and leaves active ranges joinable", () => {
  const { port1, port2 } = new MessageChannel();
  const closed: string[] = [];
  const read = (key: string, ...connections: number[]): ArchiveBrokerRead => ({
    key,
    path: "levels.rpf",
    offset: 0,
    length: 1,
    foreground: connections.some((connection) => connection !== 2),
    waiters: connections.map((connection) => ({ id: connection, port: port1, connection })),
    endQueue: () => closed.push(key),
  });
  const orphan = read("orphan", 1);
  const joined = read("joined", 1, 2);
  const live = read("live", 3);
  const active = read("active", 1);
  const useful = read("useful", 1, 3);
  const queued = [orphan, joined, live];
  const waiting = new Map([...queued, active, useful].map((entry) => [entry.key, entry]));
  try {
    disconnectArchiveBrokerReads(waiting, queued, 1, new Set([3]));
    expect(closed).toEqual(["orphan"]);
    expect(queued).toEqual([joined, live]);
    expect(waiting.has("orphan")).toBe(false);
    expect(joined.foreground).toBe(false);
    expect(joined.waiters.map(({ connection }) => connection)).toEqual([2]);
    expect(live.foreground).toBe(true);
    expect(waiting.get("active")?.waiters).toEqual([]);
    expect(waiting.get("useful")?.waiters.map(({ connection }) => connection)).toEqual([3]);
  } finally {
    port1.close();
    port2.close();
  }
});

test("enabling profiling reports an idle broker before it receives any work", async () => {
  const worker = new Worker(
    new URL("../src/explore/streaming/street-archive-read.disk.worker.ts", import.meta.url),
  );
  const channel = crypto.randomUUID();
  const monitor = new BroadcastChannel(channel);
  const sample = Promise.withResolvers<StreetPipelineQueueEvent>();
  monitor.onmessage = ({ data }: MessageEvent<StreetPipelineMessage>) => {
    if ("kind" in data && data.kind === "trace-config-request")
      monitor.postMessage({ kind: "trace-config", enabled: true } satisfies StreetPipelineMessage);
    if ("kind" in data && data.kind === "queue" && data.queue === "archive") sample.resolve(data);
  };
  try {
    worker.postMessage({
      kind: "open",
      files: {},
      pipelineTrace: { channel, enabled: false },
    } satisfies ArchiveReadWorkerRequest);
    expect(await sample.promise).toMatchObject({
      queue: "archive",
      state: "no-requests",
      active: 0,
      queued: 0,
    });
  } finally {
    monitor.close();
    worker.terminate();
  }
}, 3000);

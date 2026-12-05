import { expect, test } from "bun:test";
import { Archive } from "../src/archive";
import { archiveReaderFromPort, type ArchiveReadWorkerRequest } from "../src/street-archive-reader";

test("workers receive independent transferable buffers for the same archive range", async () => {
  const worker = new Worker(new URL("../src/street-archive-read-worker.ts", import.meta.url));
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

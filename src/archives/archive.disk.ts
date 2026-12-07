import { streetWorkerActivityTrace } from "../explore/inspection/street-pipeline-trace";
import { type ArchiveReader, hex, type Probe, type Range } from "./archive";

export class Archive {
  bytesRead = 0;
  constructor(
    public readonly path: string,
    readonly file: Blob,
    private readonly readRange?: ArchiveReader,
  ) {}
  async read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    if (
      !Number.isSafeInteger(offset) ||
      !Number.isSafeInteger(length) ||
      offset < 0 ||
      length < 1 ||
      offset + length > this.file.size
    )
      throw new Error(`${this.path}: byte range ${hex(offset)} + ${length} is outside the file`);
    const end =
      !this.readRange && streetWorkerActivityTrace?.enabled
        ? streetWorkerActivityTrace("Read archive directly", `${this.path} · ${length} B`)
        : undefined;
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(
        this.readRange
          ? await this.readRange(this.path, offset, length)
          : await this.file.slice(offset, offset + length).arrayBuffer(),
      );
    } finally {
      end?.();
    }
    this.bytesRead += bytes.length;
    if (bytes.length !== length) throw new Error(`${this.path}: short read at ${hex(offset)}`);
    return bytes;
  }
}

export async function identify(archive: Archive, spec: Probe) {
  if (archive.file.size !== spec.size)
    throw new Error(
      `${spec.path}: expected ${spec.size.toLocaleString()} bytes, found ${archive.file.size.toLocaleString()}`,
    );
  for (const [offset, expected] of spec.probes) {
    const sample = await archive.read(Number(offset), 4096);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", sample));
    const actual = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (actual !== expected)
      throw new Error(`${spec.path}: build fingerprint failed at ${hex(Number(offset))}`);
  }
}

export async function* readResources(archive: Archive, ranges: Range[]) {
  // Read consecutive archive pages together while skipping unrelated payloads.
  for (let first = 0; first < ranges.length;) {
    const base = ranges[first][0];
    let end = base + ranges[first][1];
    let next = first + 1;
    while (next < ranges.length) {
      const [offset, length] = ranges[next];
      if (offset - end > 4096 || offset + length - base > 1024 * 1024) break;
      end = Math.max(end, offset + length);
      next++;
    }
    const chunk = await archive.read(base, end - base);
    for (; first < next; first++) {
      const [offset, length] = ranges[first];
      yield { offset, bytes: chunk.subarray(offset - base, offset - base + length) };
    }
  }
}

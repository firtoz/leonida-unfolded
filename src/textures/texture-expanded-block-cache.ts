import type { BcpackCodec } from "./bcpack";
import type { StreetPipelineTrace } from "../explore/inspection/street-pipeline-trace";

type Expansion = () => Promise<Uint8Array | null>;

export class TextureExpandedBlockCache {
  private readonly files = new WeakMap<Blob, number>();
  private readonly resident = new Map<string, Uint8Array>();
  private readonly pending = new Map<string, ReturnType<Expansion>>();
  private nextFile = 0;
  private residentBytes = 0;
  private reservedBytes = 0;

  constructor(
    private readonly byteLimit: number,
    private readonly trace?: StreetPipelineTrace,
  ) {}

  read(
    file: Blob,
    offset: number,
    storedBytes: number,
    expandedBytes: number,
    storedCodec: number,
    codec: BcpackCodec,
    expand: Expansion,
  ): ReturnType<Expansion> {
    let fileId = this.files.get(file);
    if (fileId === undefined) {
      fileId = ++this.nextFile;
      this.files.set(file, fileId);
    }
    const key = `${fileId}:${offset}:${storedBytes}:${expandedBytes}:${storedCodec}:${codec}`;
    const cached = this.resident.get(key);
    if (cached) {
      this.resident.delete(key);
      this.resident.set(key, cached);
      const end = this.trace?.enabled
        ? this.trace("Reuse expanded texture blocks", `${codec} · ${expandedBytes} B`)
        : undefined;
      try {
        return Promise.resolve(cached.slice());
      } finally {
        end?.();
      }
    }
    const waiting = this.pending.get(key);
    if (waiting) {
      const end = this.trace?.enabled
        ? this.trace("Join texture block expansion", `${codec} · ${expandedBytes} B`)
        : undefined;
      const reply = waiting.then((bytes) => bytes?.slice() ?? null);
      return end ? reply.finally(end) : reply;
    }
    const reservation = storedBytes + expandedBytes;
    if (this.reservedBytes + reservation > this.byteLimit) return expand();
    for (const [oldest, bytes] of this.resident) {
      if (this.residentBytes + this.reservedBytes + reservation <= this.byteLimit) break;
      this.resident.delete(oldest);
      this.residentBytes -= bytes.byteLength;
    }
    this.reservedBytes += reservation;
    const release = () => {
      this.pending.delete(key);
      this.reservedBytes -= reservation;
    };
    const tracked = Promise.resolve()
      .then(expand)
      .then(
        (bytes) => {
          release();
          if (bytes?.byteLength === expandedBytes) {
            this.resident.set(key, bytes);
            this.residentBytes += bytes.byteLength;
          }
          return bytes;
        },
        (error) => {
          release();
          throw error;
        },
      );
    this.pending.set(key, tracked);
    return tracked.then((bytes) => bytes?.slice() ?? null);
  }
}

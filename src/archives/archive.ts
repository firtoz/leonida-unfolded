import { inflateSync } from "fflate";

export type Range = readonly [offset: number, length: number];
export type Probe = {
  path: string;
  size: number;
  required: boolean;
  probes: (string | number)[][];
};
export const text = new TextDecoder("latin1");
export const hex = (n: number | bigint) => "0x" + n.toString(16);

export type ArchiveReader = (path: string, offset: number, length: number) => Promise<ArrayBuffer>;

export const view = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function inflate(bytes: Uint8Array, limit: number) {
  // RDS5 records and some profiled resource ranges include alignment bytes.
  // Bound raw DEFLATE output and validate the zlib wrapper before decoding.
  if (bytes.length < 7 || bytes[0] !== 0x78 || (bytes[0] * 256 + bytes[1]) % 31 || bytes[1] & 32)
    throw new Error("Invalid zlib header");
  const result = inflateSync(bytes.subarray(2), { out: new Uint8Array(limit + 1) });
  if (result.length > limit) throw new Error("Inflated resource exceeds its size limit");
  return result;
}

export function unpackRanges(encoded: string): Range[] {
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  let i = 0,
    offset = 0;
  const ranges: Range[] = [];
  function take() {
    let num = 0,
      factor = 1;
    while (i < bytes.length && factor <= 2 ** 49) {
      const byte = bytes[i++];
      num += (byte & 127) * factor;
      if (!(byte & 128)) return num;
      factor *= 128;
    }
    throw new Error("Invalid range table");
  }
  while (i < bytes.length) {
    offset += take();
    const length = take();
    if (!Number.isSafeInteger(offset) || !length) throw new Error("Invalid resource range");
    ranges.push([offset, length]);
  }
  return ranges;
}

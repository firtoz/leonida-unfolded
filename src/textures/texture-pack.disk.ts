import { Archive } from "../archives/archive.disk";
import { inflate, text, view } from "../archives/archive";
import { decodeBcpackBc1, decodeBcpackBc7 } from "./bcpack";
import { streetWorkerActivityTrace } from "../explore/inspection/street-pipeline-trace";
import type { TextureExpandedBlockCache } from "./texture-expanded-block-cache";
import { type Pack, type Texture, textureChunkSize, type Mip, mipRecords } from "./texture";

let expandedBlockCache: TextureExpandedBlockCache | undefined;

export function setTextureExpandedBlockCache(cache: TextureExpandedBlockCache) {
  expandedBlockCache = cache;
}

export async function loadPack(source: Archive): Promise<Pack> {
  const header = await source.read(0, 32);
  const h = view(header);
  const count = h.getUint32(4, true);
  if (text.decode(header.subarray(0, 4)) !== "RDS5" || count < 3 || count > 2 ** 21)
    throw new Error(`${source.path}: invalid RDS5 stream table`);
  const firstOffset = Number(h.getBigUint64(24, true) & 0xffffffn) * 256;
  if (firstOffset < 24 + (count - 1) * 8 || firstOffset > 16 * 1024 * 1024)
    throw new Error(`${source.path}: stream table exceeds the header`);
  const bytes = await source.read(0, firstOffset);
  const info = view(bytes);
  const offsets: number[] = [],
    addresses: number[] = [];
  const codecs = new Uint8Array(count - 2),
    padding = new Uint16Array(count - 2);
  for (let i = 0; i < count - 1; i++) {
    const word = info.getBigUint64(24 + 8 * i, true);
    const offset = Number(word & 0xffffffn) * 256;
    const address = Number((word >> 30n) & 0x3fffffn) * 4096;
    if (i && (offset <= offsets[i - 1] || address <= addresses[i - 1]))
      throw new Error(`${source.path}: unordered stream row ${i}`);
    offsets.push(offset);
    addresses.push(address);
    if (i < codecs.length) {
      codecs[i] = Number((word >> 24n) & 63n);
      padding[i] = Number(word >> 52n);
    }
  }
  if (offsets.at(-1) !== source.file.size)
    throw new Error(`${source.path}: wrong end-of-file sentinel`);
  const eofAddress = addresses.pop()!;
  const from = 24 + (count - 1) * 8;
  const aligned = Math.ceil(from / 256) * 256;
  const at =
    aligned + 16 <= bytes.length &&
    info.getUint32(aligned, false) === 0x45545046 &&
    info.getUint32(aligned + 4, true) === 0x27a
      ? aligned
      : from + text.decode(bytes.subarray(from)).indexOf("ETPF");
  if (at < from || at + 16 > bytes.length || info.getUint32(at + 4, true) !== 0x27a)
    throw new Error(`${source.path}: ETPF texture table missing`);
  const textures = info.getUint32(at + 8, true);
  const start = at + 16,
    ids = start + textures * 16;
  if (!textures || start + textures * 32 + info.getUint32(at + 12, true) > bytes.length)
    throw new Error(`${source.path}: invalid ETPF table length`);
  const descriptors: Texture[] = [];
  let stream = 0,
    priorId = -1n;
  for (let index = 0; index < textures; index++) {
    const descriptorOffset = start + index * 16;
    const bits = info.getUint32(descriptorOffset, true);
    const layout = info.getUint32(descriptorOffset + 4, true);
    const page = (info.getUint32(descriptorOffset + 8, true) & 0x1fffff) * 4096;
    while (stream < addresses.length && addresses[stream] < page) stream++;
    const key = info.getBigUint64(ids + index * 8, true);
    const previous = descriptors.at(-1);
    if (
      key <= priorId ||
      stream === addresses.length ||
      addresses[stream] !== page ||
      (previous && stream <= previous.start)
    )
      throw new Error(`${source.path}: invalid ETPF descriptor ${index}`);
    if (previous) previous.end = stream;
    descriptors.push({
      id: "0x" + key.toString(16).padStart(16, "0"),
      pack: source.path,
      index,
      descriptorOffset,
      width: (bits & 16383) + 1,
      height: ((bits >>> 14) & 16383) + 1,
      mode: layout & 4095,
      start: stream,
      end: addresses.length,
      mipCount: (bits >>> 28) + 1,
      tileMode: info.getUint8(descriptorOffset + 7) & 15,
      surface: {
        format: (layout >>> 3) & 127,
        dimension: (layout >>> 21) & 3,
        depth: ((layout >>> 10) & 2047) + 1,
        mipLevels: (bits >>> 28) + (layout & 7),
      },
    });
    priorId = key;
  }
  return { source, descriptors, offsets, addresses, eofAddress, codecs, padding };
}

const textureReadCap = 1024 * 1024;
type TextureRead = {
  start: number;
  end: number;
  next: number;
  resolve: (bytes: Uint8Array<ArrayBuffer>) => void;
  reject: (error: unknown) => void;
};
const pendingTextureReads = new WeakMap<Pack, TextureRead[]>();

async function readTextureGroup(source: Archive, group: TextureRead[], start: number, end: number) {
  if (group.length > 1) {
    try {
      const bytes = await source.read(start, end - start);
      // Give each caller its own backing buffer, as with an individual archive read.
      for (const request of group)
        request.resolve(bytes.slice(request.start - start, request.end - start));
      return;
    } catch {
      // A failed merged range should not make an independently readable row fail.
    }
  }
  await Promise.all(
    group.map(({ start, end, resolve, reject }) =>
      source.read(start, end - start).then(resolve, reject),
    ),
  );
}

function flushTextureReads(pack: Pack, requests: TextureRead[]) {
  pendingTextureReads.delete(pack);
  requests.sort((a, b) => a.start - b.start);
  for (let i = 0; i < requests.length;) {
    const first = i,
      { start } = requests[i];
    let { end, next } = requests[i++];
    while (i < requests.length) {
      const request = requests[i];
      // Merge only requested neighbors, skipping at most the preceding row's
      // 256-byte alignment padding. Never pull intervening texture data.
      const adjacent = request.start === next && request.start - end < 256;
      if ((request.start > end && !adjacent) || Math.max(end, request.end) - start > textureReadCap)
        break;
      end = Math.max(end, request.end);
      next = Math.max(next, request.next);
      i++;
    }
    void readTextureGroup(pack.source, requests.slice(first, i), start, end);
  }
}

function readStoredTexture(pack: Pack, row: number, start: number, length: number) {
  if (length >= textureReadCap) return pack.source.read(start, length);
  let requests = pendingTextureReads.get(pack);
  if (!requests) {
    const batch: TextureRead[] = [];
    pendingTextureReads.set(pack, batch);
    // Worker messages arrive in separate tasks. Give the current texture
    // request burst a chance to join the same pack read.
    setTimeout(() => flushTextureReads(pack, batch), 0);
    requests = batch;
  }
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) =>
    requests.push({ start, end: start + length, next: pack.offsets[row + 1], resolve, reject }),
  );
}

type PackedDecoder = (
  bytes: Uint8Array,
  size: number,
) => Uint8Array | null | Promise<Uint8Array | null>;

async function expandTextureChunk(
  pack: Pack,
  row: number,
  codec: number,
  start: number,
  length: number,
  size: number,
  decodePacked?: PackedDecoder,
): Promise<Uint8Array | null> {
  const bytes = await readStoredTexture(pack, row, start, length);
  let data: Uint8Array | null | undefined;
  if (codec === 0x20) {
    const trace = streetWorkerActivityTrace;
    const end = trace?.enabled ? trace("Inflate texture page", `${size} B`) : undefined;
    try {
      data = inflate(bytes, size);
    } finally {
      end?.();
    }
  } else {
    data = codec === 0 ? bytes : await decodePacked?.(bytes, size);
  }
  return data?.length === size ? data : null;
}

export async function readTextureChunk(
  pack: Pack,
  row: number,
  limit: number,
  decodePacked?: PackedDecoder,
  packedCodec = 4,
): Promise<Uint8Array | null> {
  const codec = pack.codecs[row],
    start = pack.offsets[row],
    size = textureChunkSize(pack, row);
  const length = pack.offsets[row + 1] - start - pack.padding[row];
  if (
    (codec !== 0x20 && codec !== 0 && !(codec === packedCodec && decodePacked)) ||
    size <= 0 ||
    size > limit ||
    length <= 0 ||
    length > size + 1024
  )
    return null;
  if (expandedBlockCache && codec !== 0 && codec !== 0x20 && codec === packedCodec) {
    const bcpack =
      decodePacked === decodeBcpackBc1
        ? "BC1"
        : decodePacked === decodeBcpackBc7
          ? "BC7"
          : undefined;
    if (bcpack)
      return expandedBlockCache.read(pack.source.file, start, length, size, codec, bcpack, () =>
        expandTextureChunk(pack, row, codec, start, length, size, decodePacked),
      );
  }
  return expandTextureChunk(pack, row, codec, start, length, size, decodePacked);
}

export async function readMip(pack: Pack, texture: Texture, target: number): Promise<Mip | null> {
  const rows = mipRecords(pack, texture);
  rows.sort(
    (a, b) =>
      Number(a.side > target) - Number(b.side > target) ||
      (a.side <= target ? b.side - a.side : a.side - b.side),
  );
  for (const row of rows) {
    const size = (row.side * row.side) / 2;
    try {
      const data = await readTextureChunk(pack, row.stream, size);
      if (data) return { ...row, data };
    } catch {
      // Test other mips in this descriptor when an individual stream is unreadable.
    }
  }
  return null;
}

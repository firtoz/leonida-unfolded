import { readResources, type Archive } from "../../archives/archive.disk";
import { inflate, view, type Range } from "../../archives/archive";
import { streetGraphicsPages } from "../streaming/street-graphics";
import { streetBudgets } from "../streaming/street-capacity";
import { system, systemReference, graphics } from "./street-drawable-pointers";
import { hasMeshletTable } from "./street-drawable-vertices";
import {
  type DrawableReference,
  startsWithPositions,
  matchesIndexedGraphics,
  drawableNameReference,
  indexedDescriptor,
  indexedPartGroup,
  descriptorParts,
  partStreamReferences,
} from "./street-drawable-format";

export async function drawableBlocks(archive: Archive, streamRanges: number[][], systemBlocks = 1) {
  const ranges = streamRanges.map(([offset, length]): Range => [offset, length]);
  const blocks: Uint8Array[] = [];
  for await (const { bytes } of readResources(archive, ranges)) {
    const length = streamRanges[blocks.length][2],
      block = inflate(bytes, length);
    if (block.length !== length) throw new Error("Tunnel drawable stream length mismatch.");
    blocks.push(block);
  }
  const metadata = new Uint8Array(blocks.slice(0, systemBlocks).reduce((n, b) => n + b.length, 0));
  let metadataOffset = 0;
  for (const block of blocks.slice(0, systemBlocks)) {
    metadata.set(block, metadataOffset);
    metadataOffset += block.length;
  }
  const streams = blocks.slice(systemBlocks);
  if (streams.length === 1)
    return { metadata, gpu: view(streams[0]), sourceOffset: streamRanges[0][0] };
  const raw = new Uint8Array(streams.reduce((sum, s) => sum + s.length, 0));
  let start = 0;
  for (const stream of streams) {
    raw.set(stream, start);
    start += stream.length;
  }
  return { metadata, gpu: view(raw), sourceOffset: streamRanges[0][0] };
}
const indexedHeaders = new WeakMap<Archive, Map<number, Promise<Uint8Array<ArrayBuffer>>>>();
export function indexedMetadata(archive: Archive, model: DrawableReference) {
  let headers = indexedHeaders.get(archive);
  if (!headers) indexedHeaders.set(archive, (headers = new Map()));
  const key = model.streams[0][0];
  let metadata = headers.get(key);
  headers.delete(key);
  if (!metadata)
    metadata = drawableBlocks(archive, model.streams.slice(0, model.system), model.system).then(
      (blocks) => blocks.metadata,
    );
  headers.set(key, metadata);
  if (headers.size > 64) headers.delete(headers.keys().next().value!);
  return metadata;
}

type DrawableCache = {
  entries: Map<number, Promise<Awaited<ReturnType<typeof drawableBlocks>>>>;
  sizes: Map<number, number>;
  bytes: number;
};
const indexedResources = new WeakMap<Archive, DrawableCache>();
export function indexedDrawableBlocks(archive: Archive, model: DrawableReference) {
  let cache = indexedResources.get(archive);
  if (!cache)
    indexedResources.set(archive, (cache = { entries: new Map(), sizes: new Map(), bytes: 0 }));
  const store = cache,
    sourceOffset = model.streams[0][0];
  const previous = store.entries.get(sourceOffset);
  if (previous) {
    store.entries.delete(sourceOffset);
    store.entries.set(sourceOffset, previous);
    return previous;
  }
  const read = (async () => {
    const [offset, length] = model.streams[model.system - 1];
    let [metadata, { pages, end }] = await Promise.all([
      indexedMetadata(archive, model),
      streetGraphicsPages(archive, Math.ceil((offset + length) / 16) * 16, model.graphicsRange),
    ]);
    function extendMetadata(last: number, size: number) {
      const candidate = new Uint8Array(size);
      candidate.set(metadata);
      let at = metadata.length;
      for (let page = 0; page <= last; page++) {
        candidate.set(pages[page], at);
        at += pages[page].length;
      }
      return candidate;
    }
    // Grouped drawables can have a small system continuation before the first
    // geometry page, even when the requested model descriptor fits in the root.
    let systemSize = metadata.length;
    for (let i = 1; i < pages.length && systemSize + pages[i - 1].length <= 2 * 1024 * 1024; i++) {
      systemSize += pages[i - 1].length;
      if (startsWithPositions(pages[0]) || !startsWithPositions(pages[i])) continue;
      const candidate = extendMetadata(i - 1, systemSize);
      if (!matchesIndexedGraphics(candidate, model, pages.slice(i))) continue;
      metadata = candidate;
      pages.splice(0, i);
      break;
    }
    // Some roots already contain the drawable name, but their primary
    // model list starts on a following system page.
    const ref = drawableNameReference(metadata, model);
    const data = view(metadata);
    const lod = ref < 0 ? -1 : data.getUint32(ref - 0x58, true) - system;
    if (lod >= metadata.length && lod < 2 * 1024 * 1024 && !data.getUint32(ref - 0x54, true)) {
      let size = metadata.length;
      for (let i = 0; i < pages.length - 1 && size + pages[i].length <= 2 * 1024 * 1024; i++) {
        size += pages[i].length;
        if (size < lod + 12) continue;
        const candidate = extendMetadata(i, size);
        if (
          model.drawable === undefined
            ? indexedDescriptor(candidate, model) === undefined
            : !indexedPartGroup(view(candidate), ref)
        )
          continue;
        metadata = candidate;
        pages.splice(0, i + 1);
        break;
      }
    }
    const lengthBeforeTail = pages.reduce((sum, page) => sum + page.length, 0);
    if (lengthBeforeTail % 65536 === 0) {
      const tail = await indexedRawMeshletTail(archive, end, metadata, model, lengthBeforeTail);
      if (tail) pages.push(tail);
    }
    const raw = joinDrawablePages(pages);
    const size = metadata.byteLength + raw.byteLength;
    store.sizes.set(sourceOffset, size);
    store.bytes += size;
    while (
      store.bytes > streetBudgets.drawableBytes ||
      store.entries.size > streetBudgets.drawableCount
    ) {
      const oldest = [...store.entries.keys()].find((key) => store.sizes.has(key));
      if (oldest === undefined) break;
      store.bytes -= store.sizes.get(oldest)!;
      store.sizes.delete(oldest);
      store.entries.delete(oldest);
    }
    return { metadata, gpu: view(raw), sourceOffset };
  })().catch((error) => {
    store.entries.delete(sourceOffset);
    throw error;
  });
  store.entries.set(sourceOffset, read);
  return read;
}

export function joinDrawablePages(pages: readonly Uint8Array[]) {
  const buffer = pages[0]?.buffer;
  let size = 0;
  let contiguous = true;
  for (const page of pages) {
    if (page.buffer !== buffer || page.byteOffset !== size) contiguous = false;
    size += page.length;
  }
  // A removed system prefix, uncached stream or an appended raw meshlet
  // tail can break contiguity. Keep the drawable's exact byte extent.
  if (contiguous && buffer && size === buffer.byteLength)
    return pages.length === 1 ? pages[0] : new Uint8Array(buffer);
  const raw = new Uint8Array(size);
  let offset = 0;
  for (const page of pages) {
    raw.set(page, offset);
    offset += page.length;
  }
  return raw;
}

async function indexedRawMeshletTail(
  archive: Archive,
  offset: number,
  metadata: Uint8Array,
  drawable: DrawableReference,
  graphicsLength: number,
) {
  const end = drawable.graphicsRange?.end ?? archive.file.size;
  if (offset + 28 > end) return;
  const data = view(metadata),
    ref = drawableNameReference(metadata, drawable);
  const descriptor = indexedDescriptor(metadata, drawable);
  const materials = systemReference(data, ref - 0x98, 28);
  const parts =
    drawable.drawable !== undefined
      ? indexedPartGroup(data, ref)?.parts
      : descriptor !== undefined && materials >= 0
        ? descriptorParts(data, descriptor, data.getUint16(materials + 24, true))
        : undefined;
  if (
    !parts?.some((part) => {
      const [, index] = partStreamReferences(data, part);
      return data.getBigUint64(index, true) === BigInt(graphics + graphicsLength);
    })
  )
    return;
  // Some large pages end with a small meshlet table stored without zlib.
  // Read it only when the model explicitly points at the end of the decoded pages.
  const head = view(await archive.read(offset, 28));
  const flags = head.getUint32(0, true),
    triangles = head.getUint32(4, true),
    remaps = head.getUint32(8, true);
  if (
    !hasMeshletTable(flags) ||
    (flags & 65535) !== 1 ||
    !triangles ||
    triangles > 126 ||
    remaps < 3 ||
    remaps > 128 ||
    head.getUint32(16, true) !== 0
  )
    return;
  const bytes = 28 + 4 * triangles + 2 * remaps;
  return offset + bytes <= end ? archive.read(offset, bytes) : undefined;
}

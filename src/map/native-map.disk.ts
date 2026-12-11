import type { Archive } from "../archives/archive.disk";
import { text, view } from "../archives/archive";
import { readCarvedZlib } from "../explore/index/street-index-scan";
import { readRpf9DirectoryLayout } from "../archives/rpf9-directory";
import {
  emptyBounds,
  extendBounds,
  groundHelipads,
  rangeBounds,
  type NativeBatch,
  type NativePart,
  type NativeTile,
} from "./native-spatial";
import { pauseMapBuildingMaterial, pauseMapVertexLayout } from "./pause-map-constants";
import { type NativeScene, resourceParts } from "./native-map";

// Seek to the Pause map mount for this validated archive build. The map
// member locations and stream sizes are discovered from the selected file.
const pauseMapMountOffset = 31546920960;
const pauseMapReadWindow = 64 * 1024 * 1024;
const mountAlignment = 4096;
const pageLimit = 1024 * 1024;
const nextPage = (at: number, stored: number) => Math.ceil((at + stored) / 16) * 16;
const decoderName = /maptile_3d01_[a-z_]+\.#dr\0/;

export async function loadPauseMapParts(
  archive: Archive,
  progress: (done: number, total: number) => void,
  include: (resourceName: string) => boolean,
) {
  const header = await archive.read(pauseMapMountOffset, 64);
  const layout = readRpf9DirectoryLayout(header, archive.file.size - pauseMapMountOffset);
  const bytes = await archive.read(
    pauseMapMountOffset,
    Math.min(pauseMapReadWindow, archive.file.size - pauseMapMountOffset),
  );
  const data = view(bytes);
  let end = bytes.length;
  for (let offset = mountAlignment; offset + 64 <= bytes.length; offset += mountAlignment) {
    if (data.getUint32(offset, true) !== 0x52504639) continue;
    try {
      readRpf9DirectoryLayout(
        bytes.subarray(offset, offset + 64),
        archive.file.size - pauseMapMountOffset - offset,
      );
      end = offset;
      break;
    } catch {
      // A signature inside a resource does not identify a mount.
    }
  }
  const mount = bytes.subarray(0, end);
  const parts: NativePart[] = [];
  let groups = 0;
  for (let at = nextPage(layout.wideEnd, 16); at + 7 < mount.length; at += 16) {
    if (bytes[at] !== 0x78 || (0x7800 + bytes[at + 1]) % 31) continue;
    if (data.getBigUint64(at - 16) || data.getBigUint64(at - 8)) continue;
    const metadata = readCarvedZlib(mount.subarray(at, at + pageLimit), pageLimit);
    if (!metadata) continue;
    const name = text.decode(metadata.bytes).match(decoderName)?.[0];
    if (!name || !include(name)) continue;

    let graphics = nextPage(at, metadata.stored);
    let graphicsBytes = new Uint8Array(0);
    let decoded: NativePart[] | undefined;
    do {
      const page = readCarvedZlib(mount.subarray(graphics, graphics + pageLimit), pageLimit);
      if (!page) break;
      const joined = new Uint8Array(graphicsBytes.length + page.bytes.length);
      joined.set(graphicsBytes);
      joined.set(page.bytes, graphicsBytes.length);
      graphicsBytes = joined;
      graphics = nextPage(graphics, page.stored);
      try {
        decoded = resourceParts(metadata.bytes, graphicsBytes);
      } catch {
        // Some drawables use multiple adjacent graphics pages.
      }
    } while (!decoded && graphicsBytes.length < 8 * pageLimit);
    if (!decoded) throw new Error("Pause-map geometry is incomplete.");
    parts.push(...decoded);
    at = graphics - 16;
    groups++;
    if (groups % 32 === 0) progress(groups, layout.entryCount);
  }
  progress(groups, groups);
  return parts;
}

export async function loadNativeMap(
  archive: Archive,
  progress: (done: number, total: number) => void,
  buildingPart?: (part: NativePart, firstVertex: number) => void,
): Promise<NativeScene> {
  const parts = await loadPauseMapParts(archive, progress, () => true);
  if (!parts.length) throw new Error("Pause-map geometry is unavailable.");
  let vertexCount = 0,
    indexCount = 0;
  for (const part of parts) {
    vertexCount += part.vertices.length / 4;
    indexCount += part.indices.length;
  }
  groundHelipads(parts);
  const buckets = new Map<string, NativePart[]>();
  for (const part of parts) {
    const [x, y, , right, bottom] = part.bounds;
    const key = `${Math.floor((x + right) / 16)},${Math.floor((y + bottom) / 16)}`;
    const tile = buckets.get(key);
    if (tile) tile.push(part);
    else buckets.set(key, [part]);
  }
  const vertices = new Float32Array(vertexCount * 4),
    indices = new Uint32Array(indexCount);
  const packed = new Uint8Array(vertices.buffer),
    tiles: NativeTile[] = [];
  let vertex = 0,
    index = 0;
  for (const bucket of buckets.values()) {
    const bounds = emptyBounds(),
      first = index;
    const clusters = new Map<string, { part: NativePart; offset: number; range: NativeBatch }[]>();
    for (const part of bucket) {
      packed.set(new Uint8Array(part.vertices.buffer), vertex * pauseMapVertexLayout.strideBytes);
      if (part.name === pauseMapBuildingMaterial) buildingPart?.(part, vertex);
      extendBounds(bounds, part.bounds);
      for (const span of part.spans) {
        const range = { ...span, bounds: rangeBounds(part, span.first, span.count) };
        const [x, y, , right, bottom] = range.bounds;
        const key = `${Math.floor((x + right) / 4)},${Math.floor((y + bottom) / 4)}`;
        const item = { part, offset: vertex, range };
        const cluster = clusters.get(key);
        if (cluster) cluster.push(item);
        else clusters.set(key, [item]);
      }
      vertex += part.vertices.length / 4;
    }
    const chunks: NativeBatch[] = [];
    for (const cluster of clusters.values()) {
      const chunkBounds = emptyBounds(),
        start = index;
      for (const { part, offset, range } of cluster) {
        for (let i = range.first; i < range.first + range.count; i++)
          indices[index++] = part.indices[i] + offset;
        extendBounds(chunkBounds, range.bounds);
      }
      chunks.push({ first: start, count: index - start, bounds: chunkBounds });
    }
    tiles.push({ first, count: index - first, bounds, chunks });
  }
  return { vertices: vertices.buffer, indices, tiles, parts: parts.length };
}

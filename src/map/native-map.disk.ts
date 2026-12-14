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
import {
  pauseMapBuildingMaterial,
  pauseMapLoading,
  pauseMapVertexLayout,
} from "./pause-map-constants";
import { type NativeScene, resourceParts } from "./native-map";

// Seek to the Pause map mount for this validated archive build. The map
// member locations and stream sizes are discovered from the selected file.
const pauseMapMountOffset = 31546920960;
const pauseMapReadWindow = 64 * 1024 * 1024;
const mountAlignment = 4096;
const pageLimit = 1024 * 1024;
const nextPage = (at: number, stored: number) => Math.ceil((at + stored) / 16) * 16;
const decoderName = /maptile_3d01_[a-z_]+\.#dr\0/;

export type PauseMapResource = { at: number; parts: NativePart[] };
export type PauseMapSearch = { index: number; bytes: Uint8Array; stop: number };
export type PauseMapFound = { index: number; found?: PauseMapResource[]; error?: string };
export type PauseMapSearcher = (
  mount: Uint8Array,
  first: number,
  progress: (done: number, total: number) => void,
) => Promise<PauseMapResource[]>;

// Unpacks every resource whose metadata starts before `stop`. The bytes before
// the first candidate must be included, and so must the last resource's geometry.
export function searchPauseMap(
  bytes: Uint8Array,
  first: number,
  stop: number,
  include: (resourceName: string) => boolean,
  found: (resource: PauseMapResource) => void,
) {
  const data = view(bytes);
  for (let at = first; at < stop && at + 7 < bytes.length; at += 16) {
    if (bytes[at] !== 0x78 || (0x7800 + bytes[at + 1]) % 31) continue;
    if (data.getBigUint64(at - 16) || data.getBigUint64(at - 8)) continue;
    const metadata = readCarvedZlib(bytes.subarray(at, at + pageLimit), pageLimit);
    if (!metadata) continue;
    const name = text.decode(metadata.bytes).match(decoderName)?.[0];
    if (!name || !include(name)) continue;

    let graphics = nextPage(at, metadata.stored);
    let graphicsBytes = new Uint8Array(0);
    let decoded: NativePart[] | undefined;
    do {
      const page = readCarvedZlib(bytes.subarray(graphics, graphics + pageLimit), pageLimit);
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
    // Measure here, where it is shared out. Helipads still move, so they wait.
    for (const part of decoded)
      if (part.name !== "helipads_std")
        for (const span of part.spans) span.bounds = rangeBounds(part, span.first, span.count);
    found({ at, parts: decoded });
    at = graphics - 16;
  }
}

// Finding and unpacking resources is most of the work, so workers share it, each
// taking a stretch of the file at a time. Call this before reading: the workers
// start up meanwhile.
export function searchInWorkers(): PauseMapSearcher {
  const count = Math.max(
    1,
    Math.min(pauseMapLoading.maxWorkers, (navigator.hardwareConcurrency || 4) - 2),
  );
  const workers = Array.from(
    { length: count },
    () => new Worker(new URL("./pause-map-search-worker.js", import.meta.url), { type: "module" }),
  );
  return async (mount, first, progress) => {
    const stretches = count * pauseMapLoading.stretchesPerWorker;
    const length = Math.ceil((mount.length - first) / stretches / 16) * 16;
    const found: PauseMapResource[] = [];
    let next = 0,
      done = 0;
    const assign = (worker: Worker) => {
      if (next >= stretches) return;
      const index = next++;
      const start = first + index * length;
      // A copy that begins with the zeros before the first candidate, and runs on
      // far enough to finish a resource that starts near the end.
      const bytes = mount.slice(start - 16, start + length + pauseMapLoading.resourceBytes);
      worker.postMessage({ index, bytes, stop: length + 16 } satisfies PauseMapSearch, [
        bytes.buffer,
      ]);
    };
    try {
      await new Promise<void>((resolve, reject) => {
        for (const worker of workers) {
          worker.onmessage = ({ data }: MessageEvent<PauseMapFound>) => {
            if (!data.found) return reject(new Error(data.error));
            const start = first + data.index * length - 16;
            for (const { at, parts } of data.found) found.push({ at: start + at, parts });
            progress(++done, stretches);
            if (done === stretches) resolve();
            else assign(worker);
          };
          worker.onerror = (event) =>
            reject(new Error(event.message || "The pause-map search worker could not start."));
          assign(worker);
        }
      });
    } finally {
      for (const worker of workers) worker.terminate();
    }
    return found.sort((a, b) => a.at - b.at);
  };
}

export async function loadPauseMapParts(
  archive: Archive,
  progress: (done: number, total: number) => void,
  include: (resourceName: string) => boolean,
  search?: PauseMapSearcher,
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
  const first = nextPage(layout.wideEnd, 16);
  let resources: PauseMapResource[] = [];
  if (search) resources = await search(mount, first, progress);
  else
    searchPauseMap(mount, first, mount.length, include, (resource) => {
      resources.push(resource);
      if (resources.length % 32 === 0) progress(resources.length, layout.entryCount);
    });
  progress(resources.length, resources.length);
  return resources.flatMap(({ parts }) => parts);
}

export async function loadNativeMap(
  archive: Archive,
  progress: (done: number, total: number) => void,
  buildingPart?: (part: NativePart, firstVertex: number) => void,
  search?: PauseMapSearcher,
): Promise<NativeScene> {
  const parts = await loadPauseMapParts(archive, progress, () => true, search);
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
        const range = { ...span, bounds: span.bounds ?? rangeBounds(part, span.first, span.count) };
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

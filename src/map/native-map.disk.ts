import { Inflate } from "fflate";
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
import { type NativeScene, resourceArea, resourceParts } from "./native-map";

// Seek to the Pause map mount for this validated archive build. The map
// member locations and stream sizes are discovered from the selected file.
const pauseMapMountOffset = 31546920960;
const pauseMapReadWindow = 64 * 1024 * 1024;
const mountAlignment = 4096;
const pageLimit = 1024 * 1024;
const nextPage = (at: number, stored: number) => Math.ceil((at + stored) / 16) * 16;
const decoderName = /maptile_3d01_[a-z_]+\.#dr\0/;

export type PauseMapJob = { index: number; metadata: Uint8Array; graphics: Uint8Array };
export type PauseMapDecoded = { index: number; parts?: NativePart[]; error?: string };
type PauseMapDecoder = (
  jobs: PauseMapJob[],
  decoded: (index: number, parts: NativePart[]) => void,
) => Promise<void>;

export function decodePauseMapResource(metadata: Uint8Array, graphics: Uint8Array) {
  let graphicsBytes = new Uint8Array(0);
  let decoded: NativePart[] | undefined;
  let at = 0;
  do {
    const page = readCarvedZlib(graphics.subarray(at, at + pageLimit), pageLimit);
    if (!page) break;
    const joined = new Uint8Array(graphicsBytes.length + page.bytes.length);
    joined.set(graphicsBytes);
    joined.set(page.bytes, graphicsBytes.length);
    graphicsBytes = joined;
    at = nextPage(at, page.stored);
    try {
      decoded = resourceParts(metadata, graphicsBytes);
    } catch {
      // Some drawables use multiple adjacent graphics pages.
    }
  } while (!decoded && graphicsBytes.length < 8 * pageLimit);
  if (!decoded) throw new Error("Pause-map geometry is incomplete.");
  return decoded;
}

const decodeHere: PauseMapDecoder = async (jobs, decoded) => {
  for (const { index, metadata, graphics } of jobs)
    decoded(index, decodePauseMapResource(metadata, graphics));
};

// Unpacking geometry is most of the work, so share it between workers.
export const decodeInWorkers: PauseMapDecoder = async (jobs, decoded) => {
  const count = Math.max(
    1,
    Math.min(pauseMapLoading.maxDecoders, (navigator.hardwareConcurrency || 4) - 2),
  );
  const workers = Array.from(
    { length: count },
    () => new Worker(new URL("./pause-map-decode-worker.js", import.meta.url), { type: "module" }),
  );
  try {
    await new Promise<void>((resolve, reject) => {
      let remaining = jobs.length;
      if (!remaining) resolve();
      for (const worker of workers) {
        worker.onmessage = ({ data }: MessageEvent<PauseMapDecoded>) => {
          if (!data.parts) return reject(new Error(data.error));
          decoded(data.index, data.parts);
          if (!--remaining) resolve();
        };
        worker.onerror = (event) => reject(new Error(event.message));
      }
      // Dealing them out in turn keeps results close to the order asked for.
      jobs.forEach((job, i) =>
        workers[i % count].postMessage(job, [job.metadata.buffer, job.graphics.buffer]),
      );
    });
  } finally {
    for (const worker of workers) worker.terminate();
  }
};

export async function loadPauseMapParts(
  archive: Archive,
  progress: (done: number, total: number) => void,
  include: (resourceName: string) => boolean,
  // Land is asked for from north to south, then the open ocean.
  read?: (parts: NativePart[]) => void,
  decode: PauseMapDecoder = decodeHere,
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
  // Find every resource first. Its metadata is small and says where it sits, so
  // the much larger geometry can then be read in map order.
  const found: {
    metadata: Uint8Array;
    graphics: number;
    end: number;
    x: number;
    y: number;
    ocean: boolean;
  }[] = [];
  let open: (typeof found)[number] | undefined;
  for (let at = nextPage(layout.wideEnd, 16); at + 7 < mount.length; at += 16) {
    if (bytes[at] !== 0x78 || (0x7800 + bytes[at + 1]) % 31) continue;
    if (data.getBigUint64(at - 16) || data.getBigUint64(at - 8)) continue;
    const page = mount.subarray(at, at + pageLimit);
    if (!startsWithZeros(page)) continue;
    const metadata = readCarvedZlib(page, pageLimit);
    if (!metadata) continue;
    const name = text.decode(metadata.bytes).match(decoderName)?.[0];
    if (!name) continue;
    // A resource's geometry ends where the next resource begins.
    if (open) open.end = at;
    open = undefined;
    if (!include(name)) continue;
    const area = resourceArea(metadata.bytes);
    if (!area) continue;
    open = {
      metadata: metadata.bytes,
      graphics: nextPage(at, metadata.stored),
      end: mount.length,
      ...area,
    };
    found.push(open);
  }

  // Each layer of a tile is its own resource. Report a tile once all are unpacked,
  // or its water would show before the land beneath it.
  const tiles = found.map(({ x, y }) => `${Math.round(x)},${Math.round(y)}`);
  const unpacking = new Map<string, { layers: number; parts: NativePart[] }>();
  for (const key of tiles) {
    const tile = unpacking.get(key);
    if (tile) tile.layers++;
    else unpacking.set(key, { layers: 1, parts: [] });
  }
  const jobs = found
    .map((resource, index) => ({ ...resource, index }))
    .sort((a, b) => Number(a.ocean) - Number(b.ocean) || a.y - b.y || a.x - b.x)
    .map(({ index, metadata, graphics, end }) => ({
      index,
      metadata: metadata.slice(),
      graphics: mount.slice(graphics, Math.min(end, graphics + 8 * pageLimit)),
    }));
  // The returned parts keep their order in the file.
  const groups: NativePart[][] = [];
  let done = 0;
  await decode(jobs, (index, parts) => {
    groups[index] = parts;
    const tile = unpacking.get(tiles[index])!;
    tile.parts.push(...parts);
    if (!--tile.layers) read?.(tile.parts);
    if (++done % 32 === 0) progress(done, found.length);
  });
  progress(done, done);
  return groups.flat();
}

// Resource metadata starts with eight zero bytes. Geometry pages do not, so a
// short sample rules them out without unpacking them.
function startsWithZeros(page: Uint8Array) {
  let start: Uint8Array | undefined;
  try {
    new Inflate((chunk) => (start ??= chunk.slice(0, 8))).push(page.subarray(2, 258), false);
  } catch {
    return false;
  }
  return !start || start.every((byte) => !byte);
}

// One tile without finer culling: it is only drawn until the full scene arrives.
export function previewScene(parts: NativePart[]): NativeScene {
  let vertexCount = 0,
    indexCount = 0;
  for (const part of parts) {
    vertexCount += part.vertices.length / 4;
    indexCount += part.indices.length;
  }
  const vertices = new Float32Array(vertexCount * 4),
    indices = new Uint32Array(indexCount),
    bounds = emptyBounds();
  let vertex = 0,
    index = 0;
  for (const part of parts) {
    vertices.set(part.vertices, vertex * 4);
    for (const i of part.indices) indices[index++] = i + vertex;
    extendBounds(bounds, part.bounds);
    vertex += part.vertices.length / 4;
  }
  const tile = { first: 0, count: indexCount, bounds };
  return {
    vertices: vertices.buffer,
    indices,
    tiles: [{ ...tile, chunks: [tile] }],
    parts: parts.length,
  };
}

export async function loadNativeMap(
  archive: Archive,
  progress: (done: number, total: number) => void,
  buildingPart?: (part: NativePart, firstVertex: number) => void,
  preview?: (scene: NativeScene) => void,
  decode?: PauseMapDecoder,
): Promise<NativeScene> {
  let waiting: NativePart[] = [],
    sent = 0;
  const flush = () => {
    if (waiting.length) preview!(previewScene(waiting));
    waiting = [];
    sent = performance.now();
  };
  const parts = await loadPauseMapParts(
    archive,
    progress,
    () => true,
    preview &&
      ((read) => {
        // Helipads move onto their roofs after everything has been read. Open ocean
        // is already the background.
        waiting.push(
          ...read.filter((part) => part.name !== "helipads_std" && part.name !== "water_std"),
        );
        if (performance.now() - sent >= pauseMapLoading.partIntervalMs) flush();
      }),
    decode,
  );
  if (preview) flush();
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

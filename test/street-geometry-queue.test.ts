import { expect, test } from "bun:test";
import { Archive } from "../src/archives/archive.disk";
import {
  loadStreetRegion,
  type StreetAsset,
  type StreetChunk,
} from "../src/explore/assets/street-mesh";
import type { StreetAssetCache } from "../src/explore/assets/street-asset-cache.idb";
import { streetGeometryStreaming } from "../src/explore/streaming/street-streaming-constants";
import { flightTerrainRadius, streetTerrainTileSize } from "../src/explore/world/street-grid";
import {
  planReadyGeometry,
  type GeometryLookahead,
} from "../src/explore/streaming/street-geometry-queue";

const candidates: GeometryLookahead<string>[] = [
  { job: "archive pending", input: "archive", sameTier: true, independent: true },
  { job: "another tier", input: "ready", sameTier: false, independent: true },
  { job: "protected placement", input: "ready", sameTier: true, independent: false },
  { job: "independent", input: "ready", sameTier: true, independent: true },
  { job: "later independent", input: "ready", sameTier: true, independent: true },
];

test("a blocked head can be bypassed by the first independent ready job within its tier", () => {
  expect(planReadyGeometry("archive", candidates, 2)).toEqual({
    ready: 4,
    eligible: 2,
    next: "independent",
  });
});

test("a ready head or exhausted bypass budget preserves queue order", () => {
  for (const [head, limit] of [
    ["ready", 2],
    ["cache", 0],
    ["unrequested", 2],
  ] as const)
    expect(planReadyGeometry(head, candidates, limit).next).toBeUndefined();
});

test("a flight keeps visible resident terrain when nearer tiles fill its read budget", async () => {
  const size = streetTerrainTileSize;
  const reach = Math.ceil(flightTerrainRadius / size);
  const known: string[] = [];
  for (let x = -reach; x <= reach; x++)
    for (let y = -reach; y <= reach; y++) known.push(`${x},${y}`);
  const view = {
    eye: [0, 0, 100] as const,
    yaw: 0,
    pitch: -0.1,
    aspect: 2,
    fov: 90,
    flightTerrain: true,
  };
  const visible: string[] = [];
  const result = await loadStreetRegion(
    new Archive("levels.rpf", new Blob()),
    [0, 0],
    known,
    false,
    undefined,
    () => true,
    undefined,
    false,
    undefined,
    () => view,
    undefined,
    undefined,
    undefined,
    undefined,
    async (_, __, ___, cells) =>
      (cells ?? []).map(([x, y], i): StreetAsset => {
        visible.push(`${x},${y}`);
        return {
          name: `n1_e1_${i}_lod`,
          center: [x * size, y * size],
          instance: [i],
          streams: [],
          system: 0,
          at: 0,
          hash: i,
          kind: "terrain",
          placement: { position: [x * size, y * size, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
        };
      }),
  );
  expect(visible.length).toBeGreaterThan(streetGeometryStreaming.flightTerrainCells);
  expect(visible.filter((id) => !result.wanted.includes(id))).toEqual([]);
  expect(result.wanted).not.toContain(`-${reach},0`);
  expect(result.meshes).toHaveLength(0);
});

test("ordinary geometry publishes a ready same-tier mesh before a blocked cache head", async () => {
  const assets: StreetAsset[] = Array.from({ length: 7 }, (_, index) => {
    const id = `reorder-structure-${index}`;
    return {
      id,
      name: id,
      center: [index + 10, 0],
      instance: [index],
      streams: [[index, 1]],
      system: 1,
      at: 0,
      hash: index,
      indexed: true,
      localBounds: [0, 0, 0, 1, 1, 1],
      placement: { position: [index + 10, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    };
  });
  const chunks = assets.map(({ id }, index): StreetChunk => ({
    id: id!,
    kind: "structure",
    origin: [0, 0, 0],
    bounds: [index + 10, 0, 0, index + 11, 1, 1],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
  }));
  const blocked = Promise.withResolvers<StreetChunk>();
  const published = Promise.withResolvers<void>();
  const delivered: string[] = [];
  const cache = {
    async get(_kind: string, key: string) {
      const index = assets.findIndex(({ id }) => key.includes(`:${id}:`));
      return index === 5 ? blocked.promise : chunks[index];
    },
  } as Pick<StreetAssetCache, "get"> as StreetAssetCache;
  const loading = loadStreetRegion(
    new Archive("levels.rpf", new Blob()),
    [0, 0],
    [],
    false,
    (batch) => {
      delivered.push(...batch.map(({ id }) => id));
      if (delivered.includes(chunks[6].id)) published.resolve();
    },
    () => true,
    async () => assets,
    false,
    undefined,
    undefined,
    undefined,
    cache,
    undefined,
    undefined,
    async () => [],
    undefined,
    undefined,
    undefined,
    undefined,
    true,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      published.promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Ready mesh was blocked behind the head")), 1000);
      }),
    ]);
    expect(delivered).toEqual([...chunks.slice(0, 5).map(({ id }) => id), chunks[6].id]);
  } finally {
    clearTimeout(timer);
    blocked.resolve(chunks[5]);
    await loading;
  }
  const result = await loading;
  expect([...delivered, ...result.meshes.map(({ id }) => id)].sort()).toEqual(
    chunks.map(({ id }) => id).sort(),
  );
});

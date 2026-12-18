import type { Archive } from "../../archives/archive.disk";
import { findTextureDescriptor } from "../../map/layers";
import { readCarvedZlib } from "../index/street-index-scan";
import { linearBc16 } from "../../textures/texture";
import type { StreetWaterOptics } from "./street-water-optics";
import { waterTileGraphicsBytes } from "./street-water-resource";
import {
  streetWaterOpticsRegion,
  streetWaterSampleTimeoutMilliseconds,
  waterFingerprintChannels,
} from "./street-water-constants";
import {
  type WaterTileSource,
  type Resource,
  type WaterFingerprintInput,
  mapBytes,
  tileSide,
  type StreetWaterTileIndex,
  placeTile,
  fingerprints,
  type Match,
  channelsDistance,
  inferWaterTileOrder,
} from "./street-water-tiles";

export async function readStreetWaterTileMembers(list: WaterTileSource, current: () => boolean) {
  const tiles: Resource[] = [];
  const valid = (value: ReturnType<typeof findTextureDescriptor>) =>
    value.elements * 16 === mapBytes &&
    value.width === tileSide &&
    value.height === tileSide &&
    value.depth === 1 &&
    value.dimension === 1 &&
    value.format === 95 &&
    value.layout === 5;
  for await (const { metadata, offset, graphicsOffset } of list(current)) {
    try {
      const extinction = findTextureDescriptor(metadata, "waterfog2");
      const scattering = findTextureDescriptor(metadata, "waterfog");
      if (
        valid(extinction) &&
        valid(scattering) &&
        extinction.start + scattering.start === mapBytes &&
        (extinction.start === 0 || extinction.start === mapBytes)
      )
        tiles.push({
          metadata: offset,
          offset: graphicsOffset * (extinction.start === 0 ? 1 : -1),
        });
    } catch {
      // A dictionary matching the page dimensions may bind different textures.
    }
  }
  return tiles;
}

async function readTile(archive: Archive, signedOffset: number) {
  const offset = Math.abs(signedOffset);
  const bytes = await archive.read(offset, Math.min(48 * 1024, archive.file.size - offset));
  const page = readCarvedZlib(bytes, waterTileGraphicsBytes);
  if (!page || page.bytes.length !== waterTileGraphicsBytes) return;
  const first = linearBc16(page.bytes.subarray(0, mapBytes), tileSide, tileSide);
  const second = linearBc16(page.bytes.subarray(mapBytes), tileSide, tileSide);
  return signedOffset > 0
    ? { extinction: first, scattering: second }
    : { extinction: second, scattering: first };
}

// Keep the archive worker's copies for the existing fallback. Only a port
// crosses the UI thread. The compressed maps go directly to the renderer.
export function requestWaterFingerprints(
  inputs: WaterFingerprintInput[],
  dispatch: (port: MessagePort) => void,
) {
  return new Promise<Float32Array[] | undefined>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (data?: Float32Array[]) => {
      clearTimeout(timer);
      port1.close();
      resolve(data);
    };
    const timer = setTimeout(finish, streetWaterSampleTimeoutMilliseconds);
    port1.onmessage = ({ data }: MessageEvent<Float32Array[] | undefined>) => finish(data);
    port1.onmessageerror = () => finish();
    try {
      dispatch(port2);
      port1.postMessage(inputs);
    } catch {
      port2.close();
      finish();
    }
  });
}

export async function buildStreetWaterTileIndex(
  archive: Archive,
  optics: StreetWaterOptics,
  current: () => boolean,
  list: WaterTileSource,
  sample?: (port: MessagePort) => void,
): Promise<StreetWaterTileIndex | undefined> {
  const { bounds, tileSize } = optics;
  if (!tileSize || typeof OffscreenCanvas === "undefined") return;
  const columns = bounds[2] / tileSize,
    rows = bounds[3] / tileSize,
    cells = columns * rows;
  if (!Number.isInteger(columns) || !Number.isInteger(rows) || cells < 1 || cells > 8192) return;
  const resources = await readStreetWaterTileMembers(list, current);
  if (!current() || resources.length < 48 || resources.length > cells) return;
  const groups = 48,
    probeColumns = 8,
    probeRows = Math.ceil(groups / probeColumns);
  const picks: number[] = [];
  const width = probeColumns * tileSide,
    height = probeRows * tileSide;
  const probeExtinction = new Uint8Array(width * height),
    probeScattering = new Uint8Array(width * height);
  for (let group = 0; group < groups && current(); group++) {
    const from = Math.floor((group * resources.length) / groups),
      to = Math.floor(((group + 1) * resources.length) / groups);
    let selected = from,
      size = 0;
    for (let i = from; i < to; i++) {
      const span =
        (resources[i + 1]?.metadata ?? resources[i].metadata + 4096) - resources[i].metadata;
      if (span > size) {
        size = span;
        selected = i;
      }
    }
    const tile = await readTile(archive, resources[selected].offset);
    if (!tile) continue;
    const col = picks.length % probeColumns,
      row = Math.floor(picks.length / probeColumns);
    picks.push(selected);
    placeTile(tile.extinction, probeExtinction, probeColumns, col, row);
    placeTile(tile.scattering, probeScattering, probeColumns, col, row);
  }
  if (!current() || picks.length < 6) return;
  const inputs = [
    { source: optics.extinction, columns, rows },
    { source: optics.scattering, columns, rows },
    { source: { width, height, bytes: probeExtinction }, columns: probeColumns, rows: probeRows },
    { source: { width, height, bytes: probeScattering }, columns: probeColumns, rows: probeRows },
  ];
  const sampled = sample && (await requestWaterFingerprints(inputs, sample));
  if (!current()) return;
  const measured = sampled ?? fingerprints(inputs);
  if (!measured) return;
  const [extinction, scattering, probeExt, probeScatter] = measured;
  const matches: Match[] = [];
  for (const [i, ordinal] of picks.entries()) {
    const probe = i * waterFingerprintChannels;
    let best = Infinity,
      second = Infinity,
      cell = 0;
    for (let candidate = 0; candidate < cells; candidate++) {
      const distance = channelsDistance(
        probeExt,
        probe,
        extinction,
        candidate * waterFingerprintChannels,
      );
      if (distance < best) {
        second = best;
        best = distance;
        cell = candidate;
      } else if (distance < second) second = distance;
    }
    if (
      best < 0.16 &&
      second > best * 2.4 &&
      channelsDistance(probeScatter, probe, scattering, cell * waterFingerprintChannels) < 0.16
    )
      matches.push({ ordinal, cell });
  }
  const offsets = inferWaterTileOrder(resources, cells, matches);
  if (offsets) return { bounds, tileSize, offsets };
}

const regionSide = streetWaterOpticsRegion.radiusTiles * 2 + 1;
const retainedTiles = streetWaterOpticsRegion.retainedRegions * regionSide ** 2;
const nearby = new WeakMap<Archive, Map<number, ReturnType<typeof readTile>>>();

// Adjacent regions share most tiles. The output atlas owns its bytes,
// so it can transfer to the renderer without detaching the decoded tiles.
function regionTile(archive: Archive, offset: number) {
  let entries = nearby.get(archive);
  if (!entries) nearby.set(archive, (entries = new Map()));
  let tile = entries.get(offset);
  if (tile) entries.delete(offset);
  else {
    tile = readTile(archive, offset);
    const retry = () => {
      if (entries.get(offset) === tile) entries.delete(offset);
    };
    void tile.then((result) => {
      if (!result) retry();
    }, retry);
  }
  entries.set(offset, tile);
  if (entries.size > retainedTiles) entries.delete(entries.keys().next().value!);
  return tile;
}

export async function loadStreetWaterTileRegion(
  archive: Archive,
  index: StreetWaterTileIndex,
  [centerX, centerY]: readonly [number, number],
  active: () => boolean,
): Promise<StreetWaterOptics | undefined> {
  const { bounds, tileSize, offsets } = index,
    columns = bounds[2] / tileSize,
    rows = bounds[3] / tileSize;
  const radius = streetWaterOpticsRegion.radiusTiles,
    side = regionSide;
  const width = side * tileSide,
    height = width;
  const scatter = new Uint8Array(width * height),
    extinct = new Uint8Array(width * height);
  const left = centerX - radius,
    top = centerY - radius;
  let count = 0;
  for (let row = 0; row < side && active(); row++)
    for (let col = 0; col < side && active(); col++) {
      const x = left + col,
        y = top + row;
      const offset = x >= 0 && y >= 0 && x < columns && y < rows ? offsets[y * columns + x] : 0;
      if (!offset) continue;
      const tile = await regionTile(archive, offset);
      if (!tile) continue;
      placeTile(tile.extinction, extinct, side, col, row);
      placeTile(tile.scattering, scatter, side, col, row);
      count++;
    }
  if (!active() || !count) return;
  return {
    bounds: [
      bounds[0] + left * tileSize,
      bounds[1] - top * tileSize,
      side * tileSize,
      side * tileSize,
    ],
    tileSize,
    scattering: { width, height, bytes: scatter },
    extinction: { width, height, bytes: extinct },
  };
}

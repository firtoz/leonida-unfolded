import type { Archive } from "../../archives/archive.disk";
import { readRpf9PackedMember } from "../../archives/rpf9-boot";
import type { PreparedRpf9Directory } from "../../archives/rpf9-directory";
import { readRpf9LevelMounts } from "../../archives/rpf9-level-manifest";
import type { openRpf9Preparer } from "../../archives/rpf9-prepare";
import { decodeR16Surface, textureSurface } from "../../map/layers";
import { drawableNameKey } from "../assets/street-drawable-identity";
import { readCarvedZlib } from "../index/street-index-scan";

const nameKey = (name: string) => BigInt("0x" + drawableNameKey(name));
const waterHeightGridKey = nameKey("data/levels/americas/water/watersystemheightmap.meta");
const waterHeightMount = "platform:/levels/americas/watersystemheightmap/watersystemheightmap.rpf";
const looseMemberType = 0xff;
const textureDictionaryType = 5;
const r16Unorm = 56;
const maxGlobalDimension = 4096;
const localTileMeters = 512;
const localSamplesPerAxis = 512;
const maxGlobalBytes = 16 * 1024 * 1024;
const maxGridXmlBytes = 16 * 1024;

export type StreetWaterHeightAtlas = {
  samples: Uint16Array<ArrayBuffer>;
  width: number;
  height: number;
  west: number;
  north: number;
  stepX: number;
  stepY: number;
};

export type StreetWaterHeightTile = StreetWaterHeightAtlas & { column: number; row: number };
export type StreetWaterHeightBounds = readonly [
  west: number,
  south: number,
  east: number,
  north: number,
];

type PrepareDirectory = Awaited<ReturnType<typeof openRpf9Preparer>>;
type NamedMember = NonNullable<ReturnType<typeof uniqueMember>>;
export type StreetWaterHeightReader = NonNullable<
  Awaited<ReturnType<typeof buildWaterHeightReader>>
>;
const readers = new WeakMap<
  Archive,
  WeakMap<Archive, Promise<StreetWaterHeightReader | undefined>>
>();

function uniqueMember(directory: PreparedRpf9Directory, name: bigint, type: number) {
  let result: { entry: NonNullable<ReturnType<typeof directory.member>>; slot: number } | undefined;
  for (let slot = 0; slot < directory.layout.entryCount; slot++) {
    const entry = directory.member(slot);
    if (entry?.type !== type || entry.nameKey !== name || entry.alternateBacking) continue;
    if (result) return;
    result = { entry, slot };
  }
  return result;
}

function readGrid(xml: string) {
  if (
    !xml.includes("<GridAtlasInfo>") ||
    !/<clientSystemName>\s*WaterSystemHeightMap\s*<\/clientSystemName>/.test(xml) ||
    !/<useGlobalFallback\s+value="true"\s*\/?\s*>/.test(xml)
  )
    return;
  const origin = /<origin\s+x="([^"]+)"\s+y="([^"]+)"/.exec(xml);
  const fallback =
    /<globalFallbackTextureName>\s*([a-z0-9_]+)\s*<\/globalFallbackTextureName>/.exec(xml)?.[1];
  const prefix = /<tileTextureNamePrefix>\s*([a-z0-9_-]+)\s*<\/tileTextureNamePrefix>/.exec(
    xml,
  )?.[1];
  const tileTextureName = /<tileTextureNameSuffix>\s*([a-z0-9_]+)\s*<\/tileTextureNameSuffix>/.exec(
    xml,
  )?.[1];
  if (!origin || !fallback) return;
  const centerX = Number(origin[1]);
  const centerY = Number(origin[2]);
  const width = Number(/<width\s+value="([^"]+)"/.exec(xml)?.[1]);
  const height = Number(/<height\s+value="([^"]+)"/.exec(xml)?.[1]);
  if (![centerX, centerY, width, height].every(Number.isFinite) || width <= 0 || height <= 0)
    return;
  const tileSize = Number(/<tileSize\s+value="([^"]+)"/.exec(xml)?.[1]);
  const columns = width / tileSize;
  const rows = height / tileSize;

  return {
    fallback,
    width,
    height,
    west: centerX - width / 2,
    north: centerY + height / 2,
    local:
      prefix &&
      tileTextureName &&
      tileSize === localTileMeters &&
      Number.isInteger(columns) &&
      Number.isInteger(rows) &&
      columns > 0 &&
      rows > 0
        ? { tileSize, columns, rows, prefix, tileTextureName }
        : undefined,
  };
}

async function readHeightImage(
  levels: Archive,
  mount: { base: number; end: number },
  directory: PreparedRpf9Directory,
  named: NamedMember,
  name: string,
  maxDimension: number,
) {
  const { entry, slot } = named;
  if (
    !entry.systemBytes ||
    entry.systemBytes > maxGridXmlBytes ||
    entry.offset < directory.layout.wideEnd ||
    mount.base + entry.offset + entry.storedBytes > mount.end ||
    entry.logicalBytes > maxGlobalBytes ||
    entry.storedBytes > maxGlobalBytes
  )
    return;
  const chunks = directory.decodedChunks(slot, entry.storedBytes, entry.logicalBytes);
  if (chunks?.length !== 2 || chunks[0].decoded !== entry.systemBytes) return;
  const offset = mount.base + entry.offset + 16;
  const bytes = await levels.read(offset, chunks[0].stored + chunks[1].stored);
  const pages = chunks.map(({ stored, decoded, raw }, index) => {
    const start = index === 0 ? 0 : chunks[0].stored;
    const input = bytes.subarray(start, start + stored);
    if (raw) return input.byteLength === decoded ? input : undefined;
    const result = readCarvedZlib(input, decoded);
    if (result?.bytes.length === decoded && Math.ceil(result.stored / 16) * 16 === stored)
      return result.bytes;
  });
  const [metadata, graphics] = pages;
  if (!metadata || !graphics) return;
  const surface = textureSurface(metadata, graphics, name, r16Unorm, maxDimension);
  return { samples: decodeR16Surface(surface), width: surface.width, height: surface.height };
}

async function buildWaterHeightReader(common: Archive, levels: Archive, prepare: PrepareDirectory) {
  const commonRoot = await prepare(common, 0, common.file.size);
  const config = uniqueMember(commonRoot, waterHeightGridKey, looseMemberType);
  if (!config || config.entry.logicalBytes > maxGridXmlBytes) return;
  const xml = await readRpf9PackedMember(common, commonRoot, config.slot, prepare.processMember);
  const parsedGrid = readGrid(new TextDecoder().decode(xml));
  if (!parsedGrid) return;
  const grid = parsedGrid;
  const levelsRoot = await prepare(levels, 0, levels.file.size);
  const { mounts } = await readRpf9LevelMounts(common, commonRoot, levelsRoot);
  const heightMount = [...mounts.values()].find(({ path }) => path === waterHeightMount);
  if (!heightMount) return;
  const mount = heightMount;
  const directory = await prepare(levels, mount.base, mount.end - mount.base);
  const entries = new Map<bigint, NamedMember>();
  const ambiguous = new Set<bigint>();
  for (let slot = 0; slot < directory.layout.entryCount; slot++) {
    const entry = directory.member(slot);
    if (
      entry?.type !== textureDictionaryType ||
      !entry.nameKey ||
      entry.alternateBacking ||
      ambiguous.has(entry.nameKey)
    )
      continue;
    if (entries.has(entry.nameKey)) {
      entries.delete(entry.nameKey);
      ambiguous.add(entry.nameKey);
    } else entries.set(entry.nameKey, { entry, slot });
  }
  const tiles = new Map<number, WeakRef<StreetWaterHeightTile>>();
  const reads = new Map<number, Promise<StreetWaterHeightTile | undefined>>();
  let global: Promise<StreetWaterHeightAtlas | undefined> | undefined;
  function readGlobal() {
    return (global ??= (async () => {
      const entry = entries.get(nameKey(grid.fallback));
      if (!entry) return;
      const data = await readHeightImage(
        levels,
        mount,
        directory,
        entry,
        grid.fallback,
        maxGlobalDimension,
      );
      if (!data) return;
      const stepX = grid.width / data.width;
      const stepY = grid.height / data.height;
      if (stepX !== stepY) return;
      return { ...data, west: grid.west, north: grid.north, stepX, stepY };
    })().catch((error) => {
      global = undefined;
      throw error;
    }));
  }
  function readTile(
    column: number,
    row: number,
  ): Promise<StreetWaterHeightTile | null | undefined> {
    const local = grid.local;
    if (!local || column < 0 || column >= local.columns || row < 0 || row >= local.rows)
      return Promise.resolve(undefined);
    const id = row * local.columns + column;
    const cached = tiles.get(id)?.deref();
    if (cached) return Promise.resolve(cached);
    const ongoing = reads.get(id);
    if (ongoing) return ongoing;
    const name = local.prefix + id;
    const entry = entries.get(nameKey(name));
    // Sparse cells are absent for the life of this archive. Distinguish
    // them from failed reads that should prevent topology reuse.
    if (!entry) return Promise.resolve(null);
    const pending = readHeightImage(
      levels,
      mount,
      directory,
      entry,
      local.tileTextureName,
      localSamplesPerAxis,
    )
      .then((data) => {
        if (!data || data.width !== localSamplesPerAxis || data.height !== localSamplesPerAxis)
          return;
        const stepX = local.tileSize / data.width;
        const stepY = local.tileSize / data.height;
        if (stepX !== stepY) return;
        const tile = {
          ...data,
          column,
          row,
          stepX,
          stepY,
          west: grid.west + column * local.tileSize,
          north: grid.north - row * local.tileSize,
        };
        tiles.set(id, new WeakRef(tile));
        return tile;
      })
      .catch(() => undefined)
      .finally(() => reads.delete(id));
    reads.set(id, pending);
    return pending;
  }
  async function readRegion(
    [west, south, east, north]: StreetWaterHeightBounds,
    active = () => true,
    incomplete?: () => void,
  ) {
    const local = grid.local;
    if (
      !local ||
      ![west, south, east, north].every(Number.isFinite) ||
      west >= east ||
      south >= north
    )
      return [];
    const fromX = Math.max(0, Math.floor((west - grid.west) / local.tileSize));
    const toX = Math.min(local.columns, Math.ceil((east - grid.west) / local.tileSize));
    const fromY = Math.max(0, Math.floor((grid.north - north) / local.tileSize));
    const toY = Math.min(local.rows, Math.ceil((grid.north - south) / local.tileSize));
    const decoded: StreetWaterHeightTile[] = [];
    for (let row = fromY; row < toY && active(); row++)
      for (let column = fromX; column < toX && active(); column++) {
        const tile = await readTile(column, row);
        if (tile) decoded.push(tile);
        else if (tile === undefined) incomplete?.();
      }
    return decoded;
  }
  return { readGlobal, readRegion };
}

export function openStreetWaterHeightAtlas(
  common: Archive,
  levels: Archive,
  prepare: PrepareDirectory,
) {
  let archives = readers.get(levels);
  if (!archives) readers.set(levels, (archives = new WeakMap()));
  const cached = archives.get(common);
  if (cached) return cached;
  const pending = buildWaterHeightReader(common, levels, prepare).catch((error) => {
    archives.delete(common);
    throw error;
  });
  archives.set(common, pending);
  return pending;
}

export async function loadStreetWaterHeightAtlas(
  common: Archive,
  levels: Archive,
  prepare: PrepareDirectory,
): Promise<StreetWaterHeightAtlas | undefined> {
  return (await openStreetWaterHeightAtlas(common, levels, prepare))?.readGlobal();
}

import { type Archive } from "../../archives/archive.disk";
import { view } from "../../archives/archive";
import { readRpf9PackedMember } from "../../archives/rpf9-boot";
import type { openRpf9Preparer } from "../../archives/rpf9-prepare";
import { findTextureDescriptor } from "../../map/layers";
import { linearBc16 } from "../../textures/texture";
import { drawableNameKey } from "../assets/street-drawable-identity";
import { getColorDecoder } from "../materials/street-color-decoder.disk";
import { openStreetSystemTextures } from "../materials/street-system-textures.disk";

type Prepare = Awaited<ReturnType<typeof openRpf9Preparer>>;
const worldLevels = {
  key: BigInt("0x" + drawableNameKey("data/levels")),
  metadataType: 0x0b,
  signature: 0x4e495350,
  schema: 0xfd33a573,
  schemaOffsetBytes: 0x08,
  rowSizeOffsetBytes: 0x0c,
  firstRowOffsetBytes: 0x40,
  rowBytes: 0xc0,
  nameOffsetBytes: 0x40,
  minOffsetBytes: 0x74,
  maxOffsetBytes: 0x80,
  maxMetadataBytes: 16 * 1024,
} as const;
const terrainAlbedo = {
  name: "terrain_albedo",
  bc7Unorm: 98,
  twoDimensional: 1,
  tiledLayout: 5,
  side: 128,
  mipZeroOffsetBytes: 0x2000,
  blockBytes: 16,
} as const;

export type StreetOverviewAlbedo = {
  rgba: Uint8Array;
  width: number;
  height: number;
  bounds: readonly [west: number, south: number, east: number, north: number];
};

async function readWorldBounds(data: Archive, prepare: Prepare) {
  const directory = await prepare(data, 0, data.file.size);
  let slot: number | undefined;
  for (let i = 0; i < directory.layout.entryCount; i++) {
    const member = directory.member(i);
    if (
      member?.nameKey !== worldLevels.key ||
      member.type !== worldLevels.metadataType ||
      member.alternateBacking
    )
      continue;
    if (slot !== undefined || member.logicalBytes > worldLevels.maxMetadataBytes) return;
    slot = i;
  }
  if (slot === undefined) return;
  const bytes = await readRpf9PackedMember(data, directory, slot, prepare.processMember);
  const layout = worldLevels;
  if (bytes.length < layout.firstRowOffsetBytes + layout.rowBytes) return;
  const metadata = view(bytes);
  if (
    metadata.getUint32(0, true) !== layout.signature ||
    metadata.getUint32(layout.schemaOffsetBytes, true) !== layout.schema ||
    metadata.getUint32(layout.rowSizeOffsetBytes, true) !== layout.rowBytes
  )
    return;
  const row = layout.firstRowOffsetBytes;
  const nameAt = row + layout.nameOffsetBytes;
  const name = "Americas World";
  if (
    new TextDecoder().decode(bytes.subarray(nameAt, nameAt + name.length)) !== name ||
    bytes[nameAt + name.length] !== 0
  )
    return;
  const west = metadata.getInt32(row + layout.minOffsetBytes, true);
  const south = metadata.getInt32(row + layout.minOffsetBytes + 4, true);
  const east = metadata.getInt32(row + layout.maxOffsetBytes, true);
  const north = metadata.getInt32(row + layout.maxOffsetBytes + 4, true);
  if (west >= east || south >= north) return;
  return [west, south, east, north] as const;
}

export async function readStreetOverviewAlbedo(
  data: Archive,
  textures: Archive,
  prepare: Prepare,
): Promise<StreetOverviewAlbedo | undefined> {
  const [bounds, { metadata, readSlice }] = await Promise.all([
    readWorldBounds(data, prepare),
    openStreetSystemTextures(textures, prepare),
  ]);
  if (!bounds) return;
  const layout = terrainAlbedo;
  const {
    width,
    height,
    depth,
    dimension,
    format,
    layout: swizzle,
    elements,
    start,
  } = findTextureDescriptor(metadata, layout.name);
  const mipBytes = width * height;
  const mipEnd = layout.mipZeroOffsetBytes + mipBytes;
  if (
    width !== layout.side ||
    height !== layout.side ||
    depth !== 1 ||
    dimension !== layout.twoDimensional ||
    format !== layout.bc7Unorm ||
    swizzle !== layout.tiledLayout ||
    elements * layout.blockBytes < mipEnd
  )
    return;
  const [compressed, decoder] = await Promise.all([
    readSlice(start + layout.mipZeroOffsetBytes, start + mipEnd),
    getColorDecoder(),
  ]);
  const blocks = linearBc16(compressed, width, height);
  const memory = new Uint8Array(decoder.memory.buffer);
  memory.set(blocks, decoder.input());
  decoder.decode_bc7(width, height);
  const output = decoder.output();
  return { rgba: memory.slice(output, output + mipBytes * 4), width, height, bounds };
}

import type { StreetChunk } from "../assets/street-mesh";
import { terrainIndexExtent } from "../terrain/street-terrain-index-bounds";
import {
  streetWebgpuAtlasOriginFloats,
  streetWebgpuRoadVertexLayout,
  streetWebgpuTerrainTable as layout,
  streetWebgpuVertexLayout,
} from "./street-webgpu-constants";

export type TerrainTableTexture = { texture: GPUTexture; mip: number; layer?: number };
export type TerrainTableMaterial = {
  words: Uint32Array;
  mode?: typeof layout.ordinaryMode | typeof layout.roadMode;
  samplerFlags?: number;
  textures: readonly TerrainTableTexture[];
  details?: readonly TerrainTableTexture[];
};
export type TerrainTableInput = {
  mesh: StreetChunk;
  first: number;
  count: number;
  vertices: GPUBuffer;
  road?: GPUBuffer;
  material: TerrainTableMaterial;
  projected: boolean;
  singleSided?: boolean;
};

export type TerrainTableBlock = {
  input: TerrainTableInput;
  row: number;
  atlas: number;
  low: number;
  high: number;
  offset: number;
};
type Bank = {
  width: number;
  height: number;
  mips: number;
  format: GPUTextureFormat;
  textures: TerrainTableTexture[];
  bytes: number;
  resident?: GPUTexture;
};

const wordBytes = Uint32Array.BYTES_PER_ELEMENT;
const compressedBlock = 4;
function blockBytes(format: GPUTextureFormat) {
  if (format.startsWith("bc1") || format.startsWith("bc4")) return 8;
  if (format.startsWith("bc")) return 16;
  return 0;
}

function textureExtent(bank: Bank, mip: number) {
  const block = blockBytes(bank.format) ? compressedBlock : 1;
  return [bank.width, bank.height].map(
    (size) => Math.ceil(Math.max(1, size >> mip) / block) * block,
  );
}

const rangeExtents = new WeakMap<
  StreetChunk,
  Map<number, { count: number; low: number; high: number }>
>();

function terrainRangeExtent({ mesh, first, count }: TerrainTableInput) {
  let extents = rangeExtents.get(mesh);
  if (!extents) rangeExtents.set(mesh, (extents = new Map()));
  const cached = extents.get(first);
  if (cached?.count === count) return cached;
  const extent = {
    count,
    ...terrainIndexExtent(mesh.indices, first, count, mesh.terrainIndexBounds),
  };
  extents.set(first, extent);
  return extent;
}

export function terrainTableMatches(
  previous: readonly TerrainTableInput[],
  next: readonly TerrainTableInput[],
) {
  return (
    previous.length === next.length &&
    previous.every((a, i) => {
      const b = next[i];
      return (
        a.mesh === b.mesh &&
        a.first === b.first &&
        a.count === b.count &&
        a.vertices === b.vertices &&
        a.road === b.road &&
        a.material === b.material &&
        a.projected === b.projected &&
        Boolean(a.singleSided) === Boolean(b.singleSided)
      );
    })
  );
}

function materialTextureAt(material: TerrainTableMaterial, slot: number) {
  return slot < layout.detailTextureStart
    ? material.textures[slot]
    : material.details?.[slot - layout.detailTextureStart];
}

function sameTerrainTableTexture(a: TerrainTableTexture, b: TerrainTableTexture) {
  return a.texture === b.texture && a.mip === b.mip && (a.layer ?? 0) === (b.layer ?? 0);
}

export function planTerrainTable(
  inputs: readonly TerrainTableInput[],
  { banks: maxBanks, layersPerBank }: { banks: number; layersPerBank: number },
) {
  const banks: Bank[] = [];
  const addresses = new Map<GPUTexture, Map<number, Map<number, number>>>();
  const materials = new Map<TerrainTableMaterial, number>();
  const table: number[] = [];
  const origins = new Map<StreetChunk, number>();
  const blocks: TerrainTableBlock[] = [];
  const byVertices = new Map<GPUBuffer, Map<number, TerrainTableBlock>>();
  const draws: { input: TerrainTableInput; block: TerrainTableBlock }[] = [];
  let indexCount = 0;
  for (const input of inputs) {
    let row = materials.get(input.material);
    if (row === undefined) {
      row = materials.size;
      if (row > layout.layerMask) return;
      materials.set(input.material, row);
      table.push(...input.material.words);
      for (let slot = 0; slot < layout.textureWords; slot++) {
        if (slot === layout.modeWord) {
          table.push((input.material.mode ?? 0) | (input.material.samplerFlags ?? 0));
          continue;
        }
        const source = materialTextureAt(input.material, slot);
        if (!source) {
          table.push(0);
          continue;
        }
        let mips = addresses.get(source.texture);
        if (!mips) addresses.set(source.texture, (mips = new Map()));
        let layers = mips.get(source.mip);
        if (!layers) mips.set(source.mip, (layers = new Map()));
        const layer = source.layer ?? 0;
        let address = layers.get(layer);
        if (address === undefined) {
          const { texture, mip } = source;
          if (
            !(texture.usage & GPUTextureUsage.COPY_SRC) ||
            texture.dimension !== "2d" ||
            (source.layer === undefined && texture.depthOrArrayLayers !== 1) ||
            !Number.isInteger(layer) ||
            layer < 0 ||
            layer >= texture.depthOrArrayLayers ||
            texture.sampleCount !== 1 ||
            !/^(?:rgba8unorm(?:-srgb)?|rg8unorm|r8unorm|bc[1-7]-)/.test(texture.format)
          )
            return;
          const width = Math.max(1, texture.width >> mip);
          const height = Math.max(1, texture.height >> mip);
          const count = texture.mipLevelCount - mip;
          if (blockBytes(texture.format) && (width % compressedBlock || height % compressedBlock))
            return;
          let i = banks.findIndex(
            (bank) =>
              bank.width === width &&
              bank.height === height &&
              bank.mips === count &&
              bank.format === texture.format &&
              bank.textures.length < layersPerBank,
          );
          if (i < 0) {
            if (banks.length === maxBanks) return;
            i = banks.length;
            banks.push({
              width,
              height,
              mips: count,
              format: texture.format,
              textures: [],
              bytes: 0,
            });
          }
          const bank = banks[i];
          address = i * (layout.layerMask + 1) + bank.textures.length;
          bank.textures.push(source);
          layers.set(layer, address);
        }
        table.push(address);
      }
    }
    let atlas = 0;
    if (input.projected) {
      atlas = origins.get(input.mesh) ?? origins.size + 1;
      origins.set(input.mesh, atlas);
    }
    let materialBlocks = byVertices.get(input.vertices);
    if (!materialBlocks) byVertices.set(input.vertices, (materialBlocks = new Map()));
    const key = row * 4 + Number(input.projected) * 2 + Number(Boolean(input.singleSided));
    let block = materialBlocks.get(key);
    if (!block) {
      block = { input, row, atlas, low: Infinity, high: -1, offset: 0 };
      materialBlocks.set(key, block);
      blocks.push(block);
    }
    const extent = terrainRangeExtent(input);
    block.low = Math.min(block.low, extent.low);
    block.high = Math.max(block.high, extent.high);
    draws.push({ input, block });
    indexCount += input.count;
  }
  let vertexCount = 0;
  for (const block of blocks) {
    block.offset = vertexCount;
    vertexCount += block.high - block.low + 1;
  }
  const textureBytes = banks.reduce((total, bank) => {
    let bytes = 0;
    const block = blockBytes(bank.format);
    const pixelBytes = bank.format === "rg8unorm" ? 2 : bank.format === "r8unorm" ? 1 : 4;
    for (let mip = 0; mip < bank.mips; mip++) {
      const [w, h] = textureExtent(bank, mip);
      bytes += block ? (w / compressedBlock) * (h / compressedBlock) * block : w * h * pixelBytes;
    }
    bank.bytes = bytes * bank.textures.length;
    return total + bank.bytes;
  }, 0);
  const sizes = {
    vertices: vertexCount * streetWebgpuVertexLayout.strideBytes,
    road: vertexCount * streetWebgpuRoadVertexLayout.strideBytes,
    metadata: vertexCount * layout.metadataStrideBytes,
    indices: indexCount * wordBytes,
    table: table.length * wordBytes,
    origins: Math.max(1, origins.size) * streetWebgpuAtlasOriginFloats * wordBytes,
  };
  return {
    banks,
    blocks,
    draws,
    origins,
    table,
    sizes,
    indexCount,
    textureBytes,
    geometryBytes: Object.values(sizes).reduce((sum, n) => sum + n, 0),
  };
}

export type TerrainTablePlan = NonNullable<ReturnType<typeof planTerrainTable>>;
export type TerrainTableAllocation = ReturnType<typeof uploadTerrainTable>;
type ResidentTextureBank = { texture: GPUTexture; sources: TerrainTableTexture[]; bytes: number };

export function reuseTerrainTableBanks(
  plan: TerrainTablePlan,
  previous: readonly ResidentTextureBank[],
  maxTextureBytes: number,
) {
  if (!previous.length) return;
  const remaps = plan.banks.map((bank) => {
    const resident = previous.find(({ sources }) =>
      bank.textures.every((source) =>
        sources.some((candidate) => sameTerrainTableTexture(candidate, source)),
      ),
    );
    if (!resident) return;
    if (plan.textureBytes + resident.bytes - bank.bytes > maxTextureBytes) return;
    const layers = bank.textures.map((source) =>
      resident.sources.findIndex((candidate) => sameTerrainTableTexture(candidate, source)),
    );
    plan.textureBytes += resident.bytes - bank.bytes;
    bank.bytes = resident.bytes;
    bank.textures = resident.sources;
    bank.resident = resident.texture;
    return layers;
  });
  const remappedRows = new Set<number>();
  for (const { row, input } of plan.blocks) {
    if (remappedRows.has(row)) continue;
    remappedRows.add(row);
    const start =
      row * (input.material.words.length + layout.textureWords) + input.material.words.length;
    for (let role = 0; role < layout.textureWords; role++) {
      if (role === layout.modeWord || !materialTextureAt(input.material, role)) continue;
      const at = start + role;
      const address = plan.table[at];
      const bank = address >>> layout.materialShift;
      const remap = remaps[bank];
      if (remap)
        plan.table[at] = (bank << layout.materialShift) | remap[address & layout.layerMask];
    }
  }
}

export function uploadTerrainTable(
  device: GPUDevice,
  encoder: GPUCommandEncoder,
  plan: TerrainTablePlan,
  origin: readonly [number, number, number],
) {
  const vertices = device.createBuffer({
    size: plan.sizes.vertices,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  const road = device.createBuffer({
    size: plan.sizes.road,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  const metadata = device.createBuffer({
    size: plan.sizes.metadata,
    usage: GPUBufferUsage.VERTEX,
    mappedAtCreation: true,
  });
  const indices = device.createBuffer({
    size: plan.sizes.indices,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  const table = device.createBuffer({
    size: plan.sizes.table,
    usage: GPUBufferUsage.STORAGE,
    mappedAtCreation: true,
  });
  const origins = device.createBuffer({
    size: plan.sizes.origins,
    usage: GPUBufferUsage.STORAGE,
    mappedAtCreation: true,
  });
  const attribute = new Uint32Array(metadata.getMappedRange());
  for (const { input, offset, low, high, atlas, row } of plan.blocks) {
    const count = high - low + 1;
    const baseStride = streetWebgpuVertexLayout.strideBytes;
    const roadStride = streetWebgpuRoadVertexLayout.strideBytes;
    encoder.copyBufferToBuffer(
      input.vertices,
      low * baseStride,
      vertices,
      offset * baseStride,
      count * baseStride,
    );
    if (input.road)
      encoder.copyBufferToBuffer(
        input.road,
        low * roadStride,
        road,
        offset * roadStride,
        count * roadStride,
      );
    for (let i = offset; i < offset + count; i++) {
      attribute[i * 2] = atlas;
      attribute[i * 2 + 1] = row | (input.singleSided ? layout.metadataCullBackBit : 0);
    }
  }
  const indexed = new Uint32Array(indices.getMappedRange());
  let at = 0;
  for (const { input, block } of plan.draws)
    for (let i = input.first; i < input.first + input.count; i++)
      indexed[at++] = block.offset + input.mesh.indices[i] - block.low;
  new Uint32Array(table.getMappedRange()).set(plan.table);
  const positions = new Float32Array(origins.getMappedRange());
  for (const [mesh, slot] of plan.origins) {
    const start = (slot - 1) * streetWebgpuAtlasOriginFloats;
    positions[start] = mesh.origin[0] - origin[0];
    positions[start + 1] = mesh.origin[1] - origin[1];
  }
  for (const buffer of [metadata, indices, table, origins]) buffer.unmap();
  const banks: ResidentTextureBank[] = plan.banks.map((bank) => {
    if (bank.resident) return { texture: bank.resident, sources: bank.textures, bytes: bank.bytes };
    const texture = device.createTexture({
      size: [bank.width, bank.height, bank.textures.length],
      format: bank.format,
      mipLevelCount: bank.mips,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    for (const [layer, source] of bank.textures.entries())
      for (let mip = 0; mip < bank.mips; mip++) {
        const [w, h] = textureExtent(bank, mip);
        encoder.copyTextureToTexture(
          {
            texture: source.texture,
            mipLevel: source.mip + mip,
            origin: [0, 0, source.layer ?? 0],
          },
          { texture, mipLevel: mip, origin: [0, 0, layer] },
          [w, h, 1],
        );
      }
    return { texture, sources: bank.textures, bytes: bank.bytes };
  });
  const textures = banks.map(({ texture }) => texture);
  return {
    vertices,
    road,
    metadata,
    indices,
    table,
    origins,
    textures,
    banks,
    blocks: plan.blocks,
  };
}

// Repack just the selected indices if their original vertices and material rows
// are already resident. The order of primitives is the order of the current draws.
export function updateTerrainTableIndices(
  output: Uint32Array,
  blocks: readonly TerrainTableBlock[],
  inputs: readonly TerrainTableInput[],
) {
  const selected: TerrainTableBlock[] = [];
  let next = 0;
  for (const input of inputs) {
    if (next + input.count > output.length) return;
    const block = blocks.find(
      ({ input: source }) =>
        source.mesh === input.mesh &&
        source.vertices === input.vertices &&
        source.road === input.road &&
        source.material === input.material &&
        source.projected === input.projected &&
        Boolean(source.singleSided) === Boolean(input.singleSided),
    );
    if (!block) return;
    const { low, high } = terrainRangeExtent(input);
    if (low < block.low || high > block.high) return;
    selected.push(block);
    next += input.count;
  }
  next = 0;
  for (const [at, input] of inputs.entries()) {
    const block = selected[at];
    for (let i = input.first; i < input.first + input.count; i++) {
      const index = input.mesh.indices[i];
      output[next++] = block.offset + index - block.low;
    }
  }
  return next;
}

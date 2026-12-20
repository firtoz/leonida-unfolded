import type { StreetChunk } from "../assets/street-mesh";
import { sameTerrainIndexRange, terrainRangeExtent } from "./street-webgpu-terrain-indices.hot";
import {
  streetWebgpuTerrainCellBatch as layout,
  streetWebgpuOverviewBatch as overviewBatch,
  streetWebgpuUnifiedTerrain as unified,
  streetWebgpuLayeredMaterialFloats,
  streetWebgpuOrderedMeshBatch as orderedMesh,
  streetWebgpuVertexLayout,
} from "./street-webgpu-constants";

export type StreetTerrainIndexRange = { first: number; count: number };
export type StreetTerrainRoadRow = {
  values: Float32Array;
  views: readonly GPUTextureView[];
};
export type StreetTerrainBatchInput = {
  mesh: StreetChunk;
  vertices: GPUBuffer;
  texture: GPUTexture;
  mip: number;
  atlasIndex: number;
  singleSided: boolean;
  ranges: readonly StreetTerrainIndexRange[];
  road?: StreetTerrainRoadRow;
};

type TextureArrayPlan = {
  width: number;
  height: number;
  mips: number;
  format: GPUTextureFormat;
  sources: { texture: GPUTexture; mip: number }[];
};
const compressedTextureBlockTexels = 4;

export function batchTextureFormat(format: GPUTextureFormat, compressed = false) {
  return (
    format === "rgba8unorm" ||
    format === "rgba8unorm-srgb" ||
    (compressed && (format.startsWith("bc1-") || format.startsWith("bc7-")))
  );
}

export function sameTerrainCellInput(
  item: StreetTerrainBatchInput,
  other: StreetTerrainBatchInput,
) {
  return (
    item.mesh === other.mesh &&
    item.vertices === other.vertices &&
    item.texture === other.texture &&
    item.road === other.road &&
    item.mip === other.mip &&
    Boolean(item.atlasIndex) === Boolean(other.atlasIndex) &&
    item.singleSided === other.singleSided &&
    (item.ranges === other.ranges ||
      (item.ranges.length === other.ranges.length &&
        item.ranges.every((range, j) => sameTerrainIndexRange(range, other.ranges[j]))))
  );
}

export function terrainBatchMatches(
  a: readonly StreetTerrainBatchInput[],
  b: readonly StreetTerrainBatchInput[],
) {
  return a.length === b.length && a.every((item, i) => sameTerrainCellInput(item, b[i]));
}

export function terrainCellIndexCount(input: StreetTerrainBatchInput) {
  let count = 0;
  for (const range of input.ranges) count += range.count;
  return count;
}

// Each material needs its own per-vertex metadata. Base terrain can have
// hundreds of materials sharing one large vertex buffer, just like decals.
export function terrainVertexRange(input: StreetTerrainBatchInput) {
  let first = Infinity;
  let last = -1;
  for (const range of input.ranges) {
    const { low, high } = terrainRangeExtent(input.mesh, range);
    first = Math.min(first, low);
    last = Math.max(last, high);
  }
  if (first <= last && (last + 1) * streetWebgpuVertexLayout.strideBytes <= input.vertices.size)
    return { first, count: last - first + 1 };
}

export function planTerrainCellBatch(
  inputs: readonly StreetTerrainBatchInput[],
  mode: "terrain" | "orderedMesh" = "terrain",
) {
  const ordered = mode === "orderedMesh";
  const arrays: TextureArrayPlan[] = [];
  const roadRows = new Map<StreetTerrainRoadRow, number>();
  const roadViews: GPUTextureView[] = [];
  const vertexBlocks: {
    input: StreetTerrainBatchInput;
    material: number;
    offset: number;
    first: number;
    count: number;
  }[] = [];
  const draws: { base: number; input: StreetTerrainBatchInput }[] = [];
  let vertexCount = 0,
    indexCount = 0;
  for (const input of inputs) {
    const { texture, mip, vertices, atlasIndex } = input;
    if (
      input.singleSided !== inputs[0].singleSided ||
      !batchTextureFormat(texture.format, ordered) ||
      !(texture.usage & GPUTextureUsage.COPY_SRC) ||
      !(vertices.usage & GPUBufferUsage.COPY_SRC)
    )
      return;
    const width = Math.max(1, texture.width >> mip);
    const height = Math.max(1, texture.height >> mip);
    const mips = texture.mipLevelCount - mip;
    if (
      texture.format.startsWith("bc") &&
      (width % compressedTextureBlockTexels || height % compressedTextureBlockTexels)
    )
      return;
    let group = arrays.findIndex(
      (array) =>
        array.width === width &&
        array.height === height &&
        array.mips === mips &&
        array.format === texture.format,
    );
    if (group < 0) {
      if (arrays.length === (ordered ? orderedMesh.textureBanks : 2)) return;
      group = arrays.length;
      arrays.push({ width, height, mips, format: texture.format, sources: [] });
    }
    const array = arrays[group];
    let layer = array.sources.findIndex(
      (source) => source.texture === texture && source.mip === mip,
    );
    if (layer < 0) {
      layer = array.sources.length;
      array.sources.push({ texture, mip });
    }
    const bank = ordered ? group << orderedMesh.bankShift : group ? layout.arrayFlag : 0;
    let material = (layer << layout.layerShift) | bank;
    if (input.road) {
      let row = roadRows.get(input.road);
      if (row === undefined) {
        row = roadRows.size + 1;
        roadRows.set(input.road, row);
        for (const view of input.road.views) if (!roadViews.includes(view)) roadViews.push(view);
      }
      material |= row << unified.materialShift;
    }
    const slice = terrainVertexRange(input);
    if (!slice) return;
    const { first, count } = slice;
    let block = vertexBlocks.find(
      (row) =>
        row.input.vertices === vertices &&
        row.material === material &&
        row.input.atlasIndex === atlasIndex &&
        row.first === first &&
        row.count === count,
    );
    if (!block) {
      block = { input, material, offset: vertexCount, first, count };
      vertexBlocks.push(block);
      vertexCount += count;
    }
    draws.push({ base: block.offset - block.first, input });
    for (const range of input.ranges) indexCount += range.count;
  }
  const textureBytes = arrays.reduce(
    (bytes, array) => bytes + terrainArrayLayerBytes(array) * array.sources.length,
    0,
  );
  const vertexBytes = vertexCount * streetWebgpuVertexLayout.strideBytes;
  if (roadViews.length > unified.textureSlots) return;
  const materialBytes =
    vertexCount * (roadRows.size ? unified.vertexStrideBytes : layout.materialStrideBytes);
  const indexBytes = indexCount * Uint32Array.BYTES_PER_ELEMENT;
  return {
    arrays,
    vertexBlocks,
    draws,
    vertexBytes,
    materialBytes,
    indexBytes,
    indexCount,
    textureBytes,
    roadRows,
    roadViews,
  };
}

export type StreetTerrainCellBatch = ReturnType<typeof uploadTerrainCellBatch>;

export type TerrainVertexBlock = NonNullable<
  ReturnType<typeof planTerrainCellBatch>
>["vertexBlocks"][number];

// Admissions append to a batch's block list. Retiring road textures replaces
// the list, so its lookup expires with it and cannot revive a retired layer.
const residentBlocks = new WeakMap<
  readonly TerrainVertexBlock[],
  { indexed: number; byVertices: Map<GPUBuffer, TerrainVertexBlock[]> }
>();

export function residentTerrainBlock(
  blocks: readonly TerrainVertexBlock[],
  input: StreetTerrainBatchInput,
) {
  let lookup = residentBlocks.get(blocks);
  if (!lookup) {
    lookup = { indexed: 0, byVertices: new Map() };
    residentBlocks.set(blocks, lookup);
  }
  while (lookup.indexed < blocks.length) {
    const block = blocks[lookup.indexed++];
    const vertices = block.input.vertices;
    const bucket = lookup.byVertices.get(vertices);
    if (bucket) bucket.push(block);
    else lookup.byVertices.set(vertices, [block]);
  }
  return lookup.byVertices.get(input.vertices)?.find((block) => {
    const source = block.input;
    if (
      source.mesh !== input.mesh ||
      source.texture !== input.texture ||
      source.mip !== input.mip ||
      source.road !== input.road ||
      Boolean(source.atlasIndex) !== Boolean(input.atlasIndex) ||
      source.singleSided !== input.singleSided
    )
      return false;
    // A new visibility selection can extend beyond the original slice.
    if (input.ranges === source.ranges) return true;
    if (!block.first && block.count * streetWebgpuVertexLayout.strideBytes === input.vertices.size)
      return true;
    const end = block.first + block.count;
    return input.ranges.every((range) => {
      const { indices, terrainIndexBounds } = input.mesh;
      if (terrainIndexBounds) {
        const { low, high } = terrainRangeExtent(input.mesh, range);
        return low >= block.first && high < end;
      }
      const { first, count } = range;
      for (let i = first; i < first + count; i++) {
        const index = indices[i];
        if (index < block.first || index >= end) return false;
      }
      return true;
    });
  });
}

export function packTerrainBatchIndices(
  packed: Uint32Array,
  draws: readonly { base: number; input: StreetTerrainBatchInput }[],
) {
  let next = 0;
  for (const { base, input } of draws)
    for (const { first, count } of input.ranges)
      for (let i = first; i < first + count; i++) packed[next++] = base + input.mesh.indices[i];
}

export function packOverviewTerrainIndices<Mesh extends Pick<StreetChunk, "indices">>(
  packed: Uint32Array,
  meshes: readonly Mesh[],
  blocks: ReadonlyMap<Mesh, { base: number }>,
) {
  let at = 0;
  for (const mesh of meshes) {
    const base = blocks.get(mesh)!.base;
    const source = mesh.indices;
    for (let i = 0; i < source.length; i++) packed[at++] = base + source[i];
  }
}

export function packOverviewTerrainCoverage(
  tiles: readonly { row: number; origin: readonly number[]; mask: number }[],
  rowCount: number,
  worldOrigin: readonly number[],
  data = new ArrayBuffer(rowCount * overviewBatch.coverageStrideBytes),
) {
  const floats = new Float32Array(data);
  const words = new Uint32Array(data);
  for (const { row, origin, mask } of tiles) {
    const at = (row * overviewBatch.coverageStrideBytes) / Uint32Array.BYTES_PER_ELEMENT;
    floats[at] = origin[0] - worldOrigin[0];
    floats[at + 1] = origin[1] - worldOrigin[1];
    words[at + 2] = mask;
  }
  return data;
}

export function planSeabedGeometryBatch(
  inputs: readonly { mesh: StreetChunk; vertices: GPUBuffer }[],
  byteLimit: number,
) {
  if (inputs.length < 2 || inputs.length > orderedMesh.spansPerDraw) return;
  const stride = streetWebgpuVertexLayout.strideBytes;
  const blocks = [];
  let vertexBytes = 0;
  let indexCount = 0;
  for (const { mesh, vertices } of inputs) {
    const count = mesh.vertices.length / 4;
    if (
      !count ||
      !Number.isInteger(count) ||
      vertices.size !== count * stride ||
      !(vertices.usage & GPUBufferUsage.COPY_SRC) ||
      !mesh.indices.length ||
      mesh.indices.length % 3
    )
      return;
    blocks.push({ mesh, vertices, byteOffset: vertexBytes, vertexCount: count });
    vertexBytes += vertices.size;
    indexCount += mesh.indices.length;
  }
  const geometryBytes = vertexBytes + indexCount * Uint32Array.BYTES_PER_ELEMENT;
  if (geometryBytes > byteLimit) return;
  const indices = new Uint32Array(indexCount);
  let at = 0;
  for (const { mesh, byteOffset, vertexCount } of blocks) {
    const base = byteOffset / stride;
    for (const index of mesh.indices) {
      if (index >= vertexCount) return;
      indices[at++] = base + index;
    }
  }
  return { blocks, indices, vertexBytes, geometryBytes };
}

export function uploadTerrainCellBatch(
  device: GPUDevice,
  encoder: GPUCommandEncoder,
  plan: NonNullable<ReturnType<typeof planTerrainCellBatch>>,
  spare: { vertexBytes: number; materialBytes: number; indexBytes: number; layers: number[] },
  sharedArrays?: readonly GPUTexture[],
) {
  const vertices = device.createBuffer({
    size: plan.vertexBytes + spare.vertexBytes,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  const materials = device.createBuffer({
    size: plan.materialBytes + spare.materialBytes,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  const indices = device.createBuffer({
    size: plan.indexBytes + spare.indexBytes,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
    mappedAtCreation: true,
  });
  const metadataBuffer = materials.getMappedRange();
  const metadata = new Uint32Array(metadataBuffer);
  const uv = new Float32Array(metadataBuffer);
  const weights = new Uint8Array(metadataBuffer);
  const strideBytes = plan.roadRows.size ? unified.vertexStrideBytes : layout.materialStrideBytes;
  for (const { input, material, offset, first, count } of plan.vertexBlocks) {
    const stride = streetWebgpuVertexLayout.strideBytes;
    encoder.copyBufferToBuffer(
      input.vertices,
      first * stride,
      vertices,
      offset * stride,
      count * stride,
    );
    const end = offset + count;
    for (let i = offset; i < end; i++) {
      const byte = i * strideBytes;
      const word = byte / Uint32Array.BYTES_PER_ELEMENT;
      metadata[word] = input.atlasIndex;
      metadata[word + 1] = material;
      if (input.road) {
        const vertex = first + i - offset;
        const second = word + unified.secondaryUvOffsetBytes / Float32Array.BYTES_PER_ELEMENT;
        const third = word + unified.thirdUvOffsetBytes / Float32Array.BYTES_PER_ELEMENT;
        const road = input.mesh.road;
        uv[second] = road?.uv[vertex * 2] ?? 0;
        uv[second + 1] = road?.uv[vertex * 2 + 1] ?? 0;
        uv[third] = input.mesh.terrainTintUV?.[vertex * 2] ?? 0;
        uv[third + 1] = input.mesh.terrainTintUV?.[vertex * 2 + 1] ?? 0;
        if (road?.weights)
          weights.set(
            road.weights.subarray(vertex * 4, vertex * 4 + 4),
            byte + unified.weightsOffsetBytes,
          );
        else weights[byte + unified.weightsOffsetBytes + 3] = 255;
      }
    }
  }
  materials.unmap();
  const packed = new Uint32Array(indices.getMappedRange());
  packTerrainBatchIndices(packed, plan.draws);
  indices.unmap();
  const textures = plan.arrays.map((array, group) => {
    const shared = sharedArrays?.[group];
    if (shared) return shared;
    const texture = device.createTexture({
      label: `Explore terrain cell array ${group + 1}`,
      size: [array.width, array.height, array.sources.length + spare.layers[group]],
      format: array.format,
      mipLevelCount: array.mips,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    for (const [layer, source] of array.sources.entries())
      copyTerrainArrayLayer(encoder, texture, layer, source);
    return texture;
  });
  let roadTable: GPUBuffer | undefined;
  if (plan.roadRows.size) {
    const rowWords = streetWebgpuLayeredMaterialFloats + unified.tableSlotWords;
    roadTable = device.createBuffer({
      size: plan.roadRows.size * rowWords * Uint32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE,
      mappedAtCreation: true,
    });
    const mapped = roadTable.getMappedRange();
    const coefficients = new Float32Array(mapped);
    const slots = new Uint32Array(mapped);
    for (const [row, number] of plan.roadRows) {
      const start = (number - 1) * rowWords;
      coefficients.set(row.values, start);
      // The four colors and four heights follow the mask in the road bindings.
      slots.set(
        row.views.slice(1).map((view) => plan.roadViews.indexOf(view)),
        start + streetWebgpuLayeredMaterialFloats,
      );
      slots[start + streetWebgpuLayeredMaterialFloats + 8] = plan.roadViews.indexOf(row.views[0]);
    }
    roadTable.unmap();
  }
  return { vertices, materials, indices, textures, roadTable, vertexBlocks: plan.vertexBlocks };
}

export function terrainArrayLayerBytes(
  array: Pick<TextureArrayPlan, "width" | "height" | "mips" | "format">,
) {
  let bytes = 0;
  const block = array.format.startsWith("bc") ? compressedTextureBlockTexels : 1;
  const blockBytes = array.format.startsWith("bc1-") ? 8 : block === 1 ? 4 : 16;
  for (let mip = 0; mip < array.mips; mip++) {
    const width = Math.ceil(Math.max(1, array.width >> mip) / block);
    const height = Math.ceil(Math.max(1, array.height >> mip) / block);
    bytes += width * height * blockBytes;
  }
  return bytes;
}

export function copyTerrainArrayLayer(
  encoder: GPUCommandEncoder,
  destination: GPUTexture,
  layer: number,
  source: TextureArrayPlan["sources"][number],
) {
  const block = destination.format.startsWith("bc") ? compressedTextureBlockTexels : 1;
  for (let mip = 0; mip < destination.mipLevelCount; mip++)
    encoder.copyTextureToTexture(
      { texture: source.texture, mipLevel: source.mip + mip },
      { texture: destination, mipLevel: mip, origin: [0, 0, layer] },
      [
        Math.ceil(Math.max(1, destination.width >> mip) / block) * block,
        Math.ceil(Math.max(1, destination.height >> mip) / block) * block,
        1,
      ],
    );
}

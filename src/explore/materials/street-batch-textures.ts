import {
  batchDetail,
  batchMasks,
  type StreetBlockTexture,
  type StreetTextureImage,
  layeredBatchArray,
  authoredDiffusePrefix,
  terrainNormalPrefix,
} from "../terrain/street-terrain-material";
import { batchArrayBytes, streetTerrainBlocks } from "./street-material-constants";

export function batchInputs(id: string) {
  const layout = layeredBatchArray(id);
  if (!layout) return;
  const keys = id.slice(layout.prefix.length).split(":");
  if (keys.length !== layout.count || keys.some((key) => !/^0x[0-9a-f]{16}$/.test(key))) return;
  const sources = keys.map(
    (key, index) => (index === layout.color ? authoredDiffusePrefix : terrainNormalPrefix) + key,
  );
  return { sources, format: layout.format };
}

// Validate the entire authored chain before packing a common mip
// range. Never resample a missing or mismatched plane.
function matchingLevels<T extends { width: number; height: number }>(chains: T[][]) {
  const first = chains[0]?.[0];
  return (
    first &&
    first.width > 0 &&
    first.height > 0 &&
    chains[0].length <= Math.floor(Math.log2(Math.max(first.width, first.height))) + 1 &&
    chains.every(
      (levels) =>
        levels.length === chains[0].length &&
        levels.every(
          (level, i) =>
            level.width === Math.max(1, first.width >> i) &&
            level.height === Math.max(1, first.height >> i),
        ),
    )
  );
}

function firstLevel(sizes: number[], count: number) {
  let total = 0;
  for (let i = sizes.length - 1; i >= 0; i--) {
    total += sizes[i] * count;
    if (total > batchArrayBytes) return i + 1;
  }
  return 0;
}

export function batchBlocks(
  inputs: (StreetBlockTexture | null)[],
  format: StreetBlockTexture["format"],
): StreetBlockTexture | null {
  const expected = format === batchDetail.format ? batchDetail : batchMasks;
  if (inputs.length !== expected.count || format !== expected.format) return null;
  const chains = inputs.flatMap((input) =>
    input && input.format === format && !input.tileLayout && !input.expandRgbaMips
      ? [input.levels]
      : [],
  );
  if (chains.length !== inputs.length || !matchingLevels(chains)) return null;
  const { side, blockBytes } = streetTerrainBlocks;
  const first = firstLevel(
    chains[0].map((mip) => mip.blocks.byteLength),
    inputs.length,
  );
  if (first === chains[0].length) return null;
  const levels: StreetBlockTexture["levels"] = [];
  for (const [i, { width, height }] of chains[0].entries()) {
    const size = Math.ceil(width / side) * Math.ceil(height / side) * blockBytes[format];
    if (chains.some((chain) => chain[i].tileLayout || chain[i].blocks.byteLength !== size))
      return null;
    if (i < first) continue;
    const blocks = new Uint8Array(size * chains.length);
    for (const [j, chain] of chains.entries()) blocks.set(chain[i].blocks, j * size);
    levels.push({ width, height, blocks });
  }
  return { format, levels };
}

// Uncompressed adapters use the existing image cache. Store each mip
// vertically stacked and split it back into layers at upload.
export function batchImage(inputs: (StreetTextureImage | null)[]): StreetTextureImage | null {
  if (inputs.length !== batchDetail.count && inputs.length !== batchMasks.count) return null;
  const chains = inputs.flatMap((input) => (input ? [[input, ...(input.authoredMips ?? [])]] : []));
  if (chains.length !== inputs.length || !matchingLevels(chains)) return null;
  const first = firstLevel(
    chains[0].map((mip) => mip.rgba.byteLength),
    inputs.length,
  );
  if (first === chains[0].length) return null;
  const levels: StreetTextureImage[] = [];
  for (const [i, { width, height }] of chains[0].entries()) {
    const size = width * height * 4;
    if (chains.some((chain) => chain[i].rgba.byteLength !== size)) return null;
    if (i < first) continue;
    const rgba = new Uint8ClampedArray(size * chains.length);
    for (const [j, chain] of chains.entries()) rgba.set(chain[i].rgba, j * size);
    levels.push({ width, height: height * chains.length, rgba });
  }
  const [base, ...authoredMips] = levels;
  return authoredMips.length ? { ...base, authoredMips } : { ...base, baseLevelOnly: true };
}

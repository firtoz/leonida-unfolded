import { expect, spyOn, test } from "bun:test";
import type { StreetAssetCache } from "../src/explore/assets/street-asset-cache.idb";
import { StreetMaterialLoader } from "../src/explore/materials/street-material-loader";
import {
  classifiedMaskBlocks,
  decodedMaskSlice,
} from "../src/explore/materials/street-material-mask";
import {
  bc7MaskSlice,
  decodeBc7Level,
  decodePoolColor,
} from "../src/explore/materials/street-texture-decode-memory";
import { StreetTextures } from "../src/explore/materials/street-textures.disk";
import { compressedMaterialFormats } from "../src/explore/streaming/street-capacity";
import {
  materialMaskChainPrefix,
  type StreetBlockTexture,
  type StreetTextureImage,
} from "../src/explore/terrain/street-terrain-material";
import { StreetWorld } from "../src/explore/world/street-world";

const id = materialMaskChainPrefix + "fixture";
const request = {
  kind: "streetTexture",
  epoch: 1,
  id,
  ground: false,
  compression: compressedMaterialFormats.bc7,
} as const;
const pixel = (green: number) => ({
  width: 1,
  height: 1,
  rgba: new Uint8ClampedArray([255, green, 32, 0]),
});

test("every pair of green bytes exactly matches the detail shader slice bins", () => {
  const mip = pixel(0),
    image = { ...pixel(0), authoredMips: [mip] };
  let mismatches = 0;
  for (let a = 0; a < 256; a++) {
    const slice = Math.min(15, Math.floor((a * 16) / 255));
    const low = Math.ceil((slice * 255) / 16),
      high = slice === 15 ? 255 : Math.ceil(((slice + 1) * 255) / 16) - 1;
    image.rgba[1] = a;
    for (let b = 0; b < 256; b++) {
      mip.rgba[1] = b;
      if (decodedMaskSlice(image) !== (b >= low && b <= high ? slice : null)) mismatches++;
    }
  }
  expect(mismatches).toBe(0);
  expect(decodedMaskSlice({ ...image, rgba: new Uint8ClampedArray() })).toBeNull();
});

function chain(tail = 127): StreetBlockTexture {
  return {
    format: "bc7",
    levels: [4, 2, 1].map((width) => {
      // BC7 mode 6, both green endpoints identical, all indices zero.
      const blocks = new Uint8Array(16);
      const green = width === 1 ? tail : 127;
      let bits = 64n | (BigInt(green) << 21n) | (BigInt(green) << 28n);
      for (let i = 0; i < 16; i++, bits >>= 8n) blocks[i] = Number(bits & 255n);
      return { width, height: width, blocks };
    }),
  };
}

test("a mixture in a small mip is decisive but no uniform result skips the base", async () => {
  const seen: number[] = [];
  const compressed = chain();
  const classify = (mixed: number) =>
    classifiedMaskBlocks(compressed, async ({ width }) => {
      seen.push(width);
      return width === mixed ? null : 0;
    });
  expect((await classify(2)).maskSlice).toBeNull();
  expect(seen.splice(0)).toEqual([1, 2]);
  expect((await classify(4)).maskSlice).toBeNull();
  expect(seen.splice(0)).toEqual([1, 2, 4]);
  expect((await classify(0)).maskSlice).toBe(0);
  expect(seen.splice(0)).toEqual([1, 2, 4]);
  for (const maskSlice of [null, 0, 15]) {
    const saved = { ...compressed, maskSlice };
    expect(
      await classifiedMaskBlocks(saved, async () => {
        throw Error("unneeded decode");
      }),
    ).toBe(saved);
  }
  for (const maskSlice of [-1, 0.5, 16])
    expect(
      (await classifiedMaskBlocks({ ...compressed, maskSlice }, async () => 2)).maskSlice,
    ).toBe(2);
});

function useWasmDecoder() {
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).endsWith("/night-decode.wasm")
        ? Promise.resolve(
            new Response(Bun.file(new URL("../third-party/night-decode.wasm", import.meta.url))),
          )
        : original(input, init),
    { preconnect: original.preconnect },
  );

  return () => {
    globalThis.fetch = original;
  };
}

test("invalid BC7 mask levels cannot be recorded as mixed", async () => {
  const base = chain().levels[0];
  for (const patch of [
    { blocks: new Uint8Array(15) },
    { blocks: new Uint8Array(17) },
    { blocks: new Uint8Array(32) },
    { width: 5 },
    { height: 5 },
    { width: 0 },
    { width: -1 },
    { height: 0 },
    { width: 3.5 },
    { height: 1.25 },
    { width: NaN },
    { height: Infinity },
    { tileLayout: "bc7Tile" as const },
  ]) {
    await expect(bc7MaskSlice({ ...base, ...patch })).rejects.toThrow(RangeError);
  }
});

test("mask scratch batches preserve every green value and ignore padded pixels", async () => {
  const restore = useWasmDecoder();
  try {
    // Mode 6 with only the top-left texel in slice 0. All padding
    // resolves to slice 15 and must be ignored for a 1×1 mip.
    const padding = new Uint8Array(16);
    let bits = 64n | (127n << 28n) | (((1n << 60n) - 1n) << 68n);
    for (let i = 0; i < 16; i++, bits >>= 8n) padding[i] = Number(bits & 255n);
    expect(await bc7MaskSlice({ width: 1, height: 1, blocks: padding })).toBe(0);
    expect(await bc7MaskSlice({ width: 4, height: 4, blocks: padding })).toBeNull();

    const full = chain().levels[0].blocks;
    const empty = chain(0).levels.at(-1)!.blocks;
    for (const [width, height] of [
      [4, 4],
      [1, 2],
      [10, 7],
      [516, 4],
      [512, 512],
      [516, 516],
      [1024, 512],
    ]) {
      const blocks = new Uint8Array(Math.ceil(width / 4) * Math.ceil(height / 4) * 16);
      for (let i = 0; i < blocks.length; i += 16) blocks.set(full, i);
      const level = { width, height, blocks };
      expect(await bc7MaskSlice(level)).toBe(15);
      expect(await bc7MaskSlice(level, 14)).toBeNull();
      blocks.set(empty, blocks.length - 16);
      expect(await bc7MaskSlice(level)).toBe(decodedMaskSlice(await decodeBc7Level(level)));
      expect(await bc7MaskSlice(level, 15)).toBeNull();
    }
  } finally {
    restore();
  }
});

test("large BC7 levels match independently decoded strips across both tile edges", async () => {
  const restore = useWasmDecoder();
  try {
    for (const [width, height] of [
      [517, 527],
      [3, 1025],
      [1027, 2],
    ]) {
      const columns = Math.ceil(width / 4),
        rows = Math.ceil(height / 4);
      const blocks = new Uint8Array(columns * rows * 16);
      for (let i = 0; i < blocks.length; i++)
        blocks[i] = i % 16 === 0 ? 64 : (i * 37 + (i >> 4) + (i >> 9)) & 255;
      const image = await decodeBc7Level({ width, height, blocks });
      expect(image.rgba.length).toBe(width * height * 4);
      // Reshape a row of blocks as smaller independent strips. Use a
      // different width so no strip boundary matches the large tile boundary.
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col += 73) {
          const first = (row * columns + col) * 16;
          const count = Math.min(73, columns - col);
          const w = Math.min(width - col * 4, count * 4);
          const h = Math.min(height - row * 4, 4);
          const strip = await decodePoolColor(
            {
              width: w,
              height: h,
              blocks: blocks.subarray(first, first + count * 16),
            },
            7,
          );
          for (let y = 0; y < h; y++) {
            const offset = ((row * 4 + y) * width + col * 4) * 4;
            const decoded = image.rgba.subarray(offset, offset + w * 4);
            expect(decoded.every((value, i) => value === strip.rgba[y * w * 4 + i])).toBeTrue();
          }
        }
      }
    }
  } finally {
    restore();
  }
});

test("a truncated final BC7 tile cannot reuse bytes from a previous decode", async () => {
  const restore = useWasmDecoder();
  try {
    const width = 516,
      height = 8;
    const blocks = new Uint8Array(width * height);
    for (let i = 0; i < blocks.length; i += 16) blocks.set(chain().levels[0].blocks, i);
    const short = blocks.subarray(0, blocks.length - 16);
    const padded = blocks.slice();
    padded.fill(0, short.length);
    const a = await decodeBc7Level({ width, height, blocks: short });
    const b = await decodeBc7Level({ width, height, blocks: padded });
    expect(a.rgba.every((byte, i) => byte === b.rgba[i])).toBeTrue();
  } finally {
    restore();
  }
});

test("warm BC7 masks gain slice metadata once and retain linear block uploads on reload", async () => {
  const restore = useWasmDecoder();
  const decoded = spyOn(StreetTextures.prototype, "image").mockResolvedValue(null);
  const source = spyOn(StreetTextures.prototype, "terrainBlockChain").mockResolvedValue(null);
  try {
    for (const uniform of [true, false]) {
      let stored = chain(uniform ? 127 : 0);
      const writes: unknown[][] = [];
      const cache = {
        get: async (kind: string) => (kind === "blocks" ? stored : undefined),
        put: (kind: string, key: string, value: StreetBlockTexture, bytes: number) => {
          writes.push([kind, key, value, bytes]);
          stored = value;
        },
      } as unknown as StreetAssetCache;
      const loader = new StreetMaterialLoader({}, cache);
      const uploads: unknown[][] = [];
      let options: { compression?: number; terrainBlockUpload?: true } = {};
      const world = Object.assign(Object.create(StreetWorld.prototype) as StreetWorld, {
        requestTexture: (_id: string, _ground: boolean, next: typeof options) => {
          options = next;
        },
        webgpuPreview: {
          acceptsStreamingSources: true,
          installTexture: (...args: unknown[]) => uploads.push(args),
          isCanopyShadowInput: () => false,
          hasTextureReloadInput: () => false,
          markReloadedTexture: () => {},
        },
        nativeReloads: new Map(),
        nativeTextureRecipes: new Map(),
        nativeReloadWanted: new Set([id]),
        terrainPending: new Set<string>(),
        terrainTextures: new Map(),
        terrainTextureSizes: new Map(),
        terrainTextureBytes: 0,
        materialMaskSlices: new Map<string, number | null>(),
        textureSelectionDirty: false,
      });
      world.requestTerrainTexture(id);
      expect(options.terrainBlockUpload).toBe(true);
      expect((options.compression ?? 0) & compressedMaterialFormats.tiled).toBe(0);
      const result = await loader.read({ ...request, ...options });
      expect(result.event.cached).toBe(true);
      expect(result.event.image).toBeNull();
      expect(result.event.compressed).toBe(stored);
      expect(stored.maskSlice).toBe(uniform ? 15 : null);
      expect(result.transfer).toEqual(stored.levels.map((mip) => mip.blocks.buffer));
      world.installTexture(id, null, false, stored);
      expect(world.materialMaskSlices.get(id)).toBe(stored.maskSlice!);
      expect(world.textureSelectionDirty).toBe(uniform);
      const handle = world.terrainTextures.get(id);
      const recipe = world.nativeTextureRecipes.get(handle);
      expect(recipe).toMatchObject({ kind: "color", format: "bc7", baseOnly: false, srgb: false });
      world.nativeReloads.set(1, { handle, recipe });
      const reload = await loader.read({ ...request, nativeReload: 1 });
      world.installTexture(id, null, false, reload.event.compressed, undefined, undefined, 1);
      expect(uploads).toEqual([
        [handle, null, stored, false, false, id, false, false, false],
        [handle, null, stored, false, false, id, true],
      ]);
      expect((await loader.read({ ...request, ...options })).event.compressed).toBe(stored);
      expect(writes).toEqual([
        ["blocks", expect.stringContaining("terrain-layer-blocks-"), stored, 48],
      ]);
    }
    expect(source).not.toHaveBeenCalled();
    expect(decoded).not.toHaveBeenCalled();
  } finally {
    decoded.mockRestore();
    source.mockRestore();
    restore();
  }
});

test("mask fallback keeps generated mips and explicit image requests independent of the block path", async () => {
  const image: StreetTextureImage = { width: 4, height: 4, rgba: new Uint8ClampedArray(64) };
  const blocks = chain();
  const source = spyOn(StreetTextures.prototype, "terrainBlockChain").mockResolvedValue(blocks);
  const decode = spyOn(StreetTextures.prototype, "image").mockResolvedValue(image);
  try {
    const loader = new StreetMaterialLoader({});
    source.mockResolvedValueOnce({ ...blocks, levels: blocks.levels.slice(0, 1) });
    expect((await loader.read({ ...request, terrainBlockUpload: true })).event.image).toBe(image);
    expect(
      (await loader.read({ ...request, compression: undefined, terrainBlockUpload: true })).event
        .image,
    ).toBe(image);
    decode.mockResolvedValueOnce({
      ...image,
      authoredMips: [
        { ...pixel(2), width: 2, height: 2, rgba: new Uint8ClampedArray(16) },
        pixel(1),
      ],
    });
    const explicit = await loader.read(request);
    expect(explicit.event.image?.rgba).toBe(image.rgba);
    expect(explicit.event.compressed).toBe(blocks);
    expect(explicit.transfer).toHaveLength(6);
  } finally {
    source.mockRestore();
    decode.mockRestore();
  }
});

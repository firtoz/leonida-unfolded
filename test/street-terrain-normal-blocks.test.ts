import { expect, spyOn, test } from "bun:test";
import type { Request } from "../src/viewer/protocol";
import type { StreetAssetCache } from "../src/explore/assets/street-asset-cache.idb";
import { StreetMaterialLoader } from "../src/explore/materials/street-material-loader";
import { compressedMaterialFormats } from "../src/explore/streaming/street-capacity";
import {
  authoredDiffusePrefix,
  materialMaskChainPrefix,
  terrainHeightPrefix,
  terrainNormalPrefix,
  terrainParallaxControlPrefix,
  type StreetBlockTexture,
  type StreetTextureImage,
} from "../src/explore/terrain/street-terrain-material";
import { StreetTextures } from "../src/explore/materials/street-textures.disk";
import { StreetWorld } from "../src/explore/world/street-world";

const id = terrainNormalPrefix + "fixture";
const request = {
  kind: "streetTexture",
  epoch: 1,
  id,
  ground: false,
  compression: compressedMaterialFormats.bc1,
} satisfies Request;

test("native terrain normals transfer only validated blocks and keep the decoded fallback", async () => {
  const rgba = new Uint8ClampedArray(4 * 4 * 4);
  const blocks = new Uint8Array(8);
  const image: StreetTextureImage = { width: 4, height: 4, rgba, baseLevelOnly: true };
  const compressed: StreetBlockTexture = {
    format: "bc1",
    levels: [{ width: 4, height: 4, blocks }],
  };
  const decode = spyOn(StreetTextures.prototype, "image").mockResolvedValue(image);
  const blockChain = spyOn(StreetTextures.prototype, "terrainBlockChain").mockResolvedValue(
    compressed,
  );
  try {
    const loader = new StreetMaterialLoader({});
    const normal = await loader.read({ ...request, terrainBlockUpload: true });
    expect(decode).not.toHaveBeenCalled();
    expect(normal.event.image).toBeNull();
    expect(normal.event.compressed).toBe(compressed);
    expect(normal.transfer).toEqual([blocks.buffer]);

    const original = await loader.read(request);
    expect(original.event.image).toBe(image);
    expect(original.transfer).toEqual([blocks.buffer, rgba.buffer]);

    blockChain.mockResolvedValueOnce({ ...compressed, levels: [{ width: 8, height: 4, blocks }] });
    const fallback = await loader.read({ ...request, terrainBlockUpload: true });
    expect(blockChain).toHaveBeenCalledTimes(3);
    expect(fallback.event.image).toBe(image);
    expect(fallback.event.compressed).toBeUndefined();
    expect(fallback.transfer).toEqual([rgba.buffer]);
  } finally {
    decode.mockRestore();
    blockChain.mockRestore();
  }
});

test("the native path keeps mask analysis and generated diffuse mips on decoded sources", async () => {
  const blocks = new Uint8Array(8);
  const rgba = new Uint8ClampedArray(64);
  const compressed: StreetBlockTexture = {
    format: "bc1",
    levels: [{ width: 4, height: 4, blocks }],
  };
  const image: StreetTextureImage = { width: 4, height: 4, rgba, authoredMips: [] };
  const decode = spyOn(StreetTextures.prototype, "image").mockResolvedValue(image);
  const chain = spyOn(StreetTextures.prototype, "terrainBlockChain").mockResolvedValue(compressed);
  try {
    const loader = new StreetMaterialLoader({});
    const direct = { ...request, terrainBlockUpload: true as const };
    const singleton = await loader.read({ ...direct, id: authoredDiffusePrefix + "fixture" });
    expect(singleton.event.image).toBe(image);
    expect(singleton.event.compressed).toBeUndefined();
    expect(singleton.transfer).toEqual([rgba.buffer]);
    decode.mockResolvedValueOnce({ ...image, baseLevelOnly: true });
    const mask = await loader.read({ ...direct, id: materialMaskChainPrefix + "fixture" });
    expect(mask.event.image?.rgba).toBe(rgba);
    expect(mask.transfer).toEqual([blocks.buffer, rgba.buffer]);
    const fallback = await loader.read({ ...direct, compression: undefined });
    expect(fallback.event.image).toBe(image);
    expect(fallback.event.compressed).toBeUndefined();
    expect(chain).toHaveBeenCalledTimes(2);
    expect(decode).toHaveBeenCalledTimes(3);
  } finally {
    decode.mockRestore();
    chain.mockRestore();
  }
});

test("stale cached blocks retry the authored chain once and validated hits skip both reads", async () => {
  const blocks = new Uint8Array(8);
  const mip = { width: 4, height: 4, blocks };
  const valid: StreetBlockTexture = { format: "bc1", levels: [mip] };
  const decode = spyOn(StreetTextures.prototype, "image").mockResolvedValue(null);
  const chain = spyOn(StreetTextures.prototype, "terrainBlockChain").mockResolvedValue(valid);
  const writes: unknown[][] = [];
  let stored: StreetBlockTexture = valid;
  const cache = {
    get: async (kind: string) => (kind === "blocks" ? stored : undefined),
    put: (...args: unknown[]) => writes.push(args),
  } as unknown as StreetAssetCache;
  try {
    const loader = new StreetMaterialLoader({}, cache);
    const direct = { ...request, terrainBlockUpload: true as const };
    const cached = await loader.read(direct);
    expect(cached.event.cached).toBe(true);
    expect(cached.event.compressed).toBe(valid);
    expect(chain).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
    const malformed: StreetBlockTexture[] = [
      { format: "bc7", levels: [{ ...mip, blocks: new Uint8Array(16) }] },
      { format: "bc1", levels: [{ ...mip, width: 3 }] },
      { format: "bc1", levels: [mip, { ...mip, width: 1, height: 1 }] },
      { format: "bc1", levels: [mip, { ...mip, width: 2, height: 2, blocks: new Uint8Array(4) }] },
      { format: "bc1", levels: [] },
    ];
    for (const value of malformed) {
      stored = value;
      const result = await loader.read(direct);
      expect(result.event.cached).toBeUndefined();
      expect(result.event.compressed).toBe(valid);
      expect(result.transfer).toEqual([blocks.buffer]);
    }
    expect(chain).toHaveBeenCalledTimes(malformed.length);
    expect(writes).toHaveLength(malformed.length);
    expect(writes[0].slice(2)).toEqual([valid, blocks.byteLength]);
    expect(decode).not.toHaveBeenCalled();
  } finally {
    decode.mockRestore();
    chain.mockRestore();
  }
});

const heightId = terrainHeightPrefix + "fixture";
const heightBase = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8);
const heightMip = Uint8Array.of(9, 10, 11, 12);
const authoredHeight = { width: 1, height: 1, rgba: new Uint8ClampedArray(heightMip.buffer) };

test.each([
  { name: "generated", imagePolicy: {}, generateMips: true, levels: 1, bytes: 11 },
  {
    name: "native base only",
    imagePolicy: { baseLevelOnly: true as const, authoredMips: [authoredHeight] },
    generateMips: false,
    levels: 1,
    bytes: 8,
  },
  {
    name: "authored",
    imagePolicy: { authoredMips: [authoredHeight] },
    generateMips: false,
    levels: 2,
    bytes: 12,
  },
])(
  "native terrain height preserves original channels and $name mip policy through install and reload",
  async ({ imagePolicy, generateMips, levels, bytes }) => {
    const image: StreetTextureImage = {
      width: 2,
      height: 1,
      rgba: new Uint8ClampedArray(heightBase.buffer),
      ...imagePolicy,
      authoredMips: imagePolicy.authoredMips?.slice(),
    };
    const decode = spyOn(StreetTextures.prototype, "image").mockResolvedValue(image);
    try {
      const loader = new StreetMaterialLoader({});
      const request = { kind: "streetTexture", epoch: 1, id: heightId, ground: false } as const;
      const fallback = await loader.read(request);
      const packed = await loader.read({ ...request, terrainHeightUpload: true });
      const upload = packed.event.packedTerrainHeight!;
      const expected = [{ width: 2, height: 1, channels: heightBase }];
      if (levels === 2) expected.push({ width: 1, height: 1, channels: heightMip });
      expect(upload.levels[0].channels.buffer).toBe(heightBase.buffer);
      if (levels === 2) expect(upload.levels[1].channels.buffer).toBe(heightMip.buffer);
      expect(fallback.event.image).toBe(image);
      expect(fallback.transfer[0]).toBe(heightBase.buffer);
      expect(packed.event.image).toBeNull();
      expect(upload).toEqual({ levels: expected, generateMips });
      expect(packed.transfer).toEqual(upload.levels.map((level) => level.channels.buffer));

      const uploads: unknown[][] = [];
      const world = Object.assign(Object.create(StreetWorld.prototype) as StreetWorld, {
        webgpuPreview: {
          acceptsStreamingSources: true,
          installRoadHeight: (...args: unknown[]) => uploads.push(args),
          isCanopyShadowInput: () => false,
          hasTextureReloadInput: () => false,
          markReloadedTexture: () => {},
        },
        nativeReloads: new Map(),
        nativeTextureRecipes: new Map(),
        nativeReloadWanted: new Set([heightId]),
        terrainPending: new Set([heightId]),
        terrainTextures: new Map(),
        terrainTextureSizes: new Map(),
        terrainTextureBytes: 0,
      });
      world.installTexture(
        heightId,
        null,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        upload,
      );
      const handle = world.terrainTextures.get(heightId);
      const recipe = world.nativeTextureRecipes.get(handle);
      expect(recipe).toEqual({ id: heightId, ground: false, kind: "terrainRG", channel: 2 });
      expect(world.terrainTextureSizes.get(heightId)).toBe(bytes);
      world.nativeReloads.set(1, { recipe, handle });
      world.installTexture(
        heightId,
        null,
        false,
        undefined,
        undefined,
        undefined,
        1,
        undefined,
        undefined,
        undefined,
        upload,
      );
      expect(uploads).toEqual([
        [handle, expected, generateMips, heightId],
        [handle, expected, generateMips, heightId],
      ]);
    } finally {
      decode.mockRestore();
    }
  },
);

test.each([
  { id: heightId, srgb: false },
  { id: terrainNormalPrefix + "fixture", srgb: false },
  { id: authoredDiffusePrefix + "fixture", srgb: true },
])(
  "$id bypasses decode for complete BC7 chains and reuses its color space on reload",
  async ({ id, srgb }) => {
    const bc7 = compressedMaterialFormats.bc7;
    const compressed: StreetBlockTexture = {
      format: "bc7",
      levels: [4, 2, 1].map((side) => ({ width: side, height: side, blocks: new Uint8Array(16) })),
    };
    const decode = spyOn(StreetTextures.prototype, "image").mockResolvedValue(null);
    const blockChain = spyOn(StreetTextures.prototype, "terrainBlockChain").mockResolvedValue(
      compressed,
    );
    try {
      const loader = new StreetMaterialLoader({});
      const uploads: unknown[][] = [];
      let options: Partial<Extract<Request, { kind: "streetTexture" }>> = {};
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
      });
      world.requestTerrainTexture(id);
      const compression = options.compression;
      expect(compression).toBe(
        (id === heightId ? bc7 : compressedMaterialFormats.bc1 | bc7) |
          compressedMaterialFormats.tiled,
      );
      const query = { ...request, id, compression };
      const first = await loader.read({ ...query, ...options });
      expect(first.event.image).toBeNull();
      expect(first.event.compressed).toBe(compressed);
      expect(first.transfer).toEqual(compressed.levels.map((level) => level.blocks.buffer));
      world.installTexture(id, null, false, first.event.compressed);
      const handle = world.terrainTextures.get(id);
      expect(world.terrainTextureSizes.get(id)).toBe(48);
      const recipe = world.nativeTextureRecipes.get(handle);
      expect(recipe).toMatchObject({ kind: "color", format: "bc7", baseOnly: false, srgb });
      world.nativeReloads.set(1, { recipe, handle });
      const reload = await loader.read({ ...query, nativeReload: 1 });
      world.installTexture(id, null, false, reload.event.compressed, undefined, undefined, 1);
      expect(uploads).toEqual([
        [handle, null, compressed, false, srgb, id, false, false, false],
        [handle, null, compressed, false, srgb, id, true],
      ]);
      expect(decode).not.toHaveBeenCalled();
      expect(blockChain).toHaveBeenCalledTimes(2);
    } finally {
      decode.mockRestore();
      blockChain.mockRestore();
    }
  },
);

test("terrain height fallback transfers a shared chain of RGBA subviews once", async () => {
  const bytes = new Uint8ClampedArray([0, ...heightBase, ...heightMip, 0]);
  const decode = spyOn(StreetTextures.prototype, "image").mockResolvedValue({
    width: 2,
    height: 1,
    rgba: bytes.subarray(1, 9),
    authoredMips: [{ width: 1, height: 1, rgba: bytes.subarray(9, 13) }],
  });
  const blockChain = spyOn(StreetTextures.prototype, "terrainBlockChain").mockResolvedValue(null);
  try {
    const loader = new StreetMaterialLoader({});
    const result = await loader.read({
      ...request,
      id: heightId,
      compression: compressedMaterialFormats.bc7,
      terrainHeightUpload: true,
    });
    expect(blockChain).toHaveBeenCalledTimes(1);
    expect(result.transfer).toEqual([bytes.buffer]);
    const received = structuredClone(result.event, { transfer: result.transfer });
    expect(bytes.byteLength).toBe(0);
    expect(received.packedTerrainHeight?.levels.map((level) => level.channels)).toEqual([
      heightBase,
      heightMip,
    ]);
  } finally {
    decode.mockRestore();
    blockChain.mockRestore();
  }
});

test("the WebGPU world stages a terrain parallax control as a linear texture", () => {
  const id = terrainParallaxControlPrefix + "fixture";
  const image: StreetTextureImage = {
    width: 1,
    height: 1,
    rgba: Uint8ClampedArray.of(63, 0, 0, 255),
    baseLevelOnly: true,
  };
  const uploads: unknown[][] = [];
  const world = Object.assign(Object.create(StreetWorld.prototype) as StreetWorld, {
    webgpuPreview: {
      acceptsStreamingSources: true,
      installRoadControl: (...args: unknown[]) => uploads.push(args),
    },
    nativeTextureRecipes: new Map(),
    terrainPending: new Set([id]),
    terrainTextures: new Map(),
    terrainTextureSizes: new Map(),
    terrainTextureBytes: 0,
  });
  world.installTexture(id, image, false);
  expect(uploads).toEqual([[{ webgl: null }, 1, 1, Uint8Array.of(63), id]]);
  expect(world.terrainPending.size).toBe(0);
});

test("the WebGPU world installs a compressed-only terrain normal as linear data", () => {
  const uploaded: unknown[][] = [];
  const world = Object.assign(Object.create(StreetWorld.prototype) as StreetWorld, {
    webgpuPreview: {},
    terrainPending: new Set([id]),
    terrainTextures: new Map(),
    terrainTextureSizes: new Map(),
    terrainTextureBytes: 0,
    stageNativeColor: (...args: unknown[]) => uploaded.push(args),
  });
  const blocks = new Uint8Array(8);
  const compressed: StreetBlockTexture = {
    format: "bc1",
    levels: [{ width: 4, height: 4, blocks }],
  };
  world.installTexture(id, null, false, compressed);
  expect(uploaded).toEqual([[{ webgl: null }, id, false, null, compressed, true, false]]);
  expect(world.terrainPending.size).toBe(0);
  expect(world.terrainTextureSizes.get(id)).toBe(blocks.byteLength);
});

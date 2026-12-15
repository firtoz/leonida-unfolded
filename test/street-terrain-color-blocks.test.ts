import assert from "node:assert/strict";
import { expect, test } from "bun:test";
import { Archive } from "../src/archives/archive.disk";
import type { Pack } from "../src/textures/texture";
import { StreetWebgpuBlockUntile } from "../src/explore/webgpu/street-webgpu-block-untile";
import { streetTextureCacheVersions } from "../src/explore/assets/street-cache-versions";
import type { StreetAssetCache } from "../src/explore/assets/street-asset-cache.idb";
import { StreetMaterialLoader } from "../src/explore/materials/street-material-loader";
import { StreetTextures } from "../src/explore/materials/street-textures.disk";
import { compressedMaterialFormats as formats } from "../src/explore/streaming/street-capacity";
import {
  terrainColorPrefix,
  terrainNativeColorPrefix,
  type StreetBlockTexture,
} from "../src/explore/terrain/street-terrain-material";

test.each([71, 72])(
  "terrain color %d transfers blocks without replacing CPU page input",
  async (format) => {
    const id = "0x0000000000000001",
      side = 1024,
      size = (side * side + (side * side) / 4 + (side * side) / 16) / 2;
    const source = new Archive("fixture", new Blob([new Uint8Array(size).fill(0x82)]));
    const pack: Pack = {
      source,
      descriptors: [
        {
          id,
          pack: source.path,
          index: 0,
          descriptorOffset: 0,
          width: side,
          height: side,
          mipCount: 3,
          mode: (format << 3) | 3,
          tileMode: 2,
          start: 0,
          end: 1,
          surface: { format, dimension: 1, depth: 1, mipLevels: 3 },
        },
      ],
      offsets: [0, size],
      addresses: [0],
      eofAddress: size,
      codecs: new Uint8Array(1),
      padding: new Uint16Array(1),
    };
    const assets = new StreetTextures(new Map(), new Map([[source.path, pack]]));
    const rows = new Map<string, StreetBlockTexture>();
    const images: string[] = [];
    const cache = {
      get: async (kind: string, key: string) => {
        if (kind === "texture") images.push(key);
        return kind === "blocks" ? rows.get(key) : undefined;
      },
      put: (kind: string, key: string, data: StreetBlockTexture) => {
        if (kind === "blocks") rows.set(key, data);
      },
    } as unknown as StreetAssetCache;
    const loader = new StreetMaterialLoader({}, cache);
    Object.assign(loader, { textures: assets });
    for (const prefix of [terrainColorPrefix, terrainNativeColorPrefix]) {
      const request = {
        kind: "streetTexture" as const,
        epoch: 1,
        ground: false,
        id: prefix + id,
        compression: formats.bc1 | formats.tiled,
      };
      images.length = 0;
      const current = await loader.read(request);
      // Native color and linear controls keep distinct decoded cache keys.
      const decoded =
        prefix === terrainColorPrefix
          ? "terrain-authored-mips"
          : `material-rgba-v${streetTextureCacheVersions.materialRGBA}`;
      expect(images).toEqual([`${decoded}:${request.id}`]);
      const page = await loader.readTerrainInput(request.id);
      assert.ok(current.event.image?.authoredMips);
      assert.deepEqual(page, current.event.image);
      expect(current.event.compressed).toBeUndefined();
      const fresh = await loader.read({ ...request, terrainBlockUpload: true });
      const chain = fresh.event.compressed;
      assert.ok(chain);
      expect(fresh.event.image).toBeNull();
      expect(fresh.transfer).toEqual(chain.levels.map((level) => level.blocks.buffer));
      expect(chain.levels.map((level) => level.blocks.length)).toEqual([524288, 131072, 32768]);
      const reload = await loader.read({ ...request, nativeReload: 1 });
      expect(reload.event.cached).toBe(true);
      expect(reload.event.compressed).toBe(chain);
      const key = Array.from(rows.keys()).find((key) => key.endsWith(request.id))!;
      const [first, second] = chain.levels;
      for (const bad of [
        [first],
        [first, { ...second, blocks: new Uint8Array(8) }],
        [{ ...first, tileLayout: "bc7Page" as const }, second],
        [
          { width: 4, height: 4, blocks: new Uint8Array(8) },
          { width: 2, height: 2, blocks: new Uint8Array(8) },
        ],
      ]) {
        rows.set(key, { format: "bc1", levels: bad });
        const retry = await loader.read({ ...request, nativeReload: 2 });
        expect(retry.event.cached).toBeUndefined();
        assert.deepEqual(retry.event.compressed, chain);
      }
      expect(
        (await loader.read({ ...request, compression: undefined })).event.image?.rgba.length,
      ).toBe(side * side * 4);
    }
    expect(rows.size).toBe(2);
    const tex = pack.descriptors[0];
    // Neither a valid but undersized cached chain nor a fresh read should opt in.
    const small = { ...tex, width: 128, height: 128 };
    const smallSource = new Archive("small", new Blob([new Uint8Array(3 * 4096)]));
    const smallPack = {
      ...pack,
      source: smallSource,
      descriptors: [small],
      offsets: [0, 3 * 4096],
      eofAddress: 3 * 4096,
    };
    const smallAssets = new StreetTextures(new Map(), new Map([[smallSource.path, smallPack]]));
    Object.assign(loader, { textures: smallAssets });
    const smallId = terrainColorPrefix + id;
    expect(await smallAssets.terrainBlockChain(smallId, formats.bc1)).toBeNull();
    const key = Array.from(rows.keys()).find((key) => key.endsWith(smallId))!;
    rows.set(key, {
      format: "bc1",
      levels: [128, 64, 32].map((width) => ({
        width,
        height: width,
        blocks: new Uint8Array((width * width) / 2),
      })),
    });
    const result = await loader.read({
      kind: "streetTexture",
      epoch: 1,
      ground: false,
      id: smallId,
      compression: formats.bc1 | formats.tiled,
      terrainBlockUpload: true,
    });
    expect(result.event.compressed).toBeUndefined();
    expect(result.event.image?.width).toBe(128);
    expect(result.event.image?.authoredMips).toHaveLength(2);

    for (const [format, mipLevels] of [
      [71, 1],
      [98, 3],
      [99, 3],
    ]) {
      Object.assign(tex.surface!, { format, mipLevels });
      expect(
        await assets.terrainBlockChain(terrainColorPrefix + id, formats.bc1 | formats.bc7),
      ).toBeNull();
    }
  },
);

test("limited storage bindings disable color requests without disabling existing paths", async () => {
  const device = {
    limits: {
      maxStorageBuffersPerShaderStage: 8,
      maxStorageBufferBindingSize: 1 << 27,
      maxBufferSize: 1 << 28,
    },
    createShaderModule: () => ({}),
    createComputePipelineAsync: async () => ({}),
    createRenderPipelineAsync: async () => ({}),
  };
  const create = (limits: object) =>
    StreetWebgpuBlockUntile.create({
      ...device,
      limits: { ...device.limits, ...limits },
    } as unknown as GPUDevice);
  expect((await create({})).terrainColors).toBeDefined();
  const attempts: string[] = [];
  const fallback = await StreetWebgpuBlockUntile.create({
    ...device,
    createComputePipelineAsync: async ({ compute }: GPUComputePipelineDescriptor) => {
      attempts.push(compute.entryPoint!);
      return {};
    },
    createRenderPipelineAsync: async ({ fragment }: GPURenderPipelineDescriptor) => {
      const name = fragment!.entryPoint!;
      attempts.push(name);
      if (name === "decode") throw new Error("optional color pipeline rejected");
      return {};
    },
  } as unknown as GPUDevice);
  expect(attempts).toEqual(["untile", "expand", "decode"]);
  expect(fallback.terrainColors).toBeUndefined();
  fallback.dispose();
  for (const limits of [
    { maxStorageBuffersInVertexStage: 0 },
    { maxStorageBuffersInFragmentStage: 1 },
    { maxBufferSize: 65536 },
    { maxStorageBufferBindingSize: 65536 },
  ]) {
    expect((await create(limits)).terrainColors).toBeUndefined();
  }
});

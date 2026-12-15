import { test, expect } from "bun:test";
import assert from "node:assert/strict";
import { Archive } from "../src/archives/archive.disk";
import type { Texture, Pack } from "../src/textures/texture";
import { StreetTextures } from "../src/explore/materials/street-textures.disk";
import {
  terrainBaseLayout,
  streetColorBlockLayouts,
  streetColorBlockOrder,
} from "../src/explore/materials/street-color-block-layout";
import { compressedMaterialFormats as formats } from "../src/explore/streaming/street-capacity";
import { terrainNormalPrefix } from "../src/explore/terrain/street-terrain-material";
import { streetWebgpuTextureResidencyHot } from "../src/explore/webgpu/street-webgpu-texture-residency.hot";
import type { GpuTextureSource } from "../src/explore/webgpu/street-webgpu-resources";

test.each([
  { format: 71, tileMode: 0, size: 3 * 65536, layout: "bc1Page" },
  {
    format: 71,
    tileMode: 1,
    size: (512 * 512) / 2 + (256 * 256) / 2 + (128 * 128) / 2,
    layout: "bc1Tile",
  },
  { format: 98, tileMode: 0, size: 6 * 65536, layout: "bc7Page" },
  { format: 98, tileMode: 1, size: 512 * 512 + 256 * 256 + 128 * 128, layout: "bc7LinearTile" },
])(
  "$layout base tiles and packed tails reconstruct the original authored chain",
  async ({ format, tileMode, size, layout }) => {
    const input = new Uint8Array(size);
    for (let i = 0; i < size; i++) input[i] = (Math.imul(i, 79) ^ (i >>> 6) ^ (i >>> 12)) & 255;
    const source = new Archive("fixture", new Blob([input]));
    const texture: Texture = {
      width: 512,
      height: 512,
      id: "0x0000000000000001",
      index: 0,
      pack: "fixture",
      descriptorOffset: 0,
      mipCount: 3,
      mode: (format << 3) | 3,
      tileMode,
      start: 0,
      end: 1,
      surface: { format, dimension: 1, depth: 1, mipLevels: 3 },
    };
    const pack: Pack = {
      source,
      descriptors: [texture],
      offsets: [0, size],
      addresses: [0],
      eofAddress: size,
      codecs: new Uint8Array(1),
      padding: new Uint16Array(1),
    };
    const assets = new StreetTextures(new Map(), new Map([[source.path, pack]]));
    const key = terrainNormalPrefix + texture.id;
    const supported = formats.bc1 | formats.bc7;
    const original = await assets.terrainBlockChain(key, supported);
    const tiled = await assets.terrainBlockChain(key, supported | formats.tiled);
    assert.ok(original && tiled);
    assert.deepEqual(tiled.levels.slice(1), original.levels.slice(1));
    const [base] = tiled.levels;
    assert.ok(base.tileLayout);
    expect(base.tileLayout).toBe(layout);
    const order = streetColorBlockOrder(base.tileLayout);
    const { width, height, blockBytes } = streetColorBlockLayouts[base.tileLayout];
    const columns = base.width / 4,
      rows = base.height / 4;
    const linear = new Uint8Array(base.blocks.byteLength);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < columns; x++) {
        const tile = Math.floor(y / height) * Math.ceil(columns / width) + Math.floor(x / width);
        const at = (tile * width * height + order[(y % height) * width + (x % width)]) * blockBytes;
        linear.set(base.blocks.subarray(at, at + blockBytes), (y * columns + x) * blockBytes);
      }
    assert.deepEqual(linear, original.levels[0].blocks);
    const transferred = structuredClone(tiled, {
      transfer: tiled.levels.map((level) => level.blocks.buffer),
    });
    assert.equal(transferred.levels[0].tileLayout, layout);
    assert.deepEqual(await assets.terrainBlockChain(key, supported), original);
  },
);

test("a shared tail, padded edge or outsize base stays linear", () => {
  expect(terrainBaseLayout("bc7", true, 256, 256)).toBeUndefined();
  expect(terrainBaseLayout("bc7", true, 516, 512)).toBeUndefined();
  expect(terrainBaseLayout("bc1", true, 512, 508)).toBeUndefined();
  expect(terrainBaseLayout("bc7", true, 2048, 2048)).toBeUndefined();
});

test("slicing a texture to a lower resident level drops its base tile layout", () => {
  const base = {
    width: 512,
    height: 512,
    bytes: new Uint8Array(512 * 512),
    tileLayout: "bc7Page" as const,
  };
  const tail = { width: 256, height: 256, bytes: new Uint8Array(256 * 256) };
  const linear: number[] = [],
    tiled: unknown[] = [];
  const texture = {} as GPUTexture;
  const renderer = {
    device: {
      queue: {
        writeTexture: ({ mipLevel }: GPUTexelCopyTextureInfo) => linear.push(mipLevel ?? 0),
      },
    },
    mipEncoder: {},
    blockUntile: {
      encode: (
        _encoder: unknown,
        _target: unknown,
        levels: unknown,
        layout: string,
        layer: number,
      ) => tiled.push({ levels, layout, layer }),
    },
  } as unknown as ThisParameterType<typeof streetWebgpuTextureResidencyHot.writeTextureLevels>;
  const source: GpuTextureSource = {
    levels: [base, tail],
    format: "bc7-rgba-unorm",
    blockSide: 4,
    blockBytes: 16,
    bytes: base.bytes.byteLength + tail.bytes.byteLength,
    sourceBytes: base.bytes.byteLength + tail.bytes.byteLength,
    mipLevelCount: 2,
    frame: 0,
  };
  streetWebgpuTextureResidencyHot.writeTextureLevels.call(renderer, texture, source, 4);
  streetWebgpuTextureResidencyHot.writeTextureLevels.call(
    renderer,
    texture,
    { ...source, levels: [tail], mipLevelCount: 1 },
    4,
  );
  assert.deepEqual(linear, [1, 0]);
  assert.deepEqual(tiled, [{ levels: [base], layout: "bc7Page", layer: 4 }]);
});

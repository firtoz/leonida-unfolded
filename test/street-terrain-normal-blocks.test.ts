import { expect, spyOn, test } from "bun:test";
import type { Request } from "../src/protocol";
import { StreetMaterialLoader } from "../src/street-material-loader";
import { compressedMaterialFormats } from "../src/street-capacity";
import {
  terrainNormalPrefix,
  terrainParallaxControlPrefix,
  type StreetBlockTexture,
  type StreetTextureImage,
} from "../src/street-terrain-material";
import { StreetTextures } from "../src/street-textures";
import { StreetWorld } from "../src/street-world";

const id = terrainNormalPrefix + "fixture";
const request = {
  kind: "streetTexture",
  epoch: 1,
  id,
  ground: false,
  compression: compressedMaterialFormats.bc1,
} satisfies Request;

test("native terrain normals transfer only validated blocks and keep the decoded fallback", async () => {
  const rgba = new Uint8Array(4 * 4 * 4);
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
    const normal = await loader.read({ ...request, terrainNormalBlocksOnly: true });
    expect(normal.event.image).toBeNull();
    expect(normal.event.compressed).toBe(compressed);
    expect(normal.transfer).toEqual([blocks.buffer]);

    const original = await loader.read(request);
    expect(original.event.image).toBe(image);
    expect(original.transfer).toEqual([blocks.buffer, rgba.buffer]);

    blockChain.mockResolvedValueOnce({ ...compressed, levels: [{ width: 8, height: 4, blocks }] });
    const fallback = await loader.read({ ...request, terrainNormalBlocksOnly: true });
    expect(fallback.event.image).toBe(image);
    expect(fallback.event.compressed).toBeUndefined();
    expect(fallback.transfer).toEqual([rgba.buffer]);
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
    rgba: Uint8Array.of(63, 0, 0, 255),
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

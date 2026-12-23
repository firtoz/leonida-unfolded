import type { Placement } from "../src/explore/assets/street-placement";
import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  bakeDynamicTerrain,
  DynamicTerrainSectorCache,
  finishComposedTerrainPage,
  shadeComposedTerrainPixels,
  dynamicTerrainControl,
  packLocalDpmTriangles,
  sectorTerrainPage,
  type ComposedTerrainSource,
} from "../src/explore/terrain/street-dynamic-terrain";
import {
  isolatedCenterTerrainPage,
  streetTexturePlanning,
} from "../src/explore/streaming/street-streaming-constants";
import {
  terrainTexturePrefix,
  detailAtlasSlicePrefix,
  terrainWeightPrefix,
  terrainRgbWeightPrefix,
} from "../src/explore/terrain/street-terrain-material";
import { dpmUv3WeightMask, terrainLayers } from "../src/explore/assets/street-mesh-layer-materials";
import { system } from "../src/explore/assets/street-drawable-pointers";
import { hasTerrainSectorWeight } from "../src/explore/assets/street-drawable-vertices";
import {
  dpmTerrainControls,
  parallaxUv3GroundEffect,
  uberGroundEffect,
  spxUv3StaticLayout,
  terrainParallaxControls,
  terrainSurfaceNormal,
  terrainSectorWeightChannel,
  fixedUVLandscapeEffect,
  dpmDfmUv3GroundEffect,
  vertexBlendedUv3GroundEffect,
  vertexBlendedGroundEffect,
  layerProjectionBindingSlots,
  layerWeightMaskBindingHash,
} from "../src/explore/materials/street-material-constants";
import {
  composedShadeSplit,
  mergeComposedTerrainPixels,
} from "../src/explore/terrain/street-terrain-shade-rows";
import type { AcquireTerrainShade } from "../src/explore/terrain/street-terrain-scheduler";
import { shareTerrainInput } from "../src/explore/terrain/street-terrain-shared-input";
import { supportsSharedTerrainWork } from "../src/explore/streaming/street-capacity";

test("neighboring sectors reuse material reads without discarding authored mips or failed-read retries", async () => {
  const bytes = new Uint8Array(0x1c4);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, 0x5053494e);
  header.setUint32(4, 0x1c0);
  header.setUint32(8, 0x318ebf00, true);
  header.setUint32(12, 8, true);
  header.setUint32(0x1c0, 0x4c534348);
  const sector = async () => bytes;
  const base = { width: 1, height: 1, rgba: new Uint8Array(4) };
  const full = { ...base, authoredMips: [base] };
  const textureReads: [string, boolean][] = [];
  const firstTexture = Promise.withResolvers<typeof base>();
  let reject = true;
  const input = async (id: string, baseOnly?: boolean) => {
    if (id.includes(":indices:")) return { ...base, width: 1024, height: 1024 };
    if (id.includes(":weights:")) return { ...base, width: 2048, height: 2048 };
    textureReads.push([id, Boolean(baseOnly)]);
    if (id === "first" && baseOnly) return firstTexture.promise;
    if (id === "retry" && reject) throw new Error("Read interrupted");
    if (id === "missing") return null;
    return baseOnly ? base : full;
  };
  const cache = new DynamicTerrainSectorCache();
  const first = await cache.read("first sector", input, sector);
  const second = await cache.read("second sector", input, sector);
  assert(first && second);
  const pending = first.input("first", true);
  assert.equal(second.input("first", true), pending);
  firstTexture.resolve(base);
  assert.equal(await pending, base);
  assert.equal(await second.input("first"), full);
  const third = await cache.read("third sector", input, sector);
  assert(third);
  assert.equal(await third.input("first", true), full);
  await assert.rejects(first.input("retry"), /Read interrupted/);
  reject = false;
  assert.equal(await third.input("retry"), full);
  assert.equal(await first.input("missing"), null);
  assert.equal(await third.input("missing"), null);
  assert.deepEqual(textureReads, [
    ["first", true],
    ["first", false],
    ["retry", false],
    ["retry", false],
    ["missing", false],
  ]);
  cache.clear();
  const reloaded = await cache.read("third sector", input, sector);
  assert(reloaded);
  assert.equal(await reloaded.input("first", true), base);
  assert.deepEqual(textureReads.at(-1), ["first", true]);
});

test("mixed UV terrain keeps its local multiplicative tint without sector layer selectors", () => {
  const fields = new Map([
    [0x00, [128, 128, 0, 0]],
    [0x10, [1, 1, 0, 0]],
    [0x20, [1, 2, 2, 1]],
    [0x30, [0, 0, 0, 0]],
    [0x70, [3, 0, 3, 1]],
    [0x130, [1, 1, 1, 1]],
  ]);
  const read = (offset: number) => fields.get(offset) ?? [0, 0, 0, 0];
  const control = () => dynamicTerrainControl("n00_e00_001_hd", 0, 0, read);

  const supported = control();
  assert(supported);
  assert.deepEqual(supported.fields.reroute, [0, 0, 0, 0]);
  assert.equal(supported.fields.primaryMask, 0b1001);
  assert.equal(supported.authoredTint, true);
  assert.equal(supported.tintUsesThirdUv, true);

  fields.set(0x00, [64, 32, -7, 3]);
  fields.set(0x10, [2, 4, 0.25, -1]);
  fields.set(0x130, [1, 1, 0, 1]);
  fields.set(0x30, [0, 0, 0.5, 0]);
  assert.deepEqual(control()?.fields.primary, [64, 32, -7, 3]);
  assert.deepEqual(control()?.fields.secondary, [2, 4, 0.25, -1]);
  assert.deepEqual(control()?.fields.tintMode, [1, 1, 0, 1]);
  assert.deepEqual(control()?.fields.reroute, [0, 0, 0.5, 0]);

  fields.set(0x20, [1, 0, 7, 1]);
  fields.set(0x130, [1, 1, 2, 1]);
  assert.equal(control()?.fields.primaryMask, 0b1001);
  assert.deepEqual(control()?.fields.tintMode, [1, 1, 2, 1]);
  fields.set(0x70, [3, 0, 3, 2]);
  assert.equal(control(), undefined);
});

test("local DPM triangles preserve order and leave auxiliary triangles in their fallback span", () => {
  const indices = [0, 1, 2, 11, 12, 13, 10, 11, 13, 10, 13, 14, 10, 11, 14];
  assert.equal(packLocalDpmTriangles(indices, 3, 10, Uint8Array.of(1, 1, 0, 1, 1)), 9);
  assert.deepEqual(indices, [0, 1, 2, 10, 11, 13, 10, 13, 14, 10, 11, 14, 11, 12, 13]);
});

test("DPM reads the reflected repeating UV3 weight mask and keeps unsupported samplers on fallback", () => {
  const data = new DataView(new ArrayBuffer(0x230));
  const material = 0x10;
  const table = 0x40;
  const constants = 0x80;
  const reflection = 0x100;
  const textureSlots = 0x140;
  const weightSlot = 2;
  const texture = 0x180;
  const entry = 0x200;
  const maskSelector = constants + dpmTerrainControls.maskAndTintSampling;
  const reference = (at: number, offset: number) => data.setUint32(at, system + offset, true);
  reference(material + 8, table);
  reference(table + 8, constants);
  reference(material + 0x20, reflection);
  data.setUint8(reflection + 1, 1);
  data.setUint32(reflection + 8, layerWeightMaskBindingHash, true);
  data.setUint32(reflection + 12, weightSlot * 4, true);
  reference(material + 0x10, textureSlots);
  reference(textureSlots + weightSlot * 8, texture);
  reference(texture + 0x30, entry + 16);
  data.setBigUint64(entry, 6n, true);
  reference(entry + 16, entry + 5);
  data.setBigUint64(entry + 24, 0x1234n, true);
  data.setFloat32(maskSelector, dpmTerrainControls.tertiaryUv, true);
  data.setFloat32(maskSelector + 4, dpmTerrainControls.repeatMaskSampling, true);
  assert.equal(dpmUv3WeightMask(data, material), terrainWeightPrefix + "0x0000000000001234");

  data.setFloat32(maskSelector + 4, 1, true);
  assert.equal(dpmUv3WeightMask(data, material), undefined);
  data.setFloat32(maskSelector + 4, dpmTerrainControls.repeatMaskSampling, true);
  data.setFloat32(maskSelector, dpmTerrainControls.primaryUv, true);
  assert.equal(dpmUv3WeightMask(data, material), undefined);
  data.setFloat32(maskSelector, dpmTerrainControls.tertiaryUv, true);
  data.setUint8(reflection + 1, 0);
  assert.equal(dpmUv3WeightMask(data, material), undefined);
});

test("terrain bake multiplies color by the tint at the third UV", async () => {
  const rgba = (values: number[]) => ({
    width: values.length / 4,
    height: 1,
    rgba: Uint8Array.from(values),
  });
  const color = rgba([32, 32, 32, 255, 96, 96, 96, 255]);
  const height = rgba([255, 255, 255, 255]);
  const tint = rgba([255, 0, 0, 255, 0, 255, 0, 255]);
  const normal = rgba([192, 128, 255, 255]);
  const firstNormal = terrainTexturePrefix + "normal:normal-a";
  const heldNormal = Promise.withResolvers<void>();
  const reads: string[] = [];
  let activeReads = 0;
  let peakReads = 0;
  let rejectFirstColor = false;
  const input = async (key: string) => {
    reads.push(key);
    peakReads = Math.max(peakReads, ++activeReads);
    try {
      await (rejectFirstColor && key === firstNormal ? heldNormal.promise : Promise.resolve());
      if (rejectFirstColor && key === terrainTexturePrefix + "color:a")
        throw new Error("Required color read failed");
      if (key.includes(":tint:")) return tint;
      if (key.includes(":height:")) return height;
      if (key.includes(":normal:")) return normal;
      return color;
    } finally {
      activeReads--;
    }
  };
  const cache = new (class extends DynamicTerrainSectorCache {
    override async read() {
      return {
        sector: { index: "", weights: "", rows: [], tint: "", correction: "" },
        index: color,
        weightMap: color,
        input,
      };
    }
  })();
  const vertex = (x: number, y: number) => [x, y, 0.25, 0, 0, 0, 1, 0, 0];
  const source: ComposedTerrainSource = {
    control: {
      id: "dynamic-terrain:n00_e00_001_hd:0:0",
      sector: { origin: [0, 0] },
      fields: {
        primary: [2, 1, 0.25, 0],
        secondary: [1, 1, 0, 0],
        primaryMask: 15,
        reroute: [0, 0, 0, 0],
        maskUv: 3,
        maskSampling: 0,
        tintUv: 3,
        tintSampling: 1,
        tintMode: [1, 1, 1, 1],
      },
      tintUsesThirdUv: true,
    },
    vertices: Float32Array.from([...vertex(0, 0), ...vertex(1, 0), ...vertex(0, 1)]),
    triangles: Uint32Array.of(0, 1, 2),
    bounds: [0, 0, 1, 1],
    colors: ["a", "b", "c", "d"],
    heights: ["a", "b", "c", "d"],
    gain: [1, 1, 1, 1],
    bias: [0, 0, 0, 0],
    strength: [1, 1, 1, 1],
    localNormals: { keys: ["normal-a", null, "normal-c", null], strength: [1, 0, 1, 0] },
    localTint: {
      rgb: new Uint8Array(12),
      scale: [1, 1, 1, 1],
      sector: {
        key: "authored",
        scale: [1, 1, 1, 1],
        amount: [1, 1, 1, 1],
        vertexAmount: [0, 0, 0, 0],
        uv: Float32Array.of(0.75, 0.5, 0.75, 0.5, 0.75, 0.5),
      },
    },
  };
  const readSector = async () => undefined;
  const baked = await bakeDynamicTerrain(source, input, readSector, cache);
  assert(baked);
  assert.deepEqual(Array.from(baked.rgba.slice(0, 4)), [0, 96, 0, 255]);
  assert.deepEqual(Array.from(baked.detailNormal!.slice(0, 2)), [192, 128]);
  assert.equal(peakReads, 2);
  const ordinaryNormalRead = reads.indexOf(firstNormal);
  assert(
    ordinaryNormalRead >= 0 && ordinaryNormalRead < reads.indexOf(terrainTexturePrefix + "color:d"),
  );
  let splitPixels = 0;
  const splitShade: AcquireTerrainShade = async () => () => {};
  splitShade.composedPage = async (page) => {
    splitPixels = composedShadeSplit(page);
    assert(splitPixels > 0 && splitPixels < page.covered.length);
    assert.equal(splitPixels % page.side, 0);
    const head = shadeComposedTerrainPixels(page, 0, splitPixels);
    const tail = shadeComposedTerrainPixels(
      structuredClone(page),
      splitPixels,
      page.covered.length,
    );
    assert(head && tail);
    return finishComposedTerrainPage(page, mergeComposedTerrainPixels(head, tail));
  };
  const split = await bakeDynamicTerrain(
    source,
    input,
    readSector,
    cache,
    false,
    undefined,
    splitShade,
  );
  assert(splitPixels > 0);
  assert.deepEqual(split, baked);
  reads.length = 0;
  peakReads = 0;
  const center = await bakeDynamicTerrain(source, input, readSector, cache, true);
  assert.deepEqual(center, baked);
  const normalRead = reads.indexOf(firstNormal);
  assert(normalRead >= 0 && normalRead < reads.indexOf(terrainTexturePrefix + "color:d"));
  assert.equal(peakReads, streetTexturePlanning.centerTerrainLocalReadsInFlight);
  const mapsReady = Promise.withResolvers<void>();
  const beforeMaps = new (class extends DynamicTerrainSectorCache {
    override async read() {
      await mapsReady.promise;
      return cache.read();
    }
  })();
  reads.length = 0;
  peakReads = 0;
  const overlapped = bakeDynamicTerrain(
    source,
    input,
    readSector,
    beforeMaps,
    isolatedCenterTerrainPage,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert(reads.includes(terrainTexturePrefix + "color:a"));
  assert(reads.includes(terrainTexturePrefix + "height:a"));
  assert(
    peakReads <=
      streetTexturePlanning.centerTerrainLocalReadsInFlight -
        streetTexturePlanning.centerTerrainSectorMapReads,
  );
  mapsReady.resolve();
  assert.deepEqual(await overlapped, baked);
  rejectFirstColor = true;
  let rejected = false;
  const interrupted = bakeDynamicTerrain(source, input, readSector, cache, true);
  void interrupted.catch(() => {
    rejected = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(rejected, false);
  assert.equal(activeReads, 1);
  heldNormal.resolve();
  await assert.rejects(interrupted, /Required color read failed/);
  assert.equal(activeReads, 0);
});

test("a composed sector page preserves the local lane at zero auxiliary weight and uses the sector at full weight", async () => {
  const pixel = (...rgba: number[]) => ({ width: 1, height: 1, rgba: Uint8Array.from(rgba) });
  const index = pixel(0, 0, 0, 0);
  const weightMap = pixel(255, 0, 0, 0);
  const packed = pixel(255, 255, 255, 128);
  const local = pixel(255, 0, 0, 255);
  const sectorColor = pixel(0, 0, 255, 255);
  const sectorNormal = pixel(50, 200, 0, 255);
  let sectorAvailable = true;
  let surfaceGain = 1;
  const input = async (key: string) =>
    key.endsWith(":sector")
      ? sectorAvailable
        ? sectorColor
        : null
      : key.includes(":height:")
        ? packed
        : key.includes(":normal:")
          ? sectorNormal
          : local;
  const cache = new (class extends DynamicTerrainSectorCache {
    override async read() {
      return {
        sector: {
          index: "index",
          weights: "weights",
          tint: "",
          correction: "",
          rows: [
            {
              sx: 1,
              sy: 1,
              ox: 0,
              oy: 0,
              selector: 1,
              gain: 1,
              bias: 0,
              strength: 1,
              tint: undefined,
              normalGain: 1,
              pageAlphaGain: 1,
              surfaceGain,
              relief: undefined,
              color: "sector",
              normal: "sector-normal",
              height: "sector-height",
            },
          ],
        },
        index,
        weightMap,
        input,
      };
    }
  })();
  const vertex = (x: number, y: number) => [x, y, 0, 0, 0, 0, 1, 0, 0];
  const source = {
    control: {
      id: "dynamic-terrain:n00_e00_001_hd:0:0",
      sector: { origin: [0, 0] },
      fields: {
        primary: [1, 1, 0, 0],
        secondary: [1, 1, 0, 0],
        primaryMask: 15,
        reroute: [0, 0, 0, 0],
        maskUv: 3,
        maskSampling: 0,
        tintUv: 3,
        tintSampling: 1,
        tintMode: [1, 1, 1, 1],
      },
    },
    vertices: Float32Array.from([
      ...vertex(0, 0),
      ...vertex(1, 0),
      ...vertex(0, 1),
      ...vertex(1, 1),
    ]),
    triangles: Uint32Array.of(0, 1, 2, 1, 3, 2),
    bounds: [0, 0, 1, 1],
    colors: ["a", "b", "c", "d"],
    heights: ["a", "b", "c", "d"],
    gain: [1, 1, 1, 1],
    bias: [0, 0, 0, 0],
    strength: [1, 1, 1, 1],
    auxiliary: Uint8Array.of(0, 0, 0, 15),
    requireSector: true,
  } satisfies ComposedTerrainSource;
  const bake = () => bakeDynamicTerrain(source, input, async () => undefined, cache);
  const page = await bake();
  assert(page);
  assert.deepEqual(Array.from(page.rgba.slice(0, 4)), [255, 0, 0, 255]);
  assert(page.rgba.at(-4)! > 0 && page.rgba.at(-4)! < page.rgba.at(-2)!);
  source.auxiliary.fill(15);
  const full = await bake();
  assert(full);
  assert.deepEqual(Array.from(full.rgba.slice(-4)), [0, 0, 255, 255]);
  const blendSource = sectorTerrainPage("n01_e01_001_hd", 0, 0, [0, 0, 1, 1], "blend");
  assert(blendSource);
  const blend = await bakeDynamicTerrain(blendSource, input, async () => undefined, cache);
  assert(blend);
  assert.deepEqual(Array.from(blend.rgba.slice(0, 4)), [0, 0, 255, 128]);
  assert.equal(blend.detailNormal, undefined);
  // The dominant layer retains its authored gain for blending alpha.
  surfaceGain = 0.25;
  packed.rgba[3] = 192;
  const reducedBlend = await bakeDynamicTerrain(blendSource, input, async () => undefined, cache);
  assert.deepEqual(Array.from(reducedBlend!.rgba.slice(0, 4)), [0, 0, 255, 143]);

  const closeSource = sectorTerrainPage("n01_e01_001_hd", 0, 0, [0, 0, 1 / 16, 1 / 16], "close");
  assert(closeSource);
  const close = await bakeDynamicTerrain(closeSource, input, async () => undefined, cache);
  assert(close?.detailNormal);
  assert.deepEqual(Array.from(close.rgba.slice(0, 4)), [0, 0, 255, 255]);
  assert.deepEqual(Array.from(close.detailNormal.slice(0, 4)), [50, 200, 50, 200]);
  sectorAvailable = false;
  assert.equal(await bake(), null);
});

test("shared terrain inputs preserve exact image and mip bytes across worker handoff", () => {
  const rgba = Uint8ClampedArray.of(9, 8, 7, 6, 192, 128, 50, 19).subarray(4);
  const mip = { width: 1, height: 1, rgba: Uint8ClampedArray.of(1, 2, 3, 4) };
  const shared = shareTerrainInput({ width: 1, height: 1, rgba, authoredMips: [mip] });
  assert(shared.rgba.buffer instanceof SharedArrayBuffer);
  assert(shared.authoredMips?.[0].rgba.buffer instanceof SharedArrayBuffer);
  assert.deepEqual([...shared.rgba], [192, 128, 50, 19]);
  assert.deepEqual([...shared.authoredMips[0].rgba], [1, 2, 3, 4]);
  const reply = structuredClone(shared);
  assert.deepEqual([...reply.rgba], [...shared.rgba]);
  assert.equal(shareTerrainInput(shared).rgba, shared.rgba);
  assert.equal(rgba[0], 192);
});

test("automatic shared terrain work needs isolation and machine capacity", () => {
  const fast = { deviceMemory: 32, hardwareConcurrency: 16 };
  assert.equal(supportsSharedTerrainWork(fast, true), true);
  assert.equal(supportsSharedTerrainWork(fast, false), false);
  assert.equal(supportsSharedTerrainWork({ ...fast, hardwareConcurrency: 4 }, true), false);
  assert.equal(supportsSharedTerrainWork({ ...fast, deviceMemory: 2 }, true), false);
});

function layeredFixture(effect: number) {
  const data = new DataView(new ArrayBuffer(0x1800));
  const material = 0x20;
  const table = 0x60;
  const constants = 0x100;
  const reflection = 0x480;
  const textureSlots = 0x600;
  const reference = (at: number, offset: number) => data.setUint32(at, system + offset, true);
  const vector = (offset: number, values: readonly number[]) =>
    values.forEach((value, lane) => data.setFloat32(constants + offset + lane * 4, value, true));
  const key = (slot: number) => `0x${(slot + 1).toString(16).padStart(16, "0")}`;

  data.setUint32(material, effect, true);
  reference(material + 8, table);
  reference(table + 8, constants);
  reference(material + 0x20, reflection);
  reference(material + 0x10, textureSlots);
  data.setUint8(reflection + 1, 17);
  for (const [slot, hash] of layerProjectionBindingSlots) {
    data.setUint32(reflection + 8 + slot * 8, hash, true);
    data.setUint32(reflection + 12 + slot * 8, slot * 4, true);
  }
  for (let slot = 0; slot < 17; slot++) {
    const texture = 0x800 + slot * 0x80;
    const entry = texture + 0x40;
    reference(textureSlots + slot * 8, texture);
    reference(texture + 0x30, entry + 16);
    data.setBigUint64(entry, 6n, true);
    reference(entry + 16, entry + 5);
    data.setBigUint64(entry + 24, BigInt(slot + 1), true);
  }
  vector(dpmTerrainControls.primaryTransform, [128, 96, 0.25, -0.25]);
  vector(dpmTerrainControls.secondaryTransform, [2, 3, 0.1, 0.2]);
  vector(dpmTerrainControls.layerUv, [1, 1, 2, 1]);
  vector(dpmTerrainControls.maskAndTintSampling, [3, 0, 3, 0]);
  return { data, material, reflection, vector, key };
}

function pxmFixture(effect = parallaxUv3GroundEffect, atlas = false) {
  const { data, material, vector, key } = layeredFixture(effect);
  const read = (
    placement: Placement = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
  ) => terrainLayers(data, material, false, atlas, placement);
  vector(0x150, [1, 1, 1, 1]);
  vector(0x160, [1, 1, 1, 1]);
  vector(0x170, [1, 0.3, 1, 1]);
  vector(0x180, [1, 0, 0, 0]);
  vector(0x190, [0, 1, 1, 0]);
  return { read, vector, key, data };
}

test("a sector page is needed for either a routed layer or a painted fifth weight", () => {
  const channel = terrainSectorWeightChannel;
  const gpu = new DataView(new ArrayBuffer(256));
  const start = 192;
  gpu.setUint32(channel.vertexDescriptor, ((start / 2) << 8) | 0x26, true);
  const last = start + 2 * channel.packedColorBytes;
  gpu.setUint8(last + channel.blueByte, channel.firstNonzeroWeight - 1);
  gpu.setUint8(last + 3, 255);
  assert.equal(hasTerrainSectorWeight(gpu, 0, 3, [0, 0, 0, 0]), false);
  assert.equal(hasTerrainSectorWeight(gpu, 0, 3, [0, 0, 1, 0]), true);
  gpu.setUint8(last + channel.blueByte, channel.firstNonzeroWeight);
  assert.equal(hasTerrainSectorWeight(gpu, 0, 3, [0, 0, 0, 0]), true);
  assert.equal(hasTerrainSectorWeight(gpu, 0, 2), false);
});

test("mixed-frame uber terrain keeps the PXM tints and both UV transforms", () => {
  const { read, vector, key } = pxmFixture(uberGroundEffect, true);
  const controls = spxUv3StaticLayout;
  vector(controls.layerFrame, [1, 2, 2, 1]);
  vector(controls.sectorTintMode, [1, 1, 1, 1]);
  vector(controls.sectorTintScale, [3, 3.5, 2, 4]);
  vector(controls.sectorTintAmount, [1, 0.5, 1, 0]);
  vector(controls.vertexTintMode, [0, 0, 0, 0]);
  vector(controls.vertexTintScale, [3, 4, 2, 5]);
  vector(controls.grazingRoughness, [-0.25, 0.125, 0, 0.25]);
  const layer = read();
  assert.ok(layer?.parallax && layer.vertexTint && layer.tint);
  assert.deepEqual(layer.layerUV, [0, 1, 1, 0]);
  assert.deepEqual(layer.primary, [128, 96, 0.25, -0.25]);
  assert.deepEqual(layer.secondaryTransform?.slice(0, 2), [2, 3]);
  assert.equal(layer.maskUV, 3);
  assert.equal(layer.tint.texture, terrainTexturePrefix + "tint:" + key(16));
  assert.equal(layer.tint.uv, 3);
  assert.equal(layer.tint.inset, false);
  assert.equal(layer.tint.maskAlpha, true);
  assert.equal(layer.tint.repeat, true);
  assert.deepEqual(layer.tint.amount, [1, 0.5, 1, 0]);
  assert.deepEqual(layer.vertexTint.scale, [3, 4, 2, 5]);
  assert.equal(layer.vertexTint.beforeSector, true);
  assert.deepEqual(layer.vertexTint.invertAlpha, [0, 0, 0, 0]);
  assert.deepEqual(layer.grazingRoughness, [-0.25, 0.125, 0, 0.25]);

  vector(controls.maskAndTintUv, [3, 0, 3, 1]);
  assert.equal(read()?.tint?.repeat, undefined);
  assert.equal(read()?.tint?.inset, false);
  vector(controls.maskAndTintUv, [3, 0, 3, 2]);
  assert.equal(read()?.tint?.inset, true);
  assert.equal(read()?.tint?.repeat, undefined);
  vector(controls.sectorReroute, [0, 1, 0, 0]);
  assert.equal(read(), undefined);
});

test("surface normal sampling stays independent of the layer UVs, tint and height", () => {
  const { read, vector, key } = pxmFixture();
  const controls = terrainSurfaceNormal;
  vector(spxUv3StaticLayout.normalStrength, [1, 1, 2, 1]);
  vector(spxUv3StaticLayout.layerFrame, [1, 1, 1, 1]);
  vector(controls.transform, [1, 1.5, 0, -0.25]);
  vector(controls.strengths, [0, 1, 0.5, 1]);
  for (const sampler of [0, 1, 2]) {
    vector(controls.sampling, [3, sampler, 0, 0]);
    const terrain = read();
    assert.ok(terrain?.normals);
    assert.deepEqual(terrain.layerUV, [0, 0, 0, 0]);
    assert.deepEqual(terrain.surfaceNormal, {
      texture: terrainTexturePrefix + "normal:" + key(8),
      uv: 3,
      transform: [1, 1.5, 0, -0.25],
      strengths: [0, 1, 0.5, 1],
      repeat: sampler <= 0,
      inset: sampler > 1,
      usePrimary: false,
    });
    assert.deepEqual(terrain.normals.strength, [1, 1, 2, 1]);
  }
  vector(controls.transform, [Number.NaN, 1, 0, 0]);
  assert.equal(read()?.surfaceNormal, undefined);
  assert.ok(read()?.parallax);
});

test("fixed primary terrain samples the second UV in its original normal frame", () => {
  const { read, vector } = pxmFixture(fixedUVLandscapeEffect, true);
  vector(spxUv3StaticLayout.layerFrame, [1, 1, 1, 1]);
  vector(spxUv3StaticLayout.normalStrength, [1, 1, 1, 1]);
  vector(terrainSurfaceNormal.sampling, [2, 1, 0, 0]);
  vector(terrainSurfaceNormal.transform, [1, 1, 0, 0]);
  vector(terrainSurfaceNormal.strengths, [1, 1, 1, 1]);
  const result = read();
  assert.equal(result?.surfaceNormal?.usePrimary, true);
  assert.equal(result?.surfaceNormal?.uv, 2);
});

test("PXM retains layers with disabled texture tint but rejects malformed active tint", () => {
  const { read, vector } = pxmFixture();
  const amount = dpmTerrainControls.tintAmount - terrainParallaxControls.tintFieldShift;
  const layers = read();
  assert.ok(layers?.parallax && layers.vertexTint);
  assert.equal(layers.tint, undefined);
  assert.equal(layers.textures.length, 9);
  vector(amount, [0.5, 0, 0, 0]);
  assert.ok(read()?.tint);
  vector(amount, [Number.NaN, 0, 0, 0]);
  assert.equal(read(), undefined);
});

test("PXM samples the default atlas at the placed frequency and keeps signed roughness slopes", () => {
  for (const effect of [parallaxUv3GroundEffect, fixedUVLandscapeEffect]) {
    const { read, vector, data } = pxmFixture(effect, effect === fixedUVLandscapeEffect);
    const layout = spxUv3StaticLayout;
    vector(layout.layerFrame, [1, 1, 1, 1]);
    vector(layout.normalStrength, [1, 1, 1, 1]);
    const small = 0x1600;
    data.setUint32(0x60, system + small, true);
    const slot = 0x600 + layout.detailDefaultSlot * 8;
    vector(layout.detailSlices, [1, 1, 2, 3]);
    for (let i = 0; i < 4; i++)
      vector(layout.detailLayer + i * layout.detailLayerBytes, [0, 0.75, i + 2, i + 3]);
    const row = small + 2 * layout.detailRowBytes;
    data.setFloat32(row + layout.detailColorStrength, 0.25, true);
    data.setFloat32(row + layout.detailLowRoughness, -0.5, true);
    data.setFloat32(row + layout.detailHighRoughness, 0.125, true);
    assert.equal(read()?.detail, undefined); // A custom atlas must not silently become the default atlas.
    data.setBigUint64(slot, 0n, true);
    const surface = read({ position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [2, 1] });
    assert.ok(surface?.parallax && surface.detail);
    assert.deepEqual(surface.detail, {
      textures: [1, 1, 2, 3].map((i) => detailAtlasSlicePrefix + i),
      strength: [0, 0, 0.25, 0],
      normalStrength: [0.75, 0.75, 0.75, 0.75],
      roughnessLow: [0, 0, -0.5, 0],
      roughnessHigh: [0, 0, 0.125, 0],
      u: [4, 6, 8, 10],
      v: [6, 8, 10, 12],
    });
    vector(layout.detailLayer + 2 * layout.detailLayerBytes, [0, 0, 4, 5]);
    assert.equal(read()?.detail?.strength[2], 0);
    assert.equal(read()?.detail?.roughnessLow?.[2], 0);
    vector(layout.detailLayer + 2 * layout.detailLayerBytes, [1, 0, 4, 5]);
    assert.equal(read()?.detail?.strength[2], 0.25);
    vector(layout.detailSlices, [1, 1, layout.detailAtlasSliceCount, 3]);
    assert.ok(read()?.parallax);
    assert.equal(read()?.detail, undefined);
    vector(layout.detailSlices, [1, 1, 2, 3]);
    data.setFloat32(row + layout.detailLowRoughness, NaN, true);
    assert.ok(read()?.parallax);
    assert.equal(read()?.detail, undefined);
  }
});

test("PXM keeps signed relief controls separate from layer selection and normal gain", () => {
  const { read, vector } = pxmFixture();
  const { reliefScale, reliefBias } = terrainParallaxControls;
  const gain = [0.25, 0.5, 1, 0.125];
  const offset = [-0.25, 0.125, 0, -0.5];
  vector(reliefScale, gain);
  vector(reliefBias, offset);
  const layers = read();
  assert.ok(layers?.parallax);
  assert.deepEqual(layers.reliefScale, gain);
  assert.deepEqual(layers.reliefBias, offset);

  vector(reliefScale, [Number.NaN, 0, 0, 0]);
  const withoutGain = read();
  assert.ok(withoutGain);
  assert.equal(withoutGain.reliefScale, undefined);
  assert.deepEqual(withoutGain.reliefBias, offset);
});

test("atlas-backed DPM cells preserve four independent layers when the local tint is clamped", () => {
  const { data, material, vector, key } = layeredFixture(vertexBlendedGroundEffect);
  const read = (atlas = true) => terrainLayers(data, material, false, atlas, {} as Placement);
  vector(dpmTerrainControls.maskAndTintSampling, [3, 0, 1, 1]);
  vector(dpmTerrainControls.tintMode, [1, 1, 1, 1]);
  vector(dpmTerrainControls.tintAmount, [1, 1, 0.5, 0.75]);
  const surface = read();
  assert.ok(surface?.standaloneDpm);
  assert.equal(surface.maskUV, 3);
  assert.deepEqual(surface.layerUV, [0, 0, 1, 0]);
  assert.equal(surface.textures[0], terrainRgbWeightPrefix + key(2));
  assert.equal(surface.tint?.texture, terrainTexturePrefix + "tint:" + key(16));
  assert.equal(surface.tint?.uv, undefined);
  assert.equal(surface.tint?.inset, false);
  assert.ok(surface.sectorHeightBlend);
  assert.equal(read(false), undefined);
  vector(dpmTerrainControls.sectorReroute, [0, 0, 0.3, 0]);
  assert.equal(read(), undefined);
  vector(dpmTerrainControls.sectorReroute, [0, 0, 0, 0]);
  vector(dpmTerrainControls.maskAndTintSampling, [3, 0, 1, 0]);
  assert.equal(read(), undefined);
});

test("an atlas cell may repeat both mask and tint on UV3 only for local DPM layers", () => {
  const { data, material, vector, key } = layeredFixture(vertexBlendedGroundEffect);
  const read = (atlas = true) => terrainLayers(data, material, false, atlas, {} as Placement);
  vector(dpmTerrainControls.layerUv, [1, 2, 2, 1]);
  vector(dpmTerrainControls.maskAndTintSampling, [3, 0, 3, 0]);
  vector(dpmTerrainControls.tintMode, [1, 1, 1, 1]);
  vector(dpmTerrainControls.tintAmount, [1, 1, 0.5, 0.75]);
  const surface = read();
  assert.ok(surface?.standaloneDpm && surface.sectorHeightBlend);
  assert.deepEqual(surface.layerUV, [0, 1, 1, 0]);
  assert.equal(surface.maskUV, 3);
  assert.equal(surface.tint?.texture, terrainTexturePrefix + "tint:" + key(16));
  assert.equal(surface.tint?.repeat, true);
  assert.equal(read(false), undefined);
  vector(dpmTerrainControls.sectorReroute, [0, 0.25, 0, 0]);
  assert.equal(read(), undefined);
  vector(dpmTerrainControls.sectorReroute, [0, 0, 0, 0]);
  vector(dpmTerrainControls.layerUv, [1, 2, 3, 1]);
  assert.equal(read(), undefined);
  vector(dpmTerrainControls.layerUv, [1, 2, 2, 1]);
  vector(dpmTerrainControls.maskAndTintSampling, [3, 0, 3, 1]);
  assert.equal(read(), undefined);
});

test("standalone DPM materials use reflected UV3 weights and separate packed heights", () => {
  const { data, material, reflection, vector, key } = layeredFixture(dpmDfmUv3GroundEffect);
  vector(dpmTerrainControls.tintMode, [1, 1, 1, 1]);
  vector(dpmTerrainControls.tintAmount, [0, 0.13, 0.13, 0.13]);

  assert.equal(terrainLayers(data, material, false, false, {} as Placement), undefined);
  const read = () => terrainLayers(data, material, false, false, {} as Placement, "standalone-dpm");
  const layers = read();
  assert.ok(layers);
  assert.equal(layers.maskUV, 3);
  assert.equal(layers.standaloneDpm, true);
  assert.equal(layers.vertexBlend, true);
  assert.deepEqual(layers.layerUV, [0, 0, 1, 0]);
  assert.deepEqual(layers.primary, [128, 96, 0.25, -0.25]);
  assert.ok(layers.secondaryTransform);
  assert.deepEqual(layers.secondaryTransform.slice(0, 2), [2, 3]);
  assert.equal(layers.tint?.texture, terrainTexturePrefix + "tint:" + key(16));
  assert.equal(layers.tint?.repeat, true);
  assert.deepEqual(layers.textures, [
    terrainRgbWeightPrefix + key(2),
    ...[14, 12, 9, 13].map((slot) => terrainTexturePrefix + "color:" + key(slot)),
    ...[4, 0, 5, 1].map((slot) => terrainTexturePrefix + "height:" + key(slot)),
  ]);

  data.setUint32(material, vertexBlendedUv3GroundEffect, true);
  vector(dpmTerrainControls.maskAndTintSampling, [3, 0, 1, 1]);
  const primaryTint = read();
  assert.ok(primaryTint?.standaloneDpm && primaryTint.tint);
  assert.equal(primaryTint.tint.uv, undefined);
  assert.equal(primaryTint.tint.repeat, undefined);
  assert.equal(primaryTint.tint.inset, false);

  vector(dpmTerrainControls.maskAndTintSampling, [3, 0, 2, 1]);
  assert.equal(read(), undefined);
  vector(dpmTerrainControls.tintAmount, [0, 0, 0, 0]);
  assert.equal(read()?.standaloneDpm, true);
  assert.equal(read()?.tint, undefined);

  data.setUint32(reflection + 8 + 2 * 8, 0, true);
  assert.equal(read(), undefined);
  const maskBinding = layerProjectionBindingSlots.find(([slot]) => slot === 2);
  assert.ok(maskBinding);
  data.setUint32(reflection + 8 + 2 * 8, maskBinding[1], true);
  assert.equal(read()?.standaloneDpm, true);

  data.setUint32(material, vertexBlendedGroundEffect, true);
  vector(dpmTerrainControls.layerUv, [1, 1, 1, 1]);
  vector(dpmTerrainControls.maskAndTintSampling, [3, 0, 3, 0]);
  vector(dpmTerrainControls.tintAmount, [0, 0.3, 0.3, 0.3]);
  assert.equal(read()?.tint?.repeat, true);
  assert.deepEqual(read()?.layerUV, [0, 0, 0, 0]);

  vector(dpmTerrainControls.sectorReroute, [0, 0.25, 0, 0]);
  assert.equal(read(), undefined);
  vector(dpmTerrainControls.sectorReroute, [0, 0, 0, 0]);
  vector(dpmTerrainControls.maskAndTintSampling, [3, 1, 3, 0]);
  assert.equal(read(), undefined);
});

test("terrain edges use the nearest covered color and normal with row-major ties", () => {
  const covered = new Uint8Array([0, 0, 1, 0, 0, 0, 1, 0, 0]);
  const storage = new Uint8ClampedArray(38).fill(99);
  const normals = new Uint8Array(20).fill(42);
  const rgba = storage.subarray(1, 37);
  const detailNormal = normals.subarray(1, 19);
  const east = [3, 9, 27, 72],
    west = [215, 127, 39, 255];
  rgba.set(east, 8);
  rgba.set(west, 24);
  detailNormal.set([129, 1], 4);
  detailNormal.set([2, 254], 12);
  const image = finishComposedTerrainPage({ side: 3, covered }, { rgba, detailNormal });
  assert.ok(image);
  assert.equal(image.width, 3);
  assert.equal(image.height, 3);
  // The diagonal is equidistant. The east corner appeared first in the raster.
  for (let i = 0; i < covered.length; i++) {
    const chooseEast = i % 3 >= Math.floor(i / 3);
    assert.deepEqual([...rgba.subarray(i * 4, i * 4 + 4)], chooseEast ? east : west);
    assert.deepEqual(
      [...detailNormal.subarray(i * 2, i * 2 + 2)],
      chooseEast ? [129, 1] : [2, 254],
    );
    assert.equal(covered[i], 1);
  }
  assert.deepEqual([storage[0], storage[37], normals[0], normals[19]], [99, 99, 42, 42]);
});

test("terrain edges leave empty and complete pages alone and support color alone", () => {
  const rgba = new Uint8ClampedArray([1, 2, 3, 4, 10, 11, 12, 13, 20, 21, 22, 23, 30, 31, 32, 33]);
  const original = rgba.slice();
  for (const value of [0, 1]) {
    const covered = new Uint8Array(4).fill(value);
    const image = finishComposedTerrainPage({ side: 2, covered }, { rgba });
    assert.equal(image?.detailNormal, undefined);
    assert.deepEqual(rgba, original);
    assert.deepEqual(covered, new Uint8Array(4).fill(value));
  }
  const covered = new Uint8Array([0, 0, 1, 0]);
  assert.equal(finishComposedTerrainPage({ side: 2, covered }, null), null);
  finishComposedTerrainPage({ side: 2, covered }, { rgba });
  assert.deepEqual([...rgba], Array(4).fill([20, 21, 22, 23]).flat());
});

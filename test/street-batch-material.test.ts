import { expect, test } from "bun:test";
import { appendBatchTint, readBatchSurface } from "../src/explore/assets/street-batch-material";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { AppearanceBuilder } from "../src/explore/assets/street-mesh-types";
import { nativeBatchTintMaterial } from "../src/explore/foliage/street-vegetation";
import {
  diffuseBindingHash,
  foliageSpecBindingHash,
  materialBBindingHash,
  normalBindingHash,
  standardBatchLayout as layout,
  propBatchLayout,
} from "../src/explore/materials/street-material-constants";
import { combineBatchSurface } from "../src/explore/materials/street-texture-inputs.disk";
import {
  batchReliefPrefix,
  batchSurfacePrefix,
  type StreetTextureImage,
} from "../src/explore/terrain/street-terrain-material";
import { StreetWorld } from "../src/explore/world/street-world";

function fixture() {
  const data = new DataView(new ArrayBuffer(0x400));
  const constants = 0x300;
  const ref = (at: number, offset: number) => data.setUint32(at, system + offset, true);
  ref(layout.buffers, 0x40);
  ref(0x40, constants);
  ref(0x10, 0x80);
  ref(0x20, 0xc0);
  const set = (at: number, n: number) => data.setFloat32(constants + at, n, true);
  set(layout.strength, 0.75);
  set(layout.tintGain, 1.5);
  set(layout.normalGain, 0.5);
  set(layout.grazing, -0.25);
  set(layout.maskAmount, 1);
  set(layout.alternateMask, 0);
  const params = [
    foliageSpecBindingHash,
    normalBindingHash,
    materialBBindingHash,
    diffuseBindingHash,
  ];
  data.setUint8(0xc1, params.length);
  for (const [i, key] of params.entries()) {
    const slot = 4 - i;
    data.setUint32(0xc8 + i * 8, key, true);
    data.setUint32(0xcc + i * 8, slot * 4, true);
    const descriptor = 0x100 + i * 0x80;
    const entry = descriptor + 0x40;
    ref(0x80 + slot * 8, descriptor);
    ref(descriptor + 0x30, entry + 16);
    data.setBigUint64(entry, 6n, true);
    ref(entry + 16, entry + 5);
    data.setBigUint64(entry + 24, BigInt(slot), true);
  }
  const read = () => readBatchSurface(data, 0, layout.effect, layout.bucket);
  return { data, read, set, ref };
}

test("solid and cutout batch surfaces preserve their linear tint weights and named bindings", () => {
  const { read } = fixture();
  const batch = read()!;
  expect(batch).toEqual({
    affine: false,
    strength: 0.75,
    gain: 1.5,
    normalGain: 0.5,
    material: {
      spec: batchSurfacePrefix + "0x0000000000000002:0x0000000000000004",
      grazing: -0.25,
    },
  });
  const appearance: AppearanceBuilder = { spans: [], uv: [] };
  const vertices = [0, 1, 2, 66, 3, 4, 5, 66, 6, 7, 8, 66, 9, 10, 11, 66];
  appendBatchTint(batch, 2, 1, vertices, appearance);
  expect(appearance.packedVegetationTint).toBe(true);
  expect(appearance.terrainTintUV).toEqual([
    { first: 1, values: Float32Array.of(1.5, 0.75, 1.5, 0.75) },
  ]);
  expect(vertices).toEqual([
    0,
    1,
    2,
    66,
    3,
    4,
    5,
    nativeBatchTintMaterial,
    6,
    7,
    8,
    nativeBatchTintMaterial,
    9,
    10,
    11,
    66,
  ]);
});

test("opaque batches read their own mask and grazing offsets and use the affine tint stream", () => {
  const { data, set } = fixture();
  const prop = propBatchLayout;
  const read = () => readBatchSurface(data, 0, prop.effect, prop.bucket);
  expect(read()).toBeUndefined();
  set(prop.maskAmount, 1);
  set(prop.alternateMask, 0);
  set(prop.grazing, -0.375);
  expect(readBatchSurface(data, 0, prop.effect, layout.bucket)).toBeUndefined();
  expect(readBatchSurface(data, 0, layout.effect, prop.bucket)).toBeUndefined();
  set(layout.reliefScale, 0.2);
  const batch = read()!;
  expect(batch.material.spec.startsWith(batchReliefPrefix)).toBeFalse();
  expect(batch.material.reliefScale).toBeUndefined();
  expect(batch.affine).toBe(true);
  expect(batch.material.grazing).toBe(-0.375);
  const appearance: AppearanceBuilder = { spans: [], uv: [] };
  const vertices = [0, 1, 2, 66];
  appendBatchTint(batch, 1, 0, vertices, appearance);
  expect(appearance.instanceBaseColor).toBe("batch");
  expect(appearance.packedVegetationTint).toBeUndefined();
  expect(appearance.terrainTintUV?.[0].values).toEqual(Float32Array.of(1.5, 0.75));
  expect(vertices[3]).toBe(nativeBatchTintMaterial);
  data.setUint32(0xcc + 8, 4, true);
  expect(read()).toBeUndefined();
});

test("foreign layouts, malformed buffers and overlapping textures retain the fallback", () => {
  const { data, read, ref } = fixture();
  expect(readBatchSurface(data, 0, layout.effect, 0)).toBeUndefined();
  expect(readBatchSurface(data, 0, layout.effect + 1, layout.bucket)).toBeUndefined();
  expect(readBatchSurface(data, -1, layout.effect, layout.bucket)).toBeUndefined();
  for (const [key, value] of [
    [layout.strength, 1.01],
    [layout.tintGain, 0],
    [layout.normalGain, NaN],
    [layout.grazing, Infinity],
    [layout.maskAmount, 0],
    [layout.alternateMask, 1],
  ]) {
    const m = fixture();
    m.set(key, value);
    expect(m.read()).toBeUndefined();
  }
  ref(0x40, data.byteLength - 4);
  expect(read()).toBeUndefined();
  const duplicate = fixture();
  duplicate.data.setUint32(0xcc, 2 * 4, true);
  expect(duplicate.read()).toBeUndefined();
  const missing = fixture();
  missing.data.setUint32(0xc8, 0, true);
  expect(missing.read()).toBeUndefined();
});

function chain(byte: number): StreetTextureImage {
  return {
    width: 2,
    height: 1,
    rgba: Uint8ClampedArray.of(8, byte, 7, byte + 1, 8, byte + 2, 7, byte + 3),
    authoredMips: [{ width: 1, height: 1, rgba: Uint8ClampedArray.of(8, byte + 4, 7, byte + 5) }],
  };
}

test("batch mask and roughness upload as one linear two-channel texture with all mips", () => {
  const id = fixture().read()!.material.spec;
  const spec = chain(40);
  const image = combineBatchSurface(chain(10), spec)!;
  expect(spec).toEqual(chain(40));
  const uploads: unknown[][] = [];
  const world = Object.assign(Object.create(StreetWorld.prototype) as StreetWorld, {
    webgpuPreview: {
      acceptsStreamingSources: true,
      installRoadHeight: (...args: unknown[]) => uploads.push(args),
    },
    nativeTextureRecipes: new Map(),
    terrainPending: new Set([id]),
    terrainTextures: new Map(),
    terrainTextureSizes: new Map(),
    terrainTextureBytes: 0,
  });
  world.installTexture(id, image, false);
  expect(uploads).toEqual([
    [
      { webgl: null },
      [
        { width: 2, height: 1, channels: Uint8Array.of(11, 40, 13, 42) },
        { width: 1, height: 1, channels: Uint8Array.of(15, 44) },
      ],
      false,
      id,
    ],
  ]);
  expect(world.terrainTextureSizes.get(id)).toBe(6);
  expect(world.nativeTextureRecipes.get(world.terrainTextures.get(id)!)).toMatchObject({
    id,
    kind: "terrainRG",
    channel: 0,
  });
});

test("the standard batch retains tint and roughness when its optional height controls are invalid", () => {
  const { read, set } = fixture();
  const base = read()!.material;
  set(layout.reliefScale, 0.2);
  set(layout.reliefBias, -0.125);
  expect(read()!.material).toEqual({
    ...base,
    spec: batchReliefPrefix + "0x0000000000000002:0x0000000000000004",
    reliefScale: Math.fround(0.2),
    reliefBias: -0.125,
  });
  set(layout.reliefScale, Number.POSITIVE_INFINITY);
  expect(read()!.material).toEqual(base);
  set(layout.reliefScale, 0.2);
  set(layout.reliefBias, NaN);
  expect(read()!.material).toEqual(base);
});

test("a relieved batch keeps the linear blue channel in the base image and every authored mip", () => {
  const { read, set } = fixture();
  set(layout.reliefScale, 0.2);
  const id = read()!.material.spec;
  const surface = chain(10);
  surface.rgba[2] = 64;
  surface.rgba[6] = 192;
  surface.authoredMips![0].rgba[2] = 126;
  const image = combineBatchSurface(surface, chain(40))!;
  const uploads: unknown[][] = [];
  const world = Object.assign(Object.create(StreetWorld.prototype) as StreetWorld, {
    webgpuPreview: {
      acceptsStreamingSources: true,
      installTexture: (...args: unknown[]) => uploads.push(args),
    },
    nativeTextureRecipes: new Map(),
    terrainPending: new Set([id]),
    terrainTextures: new Map(),
    terrainTextureSizes: new Map(),
    terrainTextureBytes: 0,
  });
  world.installTexture(id, image, false);
  expect(uploads).toHaveLength(1);
  expect(uploads[0].slice(1, 6)).toEqual([
    {
      width: 2,
      height: 1,
      rgba: Uint8ClampedArray.of(11, 40, 64, 11, 13, 42, 192, 13),
      authoredMips: [{ width: 1, height: 1, rgba: Uint8ClampedArray.of(15, 44, 126, 15) }],
    },
    undefined,
    false,
    false,
    id,
  ]);
  expect(world.terrainTextureSizes.get(id)).toBe(12);
  expect(world.nativeTextureRecipes.get(world.terrainTextures.get(id)!)).toMatchObject({
    id,
    kind: "color",
    srgb: false,
    authoredMips: true,
  });
});

test("incompatible chains do not partially overwrite the first level", () => {
  const mask = chain(10);
  const broken = chain(40);
  broken.authoredMips![0].width = 2;
  expect(combineBatchSurface(mask, broken)).toBeNull();
  expect(combineBatchSurface(mask, { ...chain(40), authoredMips: [] })).toBeNull();
  expect(combineBatchSurface(mask, { ...chain(40), baseLevelOnly: true })).toBeNull();
  expect(combineBatchSurface(mask, { ...chain(40), rgba: new Uint8ClampedArray(4) })).toBeNull();
  expect(mask).toEqual(chain(10));
});

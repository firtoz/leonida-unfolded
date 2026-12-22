import { expect, test } from "bun:test";
import { appendBatchTint } from "../src/explore/assets/street-batch-material";
import { appendLayeredBatch, readLayeredBatch } from "../src/explore/assets/street-layered-batch";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { AppearanceBuilder } from "../src/explore/assets/street-mesh-types";
import { nativeLayeredBatchMaterial } from "../src/explore/foliage/street-vegetation";
import {
  layeredBatchLayout as layout,
  staticPropMaterialLayout as prop,
  layerOneDiffuseBindingHash,
  layerOneNormalBindingHash,
  layerOneMaterialABindingHash,
  layerOneMaterialBBindingHash,
  layerTwoDiffuseBindingHash,
  layerTwoNormalBindingHash,
  layerTwoMaterialABindingHash,
  layerTwoMaterialBBindingHash,
  layerControlBindingHash,
  dirtBindingHash,
  tintPaletteBindingHash,
} from "../src/explore/materials/street-material-constants";
import {
  batchInputs,
  batchBlocks,
  batchImage,
} from "../src/explore/materials/street-batch-textures";
import {
  authoredDiffusePrefix,
  terrainNormalPrefix,
  batchDetail,
  batchMasks,
  type StreetBlockTexture,
} from "../src/explore/terrain/street-terrain-material";

function layered() {
  const data = new DataView(new ArrayBuffer(0x1000));
  const gpu = new DataView(new ArrayBuffer(0x200));
  const ref = (address: number, target: number) => data.setUint32(address, system + target, true);
  const field = (offset: number, value: number) => data.setFloat32(0xc00 + offset, value, true);
  ref(layout.buffers, 0x40);
  ref(0x40, 0xc00);
  ref(0x10, 0x80);
  ref(0x20, 0x100);
  const hashes = [
    layerOneDiffuseBindingHash,
    layerOneNormalBindingHash,
    layerOneMaterialBBindingHash,
    layerOneMaterialABindingHash,
    layerControlBindingHash,
    layerTwoDiffuseBindingHash,
    layerTwoMaterialABindingHash,
    layerTwoNormalBindingHash,
    layerTwoMaterialBBindingHash,
    dirtBindingHash,
  ];
  data.setUint8(0x101, hashes.length);
  for (const [i, hash] of hashes.entries()) {
    const slot = i + 1;
    data.setUint32(0x108 + i * 8, hash, true);
    data.setUint32(0x10c + i * 8, slot * 4, true);
    const descriptor = 0x200 + i * 0x80,
      entry = descriptor + 0x40;
    ref(0x80 + slot * 8, descriptor);
    ref(descriptor + 0x30, entry + 16);
    data.setBigUint64(entry, 6n, true);
    ref(entry + 16, entry + 5);
    data.setBigUint64(entry + 24, BigInt(slot), true);
  }
  for (const at of layout.unitFields) field(at, 1);
  field(prop.layerWeightPower, layout.layerPower);
  field(prop.secondaryUvSelector, 2);
  field(layout.controlUv, 2);
  field(layout.dirtGainOffset, layout.dirtGain);
  field(layout.dirtContrastOffset, layout.dirtContrast);
  field(layout.grazing, -0.3);
  field(layout.secondGrazing, -0.3);
  field(layout.normalGain, 1);
  gpu.setUint32(prop.baseColorDescriptor, (0x80 << 8) | 0x26, true);
  gpu.setUint32(prop.layerWeightDescriptor, (0x88 << 8) | 0x26, true);
  gpu.setUint32(prop.secondaryUvDescriptor, (0x90 << 8) | 0x42, true);
  gpu.setFloat32(0x7c, 1, true);
  gpu.setBigUint64(0x100, 0xffffffffffffffffn, true);
  gpu.setUint8(0x110, 180);
  gpu.setFloat32(0x124, 0.25, true);
  gpu.setFloat32(0x128, -0.75, true);
  const read = () => readLayeredBatch(data, 0, gpu, 0, 2, "0x0000000000000001");
  return { data, gpu, read, field };
}

test("affine coatings carry UV1, vertex weight, and both ordered texture arrays", () => {
  const { read } = layered();
  const result = read()!;
  const detail = batchInputs(result.bump)!;
  const masks = batchInputs(result.material.spec)!;
  expect(detail.format).toBe("bc1");
  expect(masks.format).toBe("bc7");
  const key = (i: number) => "0x" + i.toString(16).padStart(16, "0");
  const raw = (i: number) => terrainNormalPrefix + key(i);
  const color = (i: number) => authoredDiffusePrefix + key(i);
  expect(detail.sources).toEqual([raw(2), raw(4), raw(5), color(6), raw(8), raw(7)]);
  expect(masks.sources).toEqual([raw(3), raw(9), color(10)]);
  expect(batchInputs(result.bump + ":extra")).toBeUndefined();
  expect(batchInputs(result.material.spec.replace("0x", "raw:"))).toBeUndefined();
  const appearance: AppearanceBuilder = { spans: [], uv: [] };
  const vertices = Array(16).fill(0);
  appendLayeredBatch(result, 2, 1, vertices, appearance);
  expect(vertices.filter((_, i) => i % 4 === 3)).toEqual([
    0,
    nativeLayeredBatchMaterial,
    nativeLayeredBatchMaterial,
    0,
  ]);
  expect(appearance.terrainTintUV).toEqual([
    { first: 1, values: Float32Array.of(0, 0.25, -0.75, 0) },
  ]);
  expect(appearance.terrainColors).toEqual([
    { first: 1, values: Uint8Array.of(180, 0, 0, 0, 0, 0, 0, 0) },
  ]);
  expect(appearance.instanceBaseColor).toBe("layeredBatch");
  appendBatchTint(
    { affine: true, gain: 1, strength: 1, normalGain: 1, material: { spec: "mask", grazing: 0 } },
    1,
    0,
    vertices,
    appearance,
  );
  expect(appearance.instanceBaseColor).toBe("layeredBatch");
});
test("partial or differently authored two-layer props stay on their previous path", () => {
  const { read, field, data, gpu } = layered();
  expect(read()).toBeDefined();
  field(layout.controlUv, 1);
  expect(read()).toBeUndefined();
  field(layout.controlUv, 2);
  gpu.setUint8(0x106, 80);
  expect(read()).toBeUndefined();
  gpu.setUint8(0x106, 255);
  gpu.setFloat32(0x12c, NaN, true);
  expect(read()).toBeUndefined();
  gpu.setFloat32(0x12c, 1, true);
  data.setUint32(0x108 + 9 * 8, tintPaletteBindingHash, true);
  expect(read()).toBeUndefined();
  data.setUint32(0x108 + 9 * 8, dirtBindingHash, true);
  expect(read()).toBeDefined();
  data.setUint32(0x40, system + 0xffc, true);
  expect(read()).toBeUndefined();
});

test("a large decoded batch starts at a common authored mip and rejects invalid tails", () => {
  const base = { width: 1024, height: 1024, rgba: new Uint8ClampedArray(1024 * 1024 * 4) };
  const mip = { width: 512, height: 512, rgba: new Uint8ClampedArray(512 * 512 * 4).fill(42) };
  const array = Array(batchDetail.count).fill({ ...base, authoredMips: [mip] });
  const smaller = batchImage(array);
  expect(smaller?.width).toBe(mip.width);
  expect(smaller?.height).toBe(mip.height * batchDetail.count);
  expect(smaller?.rgba.at(-1)).toBe(42);
  expect(batchImage(Array(batchDetail.count).fill(base))).toBeNull();
  const one = { width: 1, height: 1, rgba: new Uint8ClampedArray(4) };
  expect(batchImage(Array(batchMasks.count).fill({ ...one, authoredMips: [one] }))).toBeNull();
});

test("array mip order and size agree across block and decoded uploads", () => {
  for (const { format, count } of [batchDetail, batchMasks]) {
    const length = format === "bc1" ? 8 : 16;
    const inputs: StreetBlockTexture[] = Array.from({ length: count }, (_, i) => ({
      format,
      levels: [8, 4].map((side, level) => ({
        width: side,
        height: side,
        blocks: new Uint8Array((side / 4) ** 2 * length).fill(i + 10 * level),
      })),
    }));
    const merged = batchBlocks(inputs, format)!;
    expect(merged.format).toEqual(format);
    expect(merged.levels[0].blocks.byteLength).toBe(length * count * 4);
    for (let i = 0; i < count; i++) expect(merged.levels[1].blocks[length * i]).toBe(10 + i);
    expect(batchBlocks([...inputs, null], format)).toBeNull();
    inputs[0].levels[0].tileLayout = "bc1Page";
    expect(batchBlocks(inputs, format)).toBeNull();
    inputs[0].levels.shift();
    expect(batchBlocks(inputs, format)).toBeNull();
    const images = Array.from({ length: count }, (_, i) => ({
      width: 2,
      height: 2,
      rgba: new Uint8ClampedArray(16).fill(i),
      authoredMips: [{ width: 1, height: 1, rgba: new Uint8ClampedArray(4).fill(i + 4) }],
    }));
    const fallback = batchImage(images)!;
    expect(fallback.height).toBe(count * 2);
    expect(fallback.authoredMips?.[0].height).toBe(count);
    expect(fallback.authoredMips?.[0].rgba.at(-1)).toBe(count + 3);
    images[1].authoredMips[0].height = 2;
    expect(batchImage(images)).toBeNull();
  }
});

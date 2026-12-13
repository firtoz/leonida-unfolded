import { expect, test } from "bun:test";
import { lightDirection, plantWindField } from "../src/explore/lighting/street-conditions";
import { streetLighting } from "../src/explore/lighting/street-lighting";
import {
  readGrassCoverageGain,
  readGrassNormalParameters,
} from "../src/explore/assets/street-mesh-layer-materials";
import { appendGrassMaterial, bladeBend } from "../src/explore/assets/street-grass-material";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { AppearanceBuilder } from "../src/explore/assets/street-mesh-types";
import { encodeBranchWind, readBranchWind } from "../src/explore/foliage/street-branch-wind";
import {
  branchWindEncoding,
  grassWindEncoding,
  treeWindLayout as layout,
} from "../src/explore/foliage/street-wind-constants";
import { grassBatchWindEffect } from "../src/explore/materials/street-material-constants";
import { untileStreetMotionField } from "../src/explore/foliage/street-motion-field.disk";
import { nativePackedTintMaterial } from "../src/explore/foliage/street-vegetation";

test("manual exposure uses photographic stops and leaves solar energy unchanged", () => {
  const stock = streetLighting(600);
  expect(stock.filmGain).toBe(0);
  for (const [exposure, gain] of [
    [-1, 0.5],
    [0, 1],
    [2, 4],
  ]) {
    const adjusted = streetLighting(600, 0.55, undefined, { exposure });
    expect(adjusted.filmGain).toBe(gain);
    expect(adjusted.sunlight).toEqual(stock.sunlight);
    expect(adjusted.skyLight).toEqual(stock.skyLight);
    expect(adjusted.groundLight).toEqual(stock.groundLight);
  }
});

test("scene conditions are opt-in and bearings run clockwise from north", () => {
  expect(plantWindField([90, 0])).toBeUndefined();
  expect(lightDirection([0, 0])).toEqual([0, 1, 0]);
  expect(plantWindField([270, 50])![0]).toBeCloseTo(-0.5, 9);
  const stock = streetLighting(600);
  expect(stock.plantWind).toBeUndefined();
  expect(stock.plantWindPhase).toBeUndefined();
  expect(streetLighting(600, 0.65, undefined, { windPhase: 9 }).plantWindPhase).toBeUndefined();
  expect(
    streetLighting(600, 0.65, undefined, { wind: [180, 20], windPhase: 0 }).plantWindPhase,
  ).toBe(0);
  expect(stock.wetness).toEqual(0);
  const configured = streetLighting(600, 0.65, undefined, {
    sun: [130.48, 29.06],
    wind: [285.422, 90.25],
    wetness: 42,
  });
  expect(configured.sunDirection[0]).toBeCloseTo(0.664878, 5);
  expect(configured.sunDirection[1]).toBeCloseTo(-0.567458, 5);
  expect(configured.sunDirection[2]).toBeCloseTo(0.485725, 5);
  expect(configured.plantWind![0]).toBeCloseTo(-0.87, 4);
  expect(configured.plantWind![1]).toBeCloseTo(0.24, 4);
  expect(configured.wetness).toBe(0.42);
});

function branchInput() {
  const root = layout.headerBytes,
    first = root + layout.rootBytes;
  const bytes = new Uint8Array(first + layout.stride);
  const d = new DataView(bytes.buffer);
  d.setUint32(0, layout.magic);
  d.setUint32(8, layout.rootTag, true);
  d.setUint32(12, layout.rootBytes, true);
  d.setUint32(24, layout.branchTag, true);
  d.setUint32(28, layout.stride, true);
  d.setUint32(root + layout.countOffset, 1, true);
  d.setBigUint64(root + layout.arrayReferenceOffset, BigInt(layout.arrayBlock), true);
  for (const at of [first, root + layout.defaultOffset]) {
    d.setFloat32(at + layout.length, 1, true);
    d.setUint32(at + layout.selector, at === first ? 2 : 6, true);
    d.setUint16(at + layout.projectedGain, 0x4338, true);
    d.setUint16(at + layout.response, at === first ? 0x3599 : 0x3c00, true);
    d.setFloat32(at + layout.axisX, 1, true);
    d.setFloat32(at + layout.axisY + 4, 1, true);
    d.setFloat32(at + layout.heightRow + 8, 1, true);
  }
  return { bytes, first, d };
}
test("wind reads the default branch after the authored rows and pins root vertices", () => {
  const { bytes } = branchInput();
  const links = readBranchWind(bytes)!;
  expect(links.length).toBe(2);
  expect(links[0].gain).toBeCloseTo(3.609375 * 0.349853515625, 7);
  expect(links[1].gain).toBe(3.609375);
  const appearance: AppearanceBuilder = {
    spans: [],
    uv: [],
    windLinks: [{ first: 0, indices: Uint8Array.of(0, 0, 1) }],
  };
  const vertices = [0, 0, 0, 66, 0, 0, 1, 66, 0, 0, 1, 66];
  encodeBranchWind(vertices, appearance, links);
  const tint = appearance.terrainColors![0].values;
  const slope = appearance.decalOpacity![0].values;
  expect([tint[3], slope[0]]).toEqual([0, 0]);
  expect(vertices[3]).toBe(branchWindEncoding.material);
  expect(tint[7]).toBeGreaterThan(0);
  expect(slope[1]).toBeGreaterThan(slope[0]);
  expect(tint[11]).not.toBe(tint[7]);
});
test("motion links retain both phase bytes through a float vertex upload", () => {
  const links = readBranchWind(branchInput().bytes)!;
  const appearance: AppearanceBuilder = {
    uv: [],
    spans: [],
    windLinks: [{ first: 0, indices: Uint8Array.of(0, 1), phase: Uint8Array.of(19, 0, 255, 255) }],
  };
  const vertices = [0, 0, 0, 66, 0, 0, 1, 66];
  encodeBranchWind(vertices, appearance, links);
  const encoded = new Float32Array(vertices);
  const words = new Uint32Array(encoded.buffer);
  expect(Number.isFinite(encoded[3]) && Number.isFinite(encoded[7])).toBe(true);
  expect(words[3]).toBe(0xbf001300);
  expect(words[7]).toBe(0xc0ffff01);
});

test("wind field retains BGRA channels across tile seams and the last partial tile", () => {
  const source = new Uint8Array(512 * 544 * 4);
  for (const [offset, n] of [
    [0, 1],
    [1023, 2],
    [1024, 3],
    [512 * 512, 1],
  ]) {
    source.set([n, 111, 189, 255], offset * 4);
  }
  const out = untileStreetMotionField(source);
  expect(out.length).toBe(512 * 513 * 4);
  for (const [x, y, n] of [
    [0, 0, 1],
    [31, 31, 2],
    [32, 0, 3],
    [0, 512, 1],
  ]) {
    const offset = (512 * y + x) * 4;
    expect([...out.slice(offset, offset + 4)]).toEqual([n, 111, 189, 255]);
  }
});

test("wind packing preserves every vertex in a span with mixed material attributes", () => {
  const links = readBranchWind(branchInput().bytes)!;
  for (const indices of [Uint8Array.of(0, 0), Uint8Array.of(0, 2)]) {
    const appearance: AppearanceBuilder = { spans: [], uv: [], windLinks: [{ first: 1, indices }] };
    const ordinary = branchWindEncoding.ordinaryMaterial;
    const vertices = [
      0,
      0,
      0,
      ordinary,
      0,
      0,
      1,
      ordinary,
      0,
      0,
      1,
      indices[1] === 0 ? nativePackedTintMaterial : ordinary,
    ];
    const before = [...vertices];
    encodeBranchWind(vertices, appearance, links);
    expect(vertices).toEqual(before);
    expect(appearance.terrainColors).toBeUndefined();
    expect(appearance.decalOpacity).toBeUndefined();
  }
});
test("truncated, linked and invalid branch records leave the plant rigid", () => {
  const { bytes, d, first } = branchInput();
  expect(readBranchWind(bytes.subarray(0, first))).toBeUndefined();
  d.setUint8(first + layout.parentCount, 1);
  expect(readBranchWind(bytes)).toBeUndefined();
  d.setUint8(first + layout.parentCount, 0);
  d.setFloat32(first + layout.axisY, 1, true);
  expect(readBranchWind(bytes)).toBeUndefined();
});
test("static and bending batches resolve the correct coverage, normals and roughness", () => {
  const input = new ArrayBuffer(324);
  const data = new DataView(input);
  data.setUint32(8, system + 32, true);
  data.setUint32(32, system + 64, true);
  const set = (offset: number, value: number) => data.setFloat32(64 + offset, value, true);
  set(0x2c, 2);
  set(0x74, 1);
  set(0x7c, 0.5);
  set(0xc0, -0.25);
  set(0xb0, 0.625);
  set(0xb8, 1);
  set(0x100, 0.125);
  expect(readGrassNormalParameters(data, 0, false)).toEqual({ scale: 2, mix: 1, grazing: -0.25 });
  expect(readGrassCoverageGain(data, 0, false)).toBe(0.5);
  expect(readGrassNormalParameters(data, 0, true)).toEqual({
    scale: 2,
    mix: 0.625,
    grazing: 0.125,
  });
  expect(readGrassCoverageGain(data, 0, true)).toBe(1);

  const short = new DataView(input, 0, 320);
  expect(readGrassNormalParameters(short, 0, true)).toBeUndefined();
  expect(readGrassNormalParameters(short, 0, false)?.grazing).toBe(-0.25);
  set(0x74, Number.NaN);
  set(0x7c, -1);
  expect(readGrassNormalParameters(data, 0, false)).toBeUndefined();
  expect(readGrassCoverageGain(data, 0, false)).toBeUndefined();
});
test("a blade carries its material rate, green seed and height-dependent phase independently", () => {
  const data = new DataView(new ArrayBuffer(320));
  const gpu = new DataView(new ArrayBuffer(320));
  data.setUint32(8, system + 24, true);
  data.setUint32(24, system + 64, true);
  gpu.setUint32(4, (96 << 8) | 0x26, true);
  gpu.setUint8(192 + 1, 211);
  gpu.setUint8(192 + 2, 0);
  gpu.setUint8(196 + 2, 148);
  gpu.setUint8(200 + 2, 255);
  data.setFloat32(64 + 0x94, 1, true);
  data.setFloat32(64 + 0x9c, 0.1, true);
  for (const [rate, shift] of [
    [15, 0.1],
    [7, 0.4],
    [11, 0.1],
  ]) {
    data.setFloat32(64 + 0x8c, rate, true);
    data.setFloat32(64 + 0x98, shift, true);
    const appearance: AppearanceBuilder = { uv: [], spans: [], authoredTreeNormals: true };
    const vertices = [0, 0, 0, 66, 0, 0, 0.5, 66, 0, 0, 1, 66];
    appendGrassMaterial(data, gpu, 0, grassBatchWindEffect, 0, 3, 0, vertices, appearance);
    const values = appearance.terrainColors![0].values;
    expect(Array.from(values.slice(0, 4))).toEqual([rate, 211, 0, 0]);
    expect(values[4]).toBe(rate);
    expect(values[8]).toBe(rate);
    expect(Array.from(appearance.decalOpacity![0].values)).toEqual([
      Math.round(255 * shift),
      Math.round((255 - 148) * shift),
      0,
    ]);
  }
});

test("packed grass bend keeps the authored tint weight and the root in place", () => {
  expect(bladeBend(0, 0)).toBe(0);
  expect(bladeBend(1, 0.1)).toBe(1);
  expect(bladeBend(0.5, 0.1)).toBeCloseTo(0.55 / 0.6, 8);
  const data = new DataView(new ArrayBuffer(320)),
    gpu = new DataView(new ArrayBuffer(320));
  data.setUint32(8, system + 24, true);
  data.setUint32(24, system + 64, true);
  data.setFloat32(64 + 0xbc, 0.4, true);
  data.setFloat32(64 + 0x94, 1, true);
  data.setFloat32(64 + 0x9c, 0.1, true);
  gpu.setUint32(4, (96 << 8) | 0x26, true);
  gpu.setUint32(0x30, (100 << 8) | 0x26, true);
  gpu.setUint8(192 + 4 + 2, 255);
  gpu.setUint8(200 + 4, 204);
  for (const enabled of [false, true]) {
    const appearance: AppearanceBuilder = { uv: [], spans: [], authoredTreeNormals: enabled };
    const vertices = [0, 0, 0, 66, 0, 0, 1, 66];
    appendGrassMaterial(data, gpu, 0, grassBatchWindEffect, 0, 2, 0, vertices, appearance);
    expect(appearance.terrainTintUV![0].values[2]).toBeCloseTo(0.8, 5);
    expect(appearance.terrainTintUV![0].values[3]).toBeCloseTo(0.4, 5);
    expect(vertices[7]).toBe(enabled ? grassWindEncoding.tinted : nativePackedTintMaterial);
    if (enabled) {
      expect(appearance.terrainColors![0].values[3]).toBe(0);
      expect(appearance.terrainColors![0].values[7]).toBe(128);
    } else expect(appearance.terrainColors).toBeUndefined();
  }
});

import { expect, test } from "bun:test";
import { readRoomMaterial } from "../src/explore/assets/street-drawable-materials";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { AppearanceBuilder } from "../src/explore/assets/street-mesh-types";
import { roomMaterialLayouts } from "../src/explore/materials/street-material-constants";

function roomFixture(surface: number[] = []) {
  const data = new DataView(new ArrayBuffer(0xb00));
  const gpu = new DataView(new ArrayBuffer(0x100));
  const point = (at: number, offset: number) => data.setUint32(at, system + offset, true);
  point(8, 0x40);
  point(0x40, 0x600);
  const write = (at: number, ...values: number[]) =>
    values.forEach((value, i) => data.setFloat32(0x600 + at + i * 4, value, true));
  point(0x10, 0x50);
  point(0x20, 0x100);
  data.setUint8(0x101, 2 + surface.length);
  for (const [i, parameter] of [0x17d3b5c2, 0x6994ef3f, ...surface].entries()) {
    const texture = 0x200 + i * 0x40;
    const entry = 0x900 + i * 0x20;
    data.setUint32(0x108 + 8 * i, parameter, true);
    data.setUint32(0x10c + 8 * i, i * 4, true);
    point(0x50 + 8 * i, texture);
    point(texture + 0x30, entry + 16);
    data.setBigUint64(entry, 6n, true);
    point(entry + 16, entry + 5);
    data.setBigUint64(entry + 24, BigInt(i + 1), true);
  }
  for (const [at, offset, format] of [
    [0x34, 0xa0, 0x26],
    [0x38, 0xb0, 0x42],
    [0x3c, 0xc0, 0x42],
    [0x48, 0xd0, 0x27],
  ])
    gpu.setUint32(at, ((offset / 2) << 8) | format, true);
  new Uint8Array(gpu.buffer, 0xa0, 4).set([0, 64, 72, 26]);
  gpu.setFloat32(0xb0, 0.5, true);
  gpu.setFloat32(0xc0, 1, true);
  gpu.setUint32(0xd0, (3 << 30) | (512 << 20) | (512 << 10) | 1023, true);
  const appearance: AppearanceBuilder = { uv: [], spans: [] };
  const read = (effect: number) =>
    readRoomMaterial(
      data,
      gpu,
      0,
      0,
      0,
      1,
      0,
      appearance,
      { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
      new Int16Array([0, 0, 32767]),
      roomMaterialLayouts.get(effect)!,
    );
  return { read, write, appearance, gpu, data };
}

test("each room effect accepts its own layout and retains the pane's projection inputs", () => {
  for (const [effect, start, opacity, mode, control] of [
    [0x281e9287, 0x148, 0x164, 0x16c, 0x18c],
    [0x4dbcaecb, 0x158, 0x174, 0x17c, 0x19c],
    [0xb77d4c90, 0x118, 0x130, 0x138, 0],
  ]) {
    const { read, write, appearance } = roomFixture();
    write(start, -1, 2, 1, 2.5, 1, 0.25);
    write(opacity, 0.5);
    write(mode, 1);
    if (control) write(control, 1);
    expect(read(effect)).toEqual({
      colorCube: "0x0000000000000001",
      projected: "0x0000000000000002",
      parameters: [-1, 2, 0.25, 0.5],
    });
    expect(Array.from(appearance.road![0].weights)).toEqual([0, 64, 72, 26]);
    expect(appearance.terrainTintUV![0].values[0]).toBe(1);
    expect(appearance.terrainTangents).toHaveLength(1);
    expect(appearance.terrainSecondaryTangents).toHaveLength(1);
  }
});

const layeredSurface = [
  0x633aef4d, 0x346394ea, 0x7d4f12e2, 0x3c4af3d4, 0x2bb2ede8, 0x4d56d7fe, 0x58b6e707, 0xfa0446c7,
];

test("room lighting, coating UVs and tangents follow each layered material layout", () => {
  for (const [effect, start, opacity, emission, strength, tintMask] of [
    [0x281e9287, 0x148, 0x164, 0x108, 0x4c, 0xec],
    [0x6d8b28b2, 0x148, 0x164, 0x108, 0x4c, 0xec],
    [0x4dbcaecb, 0x158, 0x174, 0x11c, 0x54, 0x100],
  ]) {
    const { read, write, gpu, appearance } = roomFixture(layeredSurface);
    write(start, 1, 1, 1, 2, 1, 0.5);
    write(opacity - 4, 2, 0.5, 7, 1, 0, 2, 0, 1.125, 0, 1, 1, 1, 0, 0, 0.75);
    write(emission, 5);
    write(0x18, 1, 1);
    write(strength, 0.75, 0.25, 2, 3, 4);
    write(tintMask, 0.875);
    write(start - 0x28, 4, 3, 2, 0.25, 0.125, 0, 0.75, 1, 0.5, -0.125);
    gpu.setUint32(0x40, ((0xe0 / 2) << 8) | 0x42, true);
    gpu.setUint32(0x10, ((0xe8 / 2) << 8) | 0x42, true);
    gpu.setFloat32(0xe8, -1.5, true);
    gpu.setFloat32(0xec, 3.25, true);
    gpu.setUint32(0x2c, ((0xf0 / 2) << 8) | 0x27, true);
    gpu.setUint32(0xf0, (3 << 30) | (512 << 20) | (1023 << 10) | 512, true);
    const surface = read(effect)?.optics;
    expect(surface?.lightCube).toBe("0x0000000000000003");
    expect(surface?.normal).toBe("0x0000000000000009");
    expect(surface?.coatingTint).toBe("0x000000000000000a");
    expect(surface?.textures.map((k) => k.slice(-1))).toEqual(["4", "5", "6", "7", "8"]);
    expect(surface?.density).toEqual([0.125, 1, 0.5, 0.75]);
    expect(surface?.absorption).toEqual([4, 3, 2, 7]);
    expect(surface?.emission).toEqual([5, 2, 2, 0.25]);
    expect(surface?.refraction).toEqual([1.125, 0.75]);
    expect(surface?.response).toEqual([0, 1, 0.75, 0.875]);
    expect(surface?.coating).toEqual([1, 3, 4, 0.25]);
    expect(surface?.baseSecondary).toBe(false);
    expect(surface?.uvBounds?.slice(0, 2)).toEqual([-1.5, 3.25]);
    const frame = appearance.terrainControls![0].values[0];
    // The two source directions have ten bits per component.
    expect(Math.abs((frame & 0x7fff) / 0x7fff - 0.75)).toBeLessThan(1 / 1023);
    expect(appearance.terrainTangents![0].values[0]).toBeGreaterThan(32760);
    expect(appearance.terrainTangents![0].values[3]).toBe(0);
  }
});

test("a constant control shapes interpolated coating coverage without an extra texture", () => {
  const { read, write, data } = roomFixture([...layeredSurface, 0x38ebcdb3]);
  write(0x148, 1, 1, 1, 2, 1, 0.5);
  write(0x160, 2, 0.5, 7, 1, 0, 2, 0, 1.125, 0, 1, 1, 1, 0, 0, 0.75);
  write(0x4c, 1, 0, 1, 1, 1);
  write(0x80, 0, 0, 1, 0, 0.5, 0, 1, 0.125);
  data.setBigUint64(0x900 + 10 * 0x20 + 24, 0xc15d09760dac448en, true);
  const surface = read(0x281e9287)?.optics;
  expect(surface?.coverage).toEqual([1 + 127 / 255, 4, 1, 0.125]);
  expect(surface?.coatingTint).toBeUndefined();
  write(0x7c, 1);
  expect(read(0x281e9287)?.optics?.coverage?.[0]).toBeCloseTo(2 - 127 / 255, 6);
  write(0x90, Number.NaN);
  expect(read(0x281e9287)?.optics).toBeUndefined();
});

test("single panes use the base surface and distinguish neutral and disabled refraction", () => {
  const { read, write, gpu } = roomFixture([
    0x633aef4d, 0xc8e8c282, 0x739e3d0d, 0xc6f46e79, 0x1e77bf4c,
  ]);
  write(0x118, 1, 1, 1, 2, 1, 0.5);
  write(0x130, 0.5, 7, 1, 0.875, 2, 0, 1.125, 0, 1, 0, 0);
  write(0x18, 4);
  write(0x50, 0.5);
  write(0xac, 1);
  write(0xf0, 2, 3, 4, 0, 0.25, 0, 0, 1, 0.5, -0.1);
  gpu.setUint32(0, 0x4042, true);
  gpu.setUint32(8, ((0x88 / 2) << 8) | 0x21, true);
  gpu.setUint32(0x88, 0x80000000 | (512 << 10) | 512, true);
  const disabled = read(0xb77d4c90)?.optics;
  expect(disabled?.coating).toBeUndefined();
  expect(disabled?.normal).toBe("0x0000000000000007");
  expect(disabled?.textures.map((k) => k.slice(-1))).toEqual(["4", "4", "5", "6", "6"]);
  expect(disabled?.refractionEnabled).toBe(false);
  expect(disabled?.refraction).toEqual([1, 1]);
  expect(disabled?.emission).toEqual([4, 2, 0.5, 0]);
  write(0x158, 1);
  expect(read(0xb77d4c90)?.optics?.refraction).toEqual([1.125, 1]);
  write(0x148, 1);
  expect(read(0xb77d4c90)?.optics?.refractionEnabled).toBe(true);
  write(0x148, Number.NaN);
  const invalid = read(0xb77d4c90);
  expect(invalid?.optics).toBeUndefined();
  expect(invalid?.colorCube).toBeDefined();
});

test("a projection plane at the old control offset cannot select the PXM layout", () => {
  const { read, write, appearance } = roomFixture();
  write(0x148, 0, 1, 1, 2.5);
  write(0x158, 1, 1, 1, 2.5, 1, 0.5);
  write(0x174, 0.5, 7, 0.5);
  write(0x18c, 1);
  write(0x19c, 1);
  expect(read(0x4dbcaecb)).toBeUndefined();
  expect(appearance.road).toBeUndefined();
  write(0x17c, 1);
  expect(read(0x4dbcaecb)?.parameters).toEqual([1, 1, 0.5, 0.5]);
});

test("constant-size panes require a complete box and allow a hard projection cutoff", () => {
  const { read, write, appearance } = roomFixture();
  write(0x118, 1, 1, 2, 0, 0.75, 0.5, 0);
  expect(read(0xb77d4c90)).toBeUndefined();
  write(0x124, Number.NaN);
  expect(read(0xb77d4c90)).toBeUndefined();
  expect(appearance.road).toBeUndefined();
  write(0x124, 2.5);
  const room = read(0xb77d4c90);
  expect(room?.fixedSize).toEqual([2, 2.5, 0.75]);
  expect(room?.parameters).toEqual([1, 1, 0.5, 0]);
});

test("incomplete room vertices leave the ordinary material intact", () => {
  const { read, write, gpu, appearance } = roomFixture();
  write(0x158, 1, 1, 1, 2.5, 1, 0.5);
  write(0x174, 0.5, 7, 1);
  write(0x19c, 1);
  gpu.setUint32(0x48, 0, true);
  expect(read(0x4dbcaecb)).toBeUndefined();
  expect(appearance).toEqual({ uv: [], spans: [] });
});

test("curved rooms require their yaw stream and retain the per-vertex centre offsets", () => {
  const { read, write, gpu, appearance } = roomFixture();
  write(0x148, -1, 1, 1, 2.5, 1, 0.5);
  write(0x164, 0.5, 7, 1);
  write(0x18c, 1);
  expect(read(0x6d8b28b2)).toBeUndefined();
  expect(appearance.road).toBeUndefined();
  gpu.setUint32(0x40, ((0xe0 / 2) << 8) | 0x42, true);
  gpu.setFloat32(0xe0, 90, true);
  gpu.setFloat32(0xc0, -1.25, true);
  gpu.setFloat32(0xc4, -3, true);
  const room = read(0x6d8b28b2);
  expect(room?.curvedScale).toBe(4);
  expect(room?.fixedSize).toBeUndefined();
  expect(appearance.road![0].coordinates[0]).toBe(0.5);
  expect(appearance.terrainTintUV![0].values[0]).toBe(-1.25);
  expect(appearance.terrainTintUV![0].values[1]).toBeCloseTo(Math.PI / 2);
});

test("layered materials can select a fixed box without the refracting glass pass", () => {
  const { read, write } = roomFixture();
  write(0x148, 1, 1, 1, 2.5, 1, 0.5);
  write(0x164, 0.5, 7, 10);
  write(0x18c, 0);
  const room = read(0x281e9287);
  expect(room?.fixedSize).toEqual([1, 2.5, 1]);
  expect(room?.glass).toBeUndefined();
});

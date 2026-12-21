import { expect, test } from "bun:test";
import { readRoomMaterial } from "../src/explore/assets/street-drawable-materials";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { AppearanceBuilder } from "../src/explore/assets/street-mesh-types";
import { roomMaterialLayouts } from "../src/explore/materials/street-material-constants";

function roomFixture() {
  const data = new DataView(new ArrayBuffer(0x600));
  const gpu = new DataView(new ArrayBuffer(0x100));
  const point = (at: number, offset: number) => data.setUint32(at, system + offset, true);
  point(8, 0x40);
  point(0x40, 0x300);
  const write = (at: number, ...values: number[]) =>
    values.forEach((value, i) => data.setFloat32(0x300 + at + i * 4, value, true));
  point(0x10, 0x50);
  point(0x20, 0x60);
  data.setUint8(0x61, 2);
  for (const [i, parameter] of [0x17d3b5c2, 0x6994ef3f].entries()) {
    const texture = 0x100 + i * 0x40;
    const entry = 0x200 + i * 0x20;
    data.setUint32(0x68 + 8 * i, parameter, true);
    data.setUint32(0x6c + 8 * i, i * 4, true);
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
  return { read, write, appearance, gpu };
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

import { expect, test } from "bun:test";
import { readRoomMaterial } from "../src/explore/assets/street-drawable-materials";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { AppearanceBuilder } from "../src/explore/assets/street-mesh-types";
import { roomMaterialControls } from "../src/explore/materials/street-material-constants";

function roomFixture(control: number) {
  const data = new DataView(new ArrayBuffer(0x600));
  const gpu = new DataView(new ArrayBuffer(0x100));
  const point = (at: number, offset: number) => data.setUint32(at, system + offset, true);
  point(8, 0x40);
  point(0x40, 0x300);
  for (const [at, value] of [
    [0x14c, 1],
    [0x15c, 0.5],
    [0x164, 0.5],
    [0x16c, control],
    [0x18c, 1],
  ])
    data.setFloat32(0x300 + at, value, true);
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
  const read = (expected: number) =>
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
      expected,
    );
  return { read, appearance, gpu };
}

test("each room effect accepts its own layout and retains the pane's projection inputs", () => {
  for (const [effect, control] of [
    [0x281e9287, 1],
    [0x4dbcaecb, 0.5],
  ]) {
    const { read, appearance } = roomFixture(control);
    expect(roomMaterialControls.get(effect)).toBe(control);
    expect(read(control === 1 ? 0.5 : 1)).toBeUndefined();
    expect(appearance.road).toBeUndefined();
    expect(read(control)).toEqual({
      colorCube: "0x0000000000000001",
      projected: "0x0000000000000002",
      parameters: [0, 1, 0.5, 0.5],
    });
    expect(Array.from(appearance.road![0].weights)).toEqual([0, 64, 72, 26]);
    expect(appearance.terrainTintUV![0].values[0]).toBe(1);
    expect(appearance.terrainTangents).toHaveLength(1);
    expect(appearance.terrainSecondaryTangents).toHaveLength(1);
  }
});

test("incomplete room vertices leave the ordinary material intact", () => {
  const { read, gpu, appearance } = roomFixture(0.5);
  gpu.setUint32(0x48, 0, true);
  expect(read(0.5)).toBeUndefined();
  expect(appearance).toEqual({ uv: [], spans: [] });
});

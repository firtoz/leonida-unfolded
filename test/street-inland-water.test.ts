import { expect, test } from "bun:test";
import { drawableWaterMaterials } from "../src/explore/assets/street-drawable-format";
import {
  decodeInlandWaterHeightCoverage,
  readStreetInlandWaterMaps,
  waterHeightCoverageKey,
} from "../src/explore/water/street-inland-water";
import { joaat } from "../src/map/places";
import { streetInlandWater } from "../src/explore/water/street-water-constants";
import { blockOffset, type Texture } from "../src/textures/texture";

test("inland water bindings respect reflected roles and independent flags", () => {
  const data = new DataView(new ArrayBuffer(256));
  const table = 56,
    slots = [2, 8, 10],
    offsets = [36, 40, 28],
    values = [1, 1, 0];
  const textures = ["flowtexture", "watersurfacemaptexture", "waterheighttexture"];
  const flags = ["useflowmap", "usesurfacemap", "useheighttexture"];
  data.setUint8(table + 1, 3);
  data.setUint8(table + 4, 7);
  for (let i = 0; i < 3; i++) {
    data.setUint32(table + 8 + i * 8, joaat(textures[i]), true);
    data.setUint32(table + 12 + i * 8, slots[i] * 4, true);
    data.setUint32(table + 32 + i * 8, joaat(flags[i]), true);
    data.setUint32(table + 36 + i * 8, (1 << 22) | (offsets[i] << 8) | 3, true);
    data.setUint32(192 + offsets[i], values[i], true);
  }
  // Another buffer appears last in reflection and sorts before the flag buffer.
  data.setUint32(table + 56, joaat("otherParameter"), true);
  data.setUint32(table + 60, 1 << 22, true);
  const references = new Map([
    [0x20, table],
    [8, 128],
    [128, 160],
    [136, 192],
  ]);
  const parse = () =>
    readStreetInlandWaterMaps(
      data,
      0,
      (at) => references.get(at) ?? -1,
      (slot) => `texture-${slot}`,
    );
  const lod = parse();
  expect(lod).toEqual({
    flow: { enabled: true, texture: "texture-2" },
    surface: { enabled: true, texture: "texture-8" },
    height: { enabled: false, texture: "texture-10" },
  });
  expect(
    waterHeightCoverageKey({ first: 0, count: 3, maps: lod, hasHeightUV: true }),
  ).toBeUndefined();
  expect(lod?.archiveMedium).toBeUndefined();
  data.setUint32(table + 56, streetInlandWater.materialMediumOverride, true);
  expect(parse()?.archiveMedium).toBe(true);
  data.setUint32(160, 1, true);
  expect(parse()?.archiveMedium).toBeUndefined();
  data.setUint32(160, 0, true);
  data.setUint32(192 + 40, 0, true);
  expect(parse()?.archiveMedium).toBeUndefined();
  data.setUint32(192 + 40, 1, true);
  data.setUint32(192 + 28, 1, true);
  const maps = parse();
  expect(waterHeightCoverageKey({ first: 0, count: 3, maps })).toBeUndefined();
  expect(waterHeightCoverageKey({ first: 0, count: 3, maps, hasHeightUV: true })).toBe(
    "water-height-coverage:texture-10",
  );
  data.setUint32(192 + 28, 2, true);
  expect(parse()).toBeUndefined();
});

test("inland water coverage preserves native UV order and masks only zero heights", () => {
  const h = streetInlandWater.height;
  const texture: Texture = {
    id: "fixture",
    pack: "fixture",
    index: 0,
    descriptorOffset: 0,
    width: h.side,
    height: h.side,
    mode: h.mode,
    start: 0,
    end: 1,
    mipCount: 1,
    tileMode: h.tileMode,
    surface: { format: h.format, dimension: 1, depth: 1, mipLevels: 1 },
  };
  const source = new Uint8Array(h.side * h.side * 2),
    data = new DataView(source.buffer);
  const write = (x: number, y: number, bits: number) =>
    data.setUint16(blockOffset(x, y, h.side, 2), bits, true);
  write(99, 71, 0x3800);
  write(67, 37, 1);
  write(1, 2, 0x8000);
  const coverage = decodeInlandWaterHeightCoverage(texture, source);
  expect(coverage?.width).toBe(h.side);
  expect(coverage?.height).toBe(h.side);
  expect(coverage?.bytes[71 * h.side + 99]).toBe(255);
  expect(coverage?.bytes[37 * h.side + 67]).toBe(255);
  expect(coverage?.bytes[2 * h.side + 1]).toBe(0);
  expect(coverage?.bytes[(h.side - 1 - 71) * h.side + 99]).toBe(0);
  expect(coverage?.bytes.filter((value) => value !== 0).length).toBe(2);
  expect(
    decodeInlandWaterHeightCoverage(
      { ...texture, width: 4, height: 4 },
      new Uint8Array(h.tileBytes),
    ),
  ).toBeUndefined();
  expect(decodeInlandWaterHeightCoverage(texture, source.subarray(1))).toBeUndefined();
  write(90, 81, 0x7e00);
  expect(decodeInlandWaterHeightCoverage(texture, source)).toBeUndefined();
});

test("an unlabelled drawable with an all-water table is recognized", () => {
  const metadata = new Uint8Array(0x190);
  const data = new DataView(metadata.buffer);
  const point = (address: number, offset: number) =>
    data.setUint32(address, 0x50000000 + offset, true);
  const materials = 0xb0,
    rows = 0xe0,
    first = 0x100,
    second = 0x150;
  const drawable = { name: "fixture", drawable: 0 };
  point(0x10, materials);
  point(materials + 16, rows);
  data.setUint16(materials + 24, 2, true);
  point(rows, first);
  point(rows + 8, second);
  data.setUint32(first, streetInlandWater.effect, true);
  data.setUint32(second, streetInlandWater.effect, true);
  expect(drawableWaterMaterials(metadata, drawable, false)).toEqual({
    binding: first,
    count: 2,
    allWater: true,
  });
  data.setUint32(second, 0, true);
  expect(drawableWaterMaterials(metadata, drawable, false)).toBeUndefined();
  expect(drawableWaterMaterials(metadata, drawable, true)).toEqual({
    binding: first,
    count: 2,
    allWater: false,
  });
});

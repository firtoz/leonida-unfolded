import { expect, test } from "bun:test";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { AppearanceBuilder } from "../src/explore/assets/street-mesh-types";
import {
  appendTerrainDecal,
  terrainDecalSettings,
} from "../src/explore/assets/street-terrain-decal";
import {
  foliageSpecBindingHash,
  normalBindingHash,
  terrainDecalLayout as layout,
} from "../src/explore/materials/street-material-constants";

function sampleMaterial() {
  const data = new DataView(new ArrayBuffer(0x400));
  const constants = 0x300;
  const set = (field: number, value: number) => data.setFloat32(constants + field, value, true);
  set(layout.heightLow, 0.25);
  set(layout.heightHigh, 0.75);
  set(layout.blendSharpness, 0.5);
  set(layout.normalGain, 1.5);
  set(layout.grazing, -0.25);
  set(layout.colorGain, 0.5);
  set(layout.colorExponent, 1);
  const ref = (at: number, target: number) => data.setUint32(at, system + target, true);
  ref(8, 0x40);
  ref(0x40, constants);
  ref(0x10, 0x80);
  ref(0x20, 0xc0);
  data.setUint8(0xc1, 2);
  // Reorder the bindings to distinguish name-based resolution from a
  // positional assumption about the normal and packed texture.
  for (const [i, parameter] of [normalBindingHash, foliageSpecBindingHash].entries()) {
    const slot = 2 - i;
    const texture = 0x100 + i * 0x80;
    const entry = texture + 0x40;
    data.setUint32(0xc8 + 8 * i, parameter, true);
    data.setUint32(0xcc + 8 * i, slot * 4, true);
    ref(0x80 + slot * 8, texture);
    ref(texture + 0x30, entry + 16);
    data.setBigUint64(entry, 6n, true);
    ref(entry + 16, entry + 5);
    data.setBigUint64(entry + 24, BigInt(slot), true);
  }
  return { data, constants, set };
}

test("ground decals retain raw vertex coverage and keep the packed and normal bindings distinct", () => {
  const { data } = sampleMaterial();
  const gpu = new DataView(new ArrayBuffer(0xc0));
  const appearance: AppearanceBuilder = { spans: [], uv: [] };
  gpu.setUint32(0, 0x4042, true);
  gpu.setUint32(4, 0x5226, true);
  gpu.setUint32(8, 0x4c21, true);
  const alphas = [0, 83, 255];
  for (const [i, alpha] of alphas.entries()) {
    gpu.setUint32(0x98 + i * 4, 0x80000000, true);
    gpu.setUint8(0xa4 + i * 4 + 3, alpha);
  }
  const result = appendTerrainDecal(
    data,
    gpu,
    0,
    0,
    0,
    3,
    7,
    {
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1],
    },
    appearance,
  );
  expect(result?.layers).toEqual(["0x0000000000000001", "0x0000000000000002"]);
  expect(result?.material.coverage).toEqual([0.25, 0.75, 10.5, 0.5]);
  expect(result?.material.surface).toEqual([1.5, -0.25, 0, 0]);
  expect(appearance.decalBlend).toEqual([{ first: 7, values: new Uint8Array(alphas) }]);
  expect(appearance.decalOpacity).toBeUndefined();
  expect(appearance.terrainTangents?.[0].values.length).toBe(12);
});

test("truncated, degenerate and unsupported decal controls leave the ordinary overlay available", () => {
  const { data, constants, set } = sampleMaterial();
  const read = () => terrainDecalSettings(data, constants);
  expect(terrainDecalSettings(data, constants + 1)).toBeUndefined();
  set(layout.heightHigh, 0.25);
  expect(read()).toBeUndefined();
  set(layout.heightHigh, 1);
  set(layout.blendSharpness, 1);
  expect(read()?.coverage[2]).toBe(20);
  set(layout.colorExponent, 2);
  expect(read()).toBeUndefined();
  set(layout.colorExponent, 1);
  set(layout.normalGain, Number.NaN);
  expect(read()).toBeUndefined();
});

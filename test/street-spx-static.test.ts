import { expect, test } from "bun:test";
import { system } from "../src/explore/assets/street-drawable-pointers";
import { roadLayers } from "../src/explore/assets/street-mesh-layer-materials";
import {
  canEvaluateStaticSpxUv3,
  readSpxUv3Static,
  spxUv3SharedLayers,
} from "../src/explore/assets/street-spx-uv3-static";
import {
  layerProjectionBindingSlots,
  projectedRoadEffect,
  spxUV3LandscapeEffect,
  spxUv3StaticLayout as layout,
} from "../src/explore/materials/street-material-constants";

function material() {
  const data = new DataView(new ArrayBuffer(0x1800));
  const ptr = (at: number, end: number) => data.setUint32(at, system + end, true);
  const write = (at: number, values: number[]) =>
    values.forEach((value, i) => data.setFloat32(0x200 + at + i * 4, value, true));
  data.setUint32(0, spxUV3LandscapeEffect, true);
  ptr(8, 0x30);
  ptr(0x38, 0x200);
  ptr(0x10, 0xb0);
  ptr(0x20, 0x480);
  data.setUint8(0x481, 17);
  for (const [slot, semantic] of layerProjectionBindingSlots) {
    data.setUint32(0x488 + slot * 8, semantic, true);
    data.setUint32(0x48c + slot * 8, slot * 4, true);
  }
  for (let slot = 0; slot < 17; slot++) {
    const texture = 0x600 + slot * 0x40;
    const row = 0xc00 + slot * 0x20;
    ptr(0xb0 + slot * 8, texture);
    ptr(texture + 0x30, row + 0x10);
    data.setBigUint64(row, 6n, true);
    ptr(row + 0x10, row + 5);
    data.setBigUint64(row + 0x18, BigInt(slot + 1), true);
  }
  write(layout.primaryTransform, [128, 64, -1, 2]);
  write(layout.secondaryTransform, [2, 3, 4, 5]);
  write(layout.layerFrame, [1, 2, 2, 1]);
  write(layout.normalStrength, [1, 1, 0.5, 0]);
  write(layout.maskAndTintUv, [3, 0, 3, 0]);
  write(layout.displacementRefine, [1, 1, 1, 1]);
  return data;
}

test("ordinary SPX projected color accepts either sector-normal sampler", () => {
  const data = material();
  const constants = 0x200;
  data.setUint32(0, projectedRoadEffect, true);
  data.setFloat32(constants + layout.maskAndTintUv + 8, 1, true);
  [1, 1, 1, 1].forEach((value, i) =>
    data.setFloat32(constants + layout.heightGain + i * 4, value, true),
  );
  data.setFloat32(constants + 0x90, 1, true);
  for (const tintSampler of [1, 2]) {
    data.setFloat32(constants + layout.maskAndTintUv + 12, tintSampler, true);
    for (const normalSampler of [1, 2]) {
      data.setFloat32(constants + 0x94, normalSampler, true);
      const road = roadLayers(data, 0, true, false);
      expect(road?.useProjectedColor).toBe(true);
      expect(road?.maskUV).toBe(3);
      expect(road?.textures).toHaveLength(5);
    }
  }
  data.setFloat32(constants + 0x94, NaN, true);
  expect(roadLayers(data, 0, true, false)).toBeUndefined();
});

test("the mixed UV3 SPX reader keeps each affine frame, slot and normal gain", () => {
  const data = material();
  const native = readSpxUv3Static(data, 0)!;
  expect(native.frame).toEqual([1, 2, 2, 1]);
  expect(native.primary).toEqual([128, 64, -1, 2]);
  expect(native.secondary).toEqual([2, 3, 4, 5]);
  expect(native.diffuse.at(0)).toBe("0x000000000000000f");
  expect(native.mask).toBe("0x0000000000000003");
  expect(native.tint).toBe("0x0000000000000011");
  const shared = spxUv3SharedLayers(native);
  expect(shared.spxStatic).toBe(true);
  expect(shared.layerUV).toEqual([0, 1, 1, 0]);
  expect(shared.secondaryTransform).toEqual([2, 3, 4, 5]);
  expect(shared.normals?.strength).toEqual([1, 1, 0.5, 0]);

  data.setFloat32(0x200 + layout.sectorReroute + 4, 1, true);
  expect(readSpxUv3Static(data, 0)).toBeUndefined();
  data.setFloat32(0x200 + layout.sectorReroute + 4, 0, true);
  data.setUint32(0, 0xb21f1ba5, true);
  expect(readSpxUv3Static(data, 0)).toBeUndefined();
});

test("only fragments clear of the independent displacement, detail and fifth lanes can use SPX static shading", () => {
  const native = readSpxUv3Static(material(), 0)!;
  const quiet = { color2Red: 0, color2Blue: 0, distanceMeters: 18 };
  expect(canEvaluateStaticSpxUv3(native, 15, [quiet])).toBe(true);
  expect(canEvaluateStaticSpxUv3(native, 14.999, [quiet])).toBe(false);
  expect(canEvaluateStaticSpxUv3(native, 15, [quiet, { ...quiet, distanceMeters: 17.999 }])).toBe(
    false,
  );
  expect(
    canEvaluateStaticSpxUv3(native, 15, [
      quiet,
      { ...quiet, color2Red: 255, color2Blue: 15, distanceMeters: 17.999 },
    ]),
  ).toBe(true);
  expect(canEvaluateStaticSpxUv3(native, 15, [quiet, { ...quiet, color2Blue: 16 }])).toBe(false);
});

test("the SPX near normal route uses the empty default slot and leaves unresolved detail gains on the static path", () => {
  const data = material();
  const placement = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2] } as const;
  const firstBuffer = 0x1000;
  data.setUint32(0x30, system + firstBuffer, true);
  data.setBigUint64(0xb0 + layout.detailDefaultSlot * 8, 0n, true);
  [5, 5, 5, 5].forEach((value, i) =>
    data.setFloat32(0x200 + layout.detailSlices + 4 * i, value, true),
  );
  const near = [
    [0, 1, 12, 12],
    [0, 1, 12, 12],
    [1, 1, 12, 12],
    [0, 1, 18, 18],
  ];
  near
    .flat()
    .forEach((value, i) => data.setFloat32(0x200 + layout.detailLayer + 4 * i, value, true));

  const decoded = readSpxUv3Static(data, 0, placement)!;
  expect(spxUv3SharedLayers(decoded).detail).toEqual({
    textures: Array(4).fill("terrain-layer:detail-atlas:5"),
    strength: [0, 0, 0, 0],
    u: [24, 24, 24, 36],
    v: [24, 24, 24, 36],
    normalStrength: [1, 1, 1, 1],
  });

  data.setFloat32(firstBuffer + 0x1c, 0.4, true);
  expect(readSpxUv3Static(data, 0, placement)?.normalDetail).toBeUndefined();
  data.setFloat32(firstBuffer + 0x1c, 0, true);
  data.setUint32(0xb0 + layout.detailDefaultSlot * 8, system + 0x780, true);
  expect(readSpxUv3Static(data, 0, placement)?.normalDetail).toBeUndefined();
});

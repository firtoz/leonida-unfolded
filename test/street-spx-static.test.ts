import { expect, test } from "bun:test";
import { system } from "../src/explore/assets/street-drawable-pointers";
import { roadLayers, terrainLayers } from "../src/explore/assets/street-mesh-layer-materials";
import {
  canEvaluateStaticSpxUv3,
  readSpxUv3Static,
  spxUv3SharedLayers,
} from "../src/explore/assets/street-spx-uv3-static";
import {
  layerProjectionBindingSlots,
  projectedRoadEffect,
  terrainSurfaceNormal,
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

test("UV3 ground can use per-layer vertex tint without sampling a sector tint", () => {
  const data = material();
  const set = (offset: number, values: number[]) =>
    values.forEach((v, i) => data.setFloat32(0x200 + offset + 4 * i, v, true));
  const read = () =>
    terrainLayers(data, 0, false, true, {
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1],
    });
  set(layout.secondaryTransform, [1, 1, 0, 0]);
  set(layout.maskAndTintUv, [3, 0, 1, 2]);
  set(layout.layerFrame, [1, 1, 1, 1]);
  set(layout.heightGain, [1, 1, 1, 1]);
  set(layout.tintOrder, [1, 0, 0, 0]);
  set(layout.tintCoverage, [0, 1, 1, 0]);
  set(layout.vertexTintMode, [0, 0, 0, 1]);
  set(layout.vertexTintAmount, [1, 1, 0, 0]);
  set(layout.vertexTintScale, [5, 4, 1, 1]);
  set(layout.grazingRoughness, [-0.125, -0.25, 0.125, 0]);
  set(layout.transmission, [0, 0.5, 0, 0]);
  const layers = read();
  expect(layers?.spxLocal).toBe(true);
  expect(layers?.spxStatic).toBeUndefined();
  expect(layers?.grazingRoughness).toEqual([-0.125, -0.25, 0.125, 0]);
  expect(layers?.transmission).toEqual([0, 0.5, 0, 0]);
  set(layout.transmission, [NaN, 0.5, 0, 0]);
  expect(read()?.transmission).toBeUndefined();
  expect(layers?.maskUV).toBe(3);
  expect(layers?.tint).toBeUndefined();
  expect(layers?.vertexTint).toMatchObject({
    maskAlpha: true,
    scale: [5, 4, 1, 1],
    amount: [1, 1, 0, 0],
  });
  expect(layers?.normals?.textures).toHaveLength(4);
  expect(layers?.textures).toHaveLength(9);
  set(layout.vertexTintScale, [1, 1, 2, 1]);
  expect(read()).toBeUndefined();
  set(layout.vertexTintScale, [5, 4, 1, 1]);
  set(layout.tintCoverage, [0, 1, 0, 0]);
  expect(read()).toBeUndefined();
  set(layout.tintCoverage, [0, 1, 1, 0]);
  set(layout.layerFrame, [1, 2, 1, 1]);
  expect(read()).toBeUndefined();
});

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

test("projected SPX preserves both UV frames and the atlas fallback", () => {
  const data = material();
  data.setUint32(0, projectedRoadEffect, true);
  const constants = 0x200;
  const controls = constants + layout.sectorSampling;
  expect(readSpxUv3Static(data, 0)).toBeUndefined();
  data.setFloat32(controls, layout.projectedColorUv, true);
  data.setFloat32(constants + terrainSurfaceNormal.transform, 0.75, true);
  data.setFloat32(constants + terrainSurfaceNormal.transform + 4, 0.5, true);
  data.setFloat32(constants + terrainSurfaceNormal.strengths, 0.5, true);
  for (const mask of [layout.maskSamplerSelector, layout.alternateMaskSampler]) {
    data.setFloat32(constants + layout.maskAndTintUv + 4, mask, true);
    const layers = spxUv3SharedLayers(readSpxUv3Static(data, 0)!);
    expect(layers.projectedDetail).toBe(true);
    expect(layers.maskClamp ?? false).toBe(mask === layout.alternateMaskSampler);
    expect(layers.tint?.repeat).toBe(true);
    expect(layers.surfaceNormal?.uv).toBe(2);
    expect(layers.surfaceNormal?.transform).toEqual([0.75, 0.5, 0, 0]);
    expect(layers.surfaceNormal?.usePrimary).toBe(false);
    expect(layers.surfaceNormal?.repeat).toBe(true);
    expect(layers.spxStatic).toBe(true);
    expect(layers.layerUV).toEqual([0, 1, 1, 0]);
    expect(layers.normals?.strength).toEqual([1, 1, 0.5, 0]);
  }
  data.setFloat32(controls + 4, 1, true);
  expect(readSpxUv3Static(data, 0)).toBeUndefined();
  data.setFloat32(controls + 4, 0, true);
  data.setFloat32(constants + layout.maskAndTintUv + 4, NaN, true);
  expect(readSpxUv3Static(data, 0)).toBeUndefined();
});

test("SPX color and normal maps wrap independently before applying any inset", () => {
  const data = material();
  const constants = 0x200;
  data.setFloat32(constants + terrainSurfaceNormal.strengths, 1, true);
  data.setFloat32(constants + terrainSurfaceNormal.sampling, 3, true);
  for (const tint of [0, 1, 2]) {
    data.setFloat32(constants + layout.maskAndTintUv + 12, tint, true);
    for (const normal of [0, 1, 2]) {
      data.setFloat32(constants + terrainSurfaceNormal.sampling + 4, normal, true);
      const layers = spxUv3SharedLayers(readSpxUv3Static(data, 0)!);
      expect(layers.tint?.repeat ?? false).toBe(tint === 0);
      expect(layers.tint?.inset).toBe(tint === 2);
      expect(layers.surfaceNormal?.repeat).toBe(normal === 0);
      expect(layers.surfaceNormal?.inset).toBe(normal === 2);
      expect(layers.maskClamp).toBeUndefined();
    }
  }
});

test("the mixed UV3 SPX reader keeps each affine frame, slot and normal gain", () => {
  const data = material();
  data.setFloat32(0x200 + layout.transmission, 0.5, true);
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
  expect(shared.transmission).toEqual([0.5, 0, 0, 0]);
  data.setFloat32(0x200 + layout.transmission, Infinity, true);
  expect(spxUv3SharedLayers(readSpxUv3Static(data, 0)!).transmission).toBeUndefined();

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

test("local UV3 roads keep the four base normals independently of detail atlas layers", () => {
  const data = material();
  const vector = (at: number, values: number[]) =>
    values.forEach((v, i) => data.setFloat32(0x200 + at + 4 * i, v, true));
  vector(layout.maskAndTintUv, [3, 0, 1, 2]);
  vector(0x90, [3, 0, 0, 0]);
  for (const offset of [layout.layerFrame, 0x160, 0x170]) vector(offset, [1, 1, 1, 1]);
  vector(0x180, [1, 0, 0, 0]);
  const read = () => roadLayers(data, 0, true, false, false, () => true, true);
  const road = read();
  expect(road?.localVertexColor).toBe(true);
  expect(road?.normals?.strength).toEqual([1, 1, 0.5, 0]);
  expect(road?.normals?.textures.map((k) => k.slice(-2))).toEqual(["10", "0b", "0c", "08"]);
  vector(layout.normalStrength, [1, 1, Number.NaN, 1]);
  expect(read()?.normals).toBeUndefined();
  expect(read()?.localVertexColor).toBe(true);
});

test("a local SPX cell can repeat its mask on UV3 and clamp primary tint without an inset", () => {
  const data = material();
  const set = (offset: number, values: number[]) =>
    values.forEach((v, i) => data.setFloat32(0x200 + offset + 4 * i, v, true));
  const read = (atlas = true) =>
    terrainLayers(data, 0, false, atlas, {
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1],
    });
  data.setUint32(0, projectedRoadEffect, true);
  set(layout.secondaryTransform, [1, 1, 0, 0]);
  set(layout.maskAndTintUv, [3, 0, 1, 1]);
  set(layout.sectorSampling, [2, 0, 0, 0]);
  set(layout.tintCoverage, [0, 1, 1, 0]);
  set(layout.tintOrder, [1, 0, 0, 0]);
  set(layout.sectorTintMode, [1, 1, 1, 1]);
  set(layout.sectorTintScale, [2, 3, 4, 5]);
  set(layout.sectorTintAmount, [1, 1, 1, 0.75]);
  const layers = read();
  expect(layers?.spxLocal).toBe(true);
  expect(layers?.parallax).toBeDefined();
  expect(layers?.maskUV).toBe(3);
  expect(layers?.layerUV).toEqual([0, 1, 1, 0]);
  expect(layers?.tint?.uv).toBeUndefined();
  expect(layers?.tint?.inset).toBe(false);
  expect(layers?.tint?.repeat).toBeUndefined();
  expect(layers?.tint?.amount).toEqual([1, 1, 1, 0.75]);
  expect(layers?.projectedDetail).toBeUndefined();
  expect(read(false)).toBeUndefined();
  set(layout.sectorReroute, [0, 0.5, 0, 0]);
  expect(read()).toBeUndefined();
  set(layout.sectorReroute, [0, 0, 0, 0]);
  set(layout.maskAndTintUv, [3, 0, 3, 0]);
  expect(read()).toBeUndefined();
});

test("local SPX keeps microdetail independent of the sector control and ignores disabled UVs", () => {
  const data = material();
  const set = (offset: number, values: number[]) =>
    values.forEach((v, i) => data.setFloat32(0x200 + offset + 4 * i, v, true));
  const read = () =>
    terrainLayers(data, 0, false, true, {
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1],
    });
  set(layout.secondaryTransform, [1, 1, 0, 0]);
  set(layout.maskAndTintUv, [3, 0, 1, 2]);
  set(layout.heightGain, [1, 1, 1, 1]);
  set(layout.tintCoverage, [0, 1, 1, 0]);
  set(layout.sectorTintAmount, [0.25, 0, 0, 0]);
  set(layout.displacementCenter, [0.5, 0.25, 0.75, 0.5]);
  set(layout.displacementRefine, [0.5, 0, 1, 1]);
  set(layout.detailSlices, [2, 3, 2, 2]);
  set(layout.detailLayer + 2 * layout.detailLayerBytes, [0, 0.5, 3, 6]);
  data.setBigUint64(0xb0 + layout.detailDefaultSlot * 8, 0n, true);
  const small = 0x1700;
  data.setUint32(0x30, system + small, true);
  data.setFloat32(small + layout.detailColorStrength, 0.5, true);
  data.setFloat32(small + 2 * layout.detailRowBytes + layout.detailColorStrength, 0.625, true);
  const surface = read();
  expect(surface?.spxLocal).toBe(true);
  expect(surface?.layerUV).toEqual([0, 1, 1, 0]);
  expect(surface?.parallax?.center).toEqual([0.5, 0.25, 0.75, 0.5]);
  expect(surface?.parallax?.depthScale).toEqual([0.5, 0, 1, 1]);
  expect(surface?.detail?.strength).toEqual([0, 0, 0.625, 0]);
  expect(surface?.detail?.normalStrength).toEqual([0, 0, 0.5, 0]);
  expect(surface?.detail?.v).toEqual([1, 1, 6, 1]);
  set(layout.detailLayer, [0, 0.5, 0, 0]);
  expect(read()?.detail).toBeUndefined();
  expect(read()?.parallax).toBeDefined();
  set(layout.detailLayer, [0, 0, 0, 0]);
  set(layout.displacementCenter, [NaN, 0, 0, 0]);
  expect(read()?.parallax).toBeUndefined();
  set(layout.displacementCenter, [0.5, 0.5, 0.5, 0.5]);
  data.setBigUint64(0xb0 + layout.displacementControlSlot * 8, 0n, true);
  expect(read()?.parallax).toBeUndefined();
  expect(read()?.detail).toBeDefined();
});

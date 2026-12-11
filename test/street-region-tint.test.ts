import { expect, test } from "bun:test";
import {
  nativeRegionTintInstanceTag,
  placeVegetation,
  type VegetationBatch,
  type VegetationModel,
} from "../src/explore/foliage/street-vegetation";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { nativeWoodyInstanceLayout as layout } from "../src/explore/world/street-instance-layout";

test("authored region tint stays linear through woody instance packing", async () => {
  const { strideBytes, regionTintRgbOffsetBytes } = layout;
  const data = new DataView(new ArrayBuffer(2 * strideBytes));
  for (let i = 0; i < 2; i++) {
    for (const offset of [0, 20, 40]) data.setFloat32(i * strideBytes + offset, 1, true);
    data.setFloat32(i * strideBytes + 12, i, true);
  }
  for (const [lane, value] of [28, 22, 17, 255].entries()) {
    data.setUint8(regionTintRgbOffsetBytes + lane, value);
  }
  const low = [0, 0, 0],
    high = [2, 1, 1];
  const storage = {
    instanceLayouts: new Map([[0, { low, high, scaleMin: 1, scaleMax: 1, stride: strideBytes }]]),
    pages: new Map<number, Promise<Uint8Array>>(),
    instances: async (start: number, size: number) => new DataView(data.buffer, start, size),
  };
  const model: VegetationModel = { name: "synthetic", hash: 1, system: 0, streams: [] };
  const batch: VegetationBatch = [0, 0, 0, 2, 0, 100, 0, 0, 2, 1, 80, 70, 1n];
  const mesh: StreetChunk = {
    id: "synthetic",
    kind: "foliage",
    origin: [0, 0, 0],
    bounds: [0, 0, 0, 1, 1, 1],
    vertices: new Float32Array(),
    indices: new Uint16Array(),
    instanceBaseColor: true,
  };
  const placed = await placeVegetation(mesh, model, batch, storage, "synthetic", 100);
  expect(Array.from(placed.instances!.poses.slice(12, 16))).toEqual([
    Math.fround(28 / 255),
    Math.fround(22 / 255),
    Math.fround(17 / 255),
    nativeRegionTintInstanceTag,
  ]);
  expect(Array.from(placed.instances!.poses.slice(28, 32))).toEqual([
    0,
    0,
    0,
    nativeRegionTintInstanceTag,
  ]);
  const stock = await placeVegetation(
    { ...mesh, instanceBaseColor: undefined },
    model,
    batch,
    storage,
    "stock",
    100,
  );
  expect(Array.from(stock.instances!.poses.slice(12, 16))).toEqual([1, 1, 1, 1]);
  expect([placed.vegetation, placed.vegetationFadeStart, placed.vegetationLinearFade]).toEqual([
    stock.vegetation,
    stock.vegetationFadeStart,
    stock.vegetationLinearFade,
  ]);
});

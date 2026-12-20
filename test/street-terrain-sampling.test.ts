import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  shadeSectorTerrainPage,
  type PreparedSectorPage,
} from "../src/explore/terrain/street-dynamic-terrain";

test("terrain pages wrap color and packed heights through both edges at negative and large UVs", () => {
  for (const [width, height] of [
    [2, 2],
    [3, 5],
    [64, 31],
    [33, 128],
    [512, 128],
    [513, 256],
  ]) {
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.set([255, 0, 0, 0], 0);
    rgba.set([0, 255, 0, 64], (width - 1) * 4);
    rgba.set([0, 0, 255, 128], (height - 1) * width * 4);
    rgba.set([0, 0, 0, 192], (width * height - 1) * 4);
    const mips = { base: { width, height, rgba }, blend: 0 };
    const row = {
      sx: 1,
      sy: 1,
      ox: 0,
      oy: 0,
      selector: 1,
      gain: 1,
      bias: 0,
      strength: 1,
      tint: undefined,
      normalGain: 1,
      pageAlphaGain: 1,
      surfaceGain: 1,
      relief: undefined,
      color: "c",
      normal: "n",
      height: "h",
    };
    const index = { width: 1, height: 1, rgba: new Uint8ClampedArray(4) };
    const weightMap = { ...index, rgba: new Uint8ClampedArray([255, 0, 0, 0]) };
    const page: PreparedSectorPage = {
      source: {
        control: { id: "blend", sector: { origin: [0, 0] } },
        bounds: [0, 0, 1, 1],
        sectorOnly: true,
        blend: true,
      },
      inputs: {
        index,
        weightMap,
        sector: { rows: [row], index: "i", weights: "w", tint: "t", correction: "k" },
      },
      layers: {
        material: new Map([[0, { color: mips, height: mips }]]),
        tintMap: undefined,
        correctionMap: undefined,
        hasTint: false,
        authoredPage: false,
      },
      needed: new Set([0]),
      u: new Float64Array([-(2 ** 24), -3, 0, 2, 2 ** 24]),
      v: new Float64Array([-17, -1, 0, 3]),
    };
    // At each seam average all four taps, in linear light for RGB.
    const image = shadeSectorTerrainPage(page);
    assert.ok(image);
    for (let p = 0; p < image.rgba.length; p += 4)
      assert.deepEqual([...image.rgba.subarray(p, p + 4)], [137, 137, 137, 96]);

    // Move to exact texel centers on either side of the seam.
    page.u = new Float64Array([-0.5 / width, 0.5 / width]);
    page.v = new Float64Array([-0.5 / height, 0.5 / height]);
    assert.deepEqual(
      [...shadeSectorTerrainPage(page)!.rgba],
      [0, 0, 0, 192, 0, 0, 255, 128, 0, 255, 0, 64, 255, 0, 0, 0],
    );

    const tail = {
      base: { width: 1, height: 1, rgba: new Uint8ClampedArray([64, 128, 255, 16]) },
      blend: 0,
    };
    page.layers.material.set(0, { color: tail, height: tail });
    assert.deepEqual(
      [...shadeSectorTerrainPage(page)!.rgba],
      Array(4).fill([64, 128, 255, 16]).flat(),
    );
  }
});

test("adjacent terrain samples keep independent colours and normals across inactive layers", () => {
  const pixel = (r: number, g: number, b: number) => ({
    base: { width: 1, height: 1, rgba: new Uint8ClampedArray([r, g, b, 255]) },
    blend: 0,
  });
  const row = {
    sx: 1,
    sy: 1,
    ox: 0,
    oy: 0,
    selector: 1,
    gain: 1,
    bias: 0,
    strength: 1,
    normalGain: 1,
    pageAlphaGain: 1,
    surfaceGain: 1,
    tint: undefined,
    relief: undefined,
    color: "c",
    normal: "n",
    height: "h",
  };
  const height = pixel(0, 0, 255);
  const page: PreparedSectorPage = {
    source: {
      control: { id: "strip", sector: { origin: [0, 0] } },
      bounds: [0, 0, 3, 1],
      sectorOnly: true,
    },
    inputs: {
      index: {
        width: 3,
        height: 1,
        rgba: new Uint8ClampedArray([0, 255, 255, 255, 255, 1, 255, 255, 0, 255, 255, 255]),
      },
      weightMap: {
        width: 3,
        height: 1,
        rgba: new Uint8ClampedArray([255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0]),
      },
      sector: { rows: [row, row], index: "i", weights: "w", tint: "t", correction: "c" },
    },
    layers: {
      material: new Map([
        [0, { color: pixel(255, 0, 0), height, normal: pixel(31, 196, 0) }],
        [1, { color: pixel(0, 0, 255), height, normal: pixel(215, 26, 0) }],
      ]),
      authoredPage: true,
      tintMap: undefined,
      correctionMap: undefined,
      hasTint: false,
    },
    needed: new Set([0, 1]),
    u: Float64Array.of(1 / 6, 1 / 2, 5 / 6),
    v: Float64Array.of(1 / 2),
  };
  const result = shadeSectorTerrainPage(page);
  assert.ok(result);
  assert.deepEqual([...result.rgba], [255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255]);
  assert.deepEqual([...result.detailNormal!], [31, 196, 215, 26, 31, 196]);
  page.layers.material.delete(1);
  assert.equal(shadeSectorTerrainPage(page), null);
});

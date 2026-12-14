import { expect, test } from "bun:test";
import { previewScene } from "../src/map/native-map.disk";
import type { NativePart } from "../src/map/native-spatial";

function triangle(x: number): NativePart {
  return {
    name: "terrain_std",
    vertices: new Float32Array([x, 0, 0, 0, x + 1, 0, 0, 0, x, 1, 0, 0]),
    indices: new Uint32Array([0, 1, 2]),
    spans: [{ first: 0, count: 3 }],
    bounds: [x, 0, 0, x + 1, 1, 0],
  };
}

test("a map preview keeps each part's triangles on its own vertices", () => {
  const scene = previewScene([triangle(0), triangle(4)]);
  expect([...scene.indices]).toEqual([0, 1, 2, 3, 4, 5]);
  expect(new Float32Array(scene.vertices)[12]).toBe(4);
  expect(scene.tiles).toHaveLength(1);
  expect(scene.tiles[0].count).toBe(6);
  expect(scene.tiles[0].bounds).toEqual([0, 0, 0, 5, 1, 0]);
});

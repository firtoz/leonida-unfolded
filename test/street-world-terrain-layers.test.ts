import assert from "node:assert/strict";
import { test } from "bun:test";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import {
  terrainWeightPrefix,
  type TerrainLayers,
} from "../src/explore/terrain/street-terrain-material";
import { StreetTerrainTextures } from "../src/explore/world/street-world-terrain-layers.hot";
import type { StreetDrawSpan, Chunk } from "../src/explore/world/street-world-types";

const handle = (): StreetTextureHandle => ({ webgl: null });
const mesh = { terrainTangents: new Float32Array(4) } as Chunk["mesh"];
const colors = ["a", "b", "c", "d"];
const mask = terrainWeightPrefix + "test";
const heights = ["h1", "h2", "h3", "h4"];
const span = { textureBounds: [0, 0, 0, 32, 32, 1] } as StreetDrawSpan;

function loaded() {
  const textures = new StreetTerrainTextures();
  for (const key of [mask, ...colors, ...heights]) textures.set(key, handle());
  return textures;
}

test("terrain layers reuse a stable selection and admit newly available maps", () => {
  const textures = loaded();
  const material = {
    textures: [mask, ...colors, ...heights],
    normals: { textures: ["normal", "other"], strength: [1, 0, 0, 0] },
    surfaceNormal: { texture: "surface" },
    detail: { textures: ["detail", "detail", "detail", "detail"] },
  } as TerrainLayers;
  const resolve = (detail = true) =>
    textures.resolve(mesh, span, material, detail, true, undefined, undefined);
  const first = resolve()!;
  assert.equal(first.inputs.mask, textures.get(mask));
  assert.equal(first.inputs.maskClamp, true);
  assert.equal(first.inputs.colors[1], textures.get("b"));
  assert.equal(first.inputs.heights?.[3], textures.get("h4"));
  assert.equal(first.inputs.normals, undefined);
  assert.equal(first.inputs.details, undefined);
  assert.equal(resolve(), first);
  textures.set("b", textures.get("b")!);
  assert.equal(resolve(), first);
  textures.set("normal", handle());
  textures.set("surface", handle());
  textures.set("detail", handle());
  const next = resolve()!;
  assert.notEqual(next, first);
  assert.equal(next.inputs.normals?.[0], textures.get("normal"));
  assert.equal(next.inputs.normals?.[1], undefined);
  assert.equal(next.inputs.surfaceNormal, textures.get("surface"));
  assert.equal(next.inputs.details?.[2], textures.get("detail"));
  assert.equal(resolve(false)?.inputs.details, undefined);

  const replacement = handle();
  textures.set("a", replacement);
  assert.equal(resolve()?.inputs.colors[0], replacement);
  textures.delete("a");
  assert.equal(resolve(), undefined);
  textures.set("a", handle());
  assert.ok(resolve());
  textures.clear();
  assert.equal(resolve(), undefined);
});

test("projected terrain checks atlas and sector page independently of layer handles", () => {
  const textures = loaded();
  const material = {
    textures: colors,
    projectedDetail: true,
    vertexWeightUV: [1, 1, 1, 1],
    sectorBlendPage: "blend",
  } as TerrainLayers;
  const resolve = (atlas?: StreetTextureHandle, page?: StreetTextureHandle) =>
    textures.resolve(mesh, span, material, true, true, atlas, page);
  const atlas = handle();
  const page = handle();
  const selected = resolve(atlas, page)!;
  assert.equal(resolve(atlas, page), selected);
  assert.equal(selected.inputs.mask, undefined);
  assert.equal(selected.inputs.colors[0], textures.get("a"));
  assert.equal(selected.inputs.sectorBlend?.bounds, span.textureBounds);
  assert.notEqual(resolve(handle(), page), selected);
  const other = handle();
  assert.equal(resolve(atlas, other)?.inputs.sectorBlend?.texture, other);
  assert.equal(resolve(undefined, other), undefined);
  assert.equal(resolve(atlas), undefined);
});

test("static terrain waits for every required normal", () => {
  const textures = loaded();
  const material = {
    textures: [mask, ...colors],
    spxStatic: true,
    normals: { textures: ["left", "right"], strength: [1, 1, 0, 0] },
  } as TerrainLayers;
  const atlas = handle();
  const resolve = () => textures.resolve(mesh, span, material, true, true, atlas, undefined);
  assert.equal(resolve()?.readySpxNormals, false);
  textures.set("right", handle());
  assert.equal(resolve()?.readySpxNormals, false);
  textures.set("left", handle());
  assert.equal(resolve()?.readySpxNormals, true);
});

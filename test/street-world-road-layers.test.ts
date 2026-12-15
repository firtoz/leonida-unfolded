import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import type { RoadLayers } from "../src/explore/materials/street-road-material";
import { streetTexturePlanning } from "../src/explore/streaming/street-streaming-constants";
import { StreetWorld } from "../src/explore/world/street-world";
import {
  StreetRoadLayers,
  resolveStreetRoad,
} from "../src/explore/world/street-world-road-layers.hot";

const texture = () => ({ webgl: null });
function fixture() {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const cache = new StreetRoadLayers(world);
  const gain: RoadLayers["primary"] = [0.25, 0.5, 0.75, 1];
  const mesh = {
    terrainColors: new Uint8Array(4),
    terrainTangents: new Float32Array(4),
    terrainSecondaryTangents: new Float32Array(4),
    normals: new Float32Array(4),
    decalOpacity: new Uint8Array(4),
  } as unknown as StreetChunk;
  const road: RoadLayers = {
    primary: gain,
    secondary: gain,
    powers: gain,
    textures: ["mask", "r", "g", "b", "a"],
    useProjectedColor: true,
    localVertexColor: true,
    height: {
      textures: ["h1", "h2", "h3", "h4"],
      gain,
      cutoff: gain,
      authored: true,
      optional: true,
    },
    normals: { textures: ["n1", "n2", "n3", "n4"], strength: gain },
    detail: { textures: ["d1", "d2", "d3", "d4"], strength: gain, u: gain, v: gain },
    parallax: { texture: "p", origin: [0, 0], strength: gain, center: gain, refine: gain },
    tint: {
      texture: "t",
      amount: gain,
      scale: gain,
      vertexAmount: gain,
      vertexScale: gain,
      surfaceAlpha: true,
    },
  };
  const span = { first: 0, count: 3, road, texture: null, fallback: "page" };
  const get = () => cache.resolve(mesh, span, road);
  const direct = () => resolveStreetRoad(world, mesh, span, road);
  for (const key of road.textures) world.textures.set(key, texture());
  return { world, road, mesh, span, cache, get, direct };
}

test("road layers remember pending inputs and track mask, local, projected and close substitutions", () => {
  const { world, get, direct } = fixture();
  expect(get()).toBeUndefined();
  const page = texture();
  world.groundTextures.set("page", page);
  const projected = get()!;
  expect(projected.inputs.atlas).toBe(page);
  expect(projected.inputs.localColor).toBeFalse();
  expect(projected.inputs.heightMode).toBe(0);
  world.textures.set("unrelated", texture());
  world.terrainTextures.set("other", texture());
  expect(get()).toBe(projected);
  const close = texture();
  world.roadColorLuminance.set(close, 0.7);
  world.closeTextures.set("r", close);
  expect(get()!.inputs.colors[0]).toBe(close);
  expect(get()!.inputs.references[0]).toBe(0.7);
  world.closeTextures.delete("r");
  expect(get()!.inputs.colors[0]).toBe(world.textures.get("r")!);
  world.textures.delete("mask");
  expect(get()!.inputs.mask).toBeUndefined();
  world.groundTextures.clear();
  expect(get()).toBeUndefined();
  world.textures.set("mask", texture());
  for (const key of ["h1", "h2", "h3", "h4"]) world.textures.set(key, texture());
  world.compressedRoadHeights.add(world.textures.get("h2")!);
  const local = get()!;
  expect(local.inputs.atlas).toBeUndefined();
  expect(local.inputs.packedHeight).toEqual([0, 1, 0, 0]);
  expect(local.inputs.localColor).toBeTrue();
  expect(local.inputs.heightMode).toBe(2);
  expect(local).toEqual(direct()!);
  world.textures.set("h2", null);
  expect(get()).toBeUndefined();
});

test("road detail, normals, tint, parallax and quality follow their own handle lifetimes", () => {
  const { world, get, direct, mesh, span, road, cache } = fixture();
  for (const key of ["h1", "h2", "h3", "h4", "p", "t"]) world.textures.set(key, texture());
  const empty = get()!;
  expect(empty.inputs.control).toBe(world.textures.get("p")!);
  expect(empty.inputs.tintMode).toBe(3);
  for (const id of [...road.normals!.textures, ...road.detail!.textures])
    world.terrainTextures.set(id, texture());
  expect(get()!.inputs.details).toHaveLength(4);
  expect(get()!.inputs.normals).toBeUndefined();
  world.terrainDetailSupported = true;
  const selected = get()!;
  expect(selected.inputs.normals).toHaveLength(4);
  expect(selected).toBe(get()!);
  expect(selected).toEqual(direct()!);
  world.terrainTextures.delete("n3");
  expect(get()!.inputs.normals).toBeUndefined();
  world.terrainTextures.clear();
  expect(get()!.inputs.details).toBeUndefined();
  world.textures.delete("p");
  world.textures.delete("t");
  const plain = get()!;
  expect(plain.inputs.tintMode).toBeUndefined();
  expect(plain.inputs.control).toBeUndefined();
  for (let i = 0; i < streetTexturePlanning.terrainLayerHistoryEntries; i++)
    world.textures.set("other" + i, texture());
  expect(get()).toBe(plain);
  world.textures.delete("b");
  for (let i = 0; i < streetTexturePlanning.terrainLayerHistoryEntries; i++)
    world.closeTextures.set("next" + i, texture());
  expect(get()).toBeUndefined();
  world.closeTextures.set("b", texture());
  const current = get()!;
  expect(cache.resolve({ ...mesh }, span, road)).not.toBe(current);
  expect(cache.resolve(mesh, span, { ...road })!.inputs.material).not.toBe(road);
  world.textures.clear();
  expect(get()).toBeUndefined();
});

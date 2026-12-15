import { expect, test } from "bun:test";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import {
  terrainHeightPrefix,
  terrainNormalPrefix,
  terrainTexturePrefix,
  terrainWeightPrefix,
  type TerrainLayers,
} from "../src/explore/terrain/street-terrain-material";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import { ResidencyPressure } from "../src/explore/webgpu/street-webgpu-pressure";
import type { GpuDiffuse, GpuTextureSource } from "../src/explore/webgpu/street-webgpu-resources";
import { StreetWorld } from "../src/explore/world/street-world";
import {
  terrainReturnBudget,
  terrainTextureBudget,
} from "../src/explore/world/street-world-render-inputs.hot";
import type { Chunk, StreetDrawSpan } from "../src/explore/world/street-world-types";

const normal = terrainNormalPrefix + "example";
const height = terrainHeightPrefix + "example";
const color = terrainTexturePrefix + "color:example";
const mask = terrainWeightPrefix + "base";
const unit = terrainTextureBudget / 8;

function fixture() {
  const requested: string[] = [];
  const released: StreetTextureHandle[] = [];
  const queued = new Set<StreetTextureHandle>();
  const preview: StreetWebgpuPreview = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    disposed: false,
    residency: { textureBytes: Infinity },
    pressure: new ResidencyPressure(),
    geometryBytes: 0,
    textureBytes: 0,
    textures: new Map(),
    textureSources: new Map(),
    pendingPriorityTextures: new Set(),
    missingTextureInputs: new Set(),
    missingVisibleColorInputs: new Set(),
    residentEarlyTextures: new Set(),
    reloadedTextureInputs: new WeakSet(),
    shadowMaskInputs: new WeakMap(),
    detailIds: new WeakMap(),
    textureAdmission: { pending: (handle: StreetTextureHandle) => queued.has(handle) },
    device: { queue: { onSubmittedWorkDone: () => Promise.resolve() } },
    forgetTextureSource(handle: StreetTextureHandle) {
      preview.textureSources.delete(handle);
    },
    deleteTexture(handle: StreetTextureHandle) {
      released.push(handle);
      preview.textureBytes -= preview.textures.get(handle)?.bytes ?? 0;
      preview.textures.delete(handle);
      preview.textureSources.delete(handle);
    },
    dispose: () => {},
  });
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    (id) => requested.push(id),
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    preview,
  );
  world.loading = false;
  const add = (id: string, size = unit) => {
    const handle: StreetTextureHandle = { webgl: null };
    world.terrainTextures.set(id, handle);
    world.terrainTextureSizes.set(id, size);
    world.terrainTextureBytes += size;
    world.terrainWanted.add(id);
    world.nativeTextureRecipes.set(handle, {
      id,
      ground: false,
      kind: "color",
      baseOnly: false,
      srgb: false,
      authoredMips: true,
    });
    preview.textures.set(handle, { sourceKey: id, bytes: size } as GpuDiffuse);
    preview.textureSources.set(handle, { sourceKey: id } as GpuTextureSource);
    preview.textureBytes += size;
    return handle;
  };
  add(mask, terrainTextureBudget);
  const select = (...ids: string[]) => {
    const previous = world.terrainWanted;
    world.terrainWanted = new Set([mask, ...ids]);
    world.trimTerrainTextures(previous);
  };
  return { world, preview, add, select, requested, released, queued };
}

test("detached surface normals stay unavailable until their plan returns", () => {
  const { world, preview, add, select, requested } = fixture();
  const handle = add(normal);
  const recipe = world.nativeTextureRecipes.get(handle);
  const colors = ["a", "b", "c", "d"];
  for (const key of colors) add(key);
  const mesh: Chunk["mesh"] = {
    kind: "terrain",
    id: "tile",
    origin: [0, 0, 0],
    bounds: [0, 0, 0, 1, 1, 1],
    vertices: new Float32Array(4),
    indices: new Uint16Array([0, 0, 0]),
    terrainTangents: new Int16Array(4),
  };
  const span = { textureBounds: [0, 0, 0, 1, 1, 1] } as StreetDrawSpan;
  const layers = {
    textures: [mask, ...colors],
    normals: { textures: [normal], strength: [1, 0, 0, 0] },
  } as TerrainLayers;
  const resolve = () =>
    world.terrainTextures.resolve(mesh, span, layers, true, true, undefined, undefined)?.inputs
      .normals;
  select(...colors, normal);
  const peak = world.terrainTextureBytes;
  expect(resolve()?.[0]).toBe(handle);
  select(...colors);
  expect(resolve()).toBeUndefined();
  expect(world.terrainTextures.has(normal)).toBe(false);
  expect(world.nativeTextureRecipes.has(handle)).toBe(false);
  expect(world.terrainTextureBytes).toBe(peak - unit);
  expect(preview.textureSources.has(handle)).toBe(false);
  expect(preview.hasResidentTexture(handle)).toBe(true);
  select(...colors);
  expect(resolve()).toBeUndefined();
  select(...colors, normal);
  expect(resolve()?.[0]).toBe(handle);
  expect(world.nativeTextureRecipes.get(handle)).toBe(recipe);
  expect(world.terrainTextureBytes).toBe(peak);
  world.requestTerrainTextures();
  expect(requested).toEqual([]);
});

test("restoring the first surface leaves foreground priority for the next real miss", () => {
  for (const valid of [true, false]) {
    const { world, preview, add, select } = fixture();
    const handle = add(height);
    select(height);
    select();
    if (!valid) preview.textures.delete(handle);
    const group = (key: string) => ({ terrain: { textures: [mask, key] } as TerrainLayers });
    world.prepareTerrainTextures([group(height), group(color)], [], []);
    expect(world.foregroundTerrainTextures).toEqual([mask, valid ? color : height]);
    expect(world.terrainTextures.has(height)).toBe(valid);
  }
});

test("inactive terrain can exceed the active trimming threshold until current layers need room", () => {
  const { world, preview, add, select } = fixture();
  const a = add(normal, 5 * unit),
    b = add(height, 5 * unit);
  select(normal, height);
  select(height);
  expect(preview.hasResidentTexture(a)).toBe(true);
  select();
  expect(preview.hasResidentTexture(a)).toBe(true);
  expect(preview.hasResidentTexture(b)).toBe(true);
  add(color, 6 * unit);
  world.trimTerrainTextures();
  expect(preview.hasResidentTexture(a)).toBe(false);
  expect(preview.hasResidentTexture(b)).toBe(false);
  expect(world.terrainTextureBytes).toBe(terrainTextureBudget + 6 * unit);
});

test("only published resident layers without work in flight may be retained", () => {
  for (const state of [
    "queue",
    "pending",
    "reload",
    "coarse",
    "detail",
    "early",
    "missing",
    "staged",
    "loading",
    "invalid",
  ]) {
    const { world, preview, add, select, released, queued } = fixture();
    const handle = add(height);
    select(height);
    if (state === "queue") queued.add(handle);
    if (state === "pending") world.terrainPending.add(height);
    if (state === "reload")
      world.nativeReloads.set(1, { handle, recipe: world.nativeTextureRecipes.get(handle)! });
    if (state === "coarse") preview.textures.get(handle)!.coarseProp = true;
    if (state === "detail") preview.detailIds.set(handle, 1);
    if (state === "early") preview.residentEarlyTextures.add(handle);
    if (state === "missing") world.terrainMissing.add(height);
    if (state === "staged") preview.textures.delete(handle);
    if (state === "loading") world.loading = true;
    if (state === "invalid") preview.textures.get(handle)!.sourceKey = color;
    select();
    if (state === "loading") {
      expect(world.terrainTextures.get(height)).toBe(handle);
      world.loading = false;
      world.trimTerrainTextures();
    }
    expect(released).toContain(handle);
  }
});

test("pending replacement or lost allocation precludes reuse", () => {
  for (const conflict of ["replacement", "pending", "missing", "retired", "evicted"]) {
    const { world, preview, add, select, released } = fixture();
    const handle = add(height);
    select(height);
    select();
    const replacement = conflict === "replacement" ? add(height) : undefined;
    if (conflict === "pending") world.terrainPending.add(height);
    if (conflict === "missing") world.terrainMissing.add(height);
    if (conflict === "retired") preview.textures.get(handle)!.retired = true;
    if (conflict === "evicted") preview.textures.delete(handle);
    select(height);
    expect(released).toContain(handle);
    expect(world.terrainTextures.get(height)).toBe(replacement);
  }
});

test("active surfaces and queued work take priority over returning layers", async () => {
  const { world, preview, add, select, released } = fixture();
  const handle = add(height);
  select(height);
  select();
  expect(released).toEqual([]);
  expect(await preview.pressure.recover(preview, unit)).toBe(true);
  expect(released).toEqual([handle]);
  expect(preview.pressure.reclaimed).toBe(unit);
  expect(world.terrainTextures.has(mask)).toBe(true);
  expect(preview.canRetainTerrainLayers).toBe(false);
});

test("refresh, pressure limits and disposal drain detached terrain once", () => {
  for (const action of [
    "refresh",
    "finite",
    "loading",
    "dispose",
    "reclaim",
    "geometry",
    "failed",
  ]) {
    const { world, preview, add, select, released } = fixture();
    const handle = add(height);
    select(height);
    select();
    if (action === "refresh") world.refreshTextures();
    if (action === "finite") {
      preview.pressure.limit = terrainTextureBudget;
      world.trimTerrainTextures();
    }
    if (action === "loading") {
      world.loading = true;
      world.trimTerrainTextures();
    }
    if (action === "dispose") world.dispose();
    if (action === "geometry") {
      preview.reclaimGeometryBytes = unit;
      world.trimTerrainTextures();
    }
    if (action === "failed") {
      preview.pressure.failures++;
      world.trimTerrainTextures();
    }
    if (action === "reclaim") {
      preview.reclaimTextureBytes = unit;
      world.trimTerrainTextures();
    }
    expect(released.filter((h) => h === handle)).toHaveLength(1);
  }
});

test("reserve only a fraction of the active peak and never compound the allowance", () => {
  const { world, preview, add, select } = fixture();
  const handle = add(height, unit);
  select(height);
  const peak = world.terrainTextureBytes;
  select();
  const overlap = Math.floor(peak * terrainReturnBudget.overlapFraction);
  add(color, overlap);
  for (let i = 0; i < 8; i++) world.trimTerrainTextures();
  expect(preview.hasResidentTexture(handle)).toBe(true);
  add(normal, 1);
  world.trimTerrainTextures();
  expect(preview.hasResidentTexture(handle)).toBe(false);
});

test("the inactive limit keeps the newest terrain departures", () => {
  const { preview, add, select, released } = fixture();
  const count = terrainReturnBudget.maximumBytes / terrainTextureBudget;
  const ids = Array.from({ length: count + 1 }, (_, i) => height + i);
  const handles = ids.map((id) => add(id, terrainTextureBudget));
  select(...ids);
  select();
  expect(released).toEqual([handles[0]]);
  for (const handle of handles.slice(1)) expect(preview.hasResidentTexture(handle)).toBe(true);
});

test("larger working sets still have a fixed overlap ceiling", () => {
  const { world, preview, add, select } = fixture();
  const { maximumOverlapBytes, overlapFraction } = terrainReturnBudget;
  add(color, (maximumOverlapBytes + unit) / overlapFraction);
  const handle = add(height, maximumOverlapBytes);
  select(height, color);
  select(color);
  add(normal, maximumOverlapBytes);
  world.trimTerrainTextures();
  expect(preview.hasResidentTexture(handle)).toBe(true);
  add(normal + "next", 1);
  world.trimTerrainTextures();
  expect(preview.hasResidentTexture(handle)).toBe(false);
});

import { expect, test } from "bun:test";
import type { Chunk } from "../src/explore/world/street-world-types";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import { streetRigidInstanceLayout } from "../src/explore/world/street-instance-layout";
import { StreetWorld } from "../src/explore/world/street-world";
import type { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import {
  StreetInstalledMaterials,
  streetChunkOwner,
} from "../src/explore/world/street-world-installed-materials.hot";
import { streetWorldTextureDemandHot } from "../src/explore/world/street-world-texture-demand.hot";
import { streetTexturePlanning } from "../src/explore/streaming/street-streaming-constants";
import { streetWebgpuMeshRecovery } from "../src/explore/webgpu/street-webgpu-constants";
import { streetFrustum, type StreetStreamView } from "../src/explore/streaming/street-priority";

function mesh(id: string, fields: Record<string, unknown> = {}, ...spans: unknown[]) {
  return { mesh: { id, ...fields, appearance: { spans } } } as unknown as Chunk;
}

test("nearby tree inputs follow placement replacement and skip packed grass and unavailable colors", () => {
  const installed = new StreetInstalledMaterials();
  const tree = (id: string, x: number, flags = {}) =>
    Object.assign(mesh(id, flags, { texture: id }), {
      nativeFoliage: true,
      bounds: [x, 0, 0, x + 1, 1, 1] as Chunk["bounds"],
      textureDemand: { nativeMeshSpans: [0] },
    });
  const near = tree("near", 3);
  const placed = tree("placed", 7, { vegetation: 60 });
  const card = Object.assign(tree("card", 9), {
    nativeCanopyTexture: "atlas",
    nativeFoliage: false,
  });
  const hidden = tree("hidden", 3);
  for (const chunk of [
    placed,
    near,
    card,
    hidden,
    tree("absent", 1),
    tree("grass", 1, { packedVegetationTint: true }),
    tree("distant", streetWebgpuMeshRecovery.foliageRangeMeters + 1),
  ])
    installed.install(chunk);
  const inputs = () =>
    installed.nearbyTrees([0, 0, 0], new Map([["absent", null]]), (c) => c === hidden);
  expect(inputs()).toEqual({ colors: ["near", "placed"], atlases: ["atlas"] });
  installed.install(mesh("near"), near);
  installed.remove(placed);
  installed.remove(card);
  expect(inputs()).toEqual({ colors: [], atlases: [] });
  const limit = streetTexturePlanning.nearbyTreeColors;
  for (let i = 0; i <= limit; i++) installed.install(tree("source-" + i, 12));
  installed.install(tree("later", 2));
  expect(inputs().colors).toHaveLength(limit);
  expect(inputs().colors[0]).toBe("later");
});

test("a turn prepares ordinary colors on nearby single-child structures", () => {
  const installed = new StreetInstalledMaterials();
  const camera = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1, fov: 60 };
  const parent = (name: string, x = 40, fields = {}) =>
    Object.assign(
      mesh(
        name,
        { kind: "structure", placementLod: { children: 1 }, ...fields },
        { texture: "0x" + name, count: 6 },
        { texture: "0x" + name, count: 3 },
        { texture: "0x001", count: 3, overlay: true },
        { texture: "0x002", count: 3, cutout: true },
        { texture: "0x003", count: 0 },
        { texture: "terrain-layer:mask", count: 3 },
      ),
      { bounds: [x, 31, 0, x + 6, 35, 8] as Chunk["bounds"] },
    );
  const near = parent("a");
  const hidden = parent("b");
  const sources = () =>
    installed.approachingOpaqueColors(camera, new Map([["0xc", null]]), (c) => c === hidden);
  for (const chunk of [
    near,
    hidden,
    parent("c"),
    parent("d", -60),
    parent("e", 170),
    parent("f", 40, { placementLod: { children: 2 } }),
    parent("ff", 40, { interior: {} }),
    parent("fc", 40, { instances: {} }),
  ])
    installed.install(chunk);
  expect(sources()).toEqual(["0xa"]);
  const next = parent("a", 200);
  installed.install(next, near);
  expect(sources()).toEqual([]);
  installed.remove(next);
  const limit = streetTexturePlanning.turnStructureColors;
  for (let i = 0; i <= limit; i++) installed.install(parent(String(i + 100), 60));
  installed.install(near);
  expect(sources()).toHaveLength(limit);
  expect(sources()[0]).toBe("0xa");
  installed.remove(near);
  expect(sources()).not.toContain("0xa");
});

test("turn lookahead prepares repeated rigid props without displacing structure colors", () => {
  const installed = new StreetInstalledMaterials();
  const camera = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1, fov: 60 };
  const group = (id: string, x = 30, count = 2, fields = {}, color = id) =>
    Object.assign(
      mesh(
        id,
        {
          kind: "prop",
          instances: { poses: new Float32Array(count * streetRigidInstanceLayout.strideFloats) },
          ...fields,
        },
        { texture: "0x" + color, count: 6 },
        { texture: "0xfe", count: 6, overlay: true },
        { texture: "0xff", count: 6, cutout: true },
      ),
      { bounds: [x, 20, 0, x + 8, 27, 1] as Chunk["bounds"] },
    );
  const near = group("a");
  const hidden = group("b");
  const sources = () =>
    installed.approachingOpaqueColors(camera, new Map([["0xc", null]]), (c) => c === hidden);
  for (const chunk of [
    near,
    hidden,
    group("c"),
    group("d", 90),
    group("e", -60),
    group("f", 30, 1),
    group("aa", 30, 2, { interior: {} }),
    group("ab", 30, 2, { instances: { affine: true, poses: new Float32Array(32) } }),
  ])
    installed.install(chunk);
  expect(sources()).toEqual(["0xa"]);
  const next = group("a", 90);
  installed.install(next, near);
  expect(sources()).toEqual([]);
  installed.install(near, next);
  const wall = group("11", 65, 1, {
    kind: "structure",
    placementLod: { children: 1 },
    instances: undefined,
  });
  installed.install(wall);
  installed.install(group("12", 30, 2, {}, "11"));
  expect(sources()).toEqual(["0x11", "0xa"]);
  const limit = streetTexturePlanning.turnPropColors;
  for (let i = 0; i <= limit; i++) installed.install(group(String(i + 100), 40));
  expect(sources()).toHaveLength(1 + limit);
  expect(sources().slice(0, 2)).toEqual(["0x11", "0xa"]);
  installed.remove(near);
  expect(sources()).not.toContain("0xa");
});

test("turn lookahead follows visible reads and keeps decoded handles eligible for upload", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const index = new StreetInstalledMaterials();
  Object.assign(world, {
    installedMaterials: index,
    webgpuPreview: {
      residency: { textureBytes: Infinity },
      updateFoliageCoverage() {},
      setGroundTextureDemand() {},
      setPlacedDecalSources() {},
      setSurfaceSourceKeys() {},
    },
  });
  const tree = (texture: string, x: number): Chunk["mesh"] => ({
    id: texture,
    kind: "foliage",
    vegetation: 80,
    origin: [x, 0, 0],
    bounds: [0, -1, -1, 0, 1, 1],
    vertices: new Float32Array([0, -1, -1, 0, 0, 1, 0, 1, -1]),
    indices: new Uint16Array([0, 1, 2]),
    appearance: { uv: new Float32Array(6), spans: [{ first: 0, count: 3, texture, cutout: true }] },
  });
  const ahead = tree("visible", 6),
    back = tree("behind", -5);
  world.install(null, [back, ahead], undefined, "vegetation");
  index.install(
    Object.assign(
      mesh(
        "wall",
        { kind: "structure", placementLod: { children: 1 } },
        { texture: "0xabc", count: 6 },
      ),
      { bounds: [40, 31, 0, 46, 35, 8] as Chunk["bounds"] },
    ),
  );
  const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1 };
  index.install(
    Object.assign(
      mesh(
        "row",
        {
          kind: "prop",
          instances: { poses: new Float32Array(2 * streetRigidInstanceLayout.strideFloats) },
        },
        { texture: "0xdef", count: 6 },
      ),
      { bounds: [40, 30, 0, 56, 33, 1] as Chunk["bounds"] },
    ),
  );
  const prepare = () =>
    world.prepareTextures([world.chunks.get("visible")!], camera, streetFrustum(camera), [], false);
  prepare();
  expect(world.materialPlan!.queue).toEqual(["visible"]);
  world.loading = false;
  prepare();
  expect(world.materialPlan!.queue).toEqual(["visible", "behind", "0xabc", "0xdef"]);
  expect(world.materialMipTargets.get("0xabc")).toBe(streetTexturePlanning.turnColorSide);
  expect(world.materialMipTargets.get("0xdef")).toBe(streetTexturePlanning.turnColorSide);
  world.textures.set("0xdef", {} as StreetTextureHandle);
  world.textures.set("0xabc", {} as StreetTextureHandle);
  world.textures.set("behind", {} as StreetTextureHandle);
  prepare();
  expect(world.materialPlan!.queue).toEqual(["visible"]);
  expect(world.nativeEarlyReloadWanted.has("behind")).toBeTrue();
  expect(world.nativeEarlyReloadWanted.has("0xabc")).toBeTrue();
  expect(world.nativeEarlyReloadWanted.has("0xdef")).toBeTrue();
});

test("retiring an owner keeps texture references from other instances, kinds and live quality settings", () => {
  const installed = new StreetInstalledMaterials();
  const surface = mesh(
    "one",
    {},
    {
      texture: "shared",
      fallback: "fill",
      terrain: { sectorPage: "sector", sectorBlendPage: "blend" },
    },
    {
      texture: "shared",
      decalLayers: ["secondary", "mask"],
      road: {
        textures: ["road", "shared"],
        height: { textures: [undefined, "height"] },
        tint: { texture: "tint" },
        parallax: { texture: "parallax" },
      },
    },
  );
  const tree = mesh("two", { vegetation: 20 }, { texture: "shared" }, { texture: "sector" });
  const all = [
    "shared",
    "fill",
    "blend",
    "secondary",
    "mask",
    "road",
    "height",
    "tint",
    "parallax",
  ];
  installed.install(surface);
  for (const id of all) expect(installed.has(id, false)).toBeTrue();
  expect(installed.has("sector", false)).toBeFalse();
  expect(installed.has("sector", true)).toBeTrue();
  installed.install(tree);
  expect(installed.has("sector", false)).toBeTrue();
  installed.remove(surface);
  for (const id of all) expect(installed.has(id, true)).toBe(id === "shared");
  const replacement = mesh("two", { vegetation: 20, interior: {} }, { texture: "new" });
  installed.install(replacement, tree);
  expect(installed.has("shared", true)).toBeFalse();
  expect(installed.has("sector", true)).toBeFalse();
  expect(installed.has("new", true)).toBeTrue();
  expect(installed.byOwner.region.size).toBe(0);
  expect(installed.byOwner.vegetation.size).toBe(0);
  expect(installed.byOwner.interior.get("two")).toBe(replacement);
  installed.remove(replacement);
  expect(installed.has("new", true)).toBeFalse();
});

test("replacing a chunk preserves packed canopy order across owner and representation changes", () => {
  const installed = new StreetInstalledMaterials();
  const chunks = new Map<string, Chunk>();
  const update = (c: Chunk) => {
    const { id } = c.mesh;
    installed.install(c, chunks.get(id));
    chunks.set(id, c);
  };
  const packed = { packedSlodCenter: [0, 0, 0], vegetation: 3 };
  update(mesh("a"));
  update(mesh("b", packed));
  update(mesh("c", packed));
  update(mesh("b", packed));
  update(mesh("a", packed));
  const order = () => [...installed.packedGroups(chunks)].map((c) => c.mesh.id);
  expect(order()).toEqual(["a", "b", "c"]);
  update(mesh("b"));
  expect(order()).toEqual(["a", "c"]);
  for (const [id, c] of installed.byOwner.vegetation) {
    installed.remove(c);
    chunks.delete(id);
  }
  expect(order()).toEqual([]);
  expect([...chunks.keys()]).toEqual(["b"]);
  expect(streetChunkOwner(mesh("zero", { vegetation: 0 }))).toBe("vegetation");
});

test("departed texture cleanup honors requested and pending resources without rescanning meshes", () => {
  const installed = new StreetInstalledMaterials();
  const entry = mesh("active", {}, { texture: "retained" });
  installed.install(entry);
  const removed: string[] = [];
  const state = {
    installedMaterials: installed,
    sectorTerrainDetail: false,
    materialPlan: { wanted: new Set(["requested"]) },
    groundPlan: { wanted: new Set(["ground"]) },
    nativeReloadWanted: new Set(["reload"]),
    textures: new Map(
      ["retained", "requested", "reload", "evict", "failed"].map(
        (k) => [k, k === "failed" ? null : k] as const,
      ),
    ),
    groundTextures: new Map([["ground", "ground"]]),
    pending: new Set(["retained", "evict"]),
    groundPending: new Set(["ground"]),
    materialMipUpgrades: new Set(["evict"]),
    foregroundRoadPending: new Set(["evict"]),
    deleteMaterialTexture: (id: string) => removed.push(id),
  };
  const retire = () => streetWorldTextureDemandHot.retireDepartedTextures.call(state);
  retire();
  expect(removed).toEqual(["evict"]);
  expect([...state.pending]).toEqual(["retained"]);
  expect(state.foregroundRoadPending.size + state.materialMipUpgrades.size).toBe(0);
  installed.remove(entry);
  retire();
  expect(removed).toEqual(["evict", "retained"]);
  expect([...state.textures.keys()]).toEqual(["requested", "reload", "failed"]);
  expect([...state.groundPending]).toEqual(["ground"]);
});

test("scene installation and lane eviction keep the index synchronized with surviving mesh versions", () => {
  const preview = {
    setTextureReloadRecipe() {},
    setGeometryEvictionListener() {},
    updateFoliageCoverage() {},
    removeFoliageCoverage() {},
  } as unknown as StreetWebgpuPreview;
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
    undefined,
    false,
    undefined,
    undefined,
    undefined,
    preview,
  );
  const installed = world.installedMaterials!;
  function surface(id: string, texture: string, vegetation = false): Chunk["mesh"] {
    return {
      id,
      kind: vegetation ? "foliage" : "structure",
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 10, 10, 10],
      vertices: new Float32Array(),
      indices: new Uint16Array(),
      appearance: { uv: new Float32Array(), spans: [{ first: 0, count: 0, texture }] },
      ...(vegetation
        ? { vegetation: 80, packedSlodCenter: [0, 0, 0] as [number, number, number] }
        : {}),
    };
  }
  const packed = () => [...installed.packedGroups(world.chunks)].map((c) => c.mesh.id);
  const keep = (texture: string) => installed.has(texture, true);
  world.install(null, [
    surface("tree", "old"),
    surface("tree-b", "atlas", true),
    surface("shell:lod", "shell"),
  ]);
  world.install(null, [surface("tree", "atlas", true), surface("tree", "alternate", true)]);
  expect(packed()).toEqual(["tree", "tree-b"]);
  expect(keep("old")).toBeFalse();
  expect(installed.byOwner.region.has("tree")).toBeFalse();
  expect(installed.byOwner.vegetation.get("tree")).toBe(world.chunks.get("tree"));
  const provisional = surface("tree", "preview");
  provisional.foregroundPreview = true;
  world.install(["shell"], [provisional]);
  expect(keep("preview")).toBeFalse();
  expect(keep("shell")).toBeTrue();
  expect(keep("alternate")).toBeTrue();
  world.install(["tree"], [], undefined, "vegetation");
  expect(packed()).toEqual(["tree"]);
  expect(keep("atlas")).toBeFalse();
  world.install(["shell"], [surface("shell", "permanent")]);
  expect(keep("shell")).toBeFalse();
  expect(keep("permanent")).toBeTrue();
  world.install(null, [surface("tree", "permanent")]);
  expect(keep("alternate")).toBeFalse();
  expect(packed()).toEqual([]);
  world.install([], [], undefined, "vegetation");
  expect(world.chunks.size).toBe(2);
  world.install([], []);
  expect(world.chunks.size).toBe(0);
  expect(keep("permanent")).toBeFalse();
  expect(installed.byOwner.region.size + installed.byOwner.vegetation.size).toBe(0);
});

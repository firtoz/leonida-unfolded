import { expect, test } from "bun:test";
import type { Chunk } from "../src/explore/world/street-world-types";
import { StreetWorld } from "../src/explore/world/street-world";
import type { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import {
  StreetInstalledMaterials,
  streetChunkOwner,
} from "../src/explore/world/street-world-installed-materials.hot";
import { streetWorldTextureDemandHot } from "../src/explore/world/street-world-texture-demand.hot";

function mesh(id: string, fields: Record<string, unknown> = {}, ...spans: unknown[]) {
  return { mesh: { id, ...fields, appearance: { spans } } } as unknown as Chunk;
}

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

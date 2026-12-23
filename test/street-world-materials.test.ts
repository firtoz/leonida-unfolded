import { test, expect } from "bun:test";
import { zlibSync } from "fflate";
import { Archive } from "../src/archives/archive.disk";
import { view } from "../src/archives/archive";
import {
  groundHelipads,
  rangeBounds,
  type NativePart,
  type Bounds,
} from "../src/map/native-spatial";
import { streetDrawColorRoute } from "../src/explore/materials/street-material-constants";
import { closeMaterialLimit } from "../src/explore/world/street-world-render-inputs.hot";
import { StreetWorld } from "../src/explore/world/street-world";
import {
  authoredDiffusePrefix,
  batchMasks,
  batchSurfacePrefix,
  terrainNormalPrefix,
} from "../src/explore/terrain/street-terrain-material";
import { streetInteriorCubePrefix } from "../src/explore/environment/street-cube-texture";
import {
  streetWebgpuRoomRecovery,
  streetWebgpuSkylineAtlas,
} from "../src/explore/webgpu/street-webgpu-constants";
import { streetBudgets } from "../src/explore/streaming/street-capacity";
import {
  streetFrustum,
  streetTerrainFrustum,
  type StreetStreamView,
} from "../src/explore/streaming/street-priority";
import { streetTexturePlanning } from "../src/explore/streaming/street-streaming-constants";
import {
  streetCameraFrustumCorners,
  streetWebgpuProjection,
} from "../src/explore/view/street-camera-projection.hot";
import { terrainDebugRaster } from "../src/explore/terrain/street-terrain-thumbnail";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { loadCollisionRegions } from "../src/explore/world/street-collision";
import type { InteriorScene } from "../src/explore/world/street-interior";
import { readInteriorCollision } from "../src/explore/world/street-interior-collision";

test("material selection is independent of mesh delivery order and prior residency", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const meshes = Array.from({ length: 384 }, (_, index) => index + 1000);
  const plan = (order: number[], cached: number) => {
    const world = new StreetWorld(
      gl,
      [0, 0, 0],
      () => {},
      () => {},
    );
    world["textures"].set(`material-${cached}`, { webgl: {} as WebGLTexture });
    world.install(
      null,
      order.map((index) => ({
        id: `wall-${index}`,
        kind: "structure",
        origin: [100, 0, 0],
        bounds: [0, 0, 0, 0, 4, 4],
        vertices: new Float32Array([0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 4, 0]),
        indices: new Uint32Array([0, 1, 2]),
        appearance: {
          uv: new Float32Array(6),
          spans: [{ first: 0, count: 3, texture: `material-${index}` }],
        },
      })),
    );
    world["prepareTextures"](
      [...world["chunks"].values()],
      { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1 },
      () => true,
      [],
      false,
    );
    return [...world["materialPlan"]!.wanted];
  };
  const cold = plan(meshes, 1000);
  expect(cold[0]).toBe("material-1000");
  expect(cold).not.toContain("material-1383");
  expect(plan([...meshes].reverse(), 1383)).toEqual(cold);
});

test("only lit, nearby batches fill spare close colour slots", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const patch = (id: string, x: number, prefix: string): StreetChunk => ({
    id,
    kind: "foliage",
    origin: [x, 0, 0],
    bounds: [0, -1, -1, 1, 1, 1],
    vertices: new Float32Array(12),
    indices: new Uint16Array([0, 1, 2]),
    packedVegetationTint: true,
    appearance: {
      uv: new Float32Array(6),
      spans: [
        {
          first: 0,
          count: 3,
          texture: id,
          bump: terrainNormalPrefix + id,
          plantSurface: { spec: prefix + id, grazing: -0.3 },
        },
      ],
    },
  });
  world.install(null, [
    patch("ordinary", 2, batchSurfacePrefix),
    patch("coat", 3, batchMasks.prefix),
    patch("leaf", 1, "other:"),
    patch("far", 45, batchSurfacePrefix),
    ...Array.from({ length: closeMaterialLimit + 2 }, (_, i) =>
      patch("scatter" + i, 6 + i, batchSurfacePrefix),
    ),
  ]);
  const preview = {
    residency: { textureBytes: Infinity },
    authoredTreeNormals: true,
    setGroundTextureDemand() {},
    setPlacedDecalSources() {},
    setSurfaceSourceKeys() {},
  };
  Object.assign(world, { lightingMaterials: true, webgpuPreview: preview });
  world.closestCenterSurface = () => null;
  const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1 };
  const prepare = (limit?: number) =>
    world.prepareTextures(
      [...world.chunks.values()].slice(0, limit),
      camera,
      streetFrustum(camera),
      [],
      false,
    );
  prepare(4);
  expect(world.closeWanted).toEqual(new Set(["ordinary", "coat"]));
  expect(world.chunks.get("ordinary")?.drawColorRoutes?.[0]).toBe(
    streetDrawColorRoute.preferredRefinement,
  );
  expect(world.chunks.get("leaf")?.drawColorRoutes?.[0]).toBe(streetDrawColorRoute.refined);
  prepare();
  expect(world.closeWanted.size).toBe(closeMaterialLimit);
  expect(world.closeWanted.has("far")).toBe(false);
  preview.authoredTreeNormals = false;
  prepare();
  expect(world.closeWanted.size).toBe(0);
});

test("approaching an interior prepares nearby colors before extra normal maps", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const bounds: Bounds = [0, -2, 0, 32, 2, 4];
  const scene: InteriorScene = {
    id: "room",
    bounds,
    rooms: [bounds],
    portals: [],
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
  };
  const panel = (id: string, x: number): StreetChunk => ({
    id,
    kind: "structure",
    interior: { scene, rooms: [0] },
    origin: [x, 0, 0],
    bounds: [0, -1, -1, 0, 1, 1],
    vertices: new Float32Array([0, -1, -1, 0, 0, 1, 0, 1, -1]),
    indices: new Uint16Array([0, 1, 2]),
    appearance: {
      uv: new Float32Array(6),
      spans: [
        { first: 0, count: 3, surfacePalette: true, texture: id, bump: terrainNormalPrefix + id },
      ],
    },
  });
  const { interiorApproachMeters: range, interiorApproachInputs: limit } = streetTexturePlanning;
  world.install(
    null,
    [
      panel("behind", -5),
      panel("far", range + 1),
      panel("near", 5),
      ...Array.from({ length: limit }, (_, i) => panel("wall" + i, 10)),
    ],
    undefined,
    "interior",
  );
  Object.assign(world, {
    lightingMaterials: true,
    webgpuPreview: {
      residency: { textureBytes: Infinity },
      setGroundTextureDemand() {},
      setPlacedDecalSources() {},
      setSurfaceSourceKeys() {},
    },
  });
  world.closestCenterSurface = () => null;
  const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1 };
  const prepare = (count: number) =>
    world.prepareTextures(
      [...world.chunks.values()].slice(0, count),
      camera,
      streetFrustum(camera),
      [],
      false,
    );
  prepare(3);
  const normal = terrainNormalPrefix + "near";
  expect([...world.nativeEarlyReloadWanted]).toEqual(["near", normal]);
  expect(world.materialPlan!.wanted.has(normal)).toBe(false);
  prepare(world.chunks.size);
  expect(world.nativeEarlyReloadWanted.size).toBe(limit);
  expect(world.nativeEarlyReloadWanted.has("near")).toBe(true);
  expect(world.nativeEarlyReloadWanted.has(normal)).toBe(false);
  prepare(0);
  expect(world.nativeEarlyReloadWanted.size).toBe(0);
});

test("window variants share one early interior slot, even with a missing projection", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const { visibleGroups, visibleCubes } = streetWebgpuRoomRecovery;
  const panel = (name: string, colorCube: string, x: number): StreetChunk => ({
    id: name,
    kind: "structure",
    origin: [x, 0, 0],
    bounds: [0, -1, -1, 0, 1, 1],
    vertices: new Float32Array([0, -1, -1, 0, 0, 1, -1, 0, 0, 0, 1, 0]),
    indices: new Uint16Array([0, 1, 2]),
    appearance: {
      uv: new Float32Array(6),
      spans: [
        {
          first: 0,
          count: 3,
          texture: name,
          room: {
            colorCube,
            projected: name,
            parameters: [0, 1, 1, 1],
            optics: name.startsWith("window")
              ? {
                  lightCube: "light-" + name,
                  normal: "bump-" + name,
                  textures: ["base", "coat", "tint", "mask0", "mask1"],
                  coatingTint: "tint-" + name,
                  density: [1, 1, 1, 0],
                  absorption: [1, 1, 1, 1],
                  emission: [1, 1, 1, 0],
                  refraction: [1.2, 1],
                  refractionEnabled: true,
                  baseTint: 1,
                  baseSecondary: false,
                  response: [1, 1, 1, 1],
                  coating: [0, 1, 1, 1],
                }
              : undefined,
          },
        },
      ],
    },
  });
  world.install(null, [
    ...Array.from({ length: visibleGroups + 1 }, (_, i) => panel("curtain" + i, "shared", 10)),
    ...Array.from({ length: visibleCubes }, (_, i) => panel("window" + i, "room" + i, 15 + i)),
  ]);
  Object.assign(world, {
    roomTexturesSupported: true,
    webgpuPreview: {
      residency: { textureBytes: Infinity },
      setGroundTextureDemand() {},
      setPlacedDecalSources() {},
      setSurfaceSourceKeys() {},
    },
  });
  world.closestCenterSurface = () => null;
  const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1 };
  const projection = authoredDiffusePrefix + "window0";
  world.terrainMissing.add(projection);
  const missingLight = streetInteriorCubePrefix + "light-window1";
  world.terrainMissing.add(missingLight);
  world.prepareTextures([...world.chunks.values()], camera, streetFrustum(camera), [], false);
  const cubes = [...world.nativeEarlyReloadWanted].filter(
    (id) =>
      id.startsWith(streetInteriorCubePrefix) &&
      !id.startsWith(streetInteriorCubePrefix + "light-"),
  );
  expect(cubes).toHaveLength(visibleCubes);
  expect(cubes).toContain(streetInteriorCubePrefix + "shared");
  expect(cubes).toContain(streetInteriorCubePrefix + "room0");
  expect(cubes).not.toContain(streetInteriorCubePrefix + "room" + (visibleCubes - 1));
  expect(world.terrainWanted.has(streetInteriorCubePrefix + "room0")).toBe(true);
  expect(world.terrainWanted.has(projection)).toBe(false);
  expect(world.nativeEarlyReloadWanted.has(streetInteriorCubePrefix + "light-window0")).toBe(true);
  expect(world.nativeEarlyReloadWanted.has(terrainNormalPrefix + "bump-window0")).toBe(true);
  expect(world.nativeEarlyReloadWanted.has(missingLight)).toBe(false);
  expect(world.terrainWanted.has(missingLight)).toBe(false);
  expect(
    world.nativeEarlyReloadWanted.has(
      streetInteriorCubePrefix + "light-window" + (visibleCubes - 1),
    ),
  ).toBe(false);
  expect(world.terrainWanted.has(authoredDiffusePrefix + "window1")).toBe(true);
  expect(world.nativeEarlyReloadWanted.has(authoredDiffusePrefix + "window1")).toBe(false);
});

test("a flight promotes a bounded set of visible sector and nearby skyline sources", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, aspect: 1 };
  const panel = (id: string, x: number, modelName = id): StreetChunk => ({
    id,
    modelName,
    kind: "skyline",
    origin: [x, 0, 0],
    bounds: [0, -8, -8, 0, 8, 8],
    vertices: new Float32Array([0, -8, -8, 0, 0, 8, -8, 0, 0, 0, 8, 0]),
    indices: new Uint16Array([0, 1, 2]),
    appearance: {
      uv: new Float32Array(6),
      spans: [{ first: 0, count: 3, texture: id }],
    },
  });
  const { earlyGroups } = streetWebgpuSkylineAtlas;
  world.install(null, [
    panel("sign", 100),
    panel("distant", 300),
    panel("behind", -80, "n1_w1_slod4"),
    ...Array.from({ length: earlyGroups }, (_, i) =>
      panel("sector" + i, 450 + i * 20, "n1_w1_slod4"),
    ),
  ]);
  Object.assign(world, {
    webgpuPreview: {
      residency: { textureBytes: Infinity },
      acceptsStreamingSources: true,
      setGroundTextureDemand() {},
      setPlacedDecalSources() {},
      setSurfaceSourceKeys() {},
    },
  });
  world.closestCenterSurface = () => null;
  const early = (aerial: boolean) => {
    world.flightTerrain = aerial;
    world.prepareTextures([...world.chunks.values()], camera, streetFrustum(camera), [], false);
    return [...world.nativeEarlyReloadWanted];
  };
  const picked = early(true);
  expect(picked).toHaveLength(earlyGroups);
  expect(picked).toContain("sign");
  expect(picked).toContain("sector0");
  expect(picked).not.toContain("sector" + (earlyGroups - 1));
  expect(picked).not.toContain("distant");
  expect(picked).not.toContain("behind");
  expect(early(false)).toEqual([]);
});

test("a visible sign texture stays selected as larger structures stream in", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const camera = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1, fov: 55 };
  function surface(
    id: string,
    origin: StreetChunk["origin"],
    width: number,
    depth: number,
  ): StreetChunk {
    const textureBounds: Bounds = [0, -width / 2, 0, depth, width / 2, width];
    return {
      id,
      kind: "structure",
      origin,
      bounds: textureBounds,
      vertices: new Float32Array([
        0,
        -width / 2,
        0,
        0,
        depth,
        width / 2,
        0,
        0,
        0,
        width / 2,
        width,
        0,
      ]),
      indices: new Uint32Array([0, 1, 2]),
      appearance: {
        uv: new Float32Array(6),
        spans: [{ first: 0, count: 3, texture: id, textureBounds }],
      },
    };
  }
  const wanted = () => {
    world["prepareTextures"](
      [...world["chunks"].values()],
      camera,
      streetFrustum(camera),
      [],
      false,
    );
    return world["materialPlan"]!.wanted;
  };
  world.install(null, [
    surface("sign", [150, 0, 0], 5, 0),
    surface("offscreen-sign", [150, 200, 0], 5, 0),
  ]);
  expect(wanted().has("sign")).toBeTrue();
  world.install(
    null,
    Array.from({ length: 384 }, (_, index) => surface(`building-${index}`, [100, 0, 0], 20, 20)),
  );
  expect(wanted().has("sign")).toBeTrue();
  expect(wanted().has("offscreen-sign")).toBeFalse();
});

test("settled views stream all scene materials while aerial views prioritize more skyline textures", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const camera = { eye: [0, 0, 60] as const, yaw: 0, pitch: 0, aspect: 1, fov: 55 };
  const meshes = Array.from({ length: 480 }, (_, index): StreetChunk => {
    const skyline = index >= 384;
    const id = skyline ? `skyline-${index}` : `building-${index}`;
    return {
      id,
      kind: skyline ? "skyline" : "structure",
      origin: [skyline ? 500 : 120, 0, 60],
      bounds: [0, -8, 0, 16, 8, 16],
      vertices: new Float32Array([0, -8, 0, 0, 16, 8, 0, 0, 0, 8, 16, 0]),
      indices: new Uint32Array([0, 1, 2, 0, 1, 2]),
      appearance: {
        uv: new Float32Array(6),
        spans: [
          { first: 0, count: 3, texture: id },
          { first: 3, count: 3, texture: `ground-${index}`, ground: true },
        ],
      },
    };
  });
  world.install(null, meshes);
  const plan = (aerial: boolean) => {
    world["flightTerrain"] = aerial;
    world["prepareTextures"](
      [...world["chunks"].values()],
      camera,
      streetFrustum(camera),
      [],
      false,
    );
    const { wanted, queue } = world["materialPlan"]!;
    return {
      wanted: wanted.size,
      groundWanted: world["groundPlan"]!.wanted.size,
      earlySkyline: queue.slice(0, 165).filter((id) => id.startsWith("skyline-")).length,
    };
  };
  expect(plan(true)).toEqual(plan(false));
  expect(
    world.install(
      meshes.map(({ id }) => id),
      [],
    ),
  ).toBeTrue();
  const ground = plan(false),
    aerial = plan(true);
  expect(aerial.earlySkyline).toBeGreaterThan(ground.earlySkyline);
  expect(aerial.wanted).toBe(meshes.length);
  expect(aerial.groundWanted).toBe(meshes.length);
});

test("the foreground plan preserves scene, ground and layered textures across region loads", () => {
  const deleted: WebGLTexture[] = [];
  const gl = {
    getExtension: () => null,
    deleteTexture: (texture: WebGLTexture) => deleted.push(texture),
  } as unknown as WebGL2RenderingContext;
  const requests: string[] = [];
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    (id) => requests.push(id),
  );
  world["textures"].set("previous-region", { webgl: {} as WebGLTexture });
  world["groundTextures"].set("previous-ground", { webgl: {} as WebGLTexture });
  world["terrainTextures"].set("previous-layer", { webgl: {} as WebGLTexture });
  world["terrainTextureBytes"] = 96 * 1024 * 1024;
  world["requestTextureSet"](false, {
    wanted: new Set(["local"]),
    queue: ["local"],
    foregroundRoad: [],
    dynamic: [],
  });
  world["requestTextureSet"](true, {
    wanted: new Set(["ground"]),
    queue: ["ground"],
    foregroundRoad: [],
    dynamic: [],
  });
  world["trimTerrainTextures"]();
  expect(requests).toEqual(["local", "ground"]);
  expect(deleted).toEqual([]);
  expect(world["textures"].has("previous-region")).toBeTrue();
  expect(world["groundTextures"].has("previous-ground")).toBeTrue();
  expect(world["terrainTextures"].has("previous-layer")).toBeTrue();
});

test("settled road requests keep all visible masks and heights", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const roads: Parameters<StreetWorld["planTextureSet"]>[3] = Array.from({ length: 8 }, (_, i) => ({
    bounds: [i, 0, 0, i + 1, 1, 1],
    road: {
      textures: [
        `road-weights:${i}`,
        `road-surface:${i}:0`,
        `road-surface:${i}:1`,
        `road-surface:${i}:2`,
        `road-surface:${i}:3`,
      ],
      useProjectedColor: true,
      primary: [1, 1, 1, 1],
      secondary: [0, 0, 0, 0],
      powers: [1, 1, 1, 1],
      height: {
        textures: [`road-height:${i}:0`, `road-height:${i}:1`, null, null],
        gain: [1, 1, 1, 1],
        cutoff: [0, 0, 0, 0],
      },
    },
  }));
  world["textures"].set("road-weights:6", null);
  world["textures"].set("road-height:7:0", null);
  world.install([], []);
  const { wanted, queue } = world["planTextureSet"]([], false, [], roads);
  const expected = roads
    .slice(0, 7)
    .flatMap(({ road }) => [...road.textures, ...road.height!.textures.filter((id) => id !== null)])
    .filter((id) => id !== "road-weights:6");
  expect([...wanted]).toEqual(expected);
  expect(queue).toEqual(expected);
});

test("the foreground road can start while object texture requests fill the regular lane", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const requested: string[] = [];
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    (id) => requested.push(id),
  );
  const road = ["road-weights:mask", "road-surface:color", "road-height:height"];
  const otherRoad = ["road-weights:other", "road-surface:other"];
  for (let i = 0; i < streetBudgets.materialReads; i++) world["pending"].add("object-" + i);
  world["requestTextureSet"](false, {
    wanted: new Set(road),
    queue: road,
    foregroundRoad: road,
    dynamic: [],
  });
  world["requestTextureSet"](false, {
    wanted: new Set(otherRoad),
    queue: otherRoad,
    foregroundRoad: otherRoad,
    dynamic: [],
  });
  expect(requested).toEqual(road);
  for (const id of road) world.installTexture(id, null, false);
  world["requestTextureSet"](false, {
    wanted: new Set(otherRoad),
    queue: otherRoad,
    foregroundRoad: otherRoad,
    dynamic: [],
  });
  expect(requested).toEqual([...road, ...otherRoad]);
});

test("visible terrain pages start while ordinary material reads are full", () => {
  const requests: string[] = [];
  const world = new StreetWorld(
    { getExtension: () => null } as unknown as WebGL2RenderingContext,
    [0, 0, 0],
    () => {},
    (id) => requests.push(id),
  );
  for (let i = 0; i < streetBudgets.materialReads; i++) world["pending"].add("object-" + i);
  const capacity = streetTexturePlanning.terrainPagesInFlight;
  const followupCapacity = streetTexturePlanning.terrainPagesInFlightAfterFirstBake;
  const dynamic = Array.from(
    { length: followupCapacity + 3 },
    (_, index) => "dynamic-terrain:" + index,
  );
  const plan = { wanted: new Set(dynamic), queue: ["ordinary"], foregroundRoad: [], dynamic };
  world["requestTextureSet"](false, plan);
  world["requestTextureSet"](false, plan);
  expect(requests).toEqual(dynamic.slice(0, capacity));
  world.installTexture(dynamic[0]!, null, false);
  world["requestTextureSet"](false, plan);
  expect(requests).toEqual(dynamic.slice(0, capacity + 1));
  world["pending"].delete(dynamic[1]);
  world["textures"].set(dynamic[1], { webgl: null });
  world["requestTextureSet"](false, plan);
  expect(requests).toEqual(dynamic.slice(0, followupCapacity + 2));
});

test("background terrain keeps a smaller lookahead while foreground geometry is loading", () => {
  const requests: string[] = [];
  const world = new StreetWorld(
    { getExtension: () => null } as unknown as WebGL2RenderingContext,
    [0, 0, 0],
    () => {},
    (id) => requests.push(id),
  );
  world.setTerrainScheduler(true);
  const dynamic = Array.from({ length: 8 }, (_, i) => "dynamic-terrain:" + i);
  const plan = { dynamic, wanted: new Set(dynamic), queue: [], foregroundRoad: [] };
  world["requestTextureSet"](false, plan);
  expect(requests).toEqual(
    dynamic.slice(0, streetTexturePlanning.backgroundTerrainPagesDuringGeometryLoad),
  );

  world["requestTextureSet"](false, { ...plan, centerTerrainPage: dynamic[2] });
  expect(requests).toEqual(dynamic.slice(0, streetTexturePlanning.terrainPagesInFlight));
});

test("one newly confirmed center page can start while previous terrain bakes are pending", () => {
  const requests: string[] = [];
  const centerReadAhead: string[] = [];
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    (id, _ground, options) => {
      requests.push(id);
      if (options?.centerTerrainLookahead) centerReadAhead.push(id);
    },
  );
  const capacity = streetTexturePlanning.terrainPagesInFlight;
  const oldPages = Array.from({ length: capacity }, (_, index) => "dynamic-terrain:old-" + index);
  const makePlan = (dynamic: string[], centerTerrainPage?: string) => ({
    wanted: new Set(dynamic),
    queue: [],
    foregroundRoad: [],
    dynamic,
    centerTerrainPage,
  });
  world["requestTextureSet"](false, makePlan(oldPages));
  const center = "dynamic-terrain:first-center";
  const next = "dynamic-terrain:next-center";
  world["requestTextureSet"](false, makePlan([center, ...oldPages]));
  expect(requests).toEqual(oldPages);
  world["requestTextureSet"](false, makePlan([center, ...oldPages], center));
  world["requestTextureSet"](false, makePlan([next, ...oldPages], next));
  expect(requests).toEqual([...oldPages, center]);
  world.installTexture(center, null, false);
  world["requestTextureSet"](false, makePlan([next, ...oldPages], next));
  expect(requests).toEqual([...oldPages, center, next]);
  expect(centerReadAhead).toEqual([center, next]);
});

test("settled terrain requests retain every available authored layer group", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const cells: Parameters<StreetWorld["prepareTerrainTextures"]>[0] = Array.from(
    { length: 6 },
    (_, i) => ({
      terrain: {
        textures: [`weight-${i}`, `diffuse-${i}`],
        primary: [1, 1, 1, 1],
        heightGain: [0, 0, 0, 0],
        heightBias: [0, 0, 0, 0],
        powers: [1, 1, 1, 1],
        normals: { textures: [`normal-${i}`], strength: [1, 0, 0, 0] },
        tint: {
          texture: `tint-${i}`,
          inset: false,
          maskAlpha: false,
          mode: [0, 0, 0, 0],
          scale: [1, 1, 1, 1],
          amount: [1, 1, 1, 1],
        },
      },
    }),
  );
  world["terrainMissing"].add("diffuse-5");
  world["prepareTerrainTextures"](cells, [], []);
  expect(world["terrainWanted"].has("weight-2")).toBeFalse();
  world.install([], []);
  world["prepareTerrainTextures"](cells, [], []);
  expect([...world["terrainWanted"]]).toEqual([
    ...cells.slice(0, 5).flatMap(({ terrain }) => terrain.textures),
    ...Array.from({ length: 5 }, (_, i) => `tint-${i}`),
    ...Array.from({ length: 5 }, (_, i) => `normal-${i}`),
  ]);
});

test("terrain previews preserve ground texture orientation and the mesh silhouette", () => {
  const bounds: Bounds = [0, 0, 0, 128, 128, 0];
  const span = { first: 0, count: 3, texture: null, fallback: "atlas" };
  const mesh: StreetChunk = {
    id: "terrain",
    kind: "terrain",
    bounds,
    origin: [10, 20, 0],
    vertices: Float32Array.of(0, 0, 0, 1, 128, 0, 0, 1, 0, 128, 0, 1),
    indices: Uint32Array.of(0, 1, 2),
    appearance: { uv: Float32Array.of(0, 1, 1, 1, 0, 0), spans: [span] },
  };
  const atlas = {
    width: 2,
    height: 2,
    rgba: Uint8ClampedArray.of(255, 0, 0, 255, 0, 0, 255, 255, 0, 255, 0, 255, 255, 255, 255, 255),
  };
  for (const texture of [{ projected: atlas }, { direct: atlas }]) {
    const { width, rgba } = terrainDebugRaster({
      mesh,
      bounds,
      origin: [10, 20, 0],
      textures: new Map([[span, texture]]),
    });
    const pixel = (x: number, y: number) => [
      ...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4),
    ];
    expect(pixel(5, 15)).toEqual([255, 0, 0, 255]);
    expect(pixel(5, 55)).toEqual([0, 255, 0, 255]);
    expect(pixel(55, 55)).toEqual([255, 255, 255, 255]);
    expect(pixel(55, 15)).toEqual([0, 0, 0, 0]);
  }
});

test("all eight debug frustum corners reproject to the renderer's clip corners", () => {
  const views = [
    { eye: [2, -3, 1] as const, yaw: 0.7, pitch: -0.38, aspect: 21 / 9, fov: 74, farPlane: 10000 },
    { eye: [0, 0, 0] as const, yaw: -1.5, pitch: -1.35, aspect: 9 / 16, fov: 42, farPlane: 1800 },
  ];
  for (const camera of views) {
    const projection = streetWebgpuProjection(camera);
    const corners = streetCameraFrustumCorners(camera);
    expect(corners.length).toBe(8);
    for (const [index, corner] of corners.entries()) {
      const xyz = corner.map((value, axis) => value + camera.eye[axis]);
      const clip = [0, 1, 2, 3].map(
        (row) =>
          projection[row] * xyz[0] +
          projection[row + 4] * xyz[1] +
          projection[row + 8] * xyz[2] +
          projection[row + 12],
      );
      expect(clip[0] / clip[3]).toBeCloseTo(index & 1 ? 1 : -1, 4);
      expect(clip[1] / clip[3]).toBeCloseTo(index & 2 ? 1 : -1, 4);
      expect(clip[2] / clip[3]).toBeCloseTo(index < 4 ? 0 : 1, 4);
    }
  }
});

test("terrain leaves the draw plan immediately on a turn and stays resident", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const camera = { eye: [0, 0, 10] as const, yaw: 0, pitch: 0, aspect: 1, fov: 60, farPlane: 120 };
  const terrain = (id: string, bounds: Bounds): StreetChunk => ({
    id,
    kind: "terrain",
    origin: [0, 0, 0],
    bounds,
    vertices: new Float32Array(),
    indices: new Uint32Array(),
  });
  const front = terrain("front", [50, -8, 0, 65, 8, 4]),
    behind = terrain("behind", [-65, -8, 0, -50, 8, 4]);
  const beyond = terrain("beyond", [180, -8, 0, 200, 8, 4]);
  const queued: Bounds = [85, -8, 0, 100, 8, 4];
  world.install(null, [front, behind, beyond]);
  world.installTerrainPlan([{ id: "queued", bounds: queued }]);
  const selected = (view: typeof camera) =>
    world["visibleChunks"](view, streetFrustum(view), true).visible.map((chunk) => chunk.mesh.id);
  expect(selected(camera)).toEqual(["front"]);
  expect(streetTerrainFrustum(camera)(queued)).toBeTrue();
  expect(world.terrainDebugView()?.tiles.find((tile) => !tile.resident)?.visible).toBeTrue();
  expect(selected({ ...camera, yaw: Math.PI })).toEqual(["behind"]);
  expect(world.terrainDebugView()?.tiles.find((tile) => !tile.resident)?.visible).toBeFalse();
  expect(world["chunks"].has("front")).toBeTrue();
});

test("an authored skyline needs all sibling identities and every selected child", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const camera = { eye: [0, 0, 10] as const, yaw: 0, pitch: 0, aspect: 1, fov: 55 };
  function skyline(
    id: string,
    bounds: Bounds,
    link: NonNullable<StreetChunk["placementLod"]>,
    drawDistance?: number,
  ): StreetChunk {
    return {
      id,
      kind: "skyline",
      aggregate: true,
      origin: [0, 0, 0],
      bounds,
      vertices: new Float32Array(),
      indices: new Uint32Array(),
      placementLod: link,
      drawDistance,
    };
  }
  const parent = skyline("parent", [500, -800, 0, 600, 100, 20], {
    map: 1,
    ordinal: 1,
    level: 3,
    children: 2,
  });
  const child = skyline("visible", [520, 0, 0, 560, 30, 20], {
    map: 2,
    ordinal: 1,
    level: 2,
    children: 0,
    parent: [1, 1],
  });
  const sibling = skyline("sibling", [520, -800, 0, 560, -760, 20], {
    map: 2,
    ordinal: 2,
    level: 2,
    children: 0,
    parent: [1, 1],
  });
  const plan = () => world["visibleChunks"](camera, streetFrustum(camera), true);
  const selected = () =>
    [...plan().skylineChildren].map(([parent, children]) => [
      parent.mesh.id,
      children.map((chunk) => chunk.mesh.id),
    ]);
  const links = () =>
    [...(plan().skylineParents ?? [])].map(([child, parent]) => [child.mesh.id, parent.mesh.id]);
  const unrelated = {
    ...child,
    id: "unrelated",
    placementLod: { map: 3, ordinal: 1, level: 2, children: 0 },
  };
  world.install(null, [parent, child, unrelated]);
  expect(selected()).toEqual([]);
  expect(links()).toEqual([["visible", "parent"]]);
  const partial = new Map(
    [...plan().skylineCoverage].map(([chunk, coverage]) => [chunk.mesh.id, coverage]),
  );
  expect(partial.get("parent")?.read).toBeGreaterThan(0);
  expect(partial.get("visible")?.write).toBe(partial.get("parent")?.read);
  expect(partial.has("unrelated")).toBeFalse();
  world.install(null, [sibling]);
  expect(selected()).toEqual([["parent", ["visible"]]]);
  expect(links()).toEqual([["visible", "parent"]]);
  expect(plan().skylineCoverage.size).toBe(0);
  world.install(null, [{ ...sibling, id: "duplicate-sibling" }]);
  expect(selected()).toEqual([]);
  expect(links()).toEqual([["visible", "parent"]]);
  world.install(
    ["parent", "visible", "sibling"],
    [{ ...sibling, bounds: [520, -30, 0, 560, -10, 20], drawDistance: 200 }],
  );
  expect(selected()).toEqual([]);
});

test("the distant terrain parent fills uncovered pixels in complete WebGPU families", () => {
  const camera = { eye: [0, 0, 10] as const, yaw: 0, pitch: 0, aspect: 1, fov: 55 };
  const parent: StreetChunk = {
    id: "parent",
    kind: "skyline",
    modelName: "n09_w07_n10_w08_slod3",
    origin: [0, 0, 0],
    bounds: [500, -800, 0, 600, 100, 20],
    vertices: new Float32Array(),
    indices: new Uint32Array(),
    drawDistance: 1200,
    placementLod: { map: 1, ordinal: 1, level: 3, children: 2 },
  };
  const child: StreetChunk = {
    ...parent,
    id: "child",
    modelName: "n10_w07_slod2",
    bounds: [520, 0, 0, 560, 30, 20],
    placementLod: { map: 2, ordinal: 1, level: 2, children: 0, parent: [1, 1], distance: 1000 },
  };
  const sibling: StreetChunk = {
    ...child,
    id: "sibling",
    modelName: "n10_w08_slod2",
    bounds: [520, -800, 0, 560, -760, 20],
    placementLod: { ...child.placementLod!, ordinal: 2 },
  };
  const fill = (meshes: StreetChunk[], webgpu = true) => {
    const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
    const world = new StreetWorld(
      gl,
      [0, 0, 0],
      () => {},
      () => {},
    );
    world.install(null, meshes);
    if (webgpu) Object.assign(world, { webgpuPreview: {} });
    const plan = world.visibleChunks(camera, streetFrustum(camera), true);
    return [...(plan.terrainFillParents ?? [])].map(({ mesh }) => mesh.id);
  };
  expect(fill([parent, child, sibling])).toEqual(["parent"]);
  expect(fill([parent, child])).toEqual([]);
  expect(fill([parent, child, sibling], false)).toEqual([]);
  expect(
    fill([parent, { ...child, placementLod: { ...child.placementLod!, distance: 400 } }, sibling]),
  ).toEqual([]);
  expect(
    fill([parent, child, { ...sibling, bounds: [520, -30, 0, 560, -10, 20], drawDistance: 200 }]),
  ).toEqual([]);
});

test("skyline stencil bits can be shared only by separated branch footprints", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const camera = { eye: [0, 0, 10] as const, yaw: 0, pitch: 0, aspect: 1, fov: 55 };
  const allocated = (positions: number[], crossingChild = false) => {
    const world = new StreetWorld(
      gl,
      [0, 0, 0],
      () => {},
      () => {},
    );
    const meshes = positions.flatMap((y, i) => {
      const parent: StreetChunk = {
        id: `parent-${i}`,
        kind: "skyline",
        aggregate: true,
        origin: [0, 0, 0],
        bounds: [900, y - 25, 0, 950, y + 25, 40],
        vertices: new Float32Array(),
        indices: new Uint32Array(),
        placementLod: { map: i + 1, ordinal: 0, level: 3, children: 2 },
      };
      const child: StreetChunk = {
        ...parent,
        id: `child-${i}`,
        bounds: crossingChild && i === 0 ? [890, -330, 0, 950, 340, 50] : parent.bounds,
        placementLod: { map: i + 1, ordinal: 1, level: 2, children: 0, parent: [i + 1, 0] },
      };
      return [parent, child];
    });
    world.install(null, meshes);
    return new Map(
      [...world["visibleChunks"](camera, streetFrustum(camera), true).skylineCoverage]
        .filter(([, bits]) => bits.read)
        .map(([chunk, bits]) => [chunk.mesh.id, bits.read]),
    );
  };
  const separated = allocated([-300, -100, 100, 300]);
  expect(separated.size).toBe(4);
  expect(new Set(separated.values()).size).toBeLessThanOrEqual(3);
  const crossing = allocated([-300, -100, 100, 300], true);
  expect(crossing.size).toBe(4);
  expect([...crossing].filter(([, bit]) => bit === crossing.get("parent-0")).length).toBe(1);
  expect(allocated([0, 0, 0, 0]).size).toBe(3);
});

test("an interior composite supplies a transformed floor across exterior region updates", () => {
  const data = new DataView(new ArrayBuffer(0x280));
  const pointer = (at: number, offset: number) => data.setUint32(at, 0x50000000 + offset, true);
  data.setUint8(0x10, 6);
  pointer(0x70, 0xa0);
  pointer(0x78, 0xb0);
  data.setUint16(0x98, 1, true);
  data.setUint16(0x9a, 1, true);
  pointer(0xa0, 0xf0);
  [0, 5, 10].forEach((index) => data.setFloat32(0xb0 + 4 * index, 1, true));
  data.setFloat32(0xb0 + 4 * 14, 2, true);
  data.setUint8(0x100, 5);
  pointer(0xf0 + 0x88, 0x200);
  pointer(0xf0 + 0xb0, 0x240);
  for (let axis = 0; axis < 3; axis++) data.setFloat32(0xf0 + 0x90 + 4 * axis, 1, true);
  data.setUint32(0xf0 + 0xd0, 3, true);
  data.setUint32(0xf0 + 0xd4, 2, true);
  data.setUint16(0x206, 1, true);
  data.setUint16(0x208, 2, true);
  data.setUint8(0x213, 3);
  data.setUint16(0x214, 0xffff, true);
  data.setInt16(0x246, 4, true);
  data.setInt16(0x24e, 4, true);
  const bounds: Bounds = [0, 0, 0, 4, 4, 4];
  const scene: InteriorScene = {
    id: "floor",
    bounds,
    rooms: [bounds],
    portals: [],
    placement: { position: [100, 200, 10], rotation: [0, 0, 0, 1], scale: [1, 2] },
  };
  const mesh = readInteriorCollision(data, { scene, rooms: [] })!;
  expect(mesh.collision?.indices).toEqual(Uint32Array.of(0, 1, 2));
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    scene.placement.position,
    () => {},
    () => {},
  );
  world.install(null, [mesh], undefined, "interior");
  world.install([], [], undefined, "region");
  expect(world.floorBelow(1, 1, 5)).toBe(4);
  world.install([], [], undefined, "interior");
  expect(world.floorBelow(1, 1, 5)).toBeNull();
});

test("interior collision primitives supply their authored contact heights", () => {
  const data = new DataView(new ArrayBuffer(0x280));
  const pointer = (at: number, offset: number) => data.setUint32(at, 0x50000000 + offset, true);
  data.setUint8(0x10, 6);
  pointer(0x70, 0xa0);
  pointer(0x78, 0xb0);
  data.setUint16(0x98, 1, true);
  data.setUint16(0x9a, 1, true);
  pointer(0xa0, 0xf0);
  [0, 5, 10].forEach((index) => data.setFloat32(0xb0 + 4 * index, 1, true));
  data.setUint8(0x100, 5);
  pointer(0x178, 0x200);
  pointer(0x1a0, 0x240);
  for (let axis = 0; axis < 3; axis++) data.setFloat32(0x180 + 4 * axis, 1, true);
  data.setUint32(0x1c0, 8, true);
  data.setUint32(0x1c4, 3, true);
  const positions = [4, 4, 0, 4, 6, 2, 6, 4, 2, 6, 6, 0, 0, 0, 1, 0, 0, 2, 3, 0, 1, 3, 0, 2];
  positions.forEach((n, i) => data.setInt16(0x240 + 2 * i, n, true));
  data.setUint8(0x203, 3);
  [0, 1, 2, 3].forEach((n, i) => data.setUint16(0x204 + 2 * i, n, true));
  for (const [row, shape, start, end] of [
    [0x210, 4, 4, 5],
    [0x220, 2, 6, 7],
  ]) {
    data.setUint8(row + 3, shape);
    data.setUint16(row, start, true);
    data.setUint16(row + 8, end, true);
    data.setFloat32(row + 4, 0.5, true);
  }
  const bounds: Bounds = [-1, -1, 0, 7, 7, 3];
  const scene: InteriorScene = {
    id: "shapes",
    bounds,
    rooms: [bounds],
    portals: [],
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
  };
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.install(null, [readInteriorCollision(data, { scene, rooms: [] })!], undefined, "interior");
  expect(world.floorBelow(5, 5, 3)).toBe(2);
  expect(world.floorBelow(0, 0, 3)).toBe(2);
  expect(world.floorBelow(3, 0, 3)).toBe(2.5);
  expect(world.floorBelow(1, 0, 3)).toBeNull();
});

test("walking keeps an authored road deck above a competing lower surface", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const indices = new Uint32Array([0, 1, 2]);
  world.install(null, [
    {
      id: "deck",
      kind: "road",
      origin: [0, 0, 0],
      bounds: [0, 0, 5, 4, 4, 5],
      vertices: new Float32Array([0, 0, 5, 0, 4, 0, 5, 0, 0, 4, 5, 0]),
      indices,
    },
    {
      id: "lower",
      kind: "collision",
      origin: [0, 0, 0],
      bounds: [0, 0, 4.5, 4, 4, 4.5],
      vertices: new Float32Array(),
      indices: new Uint32Array(),
      collision: { vertices: new Float32Array([0, 0, 4.5, 4, 0, 4.5, 0, 4, 4.5]), indices },
    },
  ]);
  expect(world.floor(1, 1, 5)).toBe(5);
  expect(world.floor(1, 1, 4.5)).toBe(4.5);
  expect(world.floorBelow(1, 1, 4.9)).toBe(4.5);
  expect(world.floorBelow(1, 1, 9)).toBe(5);
  expect(world.ceiling(1, 1, 4.6, 5.1)).toBe(5);
  expect(world.ceiling(1, 1, 4.6, 4.9)).toBeNull();
});

test("walkable LOD fills a hole in HD terrain without replacing its floor", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const indices = new Uint32Array([0, 1, 2]);
  world.install(null, [
    {
      id: "0,0",
      kind: "terrain",
      origin: [0, 0, 0],
      bounds: [0, 0, 3, 8, 8, 3],
      vertices: new Float32Array([0, 0, 3, 0, 8, 0, 3, 0, 0, 8, 3, 0]),
      indices,
    },
    {
      id: "0,0:detail",
      replaces: "0,0",
      kind: "terrain",
      origin: [0, 0, 0],
      bounds: [0, 0, 2.5, 4, 4, 2.5],
      vertices: new Float32Array([0, 0, 2.5, 0, 4, 0, 2.5, 0, 0, 4, 2.5, 0]),
      indices,
    },
  ]);
  expect(world.floor(1, 1, 2.5)).toBe(2.5);
  expect(world.floor(5, 1, 2.5)).toBe(3);
  expect(world.floorBelow(1, 1, 5)).toBe(2.5);
  expect(world.floorBelow(5, 1, 5)).toBe(3);
  expect(world.floor(9, 1, 2.5)).toBeNull();
  world.install(null, [
    {
      id: "ground-blend",
      kind: "terrain",
      origin: [0, 0, 0],
      bounds: [8, 0, 3, 12, 4, 3],
      vertices: new Float32Array([8, 0, 3, 0, 12, 0, 3, 0, 8, 4, 3, 0]),
      indices,
      appearance: {
        uv: new Float32Array(6),
        spans: [{ first: 0, count: 3, texture: null, overlay: true, groundBlend: true }],
      },
    },
  ]);
  expect(world.floor(9, 1, 2.5)).toBe(3);
  expect(world.ceiling(9, 1, 2.5, 3.5)).toBeNull();
});

test("walking crosses a narrow seam only between similarly elevated surfaces", () => {
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const indices = new Uint32Array([0, 1, 2, 2, 1, 3]);
  const plane = (id: string, left: number, right: number, height: number) => ({
    id,
    kind: "terrain" as const,
    origin: [0, 0, 0] as [number, number, number],
    bounds: [left, 0, height, right, 2, height] as NativePart["bounds"],
    vertices: new Float32Array([
      left,
      0,
      height,
      0,
      right,
      0,
      height,
      0,
      left,
      2,
      height,
      0,
      right,
      2,
      height,
      0,
    ]),
    indices,
  });
  world.install(null, [plane("a", 0, 3, 2), plane("b", 3.5, 6, 2.05), plane("c", 6.5, 8, 2.4)]);
  expect(world.floor(3.25, 1, 2)).toBeNull();
  expect(world.stepFloor(3, 1, 3.25, 1, 2)).toBeCloseTo(2.025, 5);
  expect(world.stepFloor(6, 1, 6.25, 1, 2.05)).toBeNull();
  expect(world.stepFloor(8, 1, 8.25, 1, 2.4)).toBeNull();
});

test("static box corners restore the top and side collision faces", async () => {
  const bytes = new Uint8Array(0x230),
    data = view(bytes);
  const root = 0,
    child = 0xf0;
  const u = (at: number, value: number) => data.setUint32(at, value, true);
  const f = (at: number, value: number) => data.setFloat32(at, value, true);
  const p = (at: number, value: number) => u(at, 0x50000000 + value);
  u(root + 16, 6);
  u(root + 0x98, 0x10001);
  p(root + 0x70, 0xa0);
  p(root + 0x78, 0xa8);
  p(0xa0, child);
  [0, 5, 10].forEach((i) => f(0xa8 + 4 * i, 1));
  u(child + 16, 5);
  u(child + 0xd0, 7);
  u(child + 0xd4, 2);
  p(child + 0x88, 0x1d0);
  p(child + 0xb0, 0x200);
  for (const [i, max] of [6, 2, 2].entries()) {
    f(root + 0x20 + i * 4, max);
    f(child + 0x20 + i * 4, max);
    f(child + 0x90 + i * 4, 1);
  }
  [0, 1, 2].forEach((value, i) => data.setUint16(0x1d4 + i * 2, value, true));
  data.setUint8(0x1e3, 3);
  [3, 4, 5, 6, 0xffff, 0xffff].forEach((value, i) => data.setUint16(0x1e4 + i * 2, value, true));
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 6, 2, 2, 6, 0, 0, 4, 2, 0, 4, 0, 2].forEach((value, i) =>
    data.setInt16(0x200 + i * 2, value, true),
  );
  const compressed = zlibSync(bytes);
  const archive = new Archive("collision.rpf", new Blob([compressed]));
  const result = await loadCollisionRegions(
    archive,
    [{ bounds: [0, 0, 6, 2], compounds: [[[[0, compressed.length, bytes.length]], 1, [[0, 1]]]] }],
    [0, 0],
    [],
  );
  expect(result.meshes[0]?.collision?.indices.length).toBe(13 * 3);
  const gl = { getExtension: () => null } as unknown as WebGL2RenderingContext;
  const world = new StreetWorld(
    gl,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.install(null, result.meshes);
  expect(world.floor(5, 1, 2)).toBe(2);
  expect(world.blocked(3, 1, 5, 1, 0)).toBe(true);
  expect(world.blocked(3, 3, 5, 3, 0)).toBe(false);
});

test("pause-map helipads keep their footprint and attach to visible surfaces", () => {
  const triangle = (name: string, x: number, y: number, z: number, side: number): NativePart => {
    const part: NativePart = {
      name,
      vertices: new Float32Array([x, y, z, 0, x + side, y, z, 0, x, y + side, z, 0]),
      indices: new Uint32Array([0, 1, 2]),
      spans: [{ first: 0, count: 3 }],
      bounds: [0, 0, 0, 0, 0, 0],
    };
    part.bounds = rangeBounds(part, 0, 3);
    return part;
  };
  const roof = triangle("buildings_std", 0, 0, 0.5, 1);
  const overhead = triangle("buildings_std", 0, 0, 5, 1);
  const terrain = triangle("terrain_std", 0, 0, 0.1, 4);
  const roofPad = triangle("helipads_std", 0.1, 0.1, 2, 0.05);
  const groundPad = triangle("helipads_std", 2, 1, 2, 0.05);
  const footprint = roofPad.vertices[0];
  groundHelipads([roof, overhead, terrain, roofPad, groundPad]);
  expect(roofPad.vertices[0]).toBe(footprint);
  expect(roofPad.bounds[2]).toBeCloseTo(0.5 + 0.2 / 128, 6);
  expect(groundPad.bounds[2]).toBeCloseTo(0.1 + 0.2 / 128, 6);
});

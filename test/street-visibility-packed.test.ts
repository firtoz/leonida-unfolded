import { expect, test } from "bun:test";
import { emptyBounds, extendBounds, type Bounds } from "../src/map/native-spatial";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { packStreetTiles } from "../src/explore/streaming/street-local-geometry";
import { streetFocusPriority, streetFrustum } from "../src/explore/streaming/street-priority";
import { streetAffineInstanceLayout } from "../src/explore/world/street-instance-layout";
import { prepareStreetChunkPainter } from "../src/explore/world/street-world-chunk-pass.hot";
import type { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import { StreetWorld } from "../src/explore/world/street-world";
import { vegetationDistance } from "../src/explore/foliage/street-vegetation";
import { plantLevelSettings } from "../src/explore/foliage/street-plant-level-constants";
import { nativeCanopyAtlasPrefix } from "../src/explore/foliage/street-canopy-atlas";

function packed(id: string, offset: number): StreetChunk {
  const tiles = Array.from({ length: 97 }, (_, i) => {
    const x = (((i * 7) % 11) - 5) * 180 + offset;
    const y = (Math.floor(i / 11) - 4) * 170;
    const bounds: Bounds = [x, y, 0, x + 35, y + 25, 22];
    return { first: i * 2, count: 2, bounds };
  });
  return {
    id,
    kind: "foliage",
    origin: [0, 0, 0],
    bounds: [-1100, -900, 0, 1100, 900, 22],
    vegetation: 975,
    packedSlodCenter: [0, 0, 0],
    textureDemand: { canopy: [id] },
    instances: {
      tiles,
      poses: new Float32Array(streetAffineInstanceLayout.strideFloats * 2 * tiles.length),
      affine: true,
    },
    vertices: new Float32Array(),
    indices: new Uint16Array(),
  };
}

test("transferred canopies keep authored bounds, local cells and identical placements", () => {
  const world = new StreetWorld(
    null,
    [64, -96, 7],
    () => {},
    () => {},
  );
  Object.defineProperty(world, "usesNativeRenderer", { value: true });
  const source = packed("trees", 0.0000001);
  source.geometryKey = "canopy";
  const tiles = source.instances!.tiles!;
  const transfer = () => {
    let packet = structuredClone(source);
    packet.instances!.tileData = packStreetTiles(tiles);
    packet.instances!.tiles = undefined;
    for (let hop = 0; hop < 2; hop++) {
      const data = packet.instances!.tileData!;
      packet = structuredClone(packet, { transfer: [data.buffer, packet.instances!.poses.buffer] });
      expect(data.byteLength).toBe(0);
    }
    return packet;
  };
  world.install(null, [transfer()], undefined, "vegetation");
  const installed = world.chunks.get(source.id)!;
  expect(installed.mesh.instances!.tileData).toBeUndefined();
  expect(installed.mesh.instances!.tiles).toEqual(tiles);
  expect(installed.tiles![0].bounds[0]).toBe(tiles[0].bounds[0] - world.origin[0]);
  expect(installed.visibilityTiles).toEqual(packStreetTiles(installed.tiles!));
  world.install(null, [transfer()], undefined, "vegetation");
  expect(world.chunks.get(source.id)).toBe(installed);
  tiles[0].bounds[0] -= 0.0000001;
  world.install(null, [transfer()], undefined, "vegetation");
  expect(world.chunks.get(source.id)).not.toBe(installed);
});

test("packed foliage cells preserve exact draw ranges and independent texture priorities", () => {
  const world = new StreetWorld(
    null,
    [64, -96, 7],
    () => {},
    () => {},
  );
  Object.defineProperty(world, "usesNativeRenderer", { value: true });
  world.install(null, [packed("a", -20), packed("b", 90), packed("c", 40)]);
  for (let i = 0; i < 28; i++) {
    if (i === 14) world.install(null, [packed("b", -110)]);
    const batches = [...world.chunks.values()];
    const camera = {
      yaw: (i * Math.PI) / 14,
      pitch: 0.22 * Math.sin(i),
      aspect: 1.6,
      fov: 55,
      farPlane: 560,
      eye: [Math.cos(i / 4) * 225, Math.sin(i / 5) * 360, 12] as const,
    };
    const plan = world.visibleChunks(camera, streetFrustum(camera), true);
    const draw = streetFrustum(camera, 1, camera.farPlane);
    const preload = streetFrustum(camera, 1.18);
    const focus = streetFocusPriority(camera);
    const priorities = batches.map((chunk) => {
      const expected: { first: number; count: number }[] = [];
      const [x, y] = camera.eye;
      let best = Infinity;
      for (const { first, count, bounds } of chunk.tiles!) {
        if (preload(bounds, chunk.horizon)) best = Math.min(best, focus(bounds));
        if (
          !draw(bounds, chunk.horizon) ||
          vegetationDistance(x, y, bounds[0], bounds[1], bounds[3], bounds[4]) > chunk.horizon
        )
          continue;
        const prior = expected.at(-1);
        if (prior && prior.first + prior.count === first) prior.count += count;
        else expected.push({ first, count });
      }
      expect(plan.instanceRanges.get(chunk) ?? []).toEqual(expected);
      return {
        id: chunk.mesh.id,
        priority: Math.fround(Number.isFinite(best) ? best : focus(chunk.bounds)),
      };
    });
    world.prepareTextures(batches, camera, preload, [], true);
    priorities.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
    expect([...world.canopyWanted]).toEqual(priorities.map((p) => p.id));
  }
  world.install(["a"], [], undefined, "vegetation");
  expect(world.packedTileCells.size).toBeGreaterThan(0);
  world.install([], [], undefined, "vegetation");
  expect(world.packedTileCells.size).toBe(0);
});

test("packed texture focus follows new tile bounds at rest and a moving camera", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  Object.defineProperty(world, "usesNativeRenderer", { value: true });
  function batch(id: string, points: [number, number][]) {
    const mesh = packed(id, 0);
    const instances = mesh.instances!;
    instances.poses = new Float32Array(points.length * streetAffineInstanceLayout.strideFloats);
    instances.tiles = points.map(([x, y], first) => ({
      first,
      count: 1,
      bounds: [x, y, 0, x + 1, y + 1, 1],
    }));
    mesh.bounds = emptyBounds();
    for (const tile of instances.tiles) extendBounds(mesh.bounds, tile.bounds);
    return mesh;
  }
  const view = {
    yaw: 0,
    pitch: 0,
    aspect: 1.5,
    fov: 70,
    eye: [0, 0, 0] as const,
  };
  const plan = (x: number, moving: boolean) => {
    const camera = { ...view, eye: [x, 0, 0] as const };
    world.prepareTextures(
      [...world.chunks.values()],
      camera,
      streetFrustum(camera, 1.18),
      [],
      moving,
    );
  };
  world.install(null, [batch("edge", [[80, 58]])]);
  plan(0, false);
  const [cell] = world.packedTileCells.values();
  const priority = cell.minimumPriority;
  world.install(null, [
    batch("pair", [
      [90, 0],
      [80, 0],
    ]),
    batch("middle", [[85, 0]]),
  ]);
  plan(0, false);
  const pair = world.chunks.get("pair")!;
  expect(pair.packedTileCells![1]).toBe(cell);
  expect(cell.minimumPriority).toBeLessThan(priority);
  expect(pair.focusTile).toBe(pair.tiles![1]);
  expect([...world.canopyWanted].slice(0, 2)).toEqual(["pair", "middle"]);
  plan(83, true);
  expect(pair.focusTile).toBe(pair.tiles![0]);
  expect([...world.canopyWanted].slice(0, 2)).toEqual(["middle", "pair"]);
  plan(0, true);
  expect(pair.focusTile).toBe(pair.tiles![1]);
  expect([...world.canopyWanted].slice(0, 2)).toEqual(["pair", "middle"]);
});

test("packed tiles preserve gaps, depth boundaries and fallback child order", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const tile = (first: number, x: number) => {
    const bounds: Bounds = [x, 0, 0, x + 4, 1, 10];
    return { first, count: 1, bounds };
  };
  const parent = packed("fallback", 0);
  parent.bounds = [128, 0, 0, 517, 1, 10];
  parent.vegetation = 512;
  parent.vegetationLod = {
    key: parent.id,
    count: 9,
    level: 1,
    fallback: true,
    instanceSlots: true,
  };
  parent.instances!.poses = new Float32Array(streetAffineInstanceLayout.strideFloats * 9);
  parent.instances!.tiles = [
    tile(0, 128),
    tile(1, 140),
    tile(4, 170),
    tile(5, 256),
    tile(6, 256.0000001),
    tile(7, 512),
    tile(8, 512.0000001),
  ];
  function child(id: string, parentInstance: number, x: number) {
    const mesh = packed(id, 0);
    const placed = tile(0, x);
    mesh.bounds = placed.bounds;
    mesh.instances!.poses = new Float32Array(streetAffineInstanceLayout.strideFloats);
    mesh.instances!.tiles = [placed];
    mesh.vegetationLod = { key: id, parent: parent.id, parentInstance, level: 0, count: 1 };
    return mesh;
  }
  world.install(null, [parent, child("b", 6, 256.0000001), child("a", 5, 256)]);
  const batch = world.chunks.get(parent.id)!;
  function inspect(farPlane: number) {
    const camera = { eye: [0, 0, 5] as const, yaw: 0, pitch: 0, aspect: 1, farPlane };
    const plan = world.visibleChunks(camera, streetFrustum(camera), true);
    return [
      plan.instanceRanges.get(batch),
      plan.replacements.get(batch)?.map(({ mesh }) => mesh.id),
    ];
  }
  expect(inspect(256)).toEqual([
    [
      { first: 0, count: 2 },
      { first: 4, count: 2 },
    ],
    ["a"],
  ]);
  expect(inspect(600)).toEqual([
    [
      { first: 0, count: 2 },
      { first: 4, count: 4 },
    ],
    ["b", "a"],
  ]);
  expect(inspect(128)).toEqual([[{ first: 0, count: 1 }], undefined]);
});

function canopy(id: string, offset = 0) {
  const mesh = packed(id, offset);
  mesh.indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  mesh.appearance = {
    uv: new Float32Array(8),
    spans: [
      { first: 0, count: mesh.indices.length, texture: nativeCanopyAtlasPrefix + id, cutout: true },
    ],
  };
  return mesh;
}

test("moving canopy batches preserve admission and reconstruct the settled ranges on demand", () => {
  const world = new StreetWorld(
    null,
    [17, 21, 0],
    () => {},
    () => {},
  );
  world.install(null, [canopy("east", 47), canopy("west", -31)]);
  const preview = { canopyRemap: { cull: {} }, foliageLodScale: 1 };
  Object.defineProperty(world, "webgpuPreview", { value: preview });
  let deferred = 0,
    rejected = 0;
  for (let i = 0; i < 42; i++) {
    preview.foliageLodScale = [0.7, 1, 1.35][i % 3];
    const camera = {
      eye: [Math.sin(i * 0.08) * 860, Math.cos(i * 0.17) * 590, 5] as const,
      yaw: i * 0.35,
      pitch: Math.sin(i * 0.21) * 0.4,
      aspect: 1.7,
      fov: 62,
      farPlane: 80 + i * 7,
    };
    const view = streetFrustum(camera);
    const moving = world.visibleChunks(camera, view, true, true);
    expect(world.visibleChunks(camera, view, true, true)).toBe(moving);
    const stopped = world.visibleChunks(camera, view, true);
    expect(stopped.canopyTiles).toBeUndefined();
    expect(moving.visible).toEqual(stopped.visible);
    for (const chunk of world.chunks.values()) {
      const batch = moving.canopyTiles!.get(chunk);
      expect(moving.instanceRanges.has(chunk)).toBeFalse();
      if (!stopped.visible.includes(chunk)) {
        expect(batch).toBeUndefined();
        rejected++;
        continue;
      }
      expect(batch!.ranges()).toEqual(stopped.instanceRanges.get(chunk)!);
      expect(batch!.ranges()).toBe(batch!.ranges());
      deferred++;
    }
  }
  expect(deferred).toBeGreaterThan(20);
  expect(rejected).toBeGreaterThan(0);
});

test("only independent contiguous atlas cards can defer CPU ranges", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const fade = canopy("fade"),
    gap = canopy("gap"),
    layer = canopy("layer"),
    lod = canopy("lod"),
    foreign = canopy("other");
  fade.vegetationFadeStart = 120;
  gap.instances!.tiles![4].first++;
  layer.appearance!.spans[0].overlay = true;
  lod.vegetationLod = { key: "lod", count: 194, level: 1, fallback: true };
  foreign.appearance!.spans[0].texture = "ordinary";
  world.install(null, [canopy("valid"), fade, gap, layer, lod, foreign]);
  const preview = {
    canopyRemap: { cull: undefined as object | undefined },
    inspection: { active: false },
    activeBindless: false,
    foliageLodScale: 1,
  };
  Object.defineProperty(world, "webgpuPreview", { value: preview });
  const camera = { eye: [0, 0, 4] as const, yaw: 0, pitch: 0, aspect: 1.6 };
  const moving = () => world.visibleChunks(camera, streetFrustum(camera), true, true);
  const baseline = moving();
  expect(baseline.canopyTiles).toBeUndefined();
  const valid = world.chunks.get("valid")!;
  preview.canopyRemap.cull = {};
  const accelerated = moving();
  expect([...accelerated.canopyTiles!.keys()]).toEqual([valid]);
  for (const chunk of world.chunks.values()) {
    if (chunk !== valid)
      expect(accelerated.instanceRanges.get(chunk)).toEqual(baseline.instanceRanges.get(chunk));
  }
  preview.inspection.active = true;
  expect(moving().instanceRanges.get(valid)).toEqual(baseline.instanceRanges.get(valid));
  preview.inspection.active = false;
  expect(moving().canopyTiles!.has(valid)).toBeTrue();
  preview.activeBindless = true;
  expect(moving().canopyTiles!.has(valid)).toBeTrue();
  preview.canopyRemap.cull = undefined;
  expect(moving().instanceRanges.get(valid)).toEqual(baseline.instanceRanges.get(valid));
  preview.canopyRemap.cull = {};
  preview.activeBindless = false;
  world.installBridgeLods([
    ["valid", { map: 12, ordinal: 1, level: 1, children: 2, distance: 75 }],
  ]);
  expect(moving().instanceRanges.get(valid)).toEqual(baseline.instanceRanges.get(valid));
});

test("fallback atlases preserve ordinary clipping and recheck readiness without changing the plan", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  function parent(id: string) {
    const mesh = canopy(id);
    delete mesh.packedSlodCenter;
    mesh.vegetationLod = { key: id, count: 194, level: 1, fallback: true, instanceSlots: true };
    mesh.vegetationFadeStart = 720;
    mesh.instances!.ordinals = Uint16Array.from({ length: 194 }, (_, i) => 193 - i);
    return mesh;
  }
  const root = parent("root"),
    nested = parent("child"),
    sparse = parent("sparse"),
    duplicate = parent("duplicate");
  nested.vegetationLod!.parent = "coarse";
  sparse.instances!.ordinals![1] = 400;
  duplicate.instances!.ordinals![1] = 193;
  world.install(null, [root, nested, sparse, duplicate]);
  const preview = { canopyRemap: { cull: {} }, foliageLodScale: 1 };
  Object.defineProperty(world, "webgpuPreview", { value: preview });
  const camera = { eye: [0, 0, 4] as const, yaw: 0, pitch: 0, aspect: 1.6, farPlane: 40 };
  const view = streetFrustum(camera);
  const stopped = world.visibleChunks(camera, view, true);
  const moving = world.visibleChunks(camera, view, true, true);
  const chunk = world.chunks.get("root")!;
  expect(moving.visible).toEqual(stopped.visible);
  expect(moving.instanceRanges.has(chunk)).toBeFalse();
  expect(world.chunks.get("child")!.parentCanopy).toBeUndefined();
  expect(world.chunks.get("sparse")!.parentCanopy?.poseByOrdinal).toBeUndefined();
  expect(world.chunks.get("duplicate")!.parentCanopy?.poseByOrdinal).toBeUndefined();
  const tiles = moving.canopyTiles!.get(chunk)!;
  expect(tiles.parent).toBeTrue();
  expect(tiles.poseByOrdinal![0]).toBe(194);
  expect(tiles.poseByOrdinal![193]).toBe(1);
  const direct = stopped.instanceRanges.get(chunk)!;
  expect(tiles.ranges()).toEqual(direct);
  expect(direct.length).toBeGreaterThan(2);
  const poses = direct.flatMap(({ first, count }) =>
    Array.from({ length: count }, (_, i) => first + i),
  );
  const ready = new Set(poses.map((pose) => 193 - pose));
  expect(tiles.excluding(ready)).toBeUndefined();
  const last = poses.at(-1)!;
  ready.delete(193 - last);
  const remaining = tiles.excluding(ready)!;
  expect(remaining.ranges()).toEqual([{ first: last, count: 1 }]);
  expect(tiles.ranges()).toEqual(direct);
  expect(tiles.excluding(new Set())!.ranges()).toEqual(direct);
});

test("installed canopy cards keep their live crop, fade, detail and atlas during replay", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  type Draw = Parameters<StreetWebgpuPreview["drawCanopy"]>;
  const calls: Draw[] = [];
  let ready = true;
  type Frame = Parameters<typeof prepareStreetChunkPainter>[0];
  const preview: Partial<StreetWebgpuPreview> = {
    hasDetailedCanopyInput: () => true,
    wantsVisibleColorTexture: () => true,
    drawCanopy(...inputs: Draw) {
      calls.push(inputs);
      return ready;
    },
  } satisfies Pick<
    StreetWebgpuPreview,
    "hasDetailedCanopyInput" | "drawCanopy" | "wantsVisibleColorTexture"
  >;
  const setup: Partial<Frame> = {
    preview: preview as StreetWebgpuPreview,
    placedCanopyChildren: new Set(),
    hasVisibleCanopyDetail: () => true,
    draws: 0,
    vegetationDraws: 0,
    textured: 0,
    drawableCanopy: new Map(),
  };
  const frame = setup as Frame;
  const draw = prepareStreetChunkPainter(frame);
  type Item = Parameters<typeof draw>[0];
  for (const parent of [true, false]) {
    const mesh = canopy(parent ? "parent" : "packed");
    if (parent) {
      delete mesh.packedSlodCenter;
      mesh.packedPlantFade = true;
      mesh.vegetationLod = {
        key: mesh.id,
        count: 194,
        level: 1,
        fallback: true,
        instanceSlots: true,
      };
    }
    const chunk = world.locate(mesh);
    expect(Boolean(parent ? chunk.parentCanopy : chunk.packedCanopy)).toBeTrue();
    const atlas = nativeCanopyAtlasPrefix + mesh.id;
    const inputs = chunk.drawColorRoutes;
    let checks = 0;
    Object.defineProperty(chunk, "drawColorRoutes", {
      get: () => {
        checks++;
        return inputs;
      },
    });
    const tiles = parent ? ({} as Item["parentTiles"]) : undefined;
    const gpu = { instanceMode: 1 } as Item["gpu"];
    const ranges = parent ? undefined : [{ first: 4, count: 2 }];
    const paint = (extra?: Partial<Item>) => {
      calls.length = 0;
      world.frame++;
      draw.call(world, {
        chunk,
        gpu,
        foliage: true,
        parentTiles: tiles,
        colorRanges: ranges,
        from: 30,
        to: 42,
        linear: 1,
        cropStart: 4,
        cropEnd: 18,
        ...extra,
      } as Item);
    };
    const color = { webgl: null };
    world.canopyTextures.set(atlas, color);
    ready = true;
    paint();
    const mode = parent ? plantLevelSettings.packedFadeMode : 1;
    expect(calls).toEqual([[mesh, 0, 6, color, ranges, [30, 42, mode], 4, 18, false, true, tiles]]);
    expect(gpu.opaqueCoverageFrame).toBe(world.frame);
    expect(checks).toBe(0);
    ready = false;
    paint();
    expect(gpu.opaqueCoverageFrame).not.toBe(world.frame);
    world.canopyTextures.delete(atlas);
    paint();
    expect(calls).toHaveLength(0);
    expect(preview.waitingCanopies?.has(mesh)).toBeTrue();
    const next = { webgl: null };
    world.canopyTextures.set(atlas, next);
    ready = true;
    paint();
    expect(calls[0][3]).toBe(next);
    expect(gpu.opaqueCoverageFrame).toBe(world.frame);
    ready = false;
    paint({ handoffParent: chunk });
    expect(world.nativeLodHandoffInputs.has(next)).toBeTrue();
    ready = true;
    frame.placedCanopyChildren.add(chunk);
    paint({ colorRanges: [{ first: 7, count: 1 }] });
    expect(frame.drawableCanopy.get(chunk)?.ranges).toEqual([{ first: 7, count: 1 }]);
    frame.placedCanopyChildren.delete(chunk);
  }
  expect(frame.draws).toBe(12);
  expect(frame.vegetationDraws).toBe(10);
  expect(frame.textured).toBe(10);
});

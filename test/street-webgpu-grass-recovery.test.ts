import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { streetDrawColorRoute } from "../src/explore/materials/street-material-constants";
import { streetWebgpuMeshRecovery } from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import { streetAffineInstanceLayout } from "../src/explore/world/street-instance-layout";
import type { Chunk, Resident } from "../src/explore/world/street-world-types";
import { StreetWorld } from "../src/explore/world/street-world";
import { prepareStreetChunkPainter } from "../src/explore/world/street-world-chunk-pass.hot";
import {
  hasNearbyFoliagePlacement,
  nativeMeshFoliage,
} from "../src/explore/world/street-world-render-inputs.hot";

const radius = streetWebgpuMeshRecovery.foliageRetryMeters;
const eye = [40, -15, 8] as const;
const outer = [
  { first: 0, count: 1 },
  { first: 2, count: 1 },
];

function foliage() {
  const stride = streetAffineInstanceLayout.strideFloats;
  const poses = new Float32Array(3 * stride);
  poses.set([eye[0] + radius + 3, eye[1], eye[2]]);
  poses.set([eye[0], eye[1], eye[2] + 1], stride);
  poses.set([eye[0], eye[1] - radius, eye[2] + 1], 2 * stride);
  return {
    kind: "foliage",
    vegetation: 4 * radius,
    instances: { affine: true, poses },
    plantLevels: [
      { firstSpan: 0, endMeters: radius / 2 },
      { firstSpan: 1, endMeters: 4 * radius },
    ],
    appearance: {
      spans: [
        { first: 0, count: 6, texture: "detail", cutout: true, softFoliageEdges: true },
        { first: 6, count: 6, texture: "base", cutout: true },
      ],
    },
  } as StreetChunk;
}

test("a nearby pivot must belong to the selected affine instances", () => {
  const mesh = foliage();
  expect(hasNearbyFoliagePlacement(mesh, undefined, eye)).toBeTrue();
  expect(hasNearbyFoliagePlacement(mesh, [], eye)).toBeFalse();
  expect(hasNearbyFoliagePlacement(mesh, outer, eye)).toBeFalse();
  expect(hasNearbyFoliagePlacement(mesh, [outer[0], { first: 1, count: 1 }], eye)).toBeTrue();
  delete mesh.instances!.affine;
  expect(hasNearbyFoliagePlacement(mesh, undefined, eye)).toBeFalse();
});

function paint({
  loading = false,
  recovering = false,
  painted = false,
  available = false,
  textureBytes = Infinity,
  limit = Infinity,
  omitMiddle = false,
  forbidScan = false,
  advance = 0,
} = {}) {
  const preview = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    quality: {},
    residency: { textureBytes },
    pressure: { limit, recovery: recovering ? Promise.resolve(true) : undefined },
    missingTextureInputs: new Set(),
    missingVisibleColorInputs: new Set(),
    modelLodScaleAt: () => 1,
    hasTextureInput: () => available,
    drawProp(_mesh: StreetChunk, _first: number, _count: number, texture: object) {
      preview.useTextureInput(texture);
      return painted;
    },
  });
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  world.loading = loading;
  const detail = { webgl: null };
  const base = { webgl: null };
  world.textures.set("detail", detail);
  world.textures.set("base", base);
  const mesh = foliage();
  if (forbidScan) {
    // Only the retry check would need source poses in a single-level draw.
    delete mesh.plantLevels;
    Object.defineProperty(mesh.instances!, "poses", {
      get() {
        throw new Error("Ineligible draw scanned placements");
      },
    });
  }
  const chunk: Partial<Chunk> = {
    mesh,
    nativeFoliage: nativeMeshFoliage(mesh),
    drawDistance: 0,
    drawColorRoutes: new Uint8Array(2).fill(streetDrawColorRoute.base),
  };
  type Frame = Parameters<typeof prepareStreetChunkPainter>[0];
  const frame: Partial<Frame> = {
    preview,
    placedCanopyChildren: new Set(),
    eye: [eye[0] + advance, eye[1], eye[2]],
    plantProjection: 1,
    draws: 0,
    textured: 0,
    vegetationDraws: 0,
  };
  const draw = prepareStreetChunkPainter(frame as Frame);
  type Item = Parameters<typeof draw>[0];
  const item: Partial<Item> = {
    chunk: chunk as Chunk,
    foliage: true,
    gpu: { instanceMode: 1 } as Resident,
    colorRanges: omitMiddle ? outer : undefined,
  };
  draw.call(world, item as Item);
  expect(preview.requestedTextureInputs.has(detail)).toBe(!available && !omitMiddle);
  expect(preview.requestedTextureInputs.has(base)).toBe(!available);
  const retries: string[] = [];
  for (const [id, handle] of world.textures) {
    if (!handle) continue;
    const wanted = preview.wantsVisibleColorTexture(handle);
    expect(world.nearbyFoliageInputs?.has(handle) ?? false).toBe(wanted);
    if (wanted) retries.push(id);
  }
  return retries;
}

test("only the colors of nearby placements recover, even when levels share one batch", () => {
  expect(paint()).toEqual(["detail"]);
  expect(paint({ omitMiddle: true })).toEqual([]);
  expect(paint({ omitMiddle: true, advance: 2.99 })).toEqual([]);
  expect(paint({ omitMiddle: true, advance: 3 })).toEqual(["base"]);
  expect(paint({ advance: 3 })).toEqual(["detail", "base"]);
});

test("the retry scan requires a failed color draw, a loaded view and room in both budgets", () => {
  for (const options of [
    { loading: true },
    { painted: true },
    { available: true },
    { textureBytes: 1024 },
    { limit: 1024 },
    { recovering: true },
  ]) {
    expect(paint({ ...options, forbidScan: true })).toEqual([]);
  }
});

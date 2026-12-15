import { expect, test } from "bun:test";
import { appendTerrainLodDiffuse } from "../src/explore/assets/street-drawable-materials";
import { system } from "../src/explore/assets/street-drawable-pointers";
import type { AppearanceBuilder, StreetChunk } from "../src/explore/assets/street-mesh-types";
import {
  streetStaticLayerMode,
  terrainLodTwoLayerDiffuse,
} from "../src/explore/materials/street-material-constants";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import { prepareStreetTextureDemand } from "../src/explore/streaming/street-texture-demand";
import {
  streetWebgpuRoadTextureBindings,
  streetWebgpuStaticLayerModeWord,
} from "../src/explore/webgpu/street-webgpu-constants";
import { streetWebgpuLayeredPassHot } from "../src/explore/webgpu/street-webgpu-layered-pass.hot";

const primaryId = "0x0000000000001111";
const secondaryId = "0x0000000000002222";

test("the coarse terrain blend keeps slot zero and carries UV1 and the authored green bytes", () => {
  const data = new DataView(new ArrayBuffer(0x200));
  const gpu = new DataView(new ArrayBuffer(0x200));
  const pointer = (at: number, offset: number) => data.setUint32(at, system + offset, true);
  const { secondarySlot, secondaryUvDescriptor, colorDescriptor } = terrainLodTwoLayerDiffuse;
  pointer(0x10, 0x40);
  pointer(0x40 + 8 * secondarySlot, 0x80);
  pointer(0x80 + 0x30, 0x110);
  data.setBigUint64(0x100, 6n, true);
  pointer(0x110, 0x105);
  data.setBigUint64(0x118, BigInt(secondaryId), true);

  const uvs = [0.125, 0.875, 0.375, 0.625, 0.625, 0.375];
  gpu.setUint32(secondaryUvDescriptor, ((0xa0 / 2) << 8) | 0x42, true);
  gpu.setUint32(colorDescriptor, ((0xc0 / 2) << 8) | 0x26, true);
  uvs.forEach((value, i) => gpu.setFloat32(0xa0 + i * 4, value, true));
  // The other channels distinguish the green weight from a swizzle or alpha.
  [17, 0, 40, 255, 29, 64, 80, 0, 43, 255, 120, 21].forEach((value, i) =>
    gpu.setUint8(0xc0 + i, value),
  );
  const appearance: AppearanceBuilder = { uv: [], spans: [] };
  const terrainLodDiffuse = appendTerrainLodDiffuse(data, 0, gpu, 0, 3, 5, appearance);
  expect(terrainLodDiffuse).toEqual({ secondary: secondaryId });
  expect(appearance.terrainTintUV).toEqual([{ first: 5, values: Float32Array.from(uvs) }]);
  expect(appearance.decalBlend).toEqual([{ first: 5, values: Uint8Array.of(0, 64, 255) }]);

  const mesh = {
    kind: "terrain",
    appearance: {
      spans: [{ first: 0, count: 3, texture: primaryId, terrainLodDiffuse }],
    },
  } as StreetChunk;
  expect(prepareStreetTextureDemand(mesh)?.ground).toEqual([
    { id: primaryId, overlay: undefined },
    { id: secondaryId, webgpuOnly: true },
  ]);

  const primaryOnly: AppearanceBuilder = { uv: [], spans: [] };
  gpu.setUint8(0xc5, 0);
  gpu.setUint8(0xc9, 0);
  expect(appendTerrainLodDiffuse(data, 0, gpu, 0, 3, 5, primaryOnly)).toBeUndefined();
  expect(primaryOnly).toEqual({ uv: [], spans: [] });

  gpu.setUint8(0xc9, 255);
  data.setUint32(0x40 + 8 * secondarySlot, 0, true);
  expect(appendTerrainLodDiffuse(data, 0, gpu, 0, 3, 5, primaryOnly)).toBeUndefined();
  expect(primaryOnly).toEqual({ uv: [], spans: [] });
});

test("coarse terrain draws only once both textures are ready for the paired bind layout", () => {
  const primary: StreetTextureHandle = { webgl: null };
  const secondary: StreetTextureHandle = { webgl: null };
  const sampler = {};
  const material = { secondary: secondaryId };
  let resident = false;
  let draws = 0;

  const preview = {
    pass: {},
    staticPipelines: new Map([["terrainFallback", {}]]),
    layeredMaterials: new WeakMap(),
    textures: new Map(),
    textureFirstMip: () => 2,
    sampler,
    layeredViews: (
      handles: StreetTextureHandle[],
      details: unknown,
      recoverVisible: boolean,
      preserveAtlasOrder: boolean,
      colorMip: { firstMip: number; slots: [number, number] },
    ) => {
      expect(handles.length).toBe(streetWebgpuRoadTextureBindings - 1);
      expect(handles[0]).toBe(primary);
      expect(handles[1]).toBe(secondary);
      expect(handles.slice(2).every((handle) => handle === undefined)).toBe(true);
      expect(details).toBeUndefined();
      expect(recoverVisible).toBe(true);
      expect(preserveAtlasOrder).toBe(false);
      expect(colorMip).toEqual({ firstMip: 2, slots: [0, 1] });
      return resident ? { firstMip: 2 } : undefined;
    },
    layeredGroup: (
      recipe: object,
      mode: string,
      bound: { firstMip: number },
      clampTint: boolean,
      clampMask: boolean,
      build: () => number[],
      surfaceSampler: object,
    ) => {
      expect(recipe).toBe(material);
      expect(mode).toBe("terrainLodDiffuse");
      expect(bound.firstMip).toBe(2);
      expect(clampTint || clampMask).toBe(false);
      expect(build()[streetWebgpuStaticLayerModeWord]).toBe(
        streetStaticLayerMode.terrainLodDiffuse,
      );
      expect(surfaceSampler).toBe(sampler);
      return {};
    },
    draw: (...args: unknown[]) => {
      expect(args.slice(1, 3)).toEqual([15, 3]);
      expect(args[6]).toBe("terrainFallback");
      expect(args[11]).toBe("static");
      draws++;
      return true;
    },
  };
  const run = () =>
    streetWebgpuLayeredPassHot.drawTerrainLodDiffuse.call(
      preview,
      {} as StreetChunk,
      15,
      3,
      false,
      "terrainFallback",
      material,
      primary,
      secondary,
    );
  expect(run()).toBe(false);
  expect(draws).toBe(0);
  resident = true;
  expect(run()).toBe(true);
  expect(draws).toBe(1);
});

test("coarse terrain bindings follow layer residency, inspection and mip promotions", () => {
  const material = { secondary: secondaryId };
  const primary = { webgl: null },
    secondary = { webgl: null };
  const textures = new Map<StreetTextureHandle, { surfaceFrame: number }>([
    [primary, { surfaceFrame: 0 }],
    [secondary, { surfaceFrame: 0 }],
  ]);
  const textureSources = new Map([primary, secondary].map((key) => [key, { frame: 0 }]));
  const layeredMaterials = new WeakMap<object, { group: object }[]>();
  let mip = 0;
  let preparations = 0;
  let promote: StreetTextureHandle | undefined;
  const groups: unknown[] = [];
  const preview = {
    ...streetWebgpuLayeredPassHot,
    pass: {},
    frame: 1,
    inspection: { active: false },
    staticPipelines: new Set(["terrain"]),
    textureFirstMip: () => mip,
    textures,
    textureSources,
    layeredMaterials,
    textureForDraw(handle: StreetTextureHandle) {
      if (handle === promote) {
        textures.set(handle, { surfaceFrame: 0 });
        promote = undefined;
      }
      return textures.get(handle);
    },
    layeredViews(handles: (StreetTextureHandle | undefined)[]) {
      preparations++;
      if (handles.some((key) => key && !textures.has(key))) return;
      return { firstMip: mip };
    },
    layeredGroup(material: object) {
      const variants = layeredMaterials.get(material) ?? [];
      const group = {};
      variants[mip] = { group };
      layeredMaterials.set(material, variants);
      return group;
    },
    draw(...args: unknown[]) {
      groups.push(args[8]);
      return true;
    },
  };
  const draw = () =>
    preview.drawTerrainLodDiffuse(
      {} as StreetChunk,
      0,
      3,
      false,
      "terrain",
      material,
      primary,
      secondary,
    );
  expect(draw()).toBeTrue();
  preview.frame++;
  expect(draw()).toBeTrue();
  expect(groups[1]).toBe(groups[0]);
  expect(preparations).toBe(1);
  for (const handle of [primary, secondary]) {
    expect(textures.get(handle)!.surfaceFrame).toBe(preview.frame);
    expect(textureSources.get(handle)!.frame).toBe(preview.frame);
    promote = handle;
    expect(draw()).toBeTrue();
    expect(groups.at(-1)).not.toBe(groups.at(-2));
  }
  textures.delete(secondary);
  expect(draw()).toBeFalse();
  expect(groups).toHaveLength(4);
  textures.set(secondary, { surfaceFrame: 0 });
  expect(draw()).toBeTrue();
  mip++;
  expect(draw()).toBeTrue();
  expect(draw()).toBeTrue();
  expect(groups.at(-1)).toBe(groups.at(-2));
  expect(preparations).toBe(6);
  preview.inspection.active = true;
  expect(draw()).toBeTrue();
  expect(preparations).toBe(7);
});

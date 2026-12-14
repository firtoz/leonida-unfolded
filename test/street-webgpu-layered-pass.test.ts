import assert from "node:assert/strict";
import { test } from "bun:test";
import { streetWebgpuLayeredPassHot } from "../src/explore/webgpu/street-webgpu-layered-pass.hot";
import type { StreetWebgpuTerrainInputs } from "../src/explore/webgpu/street-webgpu-terrain";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import type { StreetChunk } from "../src/explore/assets/street-mesh";

test("layered terrain reuses resident groups until a source, mip or inspection changes", () => {
  const colors = Array.from({ length: 4 }, () => ({ webgl: null }));
  const normal = { webgl: null };
  const inputs = {
    material: {},
    colors,
    normals: [normal],
    maskClamp: true,
    vertexTint: false,
  } as StreetWebgpuTerrainInputs;
  const textures = new Map<StreetTextureHandle, { surfaceFrame: number }>(
    colors.map((key) => [key, { surfaceFrame: 0 }]),
  );
  const layeredMaterials = new WeakMap<object, { group: object }[]>();
  let mip = 0;
  let preparations = 0;
  let touches = 0;
  let promote: StreetTextureHandle | undefined;
  const groups: object[] = [];
  const preview = {
    ...streetWebgpuLayeredPassHot,
    pass: {},
    frame: 1,
    textureInputChangeFrame: 0,
    inspection: { active: false },
    terrainPipelines: new Set(["terrain"]),
    textureFirstMip: () => mip,
    textures,
    layeredMaterials,
    useTextureInput: (handle?: StreetTextureHandle) => !handle || textures.has(handle),
    textureForDraw(handle: StreetTextureHandle) {
      touches++;
      if (handle === promote) {
        textures.set(handle, { surfaceFrame: 0 });
        promote = undefined;
      }
      return textures.get(handle);
    },
    layeredViews(handles: (StreetTextureHandle | undefined)[]) {
      preparations++;
      if (handles.some((key) => key && !textures.has(key))) return;
      return { detailLayers: [0, 0, 0, 0] };
    },
    layeredGroup(material: object) {
      const variants = layeredMaterials.get(material) ?? [];
      const group = {};
      variants[mip] = { group };
      layeredMaterials.set(material, variants);
      return group;
    },
    draw(...args: unknown[]) {
      groups.push(args[8] as object);
      return true;
    },
  };
  const draw = () => preview.drawLayeredTerrain({} as StreetChunk, 0, 3, false, "terrain", inputs);

  assert.ok(draw());
  assert.ok(draw());
  assert.equal(preparations, 2);
  textures.set(normal, { surfaceFrame: 0 });
  assert.ok(draw());
  preview.frame++;
  assert.ok(draw());
  assert.equal(preparations, 3);
  assert.equal(groups[2], groups[3]);
  assert.equal(touches, 5);
  for (const texture of textures.values()) assert.equal(texture.surfaceFrame, 2);

  assert.ok(draw());
  assert.equal(touches, 5);
  textures.delete(colors[3]);
  preview.textureInputChangeFrame = preview.frame;
  assert.equal(draw(), false);
  assert.equal(touches, 5);
  textures.set(colors[3], { surfaceFrame: 0 });
  assert.ok(draw());
  assert.equal(preparations, 5);
  promote = colors[0];
  assert.ok(draw());
  assert.equal(preparations, 6);
  mip = 1;
  assert.ok(draw());
  assert.equal(preparations, 7);
  preview.inspection.active = true;
  assert.ok(draw());
  assert.equal(preparations, 8);
});

test("terrain controls follow the surface layers and an arriving normal refreshes the group", () => {
  const control = { webgl: null };
  const normal = { webgl: null };
  const colors = Array.from({ length: 4 }, () => ({ webgl: null }));
  const inputs = {
    material: { surfaceNormal: {}, parallax: {} },
    colors,
    surfaceNormal: normal,
    parallaxControl: control,
    maskClamp: false,
    vertexTint: false,
  } as StreetWebgpuTerrainInputs;
  const image = () => ({ texture: { createView: () => ({}) }, view: {}, surfaceFrame: 0 });
  const textures = new Map<StreetTextureHandle, ReturnType<typeof image>>(
    [...colors, control].map((key) => [key, image()]),
  );
  const layeredMaterials = new WeakMap<object, { group: object }[]>();
  const touches: StreetTextureHandle[] = [];
  let group: unknown;
  let promote = false;
  const preview = {
    ...streetWebgpuLayeredPassHot,
    frame: 1,
    textureInputChangeFrame: 0,
    pass: {},
    terrainPipelines: new Set(["terrain"]),
    textureFirstMip: () => 0,
    supportsTerrainSurfaceNormal: true,
    textures,
    fallback: image(),
    layeredViewTextures: new WeakMap(),
    parallaxControlViews: new WeakMap(),
    layeredMaterials,
    useTextureInput: (handle?: StreetTextureHandle) => !handle || textures.has(handle),
    textureForDraw(handle: StreetTextureHandle) {
      touches.push(handle);
      if (handle === control && promote) {
        textures.set(handle, image());
        promote = false;
      }
      return textures.get(handle);
    },
    layeredGroup(material: object) {
      const group = {};
      layeredMaterials.set(material, [{ group }]);
      return group;
    },
    draw(...args: unknown[]) {
      group = args[8];
      return true;
    },
  };
  const draw = () => preview.drawLayeredTerrain({} as StreetChunk, 0, 3, false, "terrain", inputs);
  assert.ok(draw());
  const partial = group;
  textures.set(normal, image());
  assert.ok(draw());
  const complete = group;
  assert.notEqual(complete, partial);
  preview.frame++;
  touches.length = 0;
  assert.ok(draw());
  assert.equal(group, complete);
  const order = [normal, ...colors, control];
  assert.equal(touches.length, order.length);
  for (const [index, handle] of order.entries()) assert.equal(touches[index], handle);
  assert.equal(textures.get(normal)!.surfaceFrame, preview.frame);
  assert.equal(textures.get(control)!.surfaceFrame, 0);

  preview.frame++;
  promote = true;
  assert.ok(draw());
  assert.notEqual(group, complete);
  textures.delete(control);
  preview.textureInputChangeFrame = preview.frame;
  assert.equal(draw(), false);
});

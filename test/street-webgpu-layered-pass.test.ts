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

  textures.delete(colors[3]);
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

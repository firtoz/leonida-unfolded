import assert from "node:assert/strict";
import { test } from "bun:test";
import { streetWebgpuTextureResidencyHot } from "../src/explore/webgpu/street-webgpu-texture-residency.hot";
import { streetWebgpuLayeredPassHot } from "../src/explore/webgpu/street-webgpu-layered-pass.hot";
import {
  streetWebgpuFrameFloats,
  streetWebgpuMaterialArrival,
  streetWebgpuRoadDetailArrayBinding,
  streetWebgpuTerrainParallaxControlBinding,
} from "../src/explore/webgpu/street-webgpu-constants";
import type { StreetWebgpuTerrainInputs } from "../src/explore/webgpu/street-webgpu-terrain";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import type { StreetChunk, StreetRoomMaterial } from "../src/explore/assets/street-mesh";

const material: StreetWebgpuTerrainInputs["material"] = {
  textures: [],
  primary: [1, 1, 0, 0],
  heightGain: [1, 1, 1, 1],
  heightBias: [0, 0, 0, 0],
  powers: [1, 1, 1, 1],
};

test("a room stays visible while its curtain, projection and glass wait for upload", () => {
  const usage = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { UNIFORM: 1, COPY_DST: 2 },
  });
  try {
    const input = () => ({ webgl: null });
    const cube = input(),
      projection = input(),
      curtain = input();
    const glass = Array.from({ length: 5 }, input);
    const room: StreetRoomMaterial = {
      colorCube: "interior",
      projected: "furniture",
      parameters: [1, 1, 0, 1],
      fixedSize: [1, 2.5, 0.75],
      glass: {
        textures: ["base", "layer", "tint", "mask", "layerMask"],
        density: [1, 2, 1],
        absorption: [1, 1, 1, 8],
      },
    };
    const resident = new Set<StreetTextureHandle>(glass.slice(1));
    const uniforms: Float32Array[] = [];
    const colors: unknown[] = [];
    const fallback = { view: {} };
    const preview = {
      ...streetWebgpuLayeredPassHot,
      frame: 1,
      pass: {},
      fallback,
      device: {
        createBuffer: () => ({}),
        queue: {
          writeBuffer: (_: unknown, _offset: number, data: Float32Array) => uniforms.push(data),
        },
        createBindGroup: () => ({}),
      },
      roomPipelines: new Set(["object"]),
      frameUniform: new Float32Array(streetWebgpuFrameFloats),
      materialFadeUntil: 0,
      roomMaterials: new WeakMap<StreetRoomMaterial, { views: object[] }>(),
      useTextureInput: () => true,
      textureForDraw: (key: StreetTextureHandle) => (resident.has(key) ? { view: key } : undefined),
      prepareLodHandoffColor: (key: StreetTextureHandle) => resident.has(key),
      draw(...args: unknown[]) {
        colors.push(args[3]);
        return true;
      },
    };
    const draw = () =>
      preview.drawRoom(
        {} as StreetChunk,
        0,
        3,
        false,
        "object",
        curtain,
        room,
        cube,
        projection,
        glass,
      );
    assert.equal(draw(), false);
    resident.add(cube);
    assert.ok(draw());
    assert.equal(colors.at(-1), null);
    assert.equal(uniforms[0][12], 0);
    assert.deepEqual([...uniforms[0].subarray(13, 16)], [1, 2.5, 0.75]);
    assert.equal(uniforms[0][11], 0);
    assert.ok(
      preview.roomMaterials
        .get(room)!
        .views.slice(1, 7)
        .every((view) => view === fallback.view),
    );
    assert.equal(preview.roomMaterials.get(room)!.views[7], cube);
    assert.equal(preview.roomMaterials.get(room)!.views[8], fallback.view);
    resident.add(curtain);
    assert.ok(draw());
    assert.equal(colors.at(-1), curtain);
    assert.equal(uniforms.length, 1);
    resident.add(projection).add(glass[0]);
    assert.ok(draw());
    assert.equal(uniforms[1][12], 1);
    assert.deepEqual([...uniforms[1].subarray(13, 16)], [1, 2.5, 0.75]);
    assert.equal(uniforms[1][11], 8);
    assert.equal(preview.roomMaterials.get(room)!.views[1], projection);
    resident.delete(glass[3]);
    assert.ok(draw());
    assert.equal(uniforms[2][12], 1);
    assert.equal(uniforms[2][11], 0);
    assert.equal(uniforms[2][7], 0);
    const { fixedSize: _, ...curved } = room;
    resident.add(glass[3]);
    assert.ok(
      preview.drawRoom(
        {} as StreetChunk,
        0,
        3,
        false,
        "object",
        curtain,
        { ...curved, curvedScale: 4 },
        cube,
        projection,
        glass,
      ),
    );
    assert.deepEqual([...uniforms[3].subarray(4, 8)], [1, 2, 1, 4]);
    assert.deepEqual([...uniforms[3].subarray(13, 16)], [0, 0, 0]);

    const light = input(),
      normal = input(),
      coatingTint = input();
    const pane: StreetRoomMaterial = {
      ...room,
      optics: {
        lightCube: "light",
        normal: "ripples",
        textures: room.glass!.textures,
        coatingTint: "coating tint",
        absorption: [2, 3, 4, 7],
        density: [0.125, 1, 0.5, 0.25],
        emission: [5, 0.5, 2, 1],
        refraction: [1.125, 0.75],
        refractionEnabled: true,
        response: [0, 1, -1, 0.25],
        baseTint: 1,
        baseSecondary: false,
        coating: [1, 2, 3, 0.75],
        uvBounds: [4, 5, 6, 7],
        coverage: [1.5, 4, 0.75, 0.25],
      },
    };
    const drawPane = () =>
      preview.drawRoom(
        {} as StreetChunk,
        0,
        3,
        false,
        "object",
        curtain,
        pane,
        cube,
        projection,
        [...glass, coatingTint],
        light,
        normal,
      );
    resident.delete(glass[3]);
    resident.delete(projection);
    assert.ok(drawPane());
    assert.deepEqual(
      [...uniforms[4].slice(4, 16)],
      [0.125, 1, 0.5, 0, 2, 3, 4, 7, 0, 1, 2.5, 0.75],
    );
    assert.deepEqual([...uniforms[4].slice(16, 24)], [5, 0.5, 2, 1, 1.125, 0.75, 0, 0]);
    assert.deepEqual([...uniforms[4].slice(24, 32)], [4, 5, 6, 7, 1, 2, 3, 0.75]);
    assert.deepEqual([...uniforms[4].slice(40, 46)], [1, 1, 1, 0, 1, 1]);
    assert.deepEqual([...uniforms[4].slice(48, 52)], [1.5, 4, 0.75, 0.25]);
    assert.deepEqual([...uniforms[4].slice(52)], [0, 0, 0, 0]);
    const { clockWord, durationMs } = streetWebgpuMaterialArrival;
    preview.frameUniform[clockWord] = 400;
    resident.add(normal);
    assert.ok(drawPane());
    assert.deepEqual([...uniforms[5].slice(22, 24)], [1, 0]);
    assert.deepEqual(preview.roomMaterials.get(pane)!.views.slice(-2), [cube, normal]);
    preview.frameUniform[clockWord] = 500;
    resident.add(light);
    assert.ok(drawPane());
    assert.deepEqual([...uniforms[6].slice(22, 24)], [1, 1]);
    assert.deepEqual([...uniforms[6].slice(52)], [500 + durationMs, 0, 0, 400 + durationMs]);
    preview.frameUniform[clockWord] = 600;
    assert.ok(drawPane());
    assert.equal(uniforms.length, 7);
    assert.equal(preview.materialFadeUntil, 500 + durationMs);
    resident.delete(light);
    resident.add(glass[3]).add(projection);
    assert.ok(drawPane());
    assert.equal(uniforms[7][12], 1);
    assert.deepEqual([...uniforms[7].slice(52)], [0, 0, 600 + durationMs, 400 + durationMs]);
    assert.deepEqual([...uniforms[7].slice(22, 24)], [1, 0]);
    assert.deepEqual([...uniforms[7].slice(40, 45)], [1, 1, 1, 1, 1]);
    assert.equal(preview.roomMaterials.get(pane)!.views[7], cube);
    assert.equal(colors.at(-1), glass[0]);
    assert.equal(uniforms[7][46], 0);
    resident.add(coatingTint);
    assert.ok(drawPane());
    assert.equal(uniforms[8][46], 1);
    assert.equal(preview.roomMaterials.get(pane)!.views[2], coatingTint);
    resident.delete(glass[0]);
    assert.ok(drawPane());
    assert.equal(colors.at(-1), curtain);
    assert.equal(uniforms[9][40], 0);
    assert.equal(uniforms[9][46], 1);
    resident.add(glass[0]);
    assert.ok(drawPane());
    assert.equal(colors.at(-1), glass[0]);
    assert.equal(uniforms[10][40], 1);
    resident.delete(glass[1]);
    assert.ok(drawPane());
    preview.frameUniform[clockWord] = 1000;
    resident.add(glass[1]);
    assert.ok(drawPane());
    assert.equal(uniforms[12][53], 1000 + durationMs);
    assert.equal(preview.materialFadeUntil, 1000 + durationMs);
    resident.delete(cube);
    assert.equal(drawPane(), false);
  } finally {
    if (usage) Object.defineProperty(globalThis, "GPUBufferUsage", usage);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

test("layered terrain reuses resident groups until a source, mip or inspection changes", () => {
  const colors = Array.from({ length: 4 }, () => ({ webgl: null }));
  const normal = { webgl: null };
  const inputs: StreetWebgpuTerrainInputs = {
    material,
    colors,
    normals: [normal],
    maskClamp: true,
    vertexTint: false,
  };
  const textures = new Map<StreetTextureHandle, { surfaceFrame: number }>(
    colors.map((key) => [key, { surfaceFrame: 0 }]),
  );
  const layeredMaterials = new WeakMap<object, { group: object }[]>();
  let mip = 0;
  let preparations = 0;
  let touches = 0;
  let promote: StreetTextureHandle | undefined;
  const groups: object[] = [];
  let checks = 0;
  const preview = {
    ...streetWebgpuLayeredPassHot,
    pass: {},
    frame: 1,
    textureInputChangeFrame: 0,
    inspection: { active: false },
    terrainPipelines: new Set(["terrain"]),
    textureFirstMip: () => mip,
    textures: {
      has: (handle: StreetTextureHandle) => textures.has(handle),
      get(handle: StreetTextureHandle) {
        checks++;
        return textures.get(handle);
      },
    },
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
  checks = 0;
  preview.frame++;
  assert.ok(draw());
  assert.equal(preparations, 3);
  assert.equal(groups[2], groups[3]);
  assert.equal(touches, 5);
  for (const texture of textures.values()) assert.equal(texture.surfaceFrame, 2);

  assert.ok(draw());
  assert.equal(touches, 5);
  assert.equal(checks, 0);
  textures.delete(colors[3]);
  preview.textureInputChangeFrame = preview.frame;
  assert.equal(draw(), false);
  assert.ok(checks > 0);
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
  const inputs: StreetWebgpuTerrainInputs = {
    material: {
      ...material,
      surfaceNormal: {
        texture: "normal",
        uv: 1,
        repeat: true,
        inset: false,
        usePrimary: false,
        transform: [1, 1, 0, 0],
        strengths: [1, 1, 1, 1],
      },
      parallax: { control: "control", center: [0, 0, 0, 0], depthScale: [1, 1, 1, 1] },
    },
    colors,
    surfaceNormal: normal,
    parallaxControl: control,
    maskClamp: false,
    vertexTint: false,
  };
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

test("PXM draws during atlas upload and refreshes both independent texture bindings", () => {
  const usage = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    configurable: true,
    value: { UNIFORM: 1, COPY_DST: 2 },
  });
  try {
    const handle = () => ({ webgl: null });
    const control = handle(),
      colors = Array.from({ length: 4 }, handle),
      details = Array.from({ length: 4 }, handle);
    const image = () => ({ texture: { createView: () => ({}) }, view: {} });
    const textures = new Map<StreetTextureHandle, ReturnType<typeof image>>(
      [...colors, control].map((h) => [h, image()]),
    );
    const inputs: StreetWebgpuTerrainInputs = {
      material: {
        ...material,
        parallax: { control: "mask", center: [0, 0, 0, 0], depthScale: [1, 1, 1, 1] },
        detail: {
          textures: ["x", "x", "y", "x"],
          u: [3, 3, 3, 3],
          v: [4, 4, 4, 4],
          strength: [0, 0, 0.5, 0],
          normalStrength: [0, 0, 0.25, 0],
          roughnessLow: [0, 0, 0.5, 0],
          roughnessHigh: [0, 0, -0.5, 0],
        },
      },
      colors,
      details,
      parallaxControl: control,
      maskClamp: false,
      vertexTint: false,
    };
    let ready = false,
      atlasRequests = 0;
    const atlas = image();
    const uniforms: Float32Array[] = [];
    const preview = {
      ...streetWebgpuLayeredPassHot,
      frame: 1,
      pass: {},
      terrainPipelines: new Set(["terrain"]),
      textureFirstMip: () => 0,
      textureInputChangeFrame: 0,
      device: {
        createBuffer: () => ({}),
        queue: {
          writeBuffer: (_b: unknown, _offset: number, values: Float32Array) =>
            uniforms.push(values),
        },
        createBindGroup: ({ entries }: GPUBindGroupDescriptor) =>
          new Map(Array.from(entries, (e) => [e.binding, e.resource])),
      },
      supportsTerrainParallaxDetail: true,
      textures,
      fallback: image(),
      emptyDetailArray: {},
      layeredViewTextures: new WeakMap(),
      parallaxControlViews: new WeakMap(),
      layeredMaterials: new WeakMap(),
      useTextureInput: (h?: StreetTextureHandle) => !h || textures.has(h),
      textureForDraw: (h: StreetTextureHandle) => textures.get(h),
      roadDetailArray() {
        atlasRequests++;
        return ready ? { entry: atlas, layers: [0, 0, 1, 0] } : undefined;
      },
    };
    const draw = () =>
      preview.prepareLayeredTerrain({} as StreetChunk, inputs, 0) as unknown as Map<
        number,
        unknown
      >;
    const pending = draw();
    assert.equal(pending.get(streetWebgpuRoadDetailArrayBinding), preview.emptyDetailArray);
    assert.equal(
      pending.get(streetWebgpuTerrainParallaxControlBinding),
      textures.get(control)!.view,
    );
    assert.equal(uniforms[0][9 * 4], 0);
    ready = true;
    const loaded = draw();
    assert.equal(loaded.get(streetWebgpuRoadDetailArrayBinding), atlas.view);
    assert.equal(
      loaded.get(streetWebgpuTerrainParallaxControlBinding),
      textures.get(control)!.view,
    );
    assert.equal(uniforms[1][9 * 4], 1);
    assert.equal(uniforms[1][14 * 4 + 2], 0.25);
    assert.equal(uniforms[1][32 * 4 + 2], 0.5);
    assert.equal(uniforms[1][38 * 4 + 2], -0.5);
    assert.equal(draw(), loaded);
    textures.set(control, image());
    const replaced = draw();
    assert.notEqual(replaced, loaded);
    assert.equal(
      replaced.get(streetWebgpuTerrainParallaxControlBinding),
      textures.get(control)!.view,
    );
    preview.supportsTerrainParallaxDetail = false;
    atlasRequests = 0;
    const shared = draw();
    assert.equal(atlasRequests, 0);
    assert.equal(shared.has(streetWebgpuTerrainParallaxControlBinding), false);
    assert.equal(
      shared.get(streetWebgpuRoadDetailArrayBinding),
      preview.parallaxControlViews.get(textures.get(control)!.texture),
    );
    assert.equal(uniforms.at(-1)![9 * 4], 0);
    textures.delete(control);
    assert.equal(draw(), undefined);

    // Local SPX has valid undistorted UVs. Neither an unavailable atlas nor
    // a control queued for upload may make the entire surface disappear.
    inputs.material = { ...inputs.material, spxLocal: true, nativeLocalBlend: true };
    preview.supportsTerrainParallaxDetail = true;
    ready = false;
    const plain = draw();
    assert.equal(plain.get(streetWebgpuRoadDetailArrayBinding), preview.emptyDetailArray);
    preview.useTextureInput = () => true;
    assert.equal(draw(), plain);
    ready = true;
    assert.equal(draw().get(streetWebgpuRoadDetailArrayBinding), atlas.view);
    textures.set(control, image());
    const displaced = draw();
    assert.equal(displaced.get(streetWebgpuRoadDetailArrayBinding), atlas.view);
    assert.equal(
      displaced.get(streetWebgpuTerrainParallaxControlBinding),
      textures.get(control)!.view,
    );
  } finally {
    if (usage) Object.defineProperty(globalThis, "GPUBufferUsage", usage);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

test("a terrain group reuses its current layers and validates the missing tail before any touches", () => {
  const handles = Array.from({ length: 6 }, (_, id) => ({ webgl: null, id }));
  const live = new Map<StreetTextureHandle, { surfaceFrame: number }>(
    handles.map((handle) => [handle, { surfaceFrame: 0 }]),
  );
  const layeredMaterials = new WeakMap<object, object[]>();
  const group = (colors: StreetTextureHandle[], control?: StreetTextureHandle) => {
    const inputs = {
      material: { ...material },
      colors,
      maskClamp: false,
      vertexTint: false,
      parallaxControl: control,
    };
    const terrain = {
      inputs,
      sources: colors.map((handle) => ({ handle, diffuse: live.get(handle)! })),
      control: control && live.get(control),
      checkedFrame: 1,
    };
    layeredMaterials.set(inputs.material, [{ group: {}, terrain }]);
    return inputs;
  };
  const warm = group(handles.slice(0, 4));
  const shared = group(handles.slice(0, 4));
  const mixed = group([handles[0], handles[1], handles[4], handles[5]]);
  const controlled = group(handles.slice(0, 4), handles[5]);
  const checks: StreetTextureHandle[] = [],
    touches: StreetTextureHandle[] = [];
  const preview = {
    ...streetWebgpuLayeredPassHot,
    frame: 2,
    textureInputChangeFrame: 1,
    pass: {},
    terrainPipelines: new Set(["terrain"]),
    textureFirstMip: () => 0,
    layeredMaterials,
    textures: {
      get(handle: StreetTextureHandle) {
        checks.push(handle);
        return live.get(handle);
      },
    },
    textureForDraw(handle: StreetTextureHandle) {
      touches.push(handle);
      return live.get(handle);
    },
    prepareLayeredTerrain: () => undefined,
    draw: () => true,
  };
  const draw = (inputs: StreetWebgpuTerrainInputs) =>
    preview.drawLayeredTerrain({} as StreetChunk, 0, 3, false, "terrain", inputs);
  assert.ok(draw(warm));
  assert.deepEqual(touches, warm.colors);
  checks.length = touches.length = 0;
  assert.ok(draw(shared));
  assert.deepEqual(checks, []);
  assert.deepEqual(touches, []);
  const last = live.get(handles[5])!;
  live.delete(handles[5]);
  assert.equal(draw(mixed), false);
  assert.deepEqual(checks, handles.slice(4));
  assert.deepEqual(touches, []);
  assert.equal(draw(controlled), false);
  live.set(handles[5], last);
  assert.ok(draw(mixed));
  assert.deepEqual(touches, handles.slice(4));
  assert.ok(draw(controlled));
  assert.deepEqual(touches, [...handles.slice(4), handles[5]]);
  // An eviction after this frame's first use invalidates the shared prefix.
  preview.textureInputChangeFrame = preview.frame;
  live.set(handles[1], { surfaceFrame: 0 });
  touches.length = 0;
  assert.equal(draw(shared), false);
  assert.deepEqual(touches, []);
});

test("a new detail array can reuse all resident mips after staging eviction", () => {
  const usage = Object.getOwnPropertyDescriptor(globalThis, "GPUTextureUsage");
  Object.defineProperty(globalThis, "GPUTextureUsage", {
    configurable: true,
    value: { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 8 },
  });
  try {
    const a = { webgl: null },
      b = { webgl: null };
    const image = { width: 8, height: 8, mipLevelCount: 4, format: "bc7-rgba-unorm", usage: 1 };
    const resident = { texture: image, frame: 3, bytes: 112, useOrder: 0 };
    const copies: number[][] = [];
    const writes: number[] = [];
    const preview = {
      ...streetWebgpuTextureResidencyHot,
      textureSequence: 2,
      textures: new Map([[a, resident]]),
      textureSources: new Map([
        [b, { ...image, levels: [image, image, image, image], bytes: 112 }],
      ]),
      missingTextureInputs: new Set(),
      detailIds: new WeakMap(),
      nextDetailId: 0,
      detailArrays: new Map(),
      terrainTableDetailSources: new WeakMap(),
      frame: 9,
      textureBytes: 112,
      textureUploadBytes: 0,
      residency: { textureBytes: 1024 },
      residentTextureLimit: () => 1024,
      device: {
        createTexture: () => ({ ...image, createView: () => ({}) }),
        createCommandEncoder: () => ({
          copyTextureToTexture: (
            src: GPUTexelCopyTextureInfo,
            dst: GPUTexelCopyTextureInfo,
            size: number[],
          ) => {
            assert.equal(src.texture, image);
            copies.push([src.mipLevel!, dst.mipLevel!, (dst.origin as number[])[2], ...size]);
          },
        }),
      },
      writeTextureLevels(_dst: unknown, _source: unknown, layer: number) {
        writes.push(layer);
      },
    };
    const prepare = (keys: StreetTextureHandle[]) =>
      streetWebgpuLayeredPassHot.roadDetailArray.call(
        preview as unknown as ThisParameterType<typeof streetWebgpuLayeredPassHot.roadDetailArray>,
        keys,
      );
    image.usage = 0;
    assert.equal(prepare([a, a, a, a]), undefined);
    assert.ok(preview.missingTextureInputs.has(a));
    preview.missingTextureInputs.clear();
    image.usage = GPUTextureUsage.COPY_SRC;
    const group = prepare([a, b, a, b]);
    assert.deepEqual(group?.layers, [0, 1, 0, 1]);
    assert.deepEqual(writes, [1]);
    assert.deepEqual(copies, [
      [0, 0, 0, 8, 8, 1],
      [1, 1, 0, 4, 4, 1],
      [2, 2, 0, 4, 4, 1],
      [3, 3, 0, 4, 4, 1],
    ]);
    assert.equal(resident.frame, preview.frame);
    assert.equal(resident.useOrder, 3);
    assert.equal(preview.missingTextureInputs.size, 0);
    assert.equal(preview.textureBytes, 336);
    assert.equal(preview.textureUploadBytes, 224);
    assert.equal(prepare([b, a, b, b])?.entry, group?.entry);
    assert.equal(copies.length, 4);
    assert.equal(prepare([a, a, a, a])?.entry.bytes, 112);
    assert.equal(copies.length, 8);
  } finally {
    if (usage) Object.defineProperty(globalThis, "GPUTextureUsage", usage);
    else Reflect.deleteProperty(globalThis, "GPUTextureUsage");
  }
});

import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import { streetDrawColorRoute } from "../src/explore/materials/street-material-constants";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import type { GpuDiffuse, StreetOpaqueBlock } from "../src/explore/webgpu/street-webgpu-resources";
import { streetRigidInstanceLayout } from "../src/explore/world/street-instance-layout";
import { StreetWorld } from "../src/explore/world/street-world";
import { prepareStreetChunkPainter } from "../src/explore/world/street-world-chunk-pass.hot";
import type { StreetFrameOverlay } from "../src/explore/world/street-world-frame-types";
import { staticLayerTextures } from "../src/explore/world/street-world-material-inputs";
import type { Chunk, Resident } from "../src/explore/world/street-world-types";
import type { Bounds } from "../src/map/native-spatial";

type Span = Partial<NonNullable<StreetChunk["appearance"]>["spans"][number]>;
const handle = (): StreetTextureHandle => ({ webgl: null });

// Run the real painter, material selection, residency and draw methods with
// a synthetic pass. Count pipeline selections separately from submissions.
function scene(inputs: Span[], kind: "structure" | "prop" = "structure") {
  const origin = [0, 0, 0] as const;
  const world = new StreetWorld(
    null,
    origin,
    () => {},
    () => {},
  );
  const spans = inputs.map((span, index) => ({ first: index * 3, count: 3, ...span }));
  const mesh = {
    id: "detail:detail",
    replaces: "detail",
    kind,
    origin,
    bounds: [0, 0, 0, 1, 1, 1],
    appearance: { spans },
  } as StreetChunk;
  const spanBounds = spans.map((_, i): Bounds => [i, 0, 0, i + 1, 1, 1]);
  const chunk: Partial<Chunk> = {
    mesh,
    staticObject: true,
    spanBounds,
    drawColorRoutes: Uint8Array.from(spans, () =>
      kind === "structure"
        ? streetDrawColorRoute.preferredRefinement
        : streetDrawColorRoute.refined,
    ),
  };
  const gpu: Partial<Resident> = { count: spans.length * 3, opaqueCoverageFrame: 0 };
  const geometry = { frame: 0, tangents: {} as GPUBuffer };
  const draws: [number, number, string][] = [];
  const focus: number[] = [];
  const overlays: StreetFrameOverlay[] = [];
  const slots: number[] = [];
  let group = "";
  let selections = 0;
  const blocks: StreetOpaqueBlock[] = [];
  const preview = Object.assign(Object.create(StreetWebgpuPreview.prototype), {
    staticSpanQualityRevision: 0,
    quality: {},
    frameUniform: new Float32Array(20),
    worldOrigin: origin,
    distanceMipSelections: new WeakMap(),
    colorMipMaterial(material: GpuDiffuse, mip: number) {
      return { ...material, group: material.group + "/" + mip };
    },
    sky: { setAtmosphereQuality() {} },
    textureInputChangeFrame: 0,
    textureBytes: 0,
    textures: new Map(),
    textureSources: new Map(),
    textureRecoverySource: () => undefined,
    residentEarlyTextures: new Set(),
    missingTextureInputs: new Set(),
    missingVisibleColorInputs: new Set(),
    ordinaryTextureDraws: new WeakSet(),
    geometry: new Map([[mesh, geometry]]),
    pipelines: new Map(),
    propPipelines: new Map(),
    rigidDecalPipelines: new Map(),
    surfacePipeline() {
      selections++;
      return {};
    },
    fallback: { group: "fallback" },
    propGroup(
      material: GpuDiffuse,
      normal: GpuDiffuse | undefined,
      inputs: { fullPalette?: boolean },
    ) {
      const group = normal ? material.group + "+" + normal.group : material.group;
      return inputs.fullPalette ? group + "+palette" : group;
    },
    bindInteriorClip() {},
    bindDrawGeometry() {},
    bindAuxiliaryVertexBuffer() {},
    bindDrawSurface(_pass: unknown, bound: string) {
      group = bound;
    },
    pass: {
      drawOpaqueBlock(block: StreetOpaqueBlock) {
        blocks.push(block);
        for (const draw of block.draws) draws.push([draw.first, draw.count, String(draw.group)]);
      },
      drawIndexed(count: number, instances: number, first: number, _base = 0, start = 0) {
        slots.push(start);
        if (!mesh.instances) expect(instances).toBe(1);
        draws.push([first, count, group]);
      },
    },
    recordFocusCutout(_mesh: StreetChunk, draw: { first: number }) {
      focus.push(draw.first);
    },
  });
  function upload(color: StreetTextureHandle, name: string) {
    const diffuse = {
      texture: { width: 64, height: 64, destroy() {} },
      bytes: 0,
      frame: 0,
      group: name,
    } as unknown as GpuDiffuse;
    preview.textures.set(color, diffuse);
    return diffuse;
  }
  function install(key: string, label = key, table = world.textures) {
    const color = handle();
    table.set(key, color);
    upload(color, label);
    return color;
  }
  function paint(
    hiddenMask = 0,
    onPainter?: (submitted: number) => void,
    ranges?: { first: number; count: number }[],
    handoffParent?: Chunk,
  ) {
    preview.frame = ++world.frame;
    preview.sceneDraws = { meshes: 0 };
    preview.ready = false;
    slots.length = overlays.length = blocks.length = draws.length = focus.length = selections = 0;
    type Frame = Parameters<typeof prepareStreetChunkPainter>[0];
    const frame: Pick<
      Frame,
      | "preview"
      | "overlays"
      | "placedCanopyChildren"
      | "coveredOverviewCells"
      | "eye"
      | "textured"
      | "draws"
      | "detailDraws"
      | "vegetationDraws"
      | "staticDetailUniforms"
      | "inView"
    > = {
      preview,
      overlays,
      placedCanopyChildren: new Set<Chunk>(),
      coveredOverviewCells: new Map<string, number>(),
      eye: origin,
      textured: 0,
      draws: 0,
      detailDraws: 0,
      staticDetailUniforms: [null, null],
      // Only the full painter reads the initial vegetation counter.
      get vegetationDraws() {
        onPainter?.(draws.length);
        return 0;
      },
      inView: Object.assign(([i]: Bounds) => !(hiddenMask & (1 << i)), { contains: () => false }),
    };
    const draw = prepareStreetChunkPainter(frame as Frame);
    draw.call(world, { chunk, gpu, ranges, colorRanges: ranges, handoffParent } as Parameters<
      typeof draw
    >[0]);
    expect(frame.draws).toBe(1);
    expect(preview.sceneDraws.meshes).toBe(draws.length);
    expect(preview.ready).toBe(draws.length > 0);
    return {
      draws: [...draws],
      selections,
      textured: frame.textured,
      covered: frame.coveredOverviewCells.size > 0,
      ready: gpu.opaqueCoverageFrame === world.frame,
    };
  }
  return {
    world,
    mesh,
    chunk,
    gpu,
    spanBounds,
    preview,
    paint,
    upload,
    install,
    geometry,
    focus,
    overlays,
    blocks,
    slots,
  };
}

test("moving across a merged run keeps draw order, culling, focus and detail coverage", () => {
  const { world, paint, install, focus, preview, geometry } = scene([
    { texture: "brick" },
    { texture: "brick" },
    { texture: "brick" },
    { texture: "grate", cutout: true },
  ]);
  const brick = install("brick");
  install("grate");
  const full = paint();
  expect(full).toEqual({
    draws: [
      [0, 9, "brick"],
      [9, 3, "grate"],
    ],
    selections: 2,
    textured: 2,
    covered: true,
    ready: true,
  });
  expect(paint()).toEqual({ ...full, selections: 0 });
  expect(geometry.frame).toBe(world.frame);
  expect(preview.textures.get(brick).objectFrame).toBe(world.frame);
  expect(preview.ordinaryTextureDraws.has(brick)).toBeTrue();
  expect(focus).toEqual([9]);
  const partial = paint(1 << 1);
  expect(partial.draws).toEqual([
    [0, 3, "brick"],
    [6, 3, "brick"],
    [9, 3, "grate"],
  ]);
  expect(partial.covered).toBeFalse();
  expect(paint()).toEqual({ ...full, selections: 0 });
  expect(paint(1 << 0).draws).toEqual([
    [3, 6, "brick"],
    [9, 3, "grate"],
  ]);
  expect(paint()).toEqual({ ...full, selections: 0 });
});

test("partial visibility preserves the same ordered commands as direct selection", () => {
  const spans = [
    { texture: "a" },
    { texture: "a" },
    { texture: "a" },
    { texture: "b" },
    { texture: "b" },
    { texture: "a", singleSided: true },
  ];
  const direct = scene(spans);
  const cached = scene(spans);
  for (const fixture of [direct, cached]) {
    fixture.install("a");
    fixture.install("b");
  }
  const enabled = rendererReview.staticSpanCache;
  try {
    for (let mask = 0; mask < 1 << spans.length; mask++) {
      rendererReview.staticSpanCache = false;
      const reference = direct.paint(mask);
      rendererReview.staticSpanCache = true;
      const actual = cached.paint(mask);
      expect(actual).toEqual({ ...reference, selections: actual.selections });
    }
  } finally {
    rendererReview.staticSpanCache = enabled;
  }
});

test("base and close colors invalidate only the matching runs, including arriving refinements", () => {
  const { world, paint, install, preview, upload } = scene([
    { texture: "one" },
    { texture: "two" },
  ]);
  const base = install("one");
  install("two");
  const first = paint();
  world.textures.set("one", base);
  install("other");
  expect(paint()).toEqual({ ...first, selections: 0 });
  const refined = handle();
  world.closeTextures.set("one", refined);
  expect(paint()).toEqual({ ...first, selections: 1 });
  expect(preview.missingVisibleColorInputs.has(refined)).toBeTrue();
  upload(refined, "close");
  const close = paint();
  expect(close.draws).toEqual([
    [0, 3, "close"],
    [3, 3, "two"],
  ]);
  expect(close.selections).toBe(1);
  expect(paint()).toEqual({ ...close, selections: 0 });
  world.closeTextures.clear();
  expect(paint()).toEqual({ ...first, selections: 1 });
  world.textures.delete("one");
  expect(paint().draws[0]).toEqual([0, 3, "fallback"]);
  install("one", "replacement");
  expect(paint().draws[0]).toEqual([0, 3, "replacement"]);
});

test("normal fallback, generated detail and authored bump maps update in place", () => {
  const { world, paint, install, preview, upload, mesh, geometry } = scene(
    [{ texture: "wall", bump: "rough", bumpStrength: 1 }],
    "prop",
  );
  world.lightingMaterials = true;
  mesh.terrainTangents = new Int16Array(4);
  const base = install("wall");
  paint();
  expect(paint().selections).toBe(0);
  const generated = handle();
  world.detailNormals.set(base, generated);
  upload(generated, "detail");
  const detail = paint();
  expect(detail.draws[0]).toEqual([0, 3, "wall+detail"]);
  expect(paint()).toEqual({ ...detail, selections: 0 });
  const normal = handle();
  world.terrainTextures.set("rough", normal);
  expect(paint().draws[0]).toEqual([0, 3, "wall"]);
  expect(preview.missingTextureInputs.has(normal)).toBeTrue();
  const authored = upload(normal, "rough");
  const bump = paint();
  expect(bump.draws[0]).toEqual([0, 3, "wall+rough"]);
  expect(paint()).toEqual({ ...bump, selections: 0 });
  expect(authored.objectFrame).toBe(world.frame);
  world.terrainTextures.set("other", handle());
  expect(paint()).toEqual({ ...bump, selections: 0 });
  geometry.tangents = {} as GPUBuffer;
  expect(paint().selections).toBe(1);
  world.lightingMaterials = false;
  expect(paint()).toEqual(detail);
  world.detailNormals.clear();
  expect(paint().draws[0]).toEqual([0, 3, "wall"]);
});

test("eviction, promotion, quality and camera distance cannot replay old GPU bindings", () => {
  const { paint, install, preview, upload, mesh } = scene([{ texture: "roof" }]);
  const roof = install("roof");
  paint();
  expect(paint().selections).toBe(0);
  preview.geometry.set(mesh, { frame: 0 });
  expect(paint().selections).toBe(1);
  const old = preview.textures.get(roof);
  preview.evictTexture(roof, old);
  const missing = paint();
  expect(missing.draws).toBeEmpty();
  expect(missing.ready).toBeFalse();
  expect(missing.covered).toBeFalse();
  upload(roof, "base");
  paint();
  preview.textureSources.set(roof, { screenUpgrade: true, levels: [{ width: 128, height: 128 }] });
  preview.prepareTextureUpload = () => {
    preview.evictTexture(roof, preview.textures.get(roof));
    preview.textureSources.clear();
    return upload(roof, "sharp");
  };
  const promoted = paint();
  expect(promoted.draws).toEqual([[0, 3, "sharp"]]);
  expect(paint()).toEqual({ ...promoted, selections: 0 });
  preview.setLiveQuality({ distanceQuality: { nearMeters: 5, farMeters: 15 } });
  expect(paint().selections).toBe(1);
  preview.frameUniform[16] = 10;
  expect(paint().draws[0]).toEqual([0, 3, "sharp/1"]);
  preview.frameUniform[16] = 20;
  expect(paint().draws[0]).toEqual([0, 3, "sharp/2"]);
  expect(paint().selections).toBe(0);
});

test("inspection, special passes and explicit review controls retain their original path", () => {
  const { preview, install, paint } = scene([{ texture: "wall" }]);
  install("wall");
  paint();
  expect(paint().selections).toBe(0);
  for (const [key, value] of Object.entries({
    bindless: {},
    portalIndex: 1,
    solidFrame: {},
    meshDebugDraws: new Map(),
    inspection: { active: true },
    drewWater: true,
  })) {
    preview[key] = value;
    expect(preview.staticSpanPass()).toBeFalsy();
    delete preview[key];
  }
  const previous = { ...rendererReview };
  try {
    rendererReview.orderedMeshBatch = true;
    expect(paint().selections).toBe(1);
    rendererReview.orderedMeshBatch = false;
    rendererReview.staticSpanCache = false;
    expect(paint().selections).toBe(1);
  } finally {
    Object.assign(rendererReview, previous);
  }
});

test("adjacent opaque runs replay together until a visibility or material boundary", () => {
  const spans = [
    { texture: "a" },
    { texture: "b" },
    { texture: "b" },
    { texture: "c" },
    { texture: "d", cutout: true },
  ];
  const { paint, install, blocks, focus, preview } = scene(spans);
  for (const id of ["a", "b", "c", "d"]) install(id);
  const reference = paint();
  expect(blocks).toHaveLength(0);
  expect(paint()).toEqual({ ...reference, selections: 0 });
  expect(blocks).toHaveLength(1);
  const original = blocks[0];
  expect(original.draws.map((d) => d.first)).toEqual([0, 3, 9]);
  expect(paint().draws).toEqual(reference.draws);
  expect(blocks[0]).toBe(original);
  expect(focus).toEqual([12]);
  expect(paint(1 << 3).draws).toEqual([
    [0, 3, "a"],
    [3, 6, "b"],
    [12, 3, "d"],
  ]);
  expect(blocks).toHaveLength(0);
  install("b", "changed");
  const updated = paint();
  expect(updated.draws[1]).toEqual([3, 6, "changed"]);
  expect(paint().draws).toEqual(updated.draws);
  expect(blocks[0]).not.toBe(original);
  preview.pass.drawOpaqueBlock = undefined;
  expect(paint().draws).toEqual(updated.draws);
  expect(blocks).toHaveLength(0);
});

test("selected cutouts retain draw order, material changes and direct focus coverage", () => {
  const { mesh, chunk, spanBounds, paint, install, blocks, focus, preview } = scene([
    { texture: "grate", cutout: true },
    { texture: "wire", cutout: true, singleSided: true },
    { texture: "brick" },
    { texture: "stone" },
    { texture: "grass", cutout: true },
  ]);
  delete mesh.replaces;
  Object.assign(chunk, { bounds: [0, 0, 0, 5, 1, 1] });
  for (const name of ["grate", "wire", "brick", "stone", "grass"]) install(name);
  const capture = preview.recordFocusCutout;
  delete preview.recordFocusCutout;
  const direct = paint().draws;
  expect(paint().draws).toEqual(direct);
  expect(blocks.map((b) => b.draws.map((d) => d.first))).toEqual([[6, 9]]);
  const submit = preview.pass.drawOpaqueBlock;
  preview.pass.selectsOpaque = true;
  preview.pass.drawOpaqueBlock = (block: StreetOpaqueBlock, required: boolean) => {
    if (block.draws[0].cutout) expect(required).toBe(true);
    return submit(block);
  };
  expect(paint().draws).toEqual(direct);
  expect(blocks.map((b) => b.draws.map((d) => d.first))).toEqual([[0, 3], [6, 9], [12]]);
  const first = blocks[0];
  expect(first.bounds).toEqual(spanBounds.slice(0, 2));
  expect(paint().draws).toEqual(direct);
  expect(blocks[0]).toBe(first);
  preview.recordFocusCutout = capture;
  expect(paint().draws).toEqual(direct);
  expect(focus).toEqual([0, 3, 12]);
  expect(blocks.map((b) => b.draws.map((d) => d.first))).toEqual([[6, 9]]);
  delete preview.recordFocusCutout;
  install("wire", "updated");
  const after = paint().draws;
  expect(after[1]).toEqual([3, 3, "updated"]);
  expect(paint().draws).toEqual(after);
  expect(blocks[0]).not.toBe(first);
  preview.pass.selectsOpaque = false;
  expect(paint().draws).toEqual(after);
  expect(blocks.map((b) => b.draws.map((d) => d.first))).toEqual([[6, 9]]);
});

test("cutouts fall back on pool refusal and remain direct on replacement geometry", () => {
  for (const replacement of [true, false]) {
    const { mesh, chunk, paint, install, blocks, preview } = scene([
      { texture: "a", cutout: true },
      { texture: "b", cutout: true },
    ]);
    if (!replacement) delete mesh.replaces;
    Object.assign(chunk, { bounds: [0, 0, 0, 2, 1, 1] });
    install("a");
    install("b");
    delete preview.recordFocusCutout;
    const direct = paint().draws;
    preview.pass.selectsOpaque = true;
    preview.pass.drawOpaqueBlock = (block: StreetOpaqueBlock, required: boolean) => {
      expect(required).toBe(true);
      blocks.push(block);
      return false;
    };
    expect(paint().draws).toEqual(direct);
    expect(blocks).toHaveLength(replacement ? 0 : 1);
    expect(paint(1 << 1).draws).toEqual(direct.slice(0, 1));
  }
});

test("complete object replay keeps partial views, cutout coverage and replacement colors exact", () => {
  const groups: Span[][] = [
    [{ texture: "a" }, { texture: "a" }, { texture: "a" }],
    [
      { texture: "a", cutout: true },
      { texture: "a", cutout: true },
    ],
    [{ texture: "a" }, { texture: "b" }, { texture: "a" }, { texture: "b" }],
    [{ texture: "a" }, { texture: "not-loaded" }, { texture: "b" }],
  ];
  const enabled = rendererReview.staticSpanCache;
  try {
    for (const inputs of groups) {
      const original = scene(inputs);
      const reused = scene(inputs);
      for (const fixture of [original, reused]) {
        delete fixture.mesh.replaces;
        fixture.install("a");
        fixture.install("b");
      }
      for (const mask of [0, 0, 0, 1, 0, 2, 0, 1 << (inputs.length - 1), 0, 0]) {
        rendererReview.staticSpanCache = false;
        const expected = original.paint(mask);
        rendererReview.staticSpanCache = true;
        const actual = reused.paint(mask);
        expect(actual).toEqual({ ...expected, selections: actual.selections });
        expect(reused.focus).toEqual(original.focus);
        if (mask === 2)
          for (const fixture of [original, reused]) {
            fixture.install("a", "promoted", fixture.world.closeTextures);
            fixture.install("not-loaded");
          }
      }
    }
  } finally {
    rendererReview.staticSpanCache = enabled;
  }
});

test("replay resumes at an unresolved middle span without losing or repeating its neighbors", () => {
  const inputs = [
    { texture: "a" },
    { texture: "b", cutout: true },
    { texture: "missing" },
    { texture: "c" },
    { texture: "c" },
    { texture: "b", cutout: true },
  ];
  const original = scene(inputs);
  const replay = scene(inputs);
  for (const fixture of [original, replay]) {
    delete fixture.mesh.replaces;
    fixture.install("a");
    fixture.install("b");
    fixture.install("c");
  }
  const enabled = rendererReview.staticSpanCache;
  try {
    for (const phase of ["missing", "arrived", "evicted"]) {
      for (const fixture of [original, replay]) {
        if (phase === "arrived") fixture.install("missing");
        if (phase === "evicted") fixture.world.textures.delete("b");
      }
      for (const mask of [0, 0, 1, 2, 4, 8, 16, 32, 0b111000, 0b111111, 0, 0]) {
        rendererReview.staticSpanCache = false;
        const expected = original.paint(mask);
        rendererReview.staticSpanCache = true;
        const seen = replay.paint(mask);
        expect(seen).toEqual({ ...expected, selections: seen.selections });
        expect(replay.focus).toEqual(original.focus);
      }
    }
  } finally {
    rendererReview.staticSpanCache = enabled;
  }
});

test("turning past an existing facade keeps detail while a newly visible wall uploads", () => {
  const { mesh, chunk, world, paint, install, upload, gpu } = scene([
    { texture: "frame" },
    { texture: "wall" },
    { texture: "fence", cutout: true },
  ]);
  delete mesh.replaces;
  delete gpu.opaqueCoverageFrame;
  const parent = { mesh: { kind: "structure" } } as Chunk;
  const turn = (hidden: number) => paint(hidden, undefined, undefined, parent);
  chunk.drawDistance = 25;
  install("frame");
  const wall = handle();
  world.textures.set("wall", wall);
  world.textures.set("fence", handle());
  // No prior complete child. Retain the coarse building on the first approach.
  expect(turn(4).ready).toBeFalse();
  expect(turn(6).ready).toBeTrue();
  for (let i = 0; i < 3; i++) {
    const step = turn(4);
    expect(step.ready).toBeTrue();
    expect(step.draws).toEqual([
      [0, 3, "frame"],
      [3, 3, "fallback"],
    ]);
    expect(world.nativeLodHandoffInputs.get(wall)).toBe(25);
  }
  // The temporary vertex colour must never survive the real upload in a cached draw.
  upload(wall, "brick");
  expect(turn(4).draws[1]).toEqual([3, 3, "brick"]);
  expect(turn(4).ready).toBeTrue();
  const cutout = turn(0);
  expect(cutout.ready).toBeFalse();
  expect(cutout.draws).toHaveLength(2);
});

for (const shell of [false, true])
  test(`waiting for a normal upload keeps the ${shell ? "linked shell" : "ordinary facade"} and restores its detail`, () => {
    const { mesh, world, paint, install, upload, preview } = scene([
      { texture: "brick", bump: "normal", bumpStrength: 1 },
    ]);
    delete mesh.replaces;
    const parent = { mesh: { kind: "structure" } } as Chunk;
    if (shell) mesh.placementLod = { map: 3, ordinal: 2, parent: [4, 1], level: 1, children: 1 };
    const frame = () => paint(0, undefined, undefined, shell ? undefined : parent);
    world.lightingMaterials = true;
    mesh.terrainTangents = new Int16Array(4);
    install("brick");
    expect(frame().ready).toBeTrue();
    const normal = handle();
    world.terrainTextures.set("normal", normal);
    preview.textureAdmission = { pending: (input: unknown) => input === normal };
    for (let i = 0; i < 2; i++) {
      const waiting = frame();
      expect(waiting.ready).toBeTrue();
      expect(waiting.draws).toEqual([[0, 3, "brick"]]);
    }
    preview.textureAdmission = undefined;
    upload(normal, "normal");
    expect(frame().draws).toEqual([[0, 3, "brick+normal"]]);
    expect(frame().ready).toBeTrue();
  });

test("a linked roof retains its vertex palette when wall and roof normals upload separately", () => {
  const { mesh, world, paint, install, upload, preview } = scene([
    { texture: "wall", bump: "plaster" },
    { texture: "roof", bump: "tiles", surfacePalette: true },
  ]);
  delete mesh.replaces;
  mesh.placementLod = { map: 3, ordinal: 2, parent: [4, 1], level: 1, children: 1 };
  mesh.terrainColors = new Uint8Array(4);
  mesh.terrainTangents = new Int16Array(4);
  world.lightingMaterials = true;
  install("wall");
  install("roof");
  expect(paint().ready).toBeTrue();
  const wall = handle();
  const roof = handle();
  world.terrainTextures.set("plaster", wall);
  world.terrainTextures.set("tiles", roof);
  upload(wall, "plaster");
  preview.textureAdmission = { pending: (input: unknown) => input === roof };
  const pending = paint();
  expect(pending.draws).toEqual([
    [0, 3, "wall+plaster"],
    [3, 3, "roof+palette"],
  ]);
  expect(pending.ready).toBeTrue();
  preview.textureAdmission = undefined;
  upload(roof, "tiles");
  expect(paint().draws[1]).toEqual([3, 3, "roof+tiles+palette"]);
  expect(paint().ready).toBeTrue();
});

test("a missing GPU material cannot discard ready blocks elsewhere in the mesh", () => {
  const { world, mesh, paint, install, blocks, preview, upload } = scene([
    { texture: "ground" },
    { texture: "wall" },
    { texture: "grid", cutout: true },
    { texture: "glass" },
    { texture: "frame" },
    { texture: "waiting", cutout: true },
  ]);
  delete mesh.replaces;
  for (const id of ["ground", "wall", "grid", "glass", "frame"]) install(id);
  const waiting = handle();
  world.textures.set("waiting", waiting);
  const first = paint();
  expect(first.draws.map(([at]) => at)).toEqual([0, 3, 6, 9, 12]);
  expect(first.ready).toBeFalse();
  paint();
  const before = [...blocks];
  expect(before).toHaveLength(2);
  for (let i = 0; i < 3; i++) {
    expect(paint().draws).toEqual(first.draws);
    expect(blocks[0]).toBe(before[0]);
    expect(blocks[1]).toBe(before[1]);
  }
  upload(waiting, "visible");
  const resident = paint();
  expect(resident.ready).toBeTrue();
  expect(resident.draws[5]).toEqual([15, 3, "visible"]);
  expect(paint().draws).toEqual(resident.draws);
  preview.evictTexture(waiting, preview.textures.get(waiting));
  expect(paint().draws).toEqual(first.draws);
  expect(paint().ready).toBeFalse();
});

test("held diffuse draws keep requesting absent normals until the input changes", () => {
  for (const authored of [false, true]) {
    const { world, paint, install, preview, upload, mesh, blocks } = scene(
      [{ texture: "a" }, { texture: "wall", bump: "rough", bumpStrength: 1 }, { texture: "b" }],
      "prop",
    );
    delete mesh.replaces;
    world.lightingMaterials = true;
    mesh.terrainTangents = new Int16Array(4);
    install("a");
    install("b");
    const base = install("wall");
    let normal = handle();
    const request = () => {
      if (authored) world.terrainTextures.set("rough", normal);
      else world.detailNormals.set(base, normal);
    };
    request();
    const initial = paint();
    expect(initial.draws[1]).toEqual([3, 3, "wall"]);
    expect(initial.ready).toBeTrue();
    for (let frame = 0; frame < 3; frame++) {
      preview.missingTextureInputs.clear();
      expect(paint()).toEqual({ ...initial, selections: 0 });
      expect([...preview.missingTextureInputs]).toEqual([normal]);
      expect(blocks[0]?.draws.length).toBe(3);
    }
    preview.missingTextureInputs.clear();
    expect(paint(2).draws).toEqual([initial.draws[0], initial.draws[2]]);
    expect(preview.missingTextureInputs.size).toBe(0);
    normal = handle();
    request();
    expect(paint().draws).toEqual(initial.draws);
    expect(preview.missingTextureInputs.has(normal)).toBeTrue();
    const resident = upload(normal, "live");
    preview.missingTextureInputs.clear();
    expect(paint().draws[1]).toEqual([3, 3, "wall+live"]);
    expect(preview.missingTextureInputs.size).toBe(0);
    expect(paint().selections).toBe(0);
    preview.evictTexture(normal, resident);
    expect(paint().draws).toEqual(initial.draws);
    expect(preview.missingTextureInputs.has(normal)).toBeTrue();
    expect(paint().selections).toBe(0);
  }
});

test("full vertex palettes retain their own draw and follow color, normal and visibility changes", () => {
  for (const kind of ["prop", "structure"] as const) {
    const { world, paint, install, preview, upload, mesh, blocks } = scene(
      [{ texture: "a" }, { texture: "a", surfacePalette: true, bump: "rough" }, { texture: "a" }],
      kind,
    );
    delete mesh.replaces;
    mesh.terrainColors = new Uint8Array(4);
    mesh.terrainTangents = new Int16Array(4);
    world.lightingMaterials = true;
    const base = install("a");
    const first = paint();
    expect(first.draws).toEqual([
      [0, 3, "a"],
      [3, 3, "a+palette"],
      [6, 3, "a"],
    ]);
    expect(paint()).toEqual({ ...first, selections: 0 });
    expect(blocks[0]?.draws.length).toBe(3);
    const normal = handle();
    world.terrainTextures.set("rough", normal);
    expect(paint().draws).toEqual(first.draws);
    expect(preview.missingTextureInputs.has(normal)).toBeTrue();
    upload(normal, "rough");
    expect(paint().draws[1]).toEqual([3, 3, "a+rough+palette"]);
    expect(paint().selections).toBe(0);
    expect(paint(2).draws).toEqual([first.draws[0], first.draws[2]]);
    install("a", "close", world.closeTextures);
    expect(paint().draws[1]).toEqual([3, 3, "close+rough+palette"]);
    expect(paint().selections).toBe(0);
    world.closeTextures.clear();
    world.terrainTextures.delete("rough");
    expect(paint().draws).toEqual(first.draws);
    preview.evictTexture(base, preview.textures.get(base));
    expect(paint().draws).toBeEmpty();
  }
});

test("static replay keeps decals ordered without treating them as opaque coverage", () => {
  const { mesh, world, paint, install, preview, chunk, overlays } = scene([
    { texture: "wall" },
    { texture: "label", overlay: true },
    { texture: "label", overlay: true, vertexOpacity: true },
    { texture: "stone" },
  ]);
  delete mesh.replaces;
  chunk.drawColorRoutes!.fill(streetDrawColorRoute.base, 1, 3);
  install("wall");
  install("stone");
  const label = install("label");
  world.alphaTextures.add(label);
  const assign = world.staticSpans.decal.bind(world.staticSpans);
  let resolves = 0;
  world.staticSpans.decal = (...args) => {
    resolves++;
    return assign(...args);
  };
  const initial = paint();
  expect(initial.draws).toEqual([
    [0, 3, "wall"],
    [9, 3, "stone"],
  ]);
  expect(overlays.map((o) => o.first)).toEqual([3, 6]);
  const first = overlays[0];
  expect(resolves).toBe(2);
  expect(paint()).toEqual({ ...initial, selections: 0 });
  expect(resolves).toBe(2);
  expect(overlays[0]).toBe(first);
  expect(paint(9).ready).toBeFalse();
  expect(overlays.map((o) => o.first)).toEqual([3, 6]);
  paint(2);
  expect(overlays.map((o) => o.first)).toEqual([6]);
  preview.quality.decals = false;
  paint();
  expect(overlays).toBeEmpty();
  preview.quality.decals = true;
  const replacement = install("label", "new");
  paint();
  expect(overlays.map((o) => o.first)).toEqual([6]);
  expect(overlays[0].texture).toBe(replacement);
  world.alphaTextures.add(replacement);
  paint();
  expect(overlays.map((o) => o.first)).toEqual([3, 6]);
  expect(overlays[0]).not.toBe(first);
  world.textures.delete("label");
  paint();
  expect(overlays).toBeEmpty();
});

test("opaque selection replays ready prefixes before resuming at the first changed input", () => {
  const { mesh, chunk, paint, install, preview, blocks, focus } = scene([
    { texture: "a" },
    { texture: "b" },
    { texture: "grid", cutout: true },
    { texture: "c" },
    { texture: "d" },
  ]);
  delete mesh.replaces;
  Object.assign(chunk, { bounds: [0, 0, 0, 5, 1, 1] });
  for (const key of ["a", "b", "grid", "c", "d"]) install(key);
  const capture = preview.recordFocusCutout;
  delete preview.recordFocusCutout;
  preview.pass.selectsOpaque = true;
  const previous = { ...rendererReview };
  const resumed: number[] = [];
  const onPainter = (at: number) => resumed.push(at);
  try {
    rendererReview.active = rendererReview.opaqueSelection = true;
    rendererReview.onlyOpaqueSelection = false;
    const original = paint().draws;
    expect(paint(0, onPainter).draws).toEqual(original);
    expect(resumed.splice(0)).toEqual([0]);

    rendererReview.onlyOpaqueSelection = true;
    expect(paint(0, onPainter).draws).toEqual(original);
    expect(resumed).toEqual([]);
    expect(blocks.map((block) => block.draws.length)).toEqual([2, 1, 2]);
    install("grid", "sharp");
    const updated = paint(0, onPainter).draws;
    expect(resumed.splice(0)).toEqual([2]);
    expect(updated.map(([at]) => at)).toEqual([0, 3, 6, 9, 12]);
    expect(updated[2]).toEqual([6, 3, "sharp"]);

    preview.recordFocusCutout = capture;
    expect(paint(0, onPainter).draws).toEqual(updated);
    expect(focus).toEqual([6]);
    expect(blocks.map((block) => block.draws.length)).toEqual([2, 2]);
    delete preview.recordFocusCutout;
    preview.pass.drawOpaqueBlock = () => false;
    expect(paint(1 << 1, onPainter).draws).toEqual(updated.filter(([at]) => at !== 3));
    expect(resumed).toEqual([]);
  } finally {
    Object.assign(rendererReview, previous);
  }
});

test("retained blocks follow their own normal maps during unrelated uploads", () => {
  const previous = { ...rendererReview };
  try {
    for (const selected of [false, true]) {
      rendererReview.active = selected;
      rendererReview.opaqueSelection = selected;
      rendererReview.onlyOpaqueSelection = selected;
      for (const authored of [false, true]) {
        const { world, mesh, chunk, paint, install, upload, preview, blocks } = scene(
          [
            { texture: "a" },
            { texture: "wall", bump: "rough", bumpStrength: 1 },
            { texture: "grid", cutout: true },
            { texture: "b" },
            { texture: "c" },
          ],
          "prop",
        );
        delete mesh.replaces;
        Object.assign(chunk, { bounds: [0, 0, 0, 5, 1, 1] });
        mesh.terrainTangents = new Int16Array(4);
        world.lightingMaterials = true;
        for (const key of ["a", "b", "c", "grid"]) install(key);
        const wall = install("wall");
        const request = (normal: StreetTextureHandle) => {
          if (authored) world.terrainTextures.set("rough", normal);
          else world.detailNormals.set(wall, normal);
        };
        const original = handle();
        request(original);
        upload(original, "rough");
        delete preview.recordFocusCutout;
        preview.pass.selectsOpaque = selected;
        const draws = paint().draws;
        expect(draws[1]).toEqual([3, 3, "wall+rough"]);
        expect(paint().draws).toEqual(draws);
        const saved = [...blocks];
        expect(saved.map((block) => block.draws.length)).toEqual(selected ? [2, 1, 2] : [2, 2]);

        world.terrainTextures.set("elsewhere", handle());
        world.detailNormals.set(handle(), handle());
        expect(paint().draws).toEqual(draws);
        expect(blocks).toHaveLength(saved.length);
        for (const [i, block] of blocks.entries()) expect(block).toBe(saved[i]);

        const updated = handle();
        request(updated);
        expect(paint().draws[1]).toEqual([3, 3, "wall"]);
        expect(preview.missingTextureInputs.has(updated)).toBeTrue();
        expect(blocks).not.toContain(saved[0]);
        upload(updated, "sharp");
        expect(paint().draws[1]).toEqual([3, 3, "wall+sharp"]);
        world.detailNormals.set(handle(), handle());
        expect(paint().draws[1]).toEqual([3, 3, "wall+sharp"]);
        expect(blocks[0].draws[1].normalHandle).toBe(updated);
      }
    }
  } finally {
    Object.assign(rendererReview, previous);
  }
});

test("static object eligibility follows the installed mesh even when its name is reused", () => {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const locate = (change: Partial<StreetChunk>) =>
    world.locate({
      id: "object",
      kind: "structure",
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 1],
      vertices: new Float32Array(12),
      indices: new Uint16Array([0, 1, 2]),
      ...change,
    });
  const first = locate({});
  expect(first.staticObject).toBeTrue();
  expect(locate({ kind: "prop" }).staticObject).toBeTrue();
  expect(locate({ kind: "road" }).staticObject).toBeFalse();
  expect(locate({ instances: { poses: new Float32Array(8) } }).staticObject).toBeFalse();
  expect(locate({ vegetation: 0 }).staticObject).toBeFalse();
  expect(locate({ vegetationLod: { key: "oak", count: 1, level: 2 } }).staticObject).toBeFalse();
  expect(locate({ packedSlodCenter: [0, 0, 0] }).staticObject).toBeFalse();
  expect(first.staticObject).toBeTrue();
});

const layers = {
  textures: ["albedo", "weather", "mask", "dirt", "control"] as const,
  weightPower: 1,
  layerControl: 1,
};

test("an unavailable static binding falls back for one frame and retries the layers", () => {
  const { mesh, preview, world, paint, install } = scene([{ texture: "a", staticLayers: layers }]);
  install("a");
  for (const id of staticLayerTextures(layers)) install(id, id, world.terrainTextures);
  const complete = install("complete");
  let attempts = 0;
  preview.drawStaticLayers = () =>
    ++attempts > 1 && preview.draw(mesh, 0, 3, complete, false, false, "object");
  expect(paint()).toMatchObject({ draws: [[0, 3, "a"]], ready: true });
  expect(paint()).toMatchObject({ draws: [[0, 3, "complete"]], ready: true });
  expect(attempts).toBe(2);
});

test("a rigid prop keeps both spans when its static material textures arrive", () => {
  const { mesh, chunk, gpu, geometry, world, paint, install } = scene(
    [{ texture: "a", staticLayers: layers }, { texture: "b" }],
    "prop",
  );
  mesh.replaces = undefined;
  const poses = new Float32Array(streetRigidInstanceLayout.strideFloats);
  mesh.instances = { poses };
  mesh.vertices = new Float32Array(12);
  mesh.indices = new Uint16Array([0, 1, 2, 2, 1, 0]);
  Object.assign(chunk, world.locate(mesh));
  Object.assign(gpu, { instanceMode: 1, instances: 1 });
  Object.assign(geometry, { poses: {} as GPUBuffer, poseSource: poses });
  install("a");
  install("b");
  const expected = {
    draws: [
      [0, 3, "a"],
      [3, 3, "b"],
    ],
    ready: true,
  };
  expect(paint()).toMatchObject(expected);
  expect(paint()).toMatchObject(expected);
  for (const id of staticLayerTextures(layers)) install(id, id, world.terrainTextures);
  expect(paint()).toMatchObject(expected);
  expect(paint()).toMatchObject(expected);
});

test("whole rigid groups reuse pose and normal bindings across range changes", () => {
  const { mesh, chunk, preview, gpu, geometry, world, paint, install, focus, blocks } = scene(
    [{ texture: "a" }, { texture: "b", cutout: true }, { texture: "c" }],
    "prop",
  );
  mesh.replaces = undefined;
  const poses = new Float32Array(5 * streetRigidInstanceLayout.strideFloats);
  mesh.instances = { poses };
  mesh.terrainTangents = new Int16Array(12);
  mesh.vertices = new Float32Array(12);
  mesh.indices = new Uint16Array([0, 1, 2]);
  const located = world.locate(mesh);
  expect(located.staticObject).toBeTrue();
  expect(located.rigidProp).toBeTrue();
  Object.assign(chunk, located);
  Object.assign(gpu, { instanceMode: 1, instances: 5 });
  const buffer = {} as GPUBuffer;
  Object.assign(geometry, { poses: buffer, poseSource: poses });
  const color = install("a");
  install("b");
  install("c");
  const normal = install("normal");
  world.detailNormals.set(color, normal);
  const slots: [number, GPUBuffer][] = [];
  const submissions: number[][] = [];
  preview.bindAuxiliaryVertexBuffer = (_: unknown, slot: number, buffer: GPUBuffer) =>
    slots.push([slot, buffer]);
  const record = preview.pass.drawIndexed;
  preview.pass.drawIndexed = (count: number, n: number, first: number, base = 0, start = 0) => {
    record(count, n, first);
    submissions.push([count, n, first, base, start]);
  };
  const submit = (ranges?: { first: number; count: number }[]) => {
    slots.length = submissions.length = 0;
    const result = paint(0, undefined, ranges);
    expect(blocks).toHaveLength(0);
    expect(result.ready).toBeTrue();
    expect(focus).toEqual([3]);
    for (const [slot, bound] of slots) expect(bound).toBe(slot === 1 ? buffer : geometry.tangents);
    return { draws: submissions.slice(), bindings: slots.slice(), selections: result.selections };
  };
  const initial = submit();
  expect(initial.selections).toBe(3);
  expect(initial.draws).toEqual([
    [3, 5, 0, 0, 0],
    [3, 5, 3, 0, 0],
    [3, 5, 6, 0, 0],
  ]);
  expect(initial.bindings.map(([slot]) => slot)).toEqual([1, 2, 1, 1]);
  expect(initial.bindings[0][1]).toBe(buffer);
  expect(initial.bindings[1][1]).toBe(geometry.tangents);
  const replay = { ...initial, selections: 0 };
  expect(submit()).toEqual(replay);
  const partial = submit([{ first: 2, count: 2 }]);
  expect(partial.selections).toBe(3);
  expect(partial.draws).toEqual([
    [3, 2, 0, 0, 2],
    [3, 2, 3, 0, 2],
    [3, 2, 6, 0, 2],
  ]);
  expect(submit()).toEqual(replay);
  install("c", "replacement");
  expect(submit().selections).toBe(1);
  expect(submit()).toEqual(replay);
  // Matching instance counts alone cannot validate a retained pose binding.
  Object.assign(geometry, { poseSource: poses.slice() });
  expect(submit().selections).toBe(3);
  Object.assign(geometry, { poseSource: poses });
  expect(submit()).toEqual(replay);
});

test("a table span follows shadow changes and texture replacement before reusing a slot", () => {
  const { preview, paint, install, upload, slots } = scene([{ texture: "roof" }]);
  const roof = install("roof");
  const indexes = new WeakMap<GPUTexture, number>();
  let next = 10;
  preview.bindless = {
    pipelines: [{}, {}],
    textures: {
      slot(texture: GPUTexture) {
        const known = indexes.get(texture);
        if (known !== undefined) return known;
        const index = next++;
        indexes.set(texture, index);
        return index;
      },
      retire(texture: GPUTexture) {
        return indexes.delete(texture);
      },
    },
  };
  preview.waterFrame = { shadowGroup: "shadow" };
  expect(paint().draws).toEqual([[0, 3, "shadow"]]);
  expect(slots).toEqual([10]);
  expect(paint().selections).toBe(0);
  expect(slots).toEqual([10]);
  preview.waterFrame.shadowGroup = "updated";
  const changed = paint();
  expect(changed.selections).toBe(1);
  expect(changed.draws).toEqual([[0, 3, "updated"]]);
  expect(slots).toEqual([10]);
  preview.evictTexture(roof, preview.textures.get(roof));
  upload(roof, "promoted");
  expect(paint().selections).toBe(1);
  expect(slots).toEqual([11]);
  expect(paint().selections).toBe(0);
  expect(slots).toEqual([11]);
  preview.evictTexture(roof, preview.textures.get(roof));
  preview.bindless.textures.slot = () => undefined;
  upload(roof, "ordinary");
  expect(paint().draws).toEqual([[0, 3, "ordinary"]]);
  expect(slots).toEqual([0]);
  expect(paint().selections).toBe(0);
  expect(slots).toEqual([0]);
});

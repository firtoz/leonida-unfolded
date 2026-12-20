import { expect, test } from "bun:test";
import { streetWebgpuOcclusion } from "../src/explore/webgpu/street-webgpu-constants";
import {
  hasStreetOccludingDepth,
  retainsStreetSolidDepth,
  sameStreetOcclusionView,
  streetConfirmedObjectOccluder,
  streetConfirmedSolidDepth,
  streetHasStaticOcclusionBounds,
  streetOcclusionLodParticipants,
  streetOpaqueOccluder,
  trackStreetSolidDepth,
  type StreetDepthTiles,
  type StreetSolidDepthDraw,
} from "../src/explore/webgpu/street-webgpu-occlusion";
import { StreetWebgpuTextureRecoveryLeases } from "../src/explore/webgpu/street-webgpu-texture-admission";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import {
  streetFrustum,
  streetScreenProjector,
  type StreetStreamView,
} from "../src/explore/streaming/street-priority";
import type { Bounds } from "../src/map/native-spatial";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import { finishStreetWorldFrame } from "../src/explore/world/street-world-composite.hot";
import type { Chunk } from "../src/explore/world/street-world-types";
import { StreetWorld } from "../src/explore/world/street-world";
import { streetWebgpuProjection } from "../src/explore/view/street-camera-projection.hot";
import { StreetView } from "../src/explore/view/street-view";
import { streetLighting } from "../src/explore/lighting/street-lighting";
import {
  aggregateReceiver,
  objectReceiver,
  skylineCoverageBits,
  streetSkylineStencil,
  surfaceReceiver,
} from "../src/explore/world/street-stencil-constants";

const tile = streetWebgpuOcclusion.tilePixels;
const camera: StreetStreamView = { eye: [0, 0, 0], yaw: 0, pitch: 0, fov: 90, aspect: 1 };

test("texture replans reuse bound projections only at the same view", () => {
  const world = Object.create(StreetWorld.prototype) as StreetWorld;
  const eye: [number, number, number] = [0, 0, 0];
  const view = { ...camera, eye };
  const box: Bounds = [4, -1, -1, 5, 1, 1];
  const project = world["textureProjector"](view);
  expect(project(box)).toEqual(streetScreenProjector(view)(box));
  const repeat = world["textureProjector"]({ ...view });
  expect(repeat(box)).toBe(project(box));
  const relocated: Bounds = [4, 2, -1, 5, 4, 1];
  expect(repeat(relocated)).toEqual(streetScreenProjector(view)(relocated));
  eye[1] = 1;
  const moved = world["textureProjector"](view);
  expect(moved(box)).toEqual(streetScreenProjector(view)(box));
  expect(moved(box)).not.toEqual(project(box));
});

test("whole-object depth culling preserves candidates used by fallback selection", () => {
  const lod = streetOcclusionLodParticipants({
    replacements: new Map([["building fallback", ["building detail", "roof detail"]]]),
    bridgeFallbacks: new Map([["bridge detail", "bridge fallback"]]),
    skylineChildren: new Map([["skyline", ["roof detail", "facade detail"]]]),
  });
  expect(lod).toEqual(
    new Set([
      "building fallback",
      "building detail",
      "roof detail",
      "bridge detail",
      "bridge fallback",
      "skyline",
      "facade detail",
    ]),
  );
  expect(lod.has("unrelated prop")).toBe(false);
});

test("mixed water and rollers must reach their own draw paths", () => {
  const uv = new Float32Array();
  const dry = { first: 0, count: 3, texture: null };
  const water = { first: 3, count: 3, texture: null, water: true };
  expect(streetHasStaticOcclusionBounds({ appearance: { uv, spans: [dry] } })).toBe(true);
  expect(streetHasStaticOcclusionBounds({ appearance: { uv, spans: [dry, water] } })).toBe(false);
  expect(
    streetHasStaticOcclusionBounds({
      roller: { anchor: [0, 0, 0], up: [0, 0, 1], back: [0, 1, 0], travel: 2, radius: 0.1 },
    }),
  ).toBe(false);
});

test("opaque depth culls only a fully covered distant box", () => {
  const values = new Float32Array(16).fill(0.96);
  const occludes = streetOpaqueOccluder(camera, {
    width: 4 * tile,
    height: 4 * tile,
    columns: 4,
    values,
  });

  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(true);
  expect(occludes([4, -1, -1, 5, 1, 1])).toBe(false);
  expect(occludes([24, 30, 0, 26, 31, 1])).toBe(false);

  values[5] = 1;
  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(false);

  values.fill(0.985);
  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(false);
});

test("current frame coverage stays unconfirmed until each supporting depth draw is recorded", () => {
  const wall = {
    owner: "wall",
    vertices: {} as GPUBuffer,
    indices: {} as GPUBuffer,
    format: "uint32" as const,
    first: 0,
    count: 6,
    singleSided: false,
  };
  const pillar = { ...wall, owner: "pillar", first: 12 };
  const recorded: StreetSolidDepthDraw[] = [];
  const covered = trackStreetSolidDepth([wall, pillar]);
  expect(covered(recorded)).toBe(false);
  recorded.push(pillar);
  expect(covered(recorded)).toBe(false);
  recorded.push({ ...wall, count: 3 });
  expect(covered(recorded)).toBe(false);
  recorded.push(wall);
  expect(covered(recorded)).toBe(true);
  expect(covered(recorded)).toBe(true);
  expect(trackStreetSolidDepth([wall, pillar])([wall])).toBe(false);

  const ordered = trackStreetSolidDepth([wall, pillar]);
  const prefix = [{ ...wall }];
  expect(ordered(prefix)).toBe(false);
  prefix.push({ ...pillar });
  expect(ordered(prefix)).toBe(true);

  const changed = trackStreetSolidDepth([wall, pillar]);
  const inserted = [{ ...wall }];
  expect(changed(inserted)).toBe(false);
  inserted.push({ ...pillar, count: 3 });
  expect(changed(inserted)).toBe(false);
  inserted.push({ ...pillar });
  expect(changed(inserted)).toBe(true);
});

test("invalid bounds cannot prove occlusion without visiting any depth tiles", () => {
  const solid = new Float32Array(16).fill(0.96);
  const occludes = streetOpaqueOccluder(
    camera,
    { width: 4 * tile, height: 4 * tile, columns: 4, values: solid, solid },
    true,
  );

  expect(occludes([24, -1, -1, 26, 1, 1])).toBe(true);
  expect(occludes([24, -1, -1, Infinity, 1, 1])).toBe(false);
  expect(occludes([24, -1, -1, 26, NaN, 1])).toBe(false);
  expect(occludes([26, -1, -1, 24, 1, 1])).toBe(false);
});

test("near skyline attachments leave detailed object and child coverage intact", () => {
  const [read, write] = skylineCoverageBits;
  const state = streetSkylineStencil(objectReceiver, true, false, read, write, true);
  expect(state.compare).toBe("greater");
  expect(state.reference & state.readMask).toBe(objectReceiver);
  expect(state.readMask).toBe(objectReceiver | read);
  expect(state.writeMask & write).toBe(write);
});

test("distant blocks can cover a rear wall while retaining their own child mask", () => {
  const [read, write] = skylineCoverageBits;
  const state = (distant: boolean) =>
    streetSkylineStencil(aggregateReceiver, false, false, read, write, true, distant);
  const near = state(false);
  const far = state(true);
  expect(near.readMask).toBe(objectReceiver | read);
  expect(far.compare).toBe("equal");
  expect(far.readMask).toBe(read);
  expect(far.reference & far.readMask).toBe(0);
  expect(far.reference & write).toBe(write);
  expect(far.writeMask & surfaceReceiver).toBe(surfaceReceiver);
  expect(far.reference & surfaceReceiver).toBe(0);
  expect(far.offset).toBeTrue();
});

test("far culling requires complete depth from the separate solid pass", () => {
  const values = new Float32Array(16).fill(1);
  const solid = new Float32Array(16).fill(0.985);
  const sample = { width: 4 * tile, height: 4 * tile, columns: 4, values, solid };
  expect(hasStreetOccludingDepth(camera, { ...sample, solid: undefined })).toBe(false);
  expect(hasStreetOccludingDepth(camera, sample)).toBe(true);
  const occludes = streetOpaqueOccluder(camera, sample);
  expect(occludes([40, -1, -1, 42, 1, 1])).toBe(true);
  expect(occludes([26, -1, -1, 27, 1, 1])).toBe(false);
  solid[5] = 1;
  expect(occludes([40, -1, -1, 42, 1, 1])).toBe(false);
});

test("solid depth coverage cannot hide through a hole in the main opaque pass", () => {
  const solid = new Float32Array(16).fill(0.94);
  const values = new Float32Array(16).fill(0.96);
  const sample = { width: 4 * tile, height: 4 * tile, columns: 4, values, solid };
  const behind: Bounds = [24, -1, -1, 26, 1, 1];

  const occluded = () =>
    streetOpaqueOccluder(
      camera,
      { ...sample, solid: streetConfirmedSolidDepth(sample) },
      true,
    )(behind);
  expect(occluded()).toBe(true);
  values[5] = 1;
  expect(occluded()).toBe(false);
  values[5] = NaN;
  expect(occluded()).toBe(false);
  expect(streetConfirmedSolidDepth({ ...sample, solid: solid.subarray(0, 8) })).toBeUndefined();
});

test("static spans require opaque tile coverage ahead of their actual nearest depth", () => {
  const values = new Float32Array(16).fill(0);
  const solid = new Float32Array(16).fill(0.985);
  const sample = { width: 4 * tile, height: 4 * tile, columns: 4, values, solid };
  const occludesSpan = streetOpaqueOccluder(camera, sample, true);
  expect(occludesSpan([26, -1, -1, 27, 1, 1])).toBe(true);
  expect(occludesSpan([4, -1, -1, 5, 1, 1])).toBe(false);
  const withoutSolid = streetOpaqueOccluder(camera, { ...sample, solid: undefined }, true);
  expect(withoutSolid([26, -1, -1, 27, 1, 1])).toBe(false);
  solid[5] = 1;
  expect(occludesSpan([26, -1, -1, 27, 1, 1])).toBe(false);
});

test("whole object culling and streaming priority require retained solid coverage", () => {
  const values = new Float32Array(16).fill(0.94);
  const solid = new Float32Array(16).fill(0.94);
  const sample = { width: 4 * tile, height: 4 * tile, columns: 4, values, solid };
  const behind: Bounds = [60, -1, -1, 62, 1, 1];
  expect(streetConfirmedObjectOccluder(camera, sample)).toBeUndefined();
  expect(
    streetConfirmedObjectOccluder(camera, sample, streetConfirmedSolidDepth(sample))?.(behind),
  ).toBe(true);
  solid[5] = 1;
  expect(streetOpaqueOccluder(camera, sample)(behind)).toBe(true);
  expect(
    streetConfirmedObjectOccluder(camera, sample, streetConfirmedSolidDepth(sample))?.(behind),
  ).toBe(false);
});

test("opaque selection alone retains GPU instances through the worker review options", () => {
  const module = new URL("../src/explore/inspection/street-renderer-review.ts", import.meta.url);
  for (const [option, active, opaque, only] of [
    ["", false, false, false],
    ["opaqueSelection", true, true, true],
    ["opaqueSelection,garageInstanceRanges", true, true, false],
    ["instanceRangeBatch,opaqueSelection", true, true, false],
    ["spanDepthOcclusion", true, false, false],
  ] as const) {
    const result = Bun.spawnSync([
      process.execPath,
      "-e",
      `globalThis.location = new URL("http://localhost/?rendererReview=${option}");
       const { rendererReview } = await import(${JSON.stringify(module.pathname)});
       const flags = structuredClone(rendererReview);
       console.log(JSON.stringify([flags.active, flags.opaqueSelection, flags.onlyOpaqueSelection]));`,
    ]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toEqual([active, opaque, only]);
  }
});

test("streaming priority collects solid support without enabling camera culling", () => {
  const reviewPath = new URL("../src/explore/inspection/street-renderer-review.ts", import.meta.url)
    .pathname;
  // The options module reads the URL once. Exercise an independent launch for
  // each configuration without changing the options of this test process.
  for (const [option, cameraCulling] of [
    ["occlusionStreamPriority", false],
    ["solidDepthStreaming", true],
  ] as const) {
    const result = Bun.spawnSync([
      process.execPath,
      "-e",
      `globalThis.location = new URL("http://localhost/?rendererReview=${option}");
       const { rendererReview } = await import(${JSON.stringify(reviewPath)});
       console.log(JSON.stringify([rendererReview.solidDepthOcclusion, rendererReview.solidDepthStreaming]));`,
    ]);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toEqual([cameraCulling, true]);
  }

  const previous = { ...rendererReview };
  const state = {
    solidFrame: undefined as { draws: unknown[]; eye: StreetStreamView["eye"] } | undefined,
    foliageEdgeDraws: [],
    missingTextureInputs: new Set(),
    missingVisibleColorInputs: new Set(),
    missingSkylineAtlasInputs: new Set(),
    missingDetailedCanopyInputs: new Set(),
  };
  const preview = Object.setPrototypeOf(
    state,
    StreetWebgpuPreview.prototype,
  ) as StreetWebgpuPreview;
  try {
    rendererReview.solidDepthOcclusion = false;
    rendererReview.spanDepthOcclusion = false;
    rendererReview.solidDepthStreaming = true;
    preview.begin(camera, 0, 0, undefined, [0, 0, 0], 0, undefined, false, true, true);
    expect(state.solidFrame?.eye).toEqual(camera.eye);
    expect(state.solidFrame?.draws).toEqual([]);
    preview.begin(camera, 0, 0, undefined, [0, 0, 0], 0);
    expect(state.solidFrame).toBeUndefined();
  } finally {
    Object.assign(rendererReview, previous);
  }
});

test("publishing streaming depth leaves the renderer's depth tiles attached", () => {
  const solid = new Float32Array(16).fill(0.94);
  const values = solid.slice();
  const tiles = { width: 4 * tile, height: 4 * tile, columns: 4, values, solid };
  const behind: Bounds = [60, -1, -1, 62, 1, 1];
  const occludes = streetConfirmedObjectOccluder(camera, tiles, solid);
  type DepthMessage = { camera: StreetStreamView; tiles: StreetDepthTiles };
  let received: DepthMessage | undefined;
  const state = {
    origin: [0, 0, 0],
    reportDepth: (message: DepthMessage) => {
      const outgoing = message.tiles;
      received = structuredClone(message, {
        transfer: [outgoing.values.buffer as ArrayBuffer, outgoing.solid!.buffer as ArrayBuffer],
      });
    },
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as {
    reportOccludingDepth(view: StreetStreamView, tiles: StreetDepthTiles): void;
  };
  expect(occludes?.(behind)).toBe(true);
  world.reportOccludingDepth(camera, tiles);
  expect(received?.tiles.values).toEqual(values);
  expect(received?.tiles.solid).toEqual(solid);
  expect(occludes?.(behind)).toBe(true);
});

test("a streamed solid proof requires the exact camera and viewport", () => {
  const view = { ...camera, pixelHeight: 720, farPlane: 150 };
  expect(sameStreetOcclusionView(view, { ...view, eye: [0, 0, 0] })).toBe(true);
  expect(sameStreetOcclusionView(view, { ...view, eye: [0.01, 0, 0] })).toBe(false);
  expect(sameStreetOcclusionView(view, { ...view, pixelHeight: 721 })).toBe(false);
  expect(sameStreetOcclusionView(view, { ...view, farPlane: 151 })).toBe(false);
});

test("ground foliage coverage revokes a cascade-only streaming proof", () => {
  const reports: unknown[][] = [];
  const state = {
    webgpuPreview: { setShadowSampling: () => {}, usesFoliageCoverage: false },
    streamShadowAxes: undefined as number[][][] | undefined,
    solidStreamPlan: undefined as object | undefined,
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const near = {
    axes: [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ],
    layer: 0,
    previousWeight: 0,
  };
  const oldPriority = rendererReview.occlusionStreamPriority;
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  rendererReview.occlusionStreamPriority = true;
  try {
    world.setShadowSampling(near, undefined);
    expect(state.streamShadowAxes).toEqual([near.axes]);
    state.solidStreamPlan = {};
    state.webgpuPreview.usesFoliageCoverage = true;
    world.setShadowSampling(near, undefined);
    expect(state.streamShadowAxes).toBeUndefined();
    expect(state.solidStreamPlan).toBeUndefined();
    expect(reports).toEqual([[undefined, true]]);
    state.webgpuPreview.usesFoliageCoverage = false;
    world.setShadowSampling(near, undefined);
    expect(state.streamShadowAxes).toEqual([near.axes]);
  } finally {
    rendererReview.occlusionStreamPriority = oldPriority;
  }
});

test("live quality changes revoke outstanding render and stream depth proofs", () => {
  const invalidations: unknown[][] = [];
  const state = {
    webgpuPreview: { setLiveQuality: () => {} },
    reflectionMaterials: 1,
    opaqueOcclusion: {},
    garageDepthProof: {},
    garageMotionProof: {},
    solidOcclusionFrame: {},
    streamDepthCamera: camera,
    solidStreamPlan: {},
    reportDepth: (...args: unknown[]) => invalidations.push(args),
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  world.setLiveGraphicsQuality({});
  expect(state.reflectionMaterials).toBe(2);
  expect(state.opaqueOcclusion).toBeUndefined();
  expect(state.garageDepthProof).toBeUndefined();
  expect(state.garageMotionProof).toBeUndefined();
  expect(state.solidOcclusionFrame).toBeUndefined();
  expect(state.streamDepthCamera).toBeUndefined();
  expect(state.solidStreamPlan).toBeUndefined();
  expect(invalidations).toEqual([[]]);
});

test("a door toggle revokes depth proofs before the first animation frame", () => {
  const door = "test roller";
  const reports: unknown[][] = [];
  const vertices = new Float32Array([1, 2, 3, 0]);
  const state = {
    rollers: new Map([[door, { mesh: { vertices } }]]),
    openRollers: new Set(),
    rollerMotion: new Map(),
    webgpuPreview: {},
    reflectionMaterials: 0,
    opaqueOcclusion: {},
    garageDepthProof: {},
    garageMotionProof: {},
    streamDepthCamera: camera,
    solidStreamPlan: {},
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  expect(world.toggleRoller(door, 100, 300)).toBe(true);
  expect(state.openRollers.has(door)).toBe(true);
  expect(state.rollerMotion.get(door)).toMatchObject({ fraction: 0, to: 1 });
  expect([...vertices]).toEqual([1, 2, 3, 0]);
  expect(state.opaqueOcclusion).toBeUndefined();
  expect(state.garageDepthProof).toBeUndefined();
  expect(state.garageMotionProof).toBeUndefined();
  expect(state.solidStreamPlan).toBeUndefined();
  expect(reports).toEqual([[]]);
});

test("a changed shadow volume revokes streaming priority without moving the camera", () => {
  const reports: unknown[][] = [];
  const cameraProof = {};
  const axes = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
  ];
  const state = {
    streamShadowAxes: [axes],
    solidStreamPlan: {},
    opaqueOcclusion: cameraProof,
    textureSelectionDirty: false,
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  const previous = rendererReview.occlusionStreamPriority;
  try {
    rendererReview.occlusionStreamPriority = true;
    world.setShadowSampling(
      { axes: axes.map((row) => [...row]), layer: 0, previousWeight: 0 },
      undefined,
    );
    expect(state.solidStreamPlan).toBeDefined();
    expect(reports).toEqual([]);

    const shifted = [[1, 0, 0, 1], ...axes.slice(1)];
    world.setShadowSampling({ axes: shifted, layer: 1, previousWeight: 0 }, undefined);
    expect(state.streamShadowAxes).toEqual([shifted]);
    expect(state.solidStreamPlan).toBeUndefined();
    expect(state.opaqueOcclusion).toBe(cameraProof);
    expect(state.textureSelectionDirty).toBe(true);
    expect(reports).toEqual([[undefined, true]]);
  } finally {
    rendererReview.occlusionStreamPriority = previous;
  }
});

test("a missing active shadow sample revokes the lease until the whole set is known", () => {
  const reports: unknown[][] = [];
  const cameraProof = {};
  const axes = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
  ];
  const farAxes = axes.map(([x, y, z, w]) => [x / 2, y / 2, z / 2, w]);
  const near = { axes, layer: 0, previousWeight: 0 };
  const far = { axes: farAxes, layer: 0, previousWeight: 0 };
  const state = {
    streamShadowAxes: [axes, farAxes] as number[][][] | undefined,
    solidStreamPlan: {},
    opaqueOcclusion: cameraProof,
    textureSelectionDirty: false,
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  const previous = rendererReview.occlusionStreamPriority;
  try {
    rendererReview.occlusionStreamPriority = true;
    world.setShadowSampling(near, undefined, undefined, undefined, false);
    expect(state.streamShadowAxes).toBeUndefined();
    expect(state.solidStreamPlan).toBeUndefined();
    expect(state.opaqueOcclusion).toBe(cameraProof);
    expect(reports).toEqual([[undefined, true]]);

    world.setShadowSampling(near, far);
    expect(state.streamShadowAxes).toEqual([axes, farAxes]);
  } finally {
    rendererReview.occlusionStreamPriority = previous;
  }
});

test("garage streaming restores distant vegetation when a shadow consumer becomes active", () => {
  const reports: unknown[][] = [];
  const garageDepthProof = {};
  const state = {
    streamShadowAxes: [] as number[][][] | undefined,
    solidStreamPlan: {},
    garageDepthProof,
    textureSelectionDirty: false,
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  const previousGarage = rendererReview.garageStreaming;
  const previousPriority = rendererReview.occlusionStreamPriority;
  try {
    rendererReview.garageStreaming = true;
    rendererReview.occlusionStreamPriority = false;
    world.setShadowSampling(undefined, undefined);
    expect(state.solidStreamPlan).toBeDefined();
    const axes = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ];
    world.setShadowSampling({ axes, layer: 0, previousWeight: 0 }, undefined);
    expect(state.streamShadowAxes).toEqual([axes]);
    expect(state.solidStreamPlan).toBeUndefined();
    expect(state.garageDepthProof).toBe(garageDepthProof);
    expect(reports).toEqual([[undefined, true]]);
  } finally {
    rendererReview.garageStreaming = previousGarage;
    rendererReview.occlusionStreamPriority = previousPriority;
  }
});

test("changing the sun invalidates the previous caster proof before shadow sampling", () => {
  const previous = streetLighting(12 * 60);
  const reports: unknown[][] = [];
  const state = {
    lightingMaterials: true,
    shadowLightDirection: previous.sunDirection,
    occlusionWaveStrength: Math.fround(previous.waveStrength),
    streamShadowAxes: [],
    reflectionMaterials: 0,
    opaqueOcclusion: {},
    streamDepthCamera: camera,
    solidStreamPlan: {},
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  world.setLighting(streetLighting(12 * 60, 0.1));
  expect(state.solidStreamPlan).toBeDefined();
  expect(reports).toEqual([]);

  world.setLighting(streetLighting(14 * 60));
  expect(state.lightingMaterials).toBe(true);
  expect(state.opaqueOcclusion).toBeUndefined();
  expect(state.solidStreamPlan).toBeUndefined();
  expect(state.streamShadowAxes).toBeUndefined();
  expect(reports).toEqual([[]]);
});

test("changing wave strength also revokes the worker's visibility proof", () => {
  const light = streetLighting(12 * 60);
  const reports: unknown[][] = [];
  const state = {
    lightingMaterials: true,
    shadowLightDirection: light.sunDirection,
    occlusionWaveStrength: Math.fround(light.waveStrength),
    reflectionMaterials: 0,
    streamDepthCamera: camera,
    solidStreamPlan: {},
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  world.setLighting({ ...light, waveStrength: light.waveStrength * 2 });
  expect(state.solidStreamPlan).toBeUndefined();
  expect(reports).toEqual([[]]);
});

test("removing a supporting mesh clears both stock and solid worker depth", () => {
  const reports: unknown[][] = [];
  const support = { owner: "wall" };
  const state = {
    reflectionMaterials: 0,
    streamDepthCamera: camera,
    solidStreamPlan: { owners: new Set([support.owner]) },
    opaqueOcclusion: { solidProof: { owners: new Set([support.owner]) } },
    garageMotionProof: { draws: [support] },
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype);
  world.invalidateOcclusionSupport("unrelated");
  expect(state.solidStreamPlan).toBeDefined();
  expect(reports).toEqual([]);
  world.invalidateOcclusionSupport(support.owner);
  expect(state.solidStreamPlan).toBeUndefined();
  expect(state.opaqueOcclusion).toBeUndefined();
  expect(state.garageMotionProof).toBeUndefined();
  expect(reports).toEqual([[]]);
});

test("a canvas hidden before the next render revokes the previous view proof", () => {
  const reports: unknown[][] = [];
  const mounted = {
    reflectionMaterials: 0,
    streamDepthCamera: camera,
    solidStreamPlan: {},
    opaqueOcclusion: {},
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(mounted, StreetWorld.prototype);
  let resized: ResizeObserverCallback | undefined;
  let draws = 0;
  const previousObserver = globalThis.ResizeObserver;
  class TestObserver {
    constructor(callback: ResizeObserverCallback) {
      resized = callback;
    }
    observe() {}
  }
  try {
    globalThis.ResizeObserver = TestObserver as unknown as typeof ResizeObserver;
    const view = Object.setPrototypeOf(
      { canvas: {}, canvasSize: [1280, 720], world, draw: () => draws++ },
      StreetView.prototype,
    );
    const observer = view.observeCanvas();
    resized!([{ contentRect: { width: 1280, height: 720 } } as ResizeObserverEntry], observer);
    expect(mounted.solidStreamPlan).toBeDefined();
    expect(reports).toEqual([]);

    resized!([{ contentRect: { width: 0, height: 0 } } as ResizeObserverEntry], observer);
    expect(view.canvasSize).toEqual([0, 0]);
    expect(mounted.opaqueOcclusion).toBeUndefined();
    expect(mounted.solidStreamPlan).toBeUndefined();
    expect(reports).toEqual([[]]);
    expect(draws).toBe(2);
  } finally {
    globalThis.ResizeObserver = previousObserver;
  }
});

test("evicting a support buffer revokes proof while its mesh remains installed", () => {
  const wall = { id: "wall" };
  const reports: unknown[][] = [];
  const mounted = {
    chunks: new Map([[wall.id, wall]]),
    reflectionMaterials: 0,
    streamDepthCamera: camera,
    solidStreamPlan: { owners: new Set([wall.id]) },
    reportDepth: (...args: unknown[]) => reports.push(args),
  };
  const world = Object.setPrototypeOf(mounted, StreetWorld.prototype);
  const buffer = { destroy() {} };
  const resident = {
    geometry: new Map([[wall, { vertices: buffer, indices: buffer, bytes: 8 }]]),
    geometryBytes: 8,
    placedDecalGeometryBytes: 0,
    vertexPacker: { cancelBaseBatch() {} },
    canopyParameters: new Map(),
  };
  const preview = Object.setPrototypeOf(resident, StreetWebgpuPreview.prototype);
  preview.setGeometryEvictionListener((owner: string) => world.invalidateOcclusionSupport(owner));
  preview.deleteGeometry(wall);

  expect(mounted.chunks.get(wall.id)).toBe(wall);
  expect(resident.geometry.size).toBe(0);
  expect(mounted.solidStreamPlan).toBeUndefined();
  expect(reports).toEqual([[]]);
});

test("camera-only culling tracks current and outgoing shadow volumes without a worker lease", () => {
  const axes = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
  ];
  const outgoing = [[1, 0, 0, 1], ...axes.slice(1)];
  const state = { streamShadowAxes: undefined as number[][][] | undefined, opaqueOcclusion: {} };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  const old = rendererReview.solidDepthOcclusion;
  try {
    rendererReview.solidDepthOcclusion = true;
    world.setShadowSampling(
      { axes, previousAxes: outgoing, layer: 0, previousWeight: 0.5 },
      undefined,
    );
    expect(state.streamShadowAxes).toEqual([axes, outgoing]);
    world.setShadowSampling(
      { axes, previousAxes: outgoing, layer: 0, previousWeight: 0 },
      undefined,
    );
    expect(state.streamShadowAxes).toEqual([axes]);
    expect(state.opaqueOcclusion).toBeDefined();
  } finally {
    rendererReview.solidDepthOcclusion = old;
  }
});

test("garage shadow coverage changes refresh texture selection independently of the camera", () => {
  const axes = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
  ];
  const outgoing = [[1, 0, 0, 1], ...axes.slice(1)];
  const state = {
    streamShadowAxes: undefined as number[][][] | undefined,
    garageDepthProof: {},
    textureSelectionDirty: false,
  };
  const world = Object.setPrototypeOf(state, StreetWorld.prototype) as unknown as StreetWorld;
  const previous = rendererReview.garageStreaming;
  try {
    rendererReview.garageStreaming = true;
    world.setShadowSampling(
      { axes, previousAxes: outgoing, layer: 0, previousWeight: 1 },
      undefined,
    );
    expect(state.streamShadowAxes).toEqual([axes, outgoing]);
    expect(state.textureSelectionDirty).toBe(true);

    state.textureSelectionDirty = false;
    world.setShadowSampling(
      { axes, previousAxes: outgoing, layer: 0, previousWeight: 0.5 },
      undefined,
    );
    expect(state.textureSelectionDirty).toBe(false);

    world.setShadowSampling(
      { axes, previousAxes: outgoing, layer: 0, previousWeight: 0 },
      undefined,
    );
    expect(state.streamShadowAxes).toEqual([axes]);
    expect(state.textureSelectionDirty).toBe(true);
    expect(state.garageDepthProof).toBeDefined();
  } finally {
    rendererReview.garageStreaming = previous;
  }
});

test("a retained solid proof requires the same submitted depth state", () => {
  const vertices = {} as GPUBuffer;
  const indices = {} as GPUBuffer;
  const proof = {
    owner: "wall",
    vertices,
    indices,
    format: "uint32" as const,
    first: 3,
    count: 12,
    singleSided: true,
  };
  const addition = { ...proof, owner: "near-wall", first: 18 };
  expect(retainsStreetSolidDepth([proof, addition], [{ ...proof }, { ...addition }])).toBe(true);
  expect(retainsStreetSolidDepth([proof, addition], [{ ...addition }, { ...proof }])).toBe(true);
  expect(retainsStreetSolidDepth([proof], [addition, { ...proof }])).toBe(true);
  expect(retainsStreetSolidDepth([proof], [addition])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [{ ...proof, count: 9 }])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [{ ...proof, singleSided: false }])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [{ ...proof, vertices: {} as GPUBuffer }])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [{ ...proof, material: {} as GPUBindGroup }])).toBe(
    false,
  );
  expect(retainsStreetSolidDepth([proof], [{ ...proof, pipeline: {} as GPURenderPipeline }])).toBe(
    false,
  );
  const opaque = { ...proof, opaqueObjectDepth: true as const };
  const normalMapped = {
    ...opaque,
    pipeline: {} as GPURenderPipeline,
    material: {} as GPUBindGroup,
  };
  expect(retainsStreetSolidDepth([opaque], [normalMapped])).toBe(true);
  expect(retainsStreetSolidDepth([normalMapped], [opaque])).toBe(true);
  expect(retainsStreetSolidDepth([opaque], [proof])).toBe(false);
  expect(retainsStreetSolidDepth([proof], [opaque])).toBe(false);
  expect(retainsStreetSolidDepth([opaque], [{ ...normalMapped, count: 9 }])).toBe(false);
});

test("reused terrain table buffers cannot validate a proof without a mesh owner", () => {
  const terrainTableBatch = {
    vertices: {} as GPUBuffer,
    indices: {} as GPUBuffer,
  };
  const preview = Object.setPrototypeOf({ terrainTableBatch }, StreetWebgpuPreview.prototype);
  // The shared table can replace its indices while keeping both buffer identities.
  const legacySample = {
    ...terrainTableBatch,
    format: "uint32",
    first: 0,
    count: 12,
    singleSided: false,
  } as StreetSolidDepthDraw;
  expect(preview.retainsSolidGeometry([legacySample], () => undefined)).toBe(false);
});

test("consecutive solid ranges reuse the owner lookup and check each buffer identity", () => {
  const mesh = {};
  const vertices = {} as GPUBuffer;
  const indices = {} as GPUBuffer;
  const preview = Object.setPrototypeOf(
    { geometry: new Map([[mesh, { vertices, indices }]]) },
    StreetWebgpuPreview.prototype,
  );
  const support: StreetSolidDepthDraw = {
    owner: "wall",
    vertices,
    indices,
    format: "uint32",
    first: 0,
    count: 6,
    singleSided: false,
  };
  const second = { ...support, first: 6 };
  let lookups = 0;
  const meshForOwner = () => {
    lookups++;
    return mesh;
  };
  expect(preview.retainsSolidGeometry([support, second], meshForOwner)).toBe(true);
  expect(lookups).toBe(1);
  expect(preview.retainsSolidGeometry([support, { ...second, indices: {} }], meshForOwner)).toBe(
    false,
  );
  expect(lookups).toBe(2);
});

type Reclaim = { current: boolean; staged: boolean; late: boolean };

function retireColor(preview: Partial<StreetWebgpuPreview>, { current, staged }: Reclaim) {
  const handle = { webgl: null };
  const frame = preview.frame! - Number(!current);
  const bytes = 4096;
  const entry = {
    texture: { destroy() {} },
    frame,
    objectFrame: frame,
    sourceKey: "wall",
    bytes,
  };
  const textures = new Map([[handle, entry]]);
  Object.assign(preview, {
    textures,
    textureBytes: bytes,
    textureSources: staged ? new Map(textures) : new Map(),
    ordinaryTextureDraws: new Set([handle]),
    textureRecoveryLeases: new StreetWebgpuTextureRecoveryLeases(),
    textureReloadRecipe: () => ({}),
    surfaceSourceKeys: new Set(),
    residentEarlyTextures: new Set(),
    detailArrays: new Map(),
    terrainTableBatches: new Set(),
    reclaimTextureBytes: bytes,
    reclaimForegroundTextureBytes: bytes,
    reclaimReloadedTextureBytes: 0,
    reclaimRankedCanopyAtlases: () => 0,
    compactMeshSource: () => false,
    evictTexture: StreetWebgpuPreview.prototype.evictTexture,
  });
  const reclaimed = StreetWebgpuPreview.prototype.reclaimTextureSpace.call(
    preview as StreetWebgpuPreview,
  );
  expect(reclaimed).toBeTrue();
  expect(textures.size).toBe(0);
  return reclaimed;
}

// Run the actual delayed readback, then stop the next frame at the texture
// plan. Objects on the right are covered, while the centre tiles are empty.
function delayedVisibility(view: StreetStreamView, latest = view, reclaim?: Reclaim) {
  const width = tile * 8;
  const values = Float32Array.from({ length: 64 }, (_, index) => (index % 8 >= 5 ? 0.96 : 1));
  const tiles = { width, height: width, columns: 8, values };
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const visibility = world.visibleChunks(view, streetFrustum(view), true);
  // Keep the synthetic props in the frame even when a changed view would
  // normally invalidate the plan. Check depth reuse independently.
  world.visibleChunks = () => visibility;
  const bounds: Bounds = [24, -14, -0.4, 25, -13, 0.4];
  for (let i = 0; i < streetWebgpuOcclusion.minimumHiddenChunks; ++i)
    visibility.visible.push({ mesh: { kind: "prop", id: String(i) }, bounds } as Chunk);

  const reports: (StreetDepthTiles | undefined)[] = [];
  world.reportDepth = (depth) => reports.push(depth?.tiles);
  world.streamDepthCamera = camera;
  world.focusView = latest;
  world.requestNativeTextureReloads = () => undefined;
  let pending: (() => void) | undefined;
  const preview: Partial<StreetWebgpuPreview> = {
    frame: 1,
    setBridgeCoverage() {},
    flushOrderedMeshBatch() {},
    captureFocusCutouts() {},
    sampleOpaqueOcclusion(receive) {
      if (reclaim?.late) pending = () => receive(tiles);
      else receive(tiles);
    },
    drawSky() {},
    drawFoliageEdges() {},
    drawContactShadows: () => false,
    present() {
      return reclaim && retireColor(preview, reclaim);
    },
    takeShadowRetry: () => false,
  };
  Object.assign(preview, { waterPackets: { prepare: () => [] } });
  Object.assign(world, { webgpuPreview: preview });
  type Frame = Parameters<typeof finishStreetWorldFrame>[0];
  const frame: Partial<Frame> = {
    preview: world.webgpuPreview,
    visibility,
    camera: view,
    occlusionMaterials: world.reflectionMaterials,
    visible: visibility.visible,
    fills: [],
    overlays: [],
    water: [],
    waterOverlays: [],
    finishTerrainCellBatch() {},
    useInteriorClip() {},
    cullBackFaces() {},
    useFoliageLighting() {},
    redraw() {},
  };
  finishStreetWorldFrame.call(world, frame as Frame);
  pending?.();
  const accepted = (latest.roll ?? 0) === (view.roll ?? 0) && !reclaim?.current;
  expect(Boolean(world.opaqueOcclusion)).toBe(accepted);
  const prepare = (next = view) => {
    world.update(0, 0, false, next);
    const planned: Chunk[] = [];
    world.prepareTextures = (visible) => {
      planned.push(...visible);
      throw new Error("planned textures");
    };
    expect(() =>
      world.paint(
        next,
        [width, width],
        false,
        undefined,
        null,
        null,
        null,
        null,
        () => null,
        null,
        false,
      ),
    ).toThrow("planned textures");
    return planned;
  };
  return {
    hidden: world.opaqueOcclusion?.hidden ?? new Set<Chunk>(),
    prepare,
    reports,
    visible: visibility.visible,
  };
}

test("current depth selection keeps delayed camera data advisory", () => {
  const previous = { ...rendererReview };
  try {
    const stock = delayedVisibility(camera);
    expect(stock.hidden.size).toBe(stock.visible.length);
    expect(stock.prepare()).toEqual([]);

    rendererReview.active = rendererReview.opaqueSelection = true;
    const combined = delayedVisibility(camera);
    expect(combined.hidden.size).toBe(combined.visible.length);
    expect(combined.prepare()).toEqual([]);

    rendererReview.onlyOpaqueSelection = true;
    const selected = delayedVisibility(camera);
    expect(selected.reports[0]?.values).toHaveLength(64);
    expect(selected.hidden.size).toBe(0);
    // Even a previously populated result cannot trim new submissions.
    selected.hidden.add(selected.visible[0]);
    expect(selected.prepare()).toEqual(selected.visible);

    const rolled = delayedVisibility({ ...camera, roll: Math.PI / 2 });
    expect(rolled.reports).toEqual([undefined]);
    expect(rolled.hidden.size).toBe(0);
    expect(rolled.prepare()).toEqual(rolled.visible);
  } finally {
    Object.assign(rendererReview, previous);
  }
});

test("a rolled camera cannot inherit or publish unrolled depth coverage", () => {
  const view = { ...camera, roll: Math.PI / 2 };
  const held = delayedVisibility(camera);
  expect(held.prepare({ ...camera, roll: 0 })).toEqual([]);
  expect(held.reports).toHaveLength(1);

  const changed = delayedVisibility(camera);
  expect(changed.prepare(view)).toEqual(changed.visible);
  expect(changed.reports).toHaveLength(2);
  expect(changed.reports[1]).toBeUndefined();

  const rolled = delayedVisibility(view);
  expect(rolled.hidden.size).toBe(0);
  expect(rolled.prepare()).toEqual(rolled.visible);
  const tiles = rolled.reports[0]!;
  const occludes = streetOpaqueOccluder(view, tiles);
  expect(occludes(rolled.visible[0].bounds)).toBe(false);
  // A prop above the camera now projects onto the covered right side.
  expect(occludes([24, -0.4, 13, 25, 0.4, 14])).toBe(true);

  const late = delayedVisibility(camera, view);
  expect(late.reports).toEqual([]);
  expect(late.hidden.size).toBe(0);
});

test("a clear tile at any rolled corner prevents occlusion", () => {
  const bounds: Bounds = [25, -9, -4, 29, -6, -2];
  for (const [roll, aspect] of [
    [Math.PI / 4, 1.6],
    [-Math.PI / 3, 0.8],
    [Math.PI, 1],
  ]) {
    const view = { ...camera, roll, aspect, yaw: 0.1, pitch: -0.1 };
    const transform = streetWebgpuProjection(view);
    const columns = 16,
      width = columns * tile,
      height = Math.round(width / aspect);
    const values = new Float32Array(columns * Math.ceil(height / tile)).fill(0.96);
    const occludes = streetOpaqueOccluder(view, { width, height, columns, values });
    expect(occludes(bounds)).toBe(true);
    for (let i = 0; i < 8; ++i) {
      const clip = (axis: number) =>
        transform[axis] * bounds[i & 1 ? 3 : 0] +
        transform[axis + 4] * bounds[i & 2 ? 4 : 1] +
        transform[axis + 8] * bounds[i & 4 ? 5 : 2] +
        transform[axis + 12];
      const x = Math.floor(((1 + clip(0) / clip(3)) * width) / (2 * tile));
      const y = Math.floor(((1 - clip(1) / clip(3)) * height) / (2 * tile));
      const index = y * columns + x;
      expect(values[index]).toBeCloseTo(0.96);
      values[index] = 1;
      expect(occludes(bounds)).toBe(false);
      values[index] = 0.96;
    }
  }
});

test("urgent retirement of a submitted color revokes pending and cached depth", () => {
  for (const late of [false, true]) {
    for (const staged of [false, true]) {
      const current = delayedVisibility(camera, camera, { current: true, staged, late });
      expect(current.reports).toHaveLength(late ? 1 : 2);
      expect(current.reports.at(-1)).toBeUndefined();
      expect(current.prepare()).toEqual(current.visible);

      const cold = delayedVisibility(camera, camera, { current: false, staged, late });
      expect(cold.reports).toHaveLength(1);
      expect(cold.reports[0]?.values).toHaveLength(64);
      expect(cold.prepare()).toEqual([]);
    }
  }
});

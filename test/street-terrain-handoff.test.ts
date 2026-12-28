import { expect, test } from "bun:test";
import { StreetView } from "../src/explore/view/street-view";
import { prepareStreetChunkPainter } from "../src/explore/world/street-world-chunk-pass.hot";
import { StreetWorld } from "../src/explore/world/street-world";
import { streetFrustum } from "../src/explore/streaming/street-priority";
import type { StreetChunk } from "../src/explore/assets/street-mesh";

// An original field/shore footprint. Only upload completion is simulated;
// region-finalization, mesh residency, visibility, and release use the viewer.
function route(flying: boolean, reverse: boolean, leave = false, lookAway = false) {
  const world = new StreetWorld(
    null,
    [0, 0, 0],
    () => {},
    () => {},
  );
  const cell = "0,0",
    detail = cell + ":detail";
  const z = flying ? -1 : 0;
  const source = (id: string): StreetChunk => ({
    kind: "terrain",
    id,
    origin: [0, 0, 0],
    bounds: [0, 0, z, 64, 64, 1],
    vertices: new Float32Array([0, 0, z, 46, 64, 0, 0, 46, 0, 64, 1, 48, 64, 64, 1, 48]),
    appearance: { uv: new Float32Array(8), spans: [{ first: 0, count: 6, texture: "ground" }] },
    indices: new Uint16Array([0, 1, 2, 1, 3, 2]),
    ...(id === detail && { replaces: cell }),
  });
  // This is the same installRegion entry used by the sample island. No DOM or renderer
  // is needed here; only the post-install repaint callback is stubbed.
  const view = Object.assign(Object.create(StreetView.prototype), {
    world,
    mesh: { origin: [0, 0, 0] },
    hasFloor: true,
    flying,
    z: 0,
    draw() {},
  }) as StreetView;
  view.installRegion([cell, detail], [source(cell), source(detail)]);
  const b = world.chunks.get(cell)!,
    d = world.chunks.get(detail)!;
  const base = world.upload(b),
    old = world.upload(d);
  world.cache.set(b, base);
  world.cache.set(d, old);
  world.groundTextures.set("ground", { webgl: null });
  let released = 0,
    baseReady = false;
  Object.defineProperty(world, "webgpuPreview", {
    value: {
      draw(mesh: StreetChunk) {
        return mesh === d.mesh || baseReady;
      },
      quality: {},
      meshLodScale: 1,
      updateFoliageCoverage() {},
      removeFoliageCoverage() {},
      deleteGeometry(mesh: StreetChunk) {
        if (mesh === d.mesh) released++;
      },
    },
  });
  world.frame = 10;
  type Frame = Parameters<typeof prepareStreetChunkPainter>[0];
  const paint = prepareStreetChunkPainter({
    preview: world.webgpuPreview,
    placedCanopyChildren: new Set(),
    coveredOverviewCells: new Map(),
    vegetationDraws: 0,
    detailDraws: 0,
    draws: 0,
  } as Frame);
  function draw(chunk: typeof d, fallback = false) {
    const gpu = world.cache.get(chunk)!;
    paint.call(world, { chunk, gpu, ground: true, fallback } as Parameters<typeof paint>[0]);
  }
  draw(d);
  expect(old.opaqueCoverageFrame).toBe(world.frame);
  view.installRegion([cell], []);
  const readyCounts: number[] = [],
    retainedBytes: number[] = [];
  for (let i = 0; i < 6; i++) {
    if (i === 1) world.install([], [], undefined, "vegetation");
    if (leave && i === 2) view.installRegion([], []);
    if (reverse && i === 2) view.installRegion([cell, detail], []);
    if (lookAway && i === 2) view.installRegion([cell], []);
    const back = reverse && i >= 2;
    const x = -32 - (back ? 3 - i : i) * (flying ? 12 : 1);
    const camera = {
      eye: [x, 32, flying ? 40 : 2] as const,
      yaw: lookAway && i < 2 ? Math.PI : 0,
      pitch: flying ? -0.32 : 0,
      aspect: 1.5,
      fov: 65,
    };
    world.frame++;
    const plan = world.visibleChunks(camera, streetFrustum(camera), true, true);
    // A base that has arrived on the CPU still declines draw until frame three.
    baseReady = i >= 3;
    for (const chunk of plan.visible) draw(chunk, plan.fallbackTerrain.has(chunk));
    const oldDraw = old.opaqueCoverageFrame === world.frame;
    const baseDraw = base.opaqueCoverageFrame === world.frame;
    readyCounts.push(Number(oldDraw) + Number(baseDraw));
    const retained = world.cache.get(d)?.mesh;
    retainedBytes.push(
      retained
        ? retained.indices.byteLength +
            retained.vertices.byteLength +
            retained.appearance!.uv.byteLength
        : 0,
    );
  }
  view.installRegion([], []);
  return {
    readyCounts,
    retainedBytes,
    released,
    remaining: world.chunks.size,
    finalBytes: world.meshBytes,
  };
}
for (const flying of [false, true])
  for (const reverse of [false, true])
    test(`terrain handoff: ${flying ? "shore flight" : "field walk"} ${reverse ? "turns back during upload" : "continues outward"}`, () => {
      const result = route(flying, reverse);
      expect(result.readyCounts.slice(0, 3)).toEqual([1, 1, 1]);
      expect(result.readyCounts.slice(3)).toEqual(reverse ? [2, 2, 2] : [2, 1, 1]);
      // The reported bytes are geometry payload, not driver or process memory.
      const bytes =
        (4 * 4 + 4 * 2) * Float32Array.BYTES_PER_ELEMENT + 6 * Uint16Array.BYTES_PER_ELEMENT;
      expect(result.retainedBytes).toEqual(
        reverse ? [bytes, bytes, bytes, bytes, bytes, bytes] : [bytes, bytes, bytes, bytes, 0, 0],
      );
      expect(result.finalBytes).toBe(0);
      expect(result.released).toBe(1);
      expect(result.remaining).toBe(0);
    });

test("region cancellation releases the old geometry without waiting for upload", () => {
  const result = route(true, false, true);
  expect(result.readyCounts).toEqual([1, 1, 0, 0, 0, 0]);
  expect(result.retainedBytes.slice(2)).toEqual([0, 0, 0, 0]);
  expect(result.released).toBe(1);
});

test("a turn away and back while the same replacement is wanted does not strand the old LOD", () => {
  const result = route(false, false, false, true);
  expect(result.readyCounts).toEqual([0, 0, 1, 2, 1, 1]);
  expect(result.released).toBe(1);
});

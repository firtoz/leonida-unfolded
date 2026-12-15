import { expect, test } from "bun:test";
import { streetWebgpuFoliageEdgePass } from "../src/explore/webgpu/street-webgpu-constants";
import { streetWebgpuObjectPassHot as pass } from "../src/explore/webgpu/street-webgpu-object-pass.hot";

type Prop = Parameters<typeof pass.drawProp>;
function drawPlant(
  inputs: Prop[6],
  softFoliageEdges = true,
  ready = true,
  stableGrassCoverage = false,
) {
  const draws: Array<number | undefined> = [];
  const state = {
    quality: { softFoliageEdges, stableGrassCoverage },
    waterFrame: { camera: { eye: [0, 0, 0] } },
    worldOrigin: [0, 0, 0],
    foliageEdgeDraws: [],
    draw(...args: Parameters<typeof pass.draw>) {
      draws.push(args[15]);
      return ready;
    },
  };
  const mesh = {
    kind: "foliage",
    origin: [0, 0, 0],
    bounds: [0, 0, 0, 1, 1, 1],
  } as Prop[0];
  const result = pass.drawProp.call(state, mesh, 0, 3, {} as Prop[3], true, true, inputs);
  const immediate = draws.slice();
  pass.drawFoliageEdges.call(state);
  return { result, immediate, draws };
}

test("tree coverage draws depth first and defers fractional leaf edges", () => {
  for (const gain of [0, 0.75, 1]) {
    const { core, edge } = streetWebgpuFoliageEdgePass;
    expect(drawPlant({ diffuseCutout: [0, 0, 0, gain] })).toEqual({
      result: true,
      immediate: [core],
      draws: [core, edge],
    });
  }
});

test("authored thresholds and explicit dither keep their original pass", () => {
  expect(drawPlant({ diffuseCutout: [0.3, 1, 0.7] }).draws).toEqual([undefined]);
  expect(drawPlant({ diffuseCutout: [0, 0, 0, 1] }, false).draws).toEqual([undefined]);
  expect(drawPlant({ grassCoverageGain: 1 }, true, true, true).draws).toEqual([undefined]);
});

test("an unavailable opaque core never queues a foliage edge", () => {
  const result = drawPlant({ diffuseCutout: [0, 0, 0, 1] }, true, false);
  expect(result.result).toBe(false);
  expect(result.draws).toEqual([streetWebgpuFoliageEdgePass.core]);
});

test("temporal edges retain the same ordered draws for history depth", () => {
  const { edge, historyDepth } = streetWebgpuFoliageEdgePass;
  const recorded: number[][] = [];
  const state = {
    antialiasingFrame: { mode: "temporal" },
    foliageEdgeDraws: [1, 2].map((distance) => ({
      distance,
      paint: (variant: number) => {
        recorded.push([distance, variant]);
      },
    })),
  };
  pass.drawFoliageEdges.call(state);
  expect(recorded).toEqual([
    [2, edge],
    [1, edge],
  ]);
  for (const draw of state.foliageEdgeDraws) draw.paint(historyDepth);
  expect(recorded.slice(2)).toEqual([
    [2, historyDepth],
    [1, historyDepth],
  ]);
});

test("soft foliage retains authored grass and litter coverage through both passes", () => {
  const { core, edge } = streetWebgpuFoliageEdgePass;
  for (const grassCoverageGain of [0, 0.5, 0.7, 1]) {
    expect(drawPlant({ grassCoverageGain }).draws).toEqual([core, edge]);
    expect(drawPlant({ grassCoverageGain }, false).draws).toEqual([undefined]);
  }
});

test("edge and temporal passes use the core material, attributes and exact pose ranges", () => {
  for (const mode of ["indirect", "packed", "original"]) {
    const packed = mode === "packed";
    const plantCommand =
      mode === "indirect"
        ? ({
            poses: "selected",
            commands: "indirect",
            offset: 20,
          } as unknown as Prop[6]["plantCommand"])
        : undefined;
    const draws: number[][] = [];
    const stages: number[] = [];
    const bindings: string[] = [];
    let resolves = 0,
      prepared = 0;
    const encoded = (pass: number) => ({
      drawIndexed(...args: number[]) {
        draws.push([pass, ...args]);
      },
      drawIndexedIndirect(commands: GPUBuffer, offset: number) {
        expect(commands).toBe(plantCommand!.commands);
        draws.push([pass, offset]);
      },
    });
    const state = {
      ...pass,
      pass: encoded(0),
      portalIndex: 0,
      sceneDraws: { foliage: 0 },
      quality: { softFoliageEdges: true },
      waterFrame: { camera: { eye: [0, 0, 0] } },
      worldOrigin: [0, 0, 0],
      antialiasingFrame: { mode: "temporal" },
      foliageEdgeDraws: [] as { paint: (stage: number) => void }[],
      usesAsyncInstancePreparation: true,
      propPipelines: new Map(),
      surfacePipeline: () => "base",
      useTextureInput: () => true,
      hasTextureInput: () => true,
      mesh: () => ({ poses: "poses", tangents: "normal", packedVegetationTint: "tint" }),
      textureFirstMip: () => 0,
      textureForDraw: () => ({ texture: { mipLevelCount: 1 } }),
      ensurePropGeometry: () => true,
      propGroup() {
        resolves++;
        return "surface";
      },
      packVisiblePoses() {
        prepared++;
        return packed ? { buffer: "packed", count: 8 } : undefined;
      },
      foliageEdgePipeline: (_base: unknown, stage: number) => stage,
      bindInteriorClip() {},
      bindDrawGeometry(_pass: unknown, stage: number) {
        stages.push(stage);
      },
      bindAuxiliaryVertexBuffer(_pass: unknown, _slot: number, buffer: string) {
        bindings.push(buffer);
      },
      bindDrawSurface(_pass: unknown, group: string) {
        bindings.push(group);
      },
    };
    const ranges = [
      { first: 3, count: 1 },
      { first: 6, count: 2 },
    ];
    const mesh = {
      kind: "foliage",
      origin: [0, 0, 0],
      bounds: [0, 0, 0, 1, 1, 1],
      terrainTangents: new Int16Array(12),
      packedVegetationTint: true,
      vertices: new Float32Array(12),
      terrainTintUV: new Float32Array(6),
      instances: { affine: true, poses: new Float32Array(16 * 8) },
    } as Prop[0];
    expect(
      pass.drawProp.call(state, mesh, 6, 3, {} as Prop[3], false, true, {
        ranges,
        normal: {} as Prop[6]["normal"],
        grassCoverageGain: 1,
        plantCommand,
        plantLevel: plantCommand
          ? undefined
          : { first: 5, count: 3, ranges, packedRanges: [{ first: 0, count: 8 }] },
      }),
    ).toBe(true);
    pass.drawFoliageEdges.call(state);
    state.pass = encoded(1);
    for (const { paint } of state.foliageEdgeDraws) paint(streetWebgpuFoliageEdgePass.historyDepth);
    expect(resolves).toBe(1);
    expect(prepared).toBe(plantCommand ? 0 : 1);
    expect(stages).toEqual([
      streetWebgpuFoliageEdgePass.core,
      streetWebgpuFoliageEdgePass.edge,
      streetWebgpuFoliageEdgePass.historyDepth,
    ]);
    expect(bindings).toEqual(
      stages.flatMap(() => [
        plantCommand ? "selected" : packed ? "packed" : "poses",
        "normal",
        "tint",
        "surface",
      ]),
    );
    const expected = packed ? [{ first: 5, count: 3 }] : ranges;
    expect(draws).toEqual(
      plantCommand
        ? [
            [0, 20],
            [0, 20],
            [1, 20],
          ]
        : [0, 0, 1].flatMap((pass) =>
            expected.map((range) => [pass, 3, range.count, 6, 0, range.first]),
          ),
    );
    expect(state.sceneDraws.foliage).toBe(draws.length);
  }
});

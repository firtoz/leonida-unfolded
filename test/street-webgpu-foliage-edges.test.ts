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

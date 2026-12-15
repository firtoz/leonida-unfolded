import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  streetWebgpuTerrainPassesHot,
  TerrainTableRuns,
} from "../src/explore/webgpu/street-webgpu-terrain-passes.hot";
import type {
  PreparedLayeredTerrain,
  ResidentTerrainTable,
} from "../src/explore/webgpu/street-webgpu-resources";
import {
  streetWebgpuLayeredMaterialFloats,
  streetWebgpuTerrainTable as layout,
} from "../src/explore/webgpu/street-webgpu-constants";
import {
  planTerrainTable,
  reuseTerrainTableBanks,
  type TerrainTableInput,
  updateTerrainTableIndices,
} from "../src/explore/webgpu/street-webgpu-terrain-table.hot";

const tableLimits = { banks: 16, layersPerBank: 256 };

test("terrain runs find every reusable block once and keep retirement order", () => {
  const origin = [10, 20, 30] as const;
  const sampler = {} as GPUSampler;
  const first = { vertices: {}, mesh: {}, first: 12 } as TerrainTableInput;
  const second = { vertices: {}, mesh: {}, first: 0 } as TerrainTableInput;
  const makeTable = (...inputs: TerrainTableInput[]) =>
    ({
      frame: 4,
      inputs,
      byVertices: new Map(inputs.map((input) => [input.vertices, new Map()])),
      origin: [...origin],
      surfaceSampler: sampler,
    }) as unknown as ResidentTerrainTable;
  const a = makeTable(first, second, first);
  const b = makeTable(second, first);
  const c = makeTable(first);
  const retired = makeTable(first);
  const used = makeTable(first);
  used.frame = 5;
  const moved = makeTable(first);
  moved.origin = [10, 20, 31];
  const other = makeTable(first);
  other.surfaceSampler = {} as GPUSampler;
  const tables = new Set([used, moved, other, a, b, retired, c]);
  const runs = new TerrainTableRuns(
    { terrainTableBatches: tables, frame: 5, worldOrigin: origin },
    false,
  );

  assert.deepEqual(runs.candidates(first.vertices, sampler), [a, b, retired, c]);
  assert.deepEqual(runs.candidates(second.vertices, sampler), [a, b]);
  assert.deepEqual(runs.candidates(first.vertices, other.surfaceSampler), [other]);
  assert.deepEqual(runs.candidates({} as GPUBuffer, sampler), []);
  assert.equal(runs.replacement({ ...first, vertices: {} as GPUBuffer }, sampler), a);

  a.frame = 5;
  tables.delete(a);
  tables.add(a);
  tables.delete(retired);
  b.inputs = [second];
  assert.deepEqual(runs.candidates(first.vertices, sampler), [b, c]);
  assert.equal(runs.replacement(first, sampler), c);
  assert.equal(runs.replacement({ ...first, first: 0 }, sampler), undefined);
});

test("terrain at the table copy threshold still submits every layer in order", () => {
  const original = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { COPY_SRC: 1 } as typeof GPUBufferUsage;
  try {
    const submitted: number[] = [];
    let sourceChecks = 0;
    const vertex = {
      get usage() {
        sourceChecks++;
        return GPUBufferUsage.COPY_SRC;
      },
    };
    const state = {
      terrainTableTextureBytes: layout.textureCopyThresholdBytes,
      terrainTableBatches: new Set(),
      terrainTablePipeline: {},
      terrainTableDetailSources: new Map(),
      pass: {},
      drawTerrainTableRun: streetWebgpuTerrainPassesHot.drawTerrainTableRun,
      drawSeparateTerrain: streetWebgpuTerrainPassesHot.drawSeparateTerrain,
      submitPreparedLayeredTerrain({ first }: { first: number }) {
        submitted.push(first);
      },
    };
    const layer = (first: number) =>
      ({
        kind: "layered",
        geometry: { vertices: vertex, road: vertex },
        first,
        count: 3,
        spans: 1,
        bindings: { views: [], words: new Uint32Array() },
        material: { texture: {} },
      }) as unknown as PreparedLayeredTerrain;
    const draws = [layer(0), layer(3), layer(6)];
    streetWebgpuTerrainPassesHot.drawPartialTerrainCellBatch.call(state, draws, true);
    assert.deepEqual(submitted, [0, 3, 6]);
    assert.equal(state.terrainTableBatches.size, 0);
    assert.equal(sourceChecks, 0);
  } finally {
    if (original) globalThis.GPUBufferUsage = original;
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

test("terrain table updates preserve primitive order and separate material rows", () => {
  const mesh = {
    indices: new Uint16Array([2, 4, 3, 2, 3, 4, 5, 4, 3]),
    origin: [0, 0, 0],
  } as TerrainTableInput["mesh"];
  const material = () => ({
    words: new Uint32Array(streetWebgpuLayeredMaterialFloats),
    textures: [],
  });
  const first: TerrainTableInput = {
    mesh,
    first: 0,
    count: 3,
    vertices: {} as GPUBuffer,
    material: material(),
    projected: true,
  };
  const second = { ...first, first: 3, material: material() };
  const plan = planTerrainTable([first, second], tableLimits);
  assert.ok(plan);
  const output = new Uint32Array(6);
  assert.equal(updateTerrainTableIndices(output, plan, [second, first]), 6);
  assert.deepEqual([...output], [3, 4, 5, 0, 2, 1]);
  assert.equal(updateTerrainTableIndices(output, plan, [second]), 3);
  assert.equal(updateTerrainTableIndices(output, plan, [{ ...first, first: 6 }]), undefined);
  assert.equal(
    updateTerrainTableIndices(output, plan, [{ ...first, material: material() }]),
    undefined,
  );
});

test("resident texture banks retain layer addresses for reordered subsets", () => {
  const a = { texture: {} as GPUTexture, mip: 0 };
  const b = { texture: {} as GPUTexture, mip: 0 };
  const resident = { texture: {} as GPUTexture, sources: [b, a], bytes: 8 };
  const words = new Uint32Array(streetWebgpuLayeredMaterialFloats);
  const input: TerrainTableInput = {
    mesh: {} as TerrainTableInput["mesh"],
    first: 0,
    count: 3,
    vertices: {} as GPUBuffer,
    material: { words, textures: [a] },
    projected: false,
  };
  const plan = planTerrainTable([], tableLimits);
  assert.ok(plan);
  plan.banks.push({ width: 1, height: 1, mips: 1, format: "rgba8unorm", textures: [a], bytes: 4 });
  plan.table.push(...words, 0);
  const block = { row: 0, input, atlas: 0, low: 0, high: 2, offset: 0 };
  plan.blocks.push(block, { ...block, offset: 3 });
  plan.textureBytes = 4;
  reuseTerrainTableBanks(plan, [resident], 4);
  assert.equal(plan.banks[0].resident, undefined);
  reuseTerrainTableBanks(plan, [resident], 8);
  assert.equal(plan.banks[0].resident, resident.texture);
  assert.equal(plan.table[words.length], 1);
  assert.equal(plan.textureBytes, 8);
});

test("mixed culling modes keep separate metadata blocks for the same material", () => {
  const first: TerrainTableInput = {
    mesh: {
      indices: new Uint16Array([0, 1, 2, 2, 1, 0]),
      origin: [0, 0, 0],
    } as TerrainTableInput["mesh"],
    first: 0,
    count: 3,
    vertices: {} as GPUBuffer,
    material: { words: new Uint32Array(streetWebgpuLayeredMaterialFloats), textures: [] },
    projected: false,
    singleSided: true,
  };
  const second = { ...first, first: 3, singleSided: false };
  const plan = planTerrainTable([first, second], tableLimits);
  assert.ok(plan);
  assert.equal(plan.blocks.length, 2);
  assert.equal(plan.blocks[0].row, plan.blocks[1].row);
  const output = new Uint32Array(6);
  assert.equal(updateTerrainTableIndices(output, plan, [first, second]), 6);
  assert.deepEqual([...output], [0, 1, 2, 5, 4, 3]);
  const single = planTerrainTable([first], tableLimits);
  assert.ok(single);
  assert.equal(updateTerrainTableIndices(output, single, [second]), undefined);
});

test("road and terrain rows retain shader modes and sampler flags in one table", () => {
  const material = { words: new Uint32Array(streetWebgpuLayeredMaterialFloats), textures: [] };
  const terrain: TerrainTableInput = {
    mesh: { indices: new Uint16Array([0, 1, 2]), origin: [0, 0, 0] } as TerrainTableInput["mesh"],
    vertices: {} as GPUBuffer,
    first: 0,
    count: 3,
    projected: true,
    material,
  };
  const road = {
    ...terrain,
    material: { ...material, mode: layout.roadMode, samplerFlags: layout.clampTintBit },
  };
  const plan = planTerrainTable([terrain, road], tableLimits);
  assert.ok(plan);
  const firstMode = streetWebgpuLayeredMaterialFloats + layout.modeWord;
  assert.equal(plan.table[firstMode], 0);
  assert.equal(
    plan.table[firstMode + streetWebgpuLayeredMaterialFloats + layout.textureWords],
    layout.roadMode | layout.clampTintBit,
  );
});

test("detail atlas rows preserve the source slice when texture banks are reused", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "GPUTextureUsage");
  Object.defineProperty(globalThis, "GPUTextureUsage", {
    configurable: true,
    value: { COPY_SRC: 1 },
  });
  try {
    const texture = {
      usage: 1,
      dimension: "2d",
      width: 4,
      height: 4,
      depthOrArrayLayers: 3,
      sampleCount: 1,
      format: "rgba8unorm",
      mipLevelCount: 1,
    } as GPUTexture;
    const details = [2, 0, 2, 1].map((layer) => ({ texture, layer, mip: 0 }));
    const input: TerrainTableInput = {
      mesh: { indices: new Uint16Array([0, 1, 2]), origin: [0, 0, 0] } as TerrainTableInput["mesh"],
      vertices: {} as GPUBuffer,
      first: 0,
      count: 3,
      projected: false,
      material: {
        words: new Uint32Array(streetWebgpuLayeredMaterialFloats),
        textures: [],
        details,
      },
    };
    const plan = planTerrainTable([input], tableLimits);
    assert.ok(plan);
    const split = planTerrainTable([input], { banks: 2, layersPerBank: 2 });
    assert.deepEqual(
      split?.banks.map(({ textures }) => textures.map((source) => source.layer)),
      [[2, 0], [1]],
    );
    assert.equal(planTerrainTable([input], { banks: 1, layersPerBank: 2 }), undefined);
    const distinctShapes = Array.from({ length: 13 }, (_, i) => ({
      ...input,
      material: {
        words: input.material.words,
        textures: [
          { texture: { ...texture, width: texture.width + i } as GPUTexture, layer: 0, mip: 0 },
        ],
      },
    }));
    assert.equal(planTerrainTable(distinctShapes, { ...tableLimits, banks: 12 }), undefined);
    assert.equal(
      planTerrainTable(distinctShapes, tableLimits)?.banks.length,
      distinctShapes.length,
    );
    assert.deepEqual(
      plan.banks[0].textures.map((source) => source.layer),
      [2, 0, 1],
    );
    const slot = streetWebgpuLayeredMaterialFloats + layout.detailTextureStart;
    assert.deepEqual(plan.table.slice(slot, slot + 4), [0, 1, 0, 2]);
    reuseTerrainTableBanks(
      plan,
      [{ texture, bytes: plan.textureBytes, sources: [details[3], details[0], details[1]] }],
      Infinity,
    );
    assert.deepEqual(plan.table.slice(slot, slot + 4), [1, 2, 1, 0]);
  } finally {
    if (original) Object.defineProperty(globalThis, "GPUTextureUsage", original);
    else Reflect.deleteProperty(globalThis, "GPUTextureUsage");
  }
});

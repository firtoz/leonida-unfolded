import assert from "node:assert/strict";
import { test } from "bun:test";
import { streetWebgpuLayeredMaterialFloats } from "../src/street-webgpu-constants";
import {
  planTerrainTable,
  reuseTerrainTableBanks,
  type TerrainTableInput,
  updateTerrainTableIndices,
} from "../src/street-webgpu-terrain-table";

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
  const plan = planTerrainTable([first, second]);
  assert.ok(plan);
  const output = new Uint32Array(6);
  assert.equal(updateTerrainTableIndices(output, plan.blocks, [second, first]), 6);
  assert.deepEqual([...output], [3, 4, 5, 0, 2, 1]);
  assert.equal(updateTerrainTableIndices(output, plan.blocks, [second]), 3);
  assert.equal(updateTerrainTableIndices(output, plan.blocks, [{ ...first, first: 6 }]), undefined);
  assert.equal(
    updateTerrainTableIndices(output, plan.blocks, [{ ...first, material: material() }]),
    undefined,
  );
});

test("resident texture banks retain layer addresses for reordered subsets", () => {
  const a = { texture: {} as GPUTexture, mip: 0 };
  const b = { texture: {} as GPUTexture, mip: 0 };
  const resident = { texture: {} as GPUTexture, sources: [b, a], bytes: 8 };
  const words = new Uint32Array(streetWebgpuLayeredMaterialFloats);
  const input = { material: { words, textures: [a] } } as TerrainTableInput;
  const plan = planTerrainTable([]);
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

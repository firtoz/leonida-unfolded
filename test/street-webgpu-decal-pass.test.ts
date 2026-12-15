import { expect, test } from "bun:test";
import type { StreetChunk } from "../src/explore/assets/street-mesh";
import type { StreetTextureHandle } from "../src/explore/materials/street-texture-handle";
import type { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";
import type { GpuDiffuse, GpuGeometry } from "../src/explore/webgpu/street-webgpu-resources";
import { drawStaticDecals } from "../src/explore/webgpu/street-webgpu-decal-pass.hot";
import { StreetObjectSpans } from "../src/explore/world/street-world-object-spans.hot";
import type { StreetFrameOverlay } from "../src/explore/world/street-world-frame-types";
import type { Resident, StreetDrawSpan } from "../src/explore/world/street-world-types";

const mesh = {} as StreetChunk;
const gpu = {} as Resident;
const red = {} as StreetTextureHandle;
const blue = {} as StreetTextureHandle;
const diffuse = () => ({ group: {} }) as GpuDiffuse;
function fixture() {
  const spans = new StreetObjectSpans();
  const make = (first: number, texture = red, options: Partial<StreetDrawSpan> = {}) =>
    spans.decal(mesh, gpu, { first, count: 3, ...options } as StreetDrawSpan, texture);
  const draws: [number, number, GPUBindGroup, string][] = [];
  const materials = new Map([
    [red, diffuse()],
    [blue, diffuse()],
  ]);
  let group: GPUBindGroup, pipeline: string;
  let mip = 0,
    resolves = 0,
    geometry = {} as GpuGeometry;
  const pass = {
    drawIndexed(count: number, instances: number, first: number) {
      expect(instances).toBe(1);
      draws.push([first, count, group, pipeline]);
    },
  };
  const preview = {
    staticSpanPass: () => pass,
    mesh: () => geometry,
    hasTextureInput: (texture: StreetTextureHandle) => materials.has(texture),
    textureForDraw: (texture: StreetTextureHandle) => materials.get(texture),
    textureFirstMip: () => mip,
    colorMipMaterial: () => diffuse(),
    surfacePipeline: (surface: string, cull: boolean) => {
      resolves++;
      return surface + (cull ? "-front" : "");
    },
    pipelines: { get: (surface: string) => surface },
    bindInteriorClip: (_: unknown, index: number) => expect(index).toBe(0),
    bindDrawGeometry: (_: unknown, next: string) => (pipeline = next),
    bindDrawSurface: (_: unknown, next: GPUBindGroup, stencil: number) => {
      group = next;
      expect(stencil).toBe(0);
    },
    sceneDraws: { meshes: 0 },
    frame: 1,
    textureInputChangeFrame: 0,
    staticSpanQualityRevision: 0,
  } as unknown as StreetWebgpuPreview;
  const run = (entries: StreetFrameOverlay[], start = 0) =>
    drawStaticDecals(preview, entries, start);
  return {
    run,
    make,
    spans,
    draws,
    preview,
    materials,
    resolves: () => resolves,
    setMip: (value: number) => (mip = value),
    replace: () => (geometry = {} as GpuGeometry),
  };
}

test("ordered decals preserve blend, culling, material and gap boundaries", () => {
  const { make, run, draws, materials, preview } = fixture();
  const front = { frontOnlyDecal: true as const };
  const entries = [
    make(0),
    make(3),
    make(6, blue),
    make(9),
    make(15),
    make(18, red, front),
    make(21, red, { ...front, surfacePalette: true }),
    make(24),
    make(27, red, { singleSided: true }),
  ];
  expect(run(entries)).toBe(9);
  expect(draws.map(([first, count, , pipe]) => [first, count, pipe])).toEqual([
    [0, 6, "decal"],
    [6, 3, "decal"],
    [9, 3, "decal"],
    [15, 3, "decal"],
    [18, 3, "frontDecal-front"],
    [21, 3, "frontPaletteDecal-front"],
    [24, 3, "decal"],
    [27, 3, "decal-front"],
  ]);
  expect(draws[0][2]).toBe(materials.get(red)!.group);
  expect(draws[1][2]).toBe(materials.get(blue)!.group);
  expect(preview.sceneDraws!.meshes).toBe(8);
});

test("decal bindings follow streaming replacements, distance mips and geometry retirement", () => {
  const { make, run, draws, materials, preview, setMip, replace, resolves, spans } = fixture();
  const first = { first: 0, count: 3 } as StreetDrawSpan;
  const item = spans.decal(mesh, gpu, first, red);
  expect(spans.decal(mesh, gpu, first, red)).toBe(item);
  expect(spans.decal(mesh, gpu, first, blue)).not.toBe(item);
  expect(spans.decal(mesh, {} as Resident, first, blue).gpu).not.toBe(gpu);
  const entries = [item, make(3, blue), make(6)];
  expect(run(entries)).toBe(3);
  expect(run(entries)).toBe(3);
  expect(resolves()).toBe(3);
  const other = diffuse();
  materials.set(red, other);
  preview.textureInputChangeFrame = preview.frame;
  expect(run(entries)).toBe(3);
  expect(draws.at(-1)![2]).toBe(other.group);
  expect(resolves()).toBe(5);
  preview.frame++;
  preview.staticSpanQualityRevision++;
  setMip(1);
  expect(run(entries)).toBe(3);
  expect(draws.at(-1)![2]).not.toBe(other.group);
  expect(resolves()).toBe(8);
  Object.defineProperty(preview, "distanceQuality", { value: true });
  setMip(0);
  expect(run(entries)).toBe(3);
  expect(draws.at(-1)![2]).toBe(other.group);
  expect(resolves()).toBe(11);
  replace();
  expect(run(entries)).toBe(3);
  expect(resolves()).toBe(14);
});

test("unready decals and unrelated passes resume at the first unhandled overlay", () => {
  const { make, run, materials, preview, draws } = fixture();
  const entries = [make(0), make(3, blue), make(6)];
  materials.delete(blue);
  expect(run(entries)).toBe(1);
  expect(run(entries, 1)).toBe(0);
  expect(draws).toHaveLength(1);
  materials.set(blue, diffuse());
  expect(run(entries, 1)).toBe(2);
  entries[1] = { ...entries[1], staticDecal: undefined };
  expect(run(entries)).toBe(1);
  expect(run(entries, 1)).toBe(0);
  preview.staticSpanPass = () => false;
  expect(run(entries)).toBe(0);
});

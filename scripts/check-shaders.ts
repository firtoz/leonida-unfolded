// Validate the WGSL that the WebGPU renderer composes, using Naga and Tint.
// The renderer's own setup runs against a stand-in device that records every
// shader module, so no GPU, browser or game files are needed.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import { StreetFrameInspectorTextureReader } from "../src/explore/inspection/street-frame-inspector-texture";
import { createTextureFeedbackPipeline } from "../src/explore/webgpu/street-webgpu-texture-feedback";
import { createTerrainScatterPipeline } from "../src/explore/webgpu/street-webgpu-terrain-scatter";
import { createOceanPipelines } from "../src/explore/webgpu/street-webgpu-ocean";
import { createWaterSelectionPipeline } from "../src/explore/webgpu/street-webgpu-water-selection";
import { createWaterFingerprintPipeline } from "../src/explore/webgpu/street-webgpu-water-fingerprints";
import { createTerrainLipPipeline } from "../src/explore/webgpu/street-webgpu-terrain-lips";
import { StreetWebgpuMeshMap } from "../src/explore/webgpu/street-webgpu-mesh-map";
import { StreetWebgpuSolidDepth } from "../src/explore/webgpu/street-webgpu-occlusion";
import { createOpaqueSelectionPipeline } from "../src/explore/webgpu/street-webgpu-opaque-selection";
import {
  streetWebgpuBindless,
  streetWebgpuCanopyCulling,
} from "../src/explore/webgpu/street-webgpu-constants";
import { StreetWebgpuPreview } from "../src/explore/webgpu/street-webgpu-preview";

const modules = new Map<string, string>();
const sites = new Set<string>();

// Every property and call on the stand-in returns another stand-in.
function standIn(overrides: Record<string, unknown> = {}): any {
  const made = new Map<PropertyKey, unknown>(Object.entries(overrides));
  return new Proxy(function () {}, {
    get(_, key) {
      // Not a promise: awaiting a stand-in must give the stand-in back.
      if (key === "then") return undefined;
      if (key === Symbol.toPrimitive) return () => 0;
      if (key === Symbol.iterator) return function* () {};
      if (!made.has(key)) made.set(key, standIn());
      return made.get(key);
    },
    apply: () => standIn(),
  });
}

const globals = globalThis as Record<string, unknown>;
for (const name of [
  "GPUBufferUsage",
  "GPUTextureUsage",
  "GPUShaderStage",
  "GPUMapMode",
  "GPUColorWrite",
])
  globals[name] ??= standIn();

// The WebGPU default limits, with more sampled textures for the optional paths.
const limits = {
  maxSampledTexturesPerShaderStage: 48,
  maxSamplersPerShaderStage: 16,
  maxStorageBuffersPerShaderStage: 10,
  maxStorageTexturesPerShaderStage: 8,
  maxUniformBuffersPerShaderStage: 12,
  maxBindGroups: 4,
  maxBindingsPerBindGroup: 1000,
  maxTextureDimension2D: 8192,
  maxTextureDimension3D: 2048,
  maxTextureArrayLayers: 256,
  maxBufferSize: 1 << 28,
  maxStorageBufferBindingSize: 1 << 27,
  maxUniformBufferBindingSize: 1 << 16,
  minUniformBufferOffsetAlignment: 256,
  minStorageBufferOffsetAlignment: 256,
  maxColorAttachments: 8,
  maxInterStageShaderVariables: 16,
  maxComputeInvocationsPerWorkgroup: 256,
  maxComputeWorkgroupSizeX: 256,
  maxComputeWorkgroupSizeY: 256,
  maxComputeWorkgroupSizeZ: 64,
  maxComputeWorkgroupStorageSize: 16384,
  maxComputeWorkgroupsPerDimension: 65535,
};
const device = standIn({
  limits,
  features: new Set([
    "texture-compression-bc",
    "depth32float-stencil8",
    streetWebgpuBindless.feature,
    streetWebgpuCanopyCulling.feature,
  ]),
  lost: new Promise(() => {}),
  popErrorScope: async () => null,
  createBuffer({ size }: GPUBufferDescriptor) {
    // Startup kernels initialize small lookup tables before unmapping.
    return standIn({ size, getMappedRange: () => new ArrayBuffer(size) });
  },
  createResourceTable() {
    let slot = 0;
    return standIn({ insert: () => slot++ });
  },
  createShaderModule({ code, label }: GPUShaderModuleDescriptor) {
    sites.add(new Error().stack!.match(/src\/explore\/[^:)]+:\d+/)?.[0] ?? "?");
    if (!modules.has(code)) modules.set(code, label ?? "");
    return standIn({ getCompilationInfo: async () => ({ messages: [] }) });
  },
});
const adapter = standIn({
  limits,
  features: device.features,
  info: {},
  requestDevice: async () => device,
});
const canvas = standIn({ width: 1280, height: 720, getContext: () => standIn() });
Object.defineProperty(navigator, "gpu", {
  configurable: true,
  value: { getPreferredCanvasFormat: () => "bgra8unorm" },
});

// Both texture binding paths compose their own modules.
// The last pass also turns on the renderer review paths that add shaders.
for (const { bindless, review, cones = false, contacts = true } of [
  { bindless: false, review: false, contacts: false },
  { bindless: false, review: false },
  { bindless: true, review: false },
  { bindless: false, review: false, cones: true },
  { bindless: true, review: false, cones: true },
  { bindless: false, review: true },
]) {
  rendererReview.groundContacts = contacts;
  rendererReview.groundCones = cones;
  rendererReview.orderedMeshBatch = review;
  rendererReview.terrainDecalBatch = review;
  rendererReview.terrainOpaqueBatch = review;
  await StreetWebgpuPreview.create(
    canvas,
    (message) => console.warn(message),
    "uncapped",
    adapter,
    bindless,
  );
}
// AA, temporal resolve and occlusion compile during preview setup.
// These remaining passes still compile on first use.
await createOpaqueSelectionPipeline(device);
new StreetWebgpuSolidDepth(device, standIn());
new StreetWebgpuMeshMap(device, canvas, standIn(), standIn());
await createTextureFeedbackPipeline(device);
await createTerrainScatterPipeline(device);
await createOceanPipelines(device);
await createWaterSelectionPipeline(device);
await createWaterFingerprintPipeline(device);
await createTerrainLipPipeline(device);
void new StreetFrameInspectorTextureReader(device)["pipeline"](false, "bgra8unorm");

if (process.argv.includes("--sites")) console.log([...sites].sort().join("\n"));

const tools = [
  { name: "naga", command: (file: string) => ["naga", file] },
  {
    name: "tint",
    command: (file: string) => ["tint", "--format", "wgsl", file, "-o", "/dev/null"],
  },
].filter(({ name }) => {
  if (Bun.which(name)) return true;
  console.warn(`${name} is not on PATH; skipping it.`);
  return false;
});
if (!tools.length) throw Error("Install naga-cli or tint to validate shaders.");

const folder = await mkdtemp(join(tmpdir(), "leonida-wgsl-"));
let failed = 0;
let index = 0;
for (const [code, label] of modules) {
  const file = join(folder, `${String(index++).padStart(2, "0")}.wgsl`);
  await Bun.write(file, code);
  for (const { name, command } of tools) {
    // Naga cannot parse Chrome's experimental extensions; Tint can.
    if (name === "naga" && code.includes("enable chromium_")) continue;
    const run = Bun.spawnSync(command(file));
    if (run.exitCode === 0) continue;
    failed++;
    console.error(`${name} rejected ${file} ${label}\n${run.stderr}${run.stdout}`);
  }
}
const used = tools.map(({ name }) => name).join(" and ");
console.log(`Checked ${modules.size} WGSL modules with ${used}; ${failed} failures.`);
// Keep the composed sources when something needs inspecting.
if (!failed && !process.argv.includes("--keep")) await rm(folder, { recursive: true });
else console.log(`Sources: ${folder}`);
process.exit(failed ? 1 : 0);

import { expect, test } from "bun:test";
import { changedShaderFunctions } from "../src/explore/webgpu/street-webgpu-live-dependencies";
import {
  StreetShaderUpdates,
  currentVariant,
} from "../src/explore/webgpu/street-webgpu-live-shaders";
import { ShaderValues } from "../src/explore/webgpu/street-webgpu-live-values";

const source = `
fn albedo()->f32{ return 1.; }
fn light()->f32{ if (true) {return albedo();} return 0.; }
@fragment fn trail()->@location(0) f32 { return light(); }
@fragment fn sky()->@location(0) f32 { return 0.; }
@vertex fn vert()->@builtin(position) vec4f { return vec4f(0.); }
`;
const change = (n: number) => source.replace("return 1.;", "return " + n + ".;");
const makeKey = () => ({}) as GPURenderPipeline;

test("function changes propagate through nested calls, declarations use all entry points", () => {
  expect(changedShaderFunctions(source, change(2))).toEqual(new Set(["albedo", "light", "trail"]));
  expect(
    changedShaderFunctions(source, source.replace("return 1.;", "// changed }\nreturn 1.;")),
  ).toEqual(new Set(["albedo", "light", "trail"]));
  expect(changedShaderFunctions(source, "const a=4.;" + source)).toBeUndefined();
  expect(
    changedShaderFunctions(source, source.replace("albedo()", "albedo(arg:f32)")),
  ).toBeUndefined();
  expect(changedShaderFunctions(source, source + " /* block */")).toBeUndefined();
});

function harness(
  compile: (desc: GPURenderPipelineDescriptor) => Promise<GPURenderPipeline> = async () =>
    makeKey(),
) {
  const pipelines = new WeakMap<GPURenderPipeline, GPURenderPipeline>();
  const modules = new WeakMap<GPUShaderModule, GPUShaderModule>();
  const shader = {} as GPUShaderModule;
  const calls: GPURenderPipelineDescriptor[] = [];
  let depth = 0,
    redraws = 0;
  const device = {
    pushErrorScope() {
      depth++;
    },
    async popErrorScope() {
      depth--;
      return null;
    },
    createShaderModule({ code }: GPUShaderModuleDescriptor) {
      return {
        label: code,
        getCompilationInfo: async () => {
          expect(depth).toBe(0);
          return {
            messages:
              code === "bad" ? [{ type: "error", lineNum: 3, linePos: 2, message: "invalid" }] : [],
          };
        },
      };
    },
    createRenderPipelineAsync(d: GPURenderPipelineDescriptor) {
      calls.push(d);
      return compile(d);
    },
  } as unknown as GPUDevice;
  const live = new StreetShaderUpdates<string>(device, pipelines, modules);
  live.record(shader, "local", source, (s) => s);
  live.onCommit = () => redraws++;
  function add(entryPoint = "trail") {
    const key = makeKey();
    live.descriptors.set(key, {
      layout: "auto",
      vertex: { module: shader, entryPoint: "vert" },
      fragment: { module: shader, entryPoint, targets: [] },
    });
    return key;
  }
  return { device, live, shader, add, calls, pipelines, modules, redraws: () => redraws };
}

test("edits replace only dependent pipelines and shader rejection keeps the last good scene", async () => {
  const h = harness(),
    a = h.add(),
    b = h.add("sky");
  expect(await h.live.update(change(2))).toBe(1);
  const good = h.pipelines.get(a);
  expect(good).toBeDefined();
  expect(h.live.descriptors.inspection.get(good!)?.fragment?.module).toBe(h.modules.get(h.shader));
  expect(h.live.descriptors.get(a)?.fragment?.module).toBe(h.shader);
  expect(h.pipelines.has(b)).toBeFalse();
  expect(h.calls.length).toBe(1);
  expect(h.modules.get(h.shader)?.label).toBe(change(2));
  await expect(h.live.update("bad")).rejects.toThrow("3:2 invalid");
  expect(h.pipelines.get(a)).toBe(good);
  expect(h.modules.get(h.shader)?.label).toBe(change(2));
  expect(h.redraws()).toBe(1);
  expect(await h.live.update(change(2))).toBeUndefined();
  expect(await h.live.update(source)).toBe(1);
  expect(h.pipelines.get(a)).not.toBe(good);
});

test("one failed pipeline cannot publish a partial revision", async () => {
  let ok = true;
  const h = harness(async (d) => {
    if (!ok && d.fragment?.entryPoint === "sky") throw Error("wrong layout");
    return makeKey();
  });
  const a = h.add(),
    b = h.add("sky");
  await h.live.update(change(2));
  const good = h.pipelines.get(a);
  ok = false;
  await expect(h.live.update("const a=0.;" + source)).rejects.toThrow("wrong layout");
  expect(h.pipelines.get(a)).toBe(good);
  expect(h.pipelines.has(b)).toBeFalse();
  expect(h.modules.get(h.shader)?.label).toBe(change(2));
  expect(h.redraws()).toBe(1);
});

test("a variant that streamed in during an edit joins the same publication", async () => {
  const start = Promise.withResolvers<void>(),
    wait = Promise.withResolvers<GPURenderPipeline>();
  const h = harness(async () => {
    start.resolve();
    return wait.promise;
  });
  const a = h.add(),
    done = h.live.update(change(2));
  await start.promise;
  const b = h.add();
  expect(h.pipelines.has(a)).toBeFalse();
  const compiled = makeKey();
  wait.resolve(compiled);
  expect(await done).toBe(2);
  expect(h.calls.length).toBe(2);
  expect(h.pipelines.get(a)).toBe(compiled);
  expect(h.pipelines.get(b)).toBe(compiled);
  expect(h.redraws()).toBe(1);
});

test("stale and disposed updates cannot replace a newer revision", async () => {
  for (const dispose of [false, true]) {
    const start = Promise.withResolvers<void>(),
      wait = Promise.withResolvers<GPURenderPipeline>();
    const h = harness(async (d) => {
      if (d.vertex.module.label === change(2)) {
        start.resolve();
        return wait.promise;
      }
      return makeKey();
    });
    const a = h.add(),
      first = h.live.update(change(2));
    await start.promise;
    if (dispose) h.live.dispose();
    else await h.live.update(change(3));
    const old = makeKey();
    wait.resolve(old);
    await first;
    expect(h.pipelines.get(a)).not.toBe(old);
    expect(h.modules.get(h.shader)?.label).toBe(dispose ? undefined : change(3));
    expect(h.redraws()).toBe(dispose ? 0 : 1);
  }
});

test("editing marked floats reuses identical code, conflicting values cannot leak across modules", () => {
  const a = new ShaderValues(),
    b = new ShaderValues();
  expect(a.apply("return /* @live.x */ 0.5;")).toBe(b.apply("return /* @live.x */ -2.1e-1f;"));
  expect(a.data[0]).toBe(0.5);
  expect(b.data[0]).toBe(Math.fround(-0.21));
  expect(b.changed(a)).toBeTrue();
  expect(() => a.apply("return /* @live.x */ 0.7;")).toThrow("@live.x");
  expect(() => a.apply("return /* @live.y */ 1e99;")).toThrow("@live.y");
});
test("a superseded edit skips the older work still waiting on GPU slots", async () => {
  let released = 0;
  const old = Promise.withResolvers<GPURenderPipeline>();
  const first = Promise.withResolvers<void>();
  const h = harness(async (d) => {
    if (d.vertex.module.label === change(2)) {
      released++;
      first.resolve();
      return old.promise;
    }
    return makeKey();
  });
  for (let i = 0; i < 18; i++) h.add();
  const previous = h.live.update(change(2));
  await first.promise;
  const started = released;
  const next = h.live.update(change(3));
  old.resolve(makeKey());
  await previous;
  expect(await next).toBe(18);
  expect(released).toBe(started);
  expect(h.redraws()).toBe(1);
});

test("a streamed descriptor is stale if either of its stages was edited", () => {
  const original = {} as GPUShaderModule,
    fragment = {} as GPUShaderModule;
  const shaders = new WeakMap<GPUShaderModule, GPUShaderModule>();
  const d: GPURenderPipelineDescriptor = {
    layout: "auto",
    vertex: { module: original },
    fragment: { module: fragment, targets: [] },
  };
  expect(currentVariant(d, d, shaders)).toBeTrue();
  const next = {} as GPUShaderModule;
  shaders.set(fragment, next);
  expect(currentVariant(d, d, shaders)).toBeFalse();
  const updated = { ...d, fragment: { ...d.fragment!, module: next } };
  expect(currentVariant(d, updated, shaders)).toBeTrue();
  shaders.set(original, next);
  expect(currentVariant(d, updated, shaders)).toBeFalse();
});

// Development only. Keep the handles used by draws stable, stage each
// module and its compiled variants, and publish the new set in one turn.
import { streetWebgpuStartupCompiler } from "./street-webgpu-startup";
import { ShaderValues, editingShaders } from "./street-webgpu-live-values";
import { changedShaderFunctions } from "./street-webgpu-live-dependencies";
import { livePipelines } from "./street-webgpu-live-bindings.hot";

const liveModules = import.meta.hot ? new WeakMap<GPUShaderModule, GPUShaderModule>() : undefined;

function descriptorWith(
  source: GPURenderPipelineDescriptor,
  modules: WeakMap<GPUShaderModule, GPUShaderModule>,
) {
  const vertex = modules.get(source.vertex.module);
  const fragment = source.fragment && modules.get(source.fragment.module);
  if (!vertex && !fragment) return source;
  return {
    ...source,
    vertex: vertex ? { ...source.vertex, module: vertex } : source.vertex,
    fragment: fragment ? { ...source.fragment!, module: fragment } : source.fragment,
  };
}

export function currentDescriptor(source: GPURenderPipelineDescriptor) {
  return liveModules ? descriptorWith(source, liveModules) : source;
}

export function currentVariant(
  source: GPURenderPipelineDescriptor,
  compiled: GPURenderPipelineDescriptor,
  modules = liveModules,
) {
  const now = modules ? descriptorWith(source, modules) : source;
  return (
    now.vertex.module === compiled.vertex.module &&
    now.fragment?.module === compiled.fragment?.module
  );
}

type Recipe<T> = { label: string; code: string; compose: (source: T) => string };

// Variants are derived from stable descriptors. Inspection, on the
// other hand, receives the actual pipeline bound in a captured frame.
class SceneDescriptors extends Map<GPURenderPipeline, GPURenderPipelineDescriptor> {
  readonly inspection = new WeakMap<GPURenderPipeline, GPURenderPipelineDescriptor>();
  override set(key: GPURenderPipeline, descriptor: GPURenderPipelineDescriptor) {
    this.inspection.set(key, currentDescriptor(descriptor));
    return super.set(key, descriptor);
  }
}

export class StreetShaderUpdates<T> {
  values = editingShaders ? new ShaderValues() : undefined;
  readonly descriptors = new SceneDescriptors();
  private readonly recipes = new Map<GPUShaderModule, Recipe<T>>();
  private pending?: AbortController;
  private disposed = false;
  onCommit?: () => void;
  private readonly compile;
  constructor(
    private readonly device: GPUDevice,
    private readonly pipelines = livePipelines!,
    private readonly modules = liveModules!,
  ) {
    this.compile = streetWebgpuStartupCompiler(device);
  }
  record(module: GPUShaderModule, label: string, code: string, compose: (source: T) => string) {
    this.recipes.set(module, { label, code, compose });
  }
  dispose() {
    this.disposed = true;
    this.pending?.abort();
    this.onCommit = undefined;
    this.descriptors.clear();
    this.recipes.clear();
  }
  private async validated(label: string, code: string) {
    this.device.pushErrorScope("validation");
    let module: GPUShaderModule;
    let validation: Promise<GPUError | null>;
    try {
      module = this.device.createShaderModule({ label, code });
    } finally {
      // Pop before yielding. Avoid capturing any errors from the running scene.
      validation = this.device.popErrorScope();
    }
    const [info, error] = await Promise.all([module.getCompilationInfo(), validation]);
    const issue = info.messages.find((m) => m.type === "error");
    if (issue) throw Error(`${label} · WGSL ${issue.lineNum}:${issue.linePos} ${issue.message}`);
    if (error) throw Error(error.message);
    return module;
  }
  async update(source: T) {
    if (this.disposed) return;
    this.pending?.abort();
    const controller = (this.pending = new AbortController());
    const cancelled = () => controller.signal.aborted;
    const values = this.values ? new ShaderValues() : undefined;
    const staged = new WeakMap<GPUShaderModule, GPUShaderModule>();
    const changes = new Map<
      GPUShaderModule,
      { code: string; module: GPUShaderModule; affected?: Set<string> }
    >();
    const needsUpdate = (stage: GPUProgrammableStage) => {
      const edit = changes.get(stage.module);
      return edit && (!stage.entryPoint || !edit.affected || edit.affected.has(stage.entryPoint));
    };
    await Promise.all(
      Array.from(this.recipes, async ([key, recipe]) => {
        const raw = recipe.compose(source);
        const code = values ? values.apply(raw) : raw;
        if (code === recipe.code) return;
        const module = await this.validated(recipe.label, code);
        staged.set(key, module);
        changes.set(key, { code, module, affected: changedShaderFunctions(recipe.code, code) });
      }),
    );
    if (cancelled() || (!changes.size && !values?.changed(this.values!))) return;
    const replacements = new Map<GPURenderPipeline, GPURenderPipeline>();
    // New variants can become resident while compilation is in flight.
    // Drain those too before changing what the next frame will bind.
    const seen = new Set<GPURenderPipeline>();
    for (;;) {
      const work: Promise<void>[] = [];
      for (const [key, original] of this.descriptors) {
        if (seen.has(key)) continue;
        seen.add(key);
        if (
          !needsUpdate(original.vertex) &&
          (!original.fragment || !needsUpdate(original.fragment))
        )
          continue;
        const next = descriptorWith(descriptorWith(original, staged), this.modules);
        work.push(
          this.compile(next, controller.signal).then((p) => {
            this.descriptors.inspection.set(p, next);
            replacements.set(key, p);
          }),
        );
      }
      if (!work.length) break;
      try {
        await Promise.all(work);
      } catch (error) {
        if (cancelled()) return;
        controller.abort();
        throw error;
      }
      if (cancelled()) return;
      if (seen.size === this.descriptors.size) break;
    }
    if (values && values.changed(this.values!)) values.write(this.device);
    this.values = values;
    for (const [key, next] of changes) {
      this.recipes.get(key)!.code = next.code;
      this.modules.set(key, next.module);
    }
    for (const [original, compiled] of replacements) this.pipelines.set(original, compiled);
    this.onCommit?.();
    return replacements.size;
  }
}

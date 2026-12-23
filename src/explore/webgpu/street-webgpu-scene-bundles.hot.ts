import { streetSceneFormats } from "./street-webgpu-scene-attachments.hot";
import { livePipeline } from "./street-webgpu-live-bindings.hot";
import type { StreetOpaqueSelection } from "./street-webgpu-opaque-selection.hot";
import {
  streetWebgpuDepthFormat,
  streetWebgpuOpaqueSelection,
  streetWebgpuSceneBundle,
} from "./street-webgpu-constants";

import type { StreetOpaqueBlock } from "./street-webgpu-resources";

type SceneSlot = 0 | 1 | 2 | 3;

// Only expose operations the opaque pass can record and compare. New slots,
// offsets or draw arguments must also be part of the replay check.
export interface StreetScenePass {
  setPipeline(pipeline: GPURenderPipeline): void;
  setBindGroup(slot: SceneSlot, group: GPUBindGroup): void;
  setVertexBuffer(slot: SceneSlot, buffer: GPUBuffer): void;
  setIndexBuffer(buffer: GPUBuffer, format: GPUIndexFormat): void;
  setStencilReference(reference: number): void;
  drawIndexed(
    count: number,
    instanceCount?: number,
    firstIndex?: number,
    baseVertex?: number,
    firstInstance?: number,
  ): void;
  drawIndexedIndirect?(buffer: GPUBuffer, offset: number): void;
  readonly selectsOpaque?: boolean;
  drawOpaqueBlock?(block: StreetOpaqueBlock, requireSelection?: boolean): boolean | void;
  draw(count: number): void;
  end(): void;
}

// Store the effective bindings, including those carried between meshes.
// Fixed fields avoid allocating and walking two slot arrays per draw.
class SceneDraw {
  pipeline?: GPURenderPipeline;
  camera?: GPUBindGroup;
  material?: GPUBindGroup;
  layers?: GPUBindGroup;
  shadows?: GPUBindGroup;
  vertex0?: GPUBuffer;
  vertex1?: GPUBuffer;
  vertex2?: GPUBuffer;
  vertex3?: GPUBuffer;
  indices?: GPUBuffer;
  format?: GPUIndexFormat;
  block?: StreetOpaqueBlock;
  indirect?: GPUBuffer;
  offset = 0;
  count = 0;
  instanceCount = 1;
  firstIndex = 0;
  baseVertex = 0;
  firstInstance = 0;

  matches(draw: SceneDraw) {
    return (
      this.pipeline === draw.pipeline &&
      this.indices === draw.indices &&
      this.format === draw.format &&
      this.block === draw.block &&
      this.indirect === draw.indirect &&
      (this.indirect
        ? this.offset === draw.offset
        : this.block ||
          (this.count === draw.count &&
            this.instanceCount === draw.instanceCount &&
            this.firstIndex === draw.firstIndex &&
            this.baseVertex === draw.baseVertex &&
            this.firstInstance === draw.firstInstance)) &&
      this.camera === draw.camera &&
      this.material === draw.material &&
      this.layers === draw.layers &&
      this.shadows === draw.shadows &&
      this.vertex0 === draw.vertex0 &&
      this.vertex1 === draw.vertex1 &&
      this.vertex2 === draw.vertex2 &&
      this.vertex3 === draw.vertex3
    );
  }

  copy(draw: SceneDraw) {
    this.pipeline = draw.pipeline;
    this.indices = draw.indices;
    this.format = draw.format;
    this.block = draw.block;
    this.indirect = draw.indirect;
    this.offset = draw.offset;
    this.count = draw.count;
    this.instanceCount = draw.instanceCount;
    this.firstIndex = draw.firstIndex;
    this.baseVertex = draw.baseVertex;
    this.firstInstance = draw.firstInstance;
    this.camera = draw.camera;
    this.material = draw.material;
    this.layers = draw.layers;
    this.shadows = draw.shadows;
    this.vertex0 = draw.vertex0;
    this.vertex1 = draw.vertex1;
    this.vertex2 = draw.vertex2;
    this.vertex3 = draw.vertex3;
  }

  bind(pass: GPURenderBundleEncoder | GPURenderPassEncoder, previous?: SceneDraw) {
    const head = this.block?.draws[0];
    const pipeline = head?.pipeline ?? this.pipeline;
    const material = head?.group ?? this.material;
    if (pipeline !== previous?.pipeline)
      pass.setPipeline(import.meta.hot ? livePipeline(pipeline!) : pipeline!);
    if (this.camera && this.camera !== previous?.camera) pass.setBindGroup(0, this.camera);
    if (material && material !== previous?.material) pass.setBindGroup(1, material);
    if (this.layers && this.layers !== previous?.layers) pass.setBindGroup(2, this.layers);
    if (this.shadows && this.shadows !== previous?.shadows) pass.setBindGroup(3, this.shadows);
    if (this.vertex0 && this.vertex0 !== previous?.vertex0) pass.setVertexBuffer(0, this.vertex0);
    if (this.vertex1 && this.vertex1 !== previous?.vertex1) pass.setVertexBuffer(1, this.vertex1);
    if (this.vertex2 && this.vertex2 !== previous?.vertex2) pass.setVertexBuffer(2, this.vertex2);
    if (this.vertex3 && this.vertex3 !== previous?.vertex3) pass.setVertexBuffer(3, this.vertex3);
    if (this.indices && (this.indices !== previous?.indices || this.format !== previous?.format))
      pass.setIndexBuffer(this.indices, this.format!);
  }

  encode(pass: GPURenderBundleEncoder | GPURenderPassEncoder, previous?: SceneDraw) {
    this.bind(pass, previous);
    if (this.block) {
      const draws = this.block.draws;
      for (let i = 0; i < draws.length; i++) {
        const draw = draws[i];
        if (i) {
          const prior = draws[i - 1];
          if (prior.pipeline !== draw.pipeline)
            pass.setPipeline(import.meta.hot ? livePipeline(draw.pipeline) : draw.pipeline);
          if (prior.group !== draw.group) pass.setBindGroup(1, draw.group);
        }
        if (this.indirect)
          pass.drawIndexedIndirect(
            this.indirect,
            this.offset + i * streetWebgpuOpaqueSelection.commandBytes,
          );
        else pass.drawIndexed(draw.count, 1, draw.first, 0, draw.tableSlot);
      }
      return;
    }
    if (this.indirect) return pass.drawIndexedIndirect(this.indirect, this.offset);
    pass.drawIndexed(
      this.count,
      this.instanceCount,
      this.firstIndex,
      this.baseVertex,
      this.firstInstance,
    );
  }
}

const emptyDraw = new SceneDraw();

// Stencil is dynamic render pass state. Keep its changes in draw order,
// including the reset when the opaque pass resumes after a depth sample.
export class StreetRecordedPass {
  private readonly groups: { reference: number; bundles: GPURenderBundle[] }[] = [];

  get empty() {
    return this.groups.length === 0;
  }

  append(reference: number, bundles: GPURenderBundle[]) {
    const last = this.groups.at(-1);
    if (last?.reference === reference) last.bundles.push(...bundles);
    else this.groups.push({ reference, bundles: bundles.slice() });
  }

  draw(pass: GPURenderPassEncoder) {
    for (const group of this.groups) {
      pass.setStencilReference(group.reference);
      pass.executeBundles(group.bundles);
    }
    pass.end();
  }
}

class SceneRun {
  readonly draws: SceneDraw[] = [];
  bundle?: GPURenderBundle;
  // Keep a separate run for each occurrence of an index buffer in the pass.
  frame = 0;
  last: SceneRun = this;
  next?: SceneRun;

  visit(frame: number) {
    if (this.frame !== frame) {
      this.frame = frame;
      this.last = this;
    } else {
      this.last.next ??= new SceneRun();
      this.last = this.last.next;
    }
    return this.last;
  }

  encode(pass: GPURenderBundleEncoder | GPURenderPassEncoder, previous?: SceneDraw) {
    for (const draw of this.draws) {
      draw.encode(pass, previous);
      previous = draw;
    }
    return previous;
  }
}

// Index buffers locate candidate runs even when nearby objects enter or
// leave the view. The live painter still selects every visible draw. Replay
// requires an exact match of all resolved bindings and draw arguments.
export class StreetSceneBundles implements StreetScenePass {
  private readonly runs = new Map<GPUBuffer, SceneRun>();
  private readonly state = new SceneDraw();
  private readonly pending: GPURenderBundle[] = [];
  private pass?: GPURenderPassEncoder;
  private current?: SceneRun;
  private previous?: SceneDraw;
  private priorIndices?: GPUBuffer;
  private frame = 0;
  private drawIndex = 0;
  private reference = 0;
  private changed = false;
  private readonly descriptor: GPURenderBundleEncoderDescriptor & {
    usesResourceTable?: boolean;
  };

  constructor(
    private readonly device: GPUDevice,
    readonly format: GPUTextureFormat,
    readonly usesResourceTable = false,
  ) {
    this.descriptor = {
      colorFormats: streetSceneFormats(format),
      depthStencilFormat: streetWebgpuDepthFormat,
    };
    if (usesResourceTable) this.descriptor.usesResourceTable = true;
  }

  private selection?: StreetOpaqueSelection;
  private recording?: StreetRecordedPass;

  get selectsOpaque() {
    return Boolean(this.selection);
  }

  begin(
    pass: GPURenderPassEncoder,
    selection?: StreetOpaqueSelection,
    recording?: StreetRecordedPass,
  ) {
    this.selection = selection;
    this.recording = recording;
    this.pass = pass;
    this.frame++;
    this.reference = 0;
    this.state.copy(emptyDraw);
    return this;
  }

  setPipeline(pipeline: GPURenderPipeline) {
    this.state.pipeline = pipeline;
  }

  setBindGroup(slot: SceneSlot, group: GPUBindGroup) {
    if (slot === 0) this.state.camera = group;
    else if (slot === 1) this.state.material = group;
    else if (slot === 2) this.state.layers = group;
    else this.state.shadows = group;
  }

  setVertexBuffer(slot: SceneSlot, buffer: GPUBuffer) {
    if (slot === 0) this.state.vertex0 = buffer;
    else if (slot === 1) this.state.vertex1 = buffer;
    else if (slot === 2) this.state.vertex2 = buffer;
    else this.state.vertex3 = buffer;
  }

  setIndexBuffer(buffer: GPUBuffer, format: GPUIndexFormat) {
    this.state.indices = buffer;
    this.state.format = format;
  }

  setStencilReference(reference: number) {
    // Stencil references belong to the render pass, outside the bundles.
    if (this.reference === reference) return;
    this.finishBatch();
    this.pass!.setStencilReference(reference);
    this.reference = reference;
  }

  drawIndexed(count: number, instanceCount = 1, firstIndex = 0, baseVertex = 0, firstInstance = 0) {
    const state = this.state;
    state.block = undefined;
    state.indirect = undefined;
    state.count = count;
    state.instanceCount = instanceCount;
    state.firstIndex = firstIndex;
    state.baseVertex = baseVertex;
    state.firstInstance = firstInstance;
    this.record(state);
  }

  drawIndexedIndirect(buffer: GPUBuffer, offset: number) {
    // A bundle retains the address. Compute updates its arguments before
    // every execution, including frames in which visibility falls to zero.
    const state = this.state;
    state.block = undefined;
    state.indirect = buffer;
    state.offset = offset;
    this.record(state);
  }

  drawOpaqueBlock(block: StreetOpaqueBlock, requireSelection = false) {
    // The caller establishes the bindings left by the final draw. Collapse
    // the comparison and cache lookup to one operation for this immutable run.
    const state = this.state;
    const selection = this.selection;
    const first = selection?.count === 0;
    const offset = selection?.reserve(block);
    if (requireSelection && offset === undefined) return false;
    if (offset !== undefined && first) {
      // Commit all earlier draws, reduce exactly this frame's depth, and
      // carry logical bindings into a fresh native pass (including stencil).
      this.finishBatch();
      this.pass!.end();
      this.pass = selection!.resume();
      this.previous = undefined;
      if (this.reference) this.pass.setStencilReference(this.reference);
    }
    state.indirect = offset !== undefined ? selection!.commands : undefined;
    state.offset = offset ?? 0;
    state.block = block;
    this.record(state);
    return true;
  }

  private record(state: SceneDraw) {
    const indices = state.indices!;
    if (this.priorIndices !== indices || !this.current) {
      // Rejoin a previously recorded run after an insertion or removal.
      // Ignore short runs to avoid accumulating one boundary per mesh.
      const candidate = this.runs.get(indices);
      if (
        !this.current ||
        this.drawIndex >=
          (this.recording
            ? streetWebgpuSceneBundle.retainedDraws
            : streetWebgpuSceneBundle.targetDraws) ||
        (candidate && candidate.draws.length >= streetWebgpuSceneBundle.minimumDraws)
      ) {
        if (this.current) this.flush();
        const run = candidate ?? new SceneRun();
        if (!candidate) this.runs.set(indices, run);
        this.current = run.visit(this.frame);
      }
      this.priorIndices = indices;
    }
    const draw = (this.current!.draws[this.drawIndex++] ??= new SceneDraw());
    if (!draw.matches(state)) {
      draw.copy(state);
      this.changed = true;
    }
  }

  draw(count: number) {
    this.finishBatch();
    const pass = this.pass!;
    // The sky pass supplies its own bindings after the final opaque block.
    this.state.block = undefined;
    if (this.recording) {
      const encoder = this.device.createRenderBundleEncoder(this.descriptor);
      encoder.setPipeline(
        import.meta.hot ? livePipeline(this.state.pipeline!) : this.state.pipeline!,
      );
      encoder.setBindGroup(0, this.state.camera!);
      encoder.draw(count);
      this.recording.append(this.reference, [encoder.finish()]);
    }
    this.state.bind(pass, this.previous);
    pass.draw(count);
    this.previous = undefined;
  }

  private flush() {
    if (!this.drawIndex) return;
    const run = this.current!;
    const length = this.drawIndex;
    const pass = this.pass!;
    // A retained pass must include short and changed runs on its first
    // frame. Otherwise wait for a second identical use before recording.
    const changed = this.changed || length !== run.draws.length;
    if (!this.recording && (changed || length < streetWebgpuSceneBundle.minimumDraws)) {
      this.submit();
      run.draws.length = length;
      run.bundle = undefined;
      this.previous = run.encode(pass, this.previous);
    } else {
      if (!run.bundle || changed) {
        run.draws.length = length;
        const encoder = this.device.createRenderBundleEncoder(this.descriptor);
        run.encode(encoder);
        run.bundle = encoder.finish();
      }
      this.pending.push(run.bundle);
    }
    this.current = undefined;
    this.drawIndex = 0;
    this.changed = false;
  }

  private submit() {
    if (this.pending.length) {
      // Executing bundles clears the native pipeline and resource bindings.
      this.recording?.append(this.reference, this.pending);
      this.pass!.executeBundles(this.pending);
      this.pending.length = 0;
      this.previous = undefined;
    }
  }

  private finishBatch() {
    this.flush();
    this.submit();
  }

  end() {
    this.finishBatch();
    this.pass!.end();
    this.selection?.finish();
    this.selection = undefined;
    this.recording = undefined;
    this.pass = undefined;
    this.previous = undefined;
    this.priorIndices = undefined;
    // Drop all references to runs no longer represented in this pass.
    for (const [index, run] of this.runs) {
      if (run.frame !== this.frame) this.runs.delete(index);
      else run.last.next = undefined;
    }
  }
}

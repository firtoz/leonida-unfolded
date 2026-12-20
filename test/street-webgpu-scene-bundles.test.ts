import { expect, test } from "bun:test";
import type { StreetOpaqueBlock } from "../src/explore/webgpu/street-webgpu-resources";
import {
  StreetSceneBundles,
  StreetRecordedPass,
  type StreetScenePass,
} from "../src/explore/webgpu/street-webgpu-scene-bundles.hot";
import type { StreetOpaqueSelection } from "../src/explore/webgpu/street-webgpu-opaque-selection.hot";
import {
  streetWebgpuOpaqueSelection,
  streetWebgpuSceneBundle,
} from "../src/explore/webgpu/street-webgpu-constants";

// Track the effective state of each draw. Executing a bundle resets the native
// pass's bindings, but does not reset its stencil reference.
class Trace {
  pipeline?: GPURenderPipeline;
  groups: GPUBindGroup[] = [];
  vertices: GPUBuffer[] = [];
  indices?: GPUBuffer;
  format?: GPUIndexFormat;
  reference = 0;
  draws: unknown[][] = [];
  executed = 0;
  ended = false;
  setPipeline(pipeline: GPURenderPipeline) {
    this.pipeline = pipeline;
  }
  setBindGroup(slot: number, group: GPUBindGroup) {
    this.groups[slot] = group;
  }
  setVertexBuffer(slot: number, buffer: GPUBuffer) {
    this.vertices[slot] = buffer;
  }
  setIndexBuffer(buffer: GPUBuffer, format: GPUIndexFormat) {
    this.indices = buffer;
    this.format = format;
  }
  setStencilReference(reference: number) {
    this.reference = reference;
  }
  drawIndexed(count: number, instances = 1, first = 0, base = 0, start = 0) {
    this.draws.push([
      this.reference,
      this.pipeline,
      this.groups.slice(),
      this.vertices.slice(),
      this.indices,
      this.format,
      count,
      instances,
      first,
      base,
      start,
    ]);
  }
  drawIndexedIndirect(buffer: GPUBuffer, offset: number) {
    this.draws.push([
      this.reference,
      this.pipeline,
      this.groups.slice(),
      this.vertices.slice(),
      this.indices,
      this.format,
      buffer,
      offset,
    ]);
  }
  draw(count: number) {
    this.draws.push([
      this.reference,
      this.pipeline,
      this.groups.slice(),
      this.vertices.slice(),
      this.indices,
      this.format,
      count,
    ]);
  }
  drawOpaqueBlock(block: StreetOpaqueBlock) {
    for (const d of block.draws) {
      this.setPipeline(d.pipeline);
      this.setBindGroup(1, d.group);
      this.drawIndexed(d.count, 1, d.first, 0, d.tableSlot);
    }
  }
  finish() {
    return this.draws;
  }
  executeBundles(bundles: unknown[][][]) {
    for (const bundle of bundles) {
      for (const draw of bundle) this.draws.push([this.reference, ...draw.slice(1)]);
      this.executed += bundle.length;
    }
    this.pipeline = this.indices = this.format = undefined;
    this.groups = [];
    this.vertices = [];
  }
  end() {
    this.ended = true;
  }
}

function setup(usesResourceTable = false) {
  let built = 0;
  const device = {
    createRenderBundleEncoder(descriptor: { usesResourceTable?: boolean }) {
      expect(descriptor.usesResourceTable).toBe(usesResourceTable || undefined);
      built++;
      return new Trace();
    },
  } as unknown as GPUDevice;
  const bundles = new StreetSceneBundles(device, "bgra8unorm", usesResourceTable);
  return (paint: (pass: StreetScenePass) => void) => {
    const expected = new Trace();
    paint(expected);
    const actual = new Trace();
    paint(bundles.begin(actual as unknown as GPURenderPassEncoder));
    expect(actual.draws).toEqual(expected.draws);
    expect(actual.ended).toBeTrue();
    return { built, executed: actual.executed };
  };
}

const resources = (label: string) => ({
  pipeline: { label } as GPURenderPipeline,
  group: { label } as GPUBindGroup,
  buffer: { label } as GPUBuffer,
});
const ordinary = resources("ordinary");
const alternate = resources("alternate");
const sky = resources("sky");
function bind(pass: StreetScenePass) {
  pass.setPipeline(ordinary.pipeline);
  pass.setBindGroup(0, ordinary.group);
  pass.setBindGroup(3, alternate.group);
  pass.setVertexBuffer(0, ordinary.buffer);
  pass.setIndexBuffer(ordinary.buffer, "uint32");
}

test("a recorded scene includes new, shortened and restencilled runs and the sky", () => {
  const device = { createRenderBundleEncoder: () => new Trace() } as unknown as GPUDevice;
  const batches = new StreetSceneBundles(device, "bgra8unorm");
  const snapshots: { scene: StreetRecordedPass; expected: unknown[][] }[] = [];
  for (const count of [5, 1, 1, 6]) {
    const scene = new StreetRecordedPass();
    const trace = new Trace();
    const pass = batches.begin(trace as unknown as GPURenderPassEncoder, undefined, scene);
    bind(pass);
    pass.setStencilReference(4);
    for (let i = 0; i < count; i++) pass.drawIndexed(6, 2, i * 6);
    pass.setStencilReference(32);
    pass.setIndexBuffer(alternate.buffer, "uint16");
    pass.drawIndexedIndirect(ordinary.buffer, 20);
    pass.setStencilReference(0);
    pass.setPipeline(sky.pipeline);
    pass.setBindGroup(0, sky.group);
    pass.draw(3);
    pass.end();
    expect(trace.draws).toHaveLength(count + 2);
    // Sky consumes just its own pipeline, camera and vertex count.
    const last = trace.draws.at(-1)!;
    expect([last[0], last[1], (last[2] as GPUBindGroup[])[0], last[6]]).toEqual([
      0,
      sky.pipeline,
      sky.group,
      3,
    ]);
    snapshots.push({ scene, expected: trace.draws });
  }
  for (const { scene, expected } of snapshots) {
    const replay = new Trace();
    scene.draw(replay as unknown as GPURenderPassEncoder);
    expect(replay.ended).toBeTrue();
    expect(replay.draws.slice(0, -1)).toEqual(expected.slice(0, -1));
    expect(replay.draws.at(-1)).toEqual([
      0,
      sky.pipeline,
      [sky.group],
      [],
      undefined,
      undefined,
      3,
    ]);
  }
});

test("scene bundles preserve draw order across stencil, sky and command block boundaries", () => {
  const run = setup();
  const { minimumDraws, targetDraws } = streetWebgpuSceneBundle;
  function paint(pass: StreetScenePass) {
    bind(pass);
    pass.setStencilReference(4);
    for (let i = 0; i < targetDraws + minimumDraws; i++) {
      pass.setBindGroup(1, i % 2 ? ordinary.group : alternate.group);
      pass.drawIndexed(6, 1, i * 6);
    }
    pass.setStencilReference(32);
    pass.setVertexBuffer(2, alternate.buffer);
    for (let i = 0; i < minimumDraws; i++) pass.drawIndexed(12, 4, 3, -2, i);
    pass.setPipeline(sky.pipeline);
    pass.setBindGroup(0, sky.group);
    pass.draw(3);
    pass.setPipeline(ordinary.pipeline);
    pass.setBindGroup(0, ordinary.group);
    for (let i = 1; i < minimumDraws; i++) pass.drawIndexed(6);
    pass.end();
  }
  expect(run(paint)).toEqual({ built: 0, executed: 0 });
  expect(run(paint)).toEqual({ built: 2, executed: targetDraws + 2 * minimumDraws });
  expect(run(paint)).toEqual({ built: 2, executed: targetDraws + 2 * minimumDraws });
  run((pass) => pass.end());
  expect(run(paint).executed).toBe(0);
});

test("scene bundles do not replay changed bindings, draw arguments or shorter runs", () => {
  const { minimumDraws } = streetWebgpuSceneBundle;
  const paint = (changed?: (pass: StreetScenePass) => void) => (pass: StreetScenePass) => {
    bind(pass);
    for (let i = 0; i < minimumDraws; i++) pass.drawIndexed(6, 1, 0);
    if (changed) changed(pass);
    else pass.drawIndexed(12, 2, 1, 3, 4);
    pass.end();
  };
  const replace = (alter: (pass: StreetScenePass) => void) => (pass: StreetScenePass) => {
    alter(pass);
    pass.drawIndexed(12, 2, 1, 3, 4);
  };
  const replacement = resources("ordinary");
  const changes: ((pass: StreetScenePass) => void)[] = [
    replace((pass) => pass.setPipeline(alternate.pipeline)),
    replace((pass) => pass.setPipeline(replacement.pipeline)),
    replace((pass) => pass.setVertexBuffer(1, alternate.buffer)),
    replace((pass) => pass.setBindGroup(1, alternate.group)),
    replace((pass) => pass.setVertexBuffer(0, alternate.buffer)),
    replace((pass) => pass.setVertexBuffer(2, alternate.buffer)),
    replace((pass) => pass.setVertexBuffer(3, alternate.buffer)),
    replace((pass) => pass.setIndexBuffer(ordinary.buffer, "uint16")),
    replace((pass) => pass.setIndexBuffer(alternate.buffer, "uint32")),
    replace((pass) => pass.setBindGroup(0, alternate.group)),
    replace((pass) => pass.setBindGroup(2, alternate.group)),
    replace((pass) => pass.setBindGroup(3, ordinary.group)),
    (pass) => pass.drawIndexed(9, 2, 1, 3, 4),
    (pass) => pass.drawIndexed(12, 3, 1, 3, 4),
    (pass) => pass.drawIndexed(12, 2, 2, 3, 4),
    (pass) => pass.drawIndexed(12, 2, 1, 2, 4),
    (pass) => pass.drawIndexed(12, 2, 1, 3, 1),
    () => {},
  ];
  for (const change of changes) {
    const run = setup();
    run(paint());
    expect(run(paint()).executed).toBe(minimumDraws + 1);
    expect(run(paint(change)).executed).toBe(0);
    expect(run(paint(change)).executed).toBeGreaterThanOrEqual(minimumDraws);
    expect(run(paint()).executed).toBe(0);
  }
});

test("adding and removing early meshes preserves matching later commands", () => {
  const run = setup();
  const { targetDraws } = streetWebgpuSceneBundle;
  const meshes = Array.from({ length: targetDraws * 3 }, (_, id) => resources("mesh-" + id));
  const paint = (prefix: number, reference: number) => (pass: StreetScenePass) => {
    bind(pass);
    pass.setStencilReference(reference);
    for (let i = prefix; i < meshes.length; i++) {
      const mesh = meshes[i];
      pass.setVertexBuffer(0, mesh.buffer);
      pass.setIndexBuffer(mesh.buffer, "uint16");
      pass.setBindGroup(1, mesh.group);
      pass.drawIndexed(6, 1, i * 6);
    }
    pass.end();
  };
  run(paint(0, 4));
  expect(run(paint(0, 4)).executed).toBe(meshes.length);
  expect(run(paint(1, 9)).executed).toBeGreaterThanOrEqual(targetDraws);
  expect(run(paint(0, 4)).executed).toBeGreaterThanOrEqual(targetDraws);
});

test("a mesh can reappear with distinct bindings later in a pass", () => {
  const run = setup();
  const { minimumDraws } = streetWebgpuSceneBundle;
  const paint = (count: number) => (pass: StreetScenePass) => {
    bind(pass);
    for (let i = 0; i < count; i++) {
      pass.setStencilReference(i % 2 ? 3 : 4);
      pass.setBindGroup(1, i % 2 ? ordinary.group : alternate.group);
      for (let j = 0; j < minimumDraws; j++) pass.drawIndexed(6, 1, j * 6, 0, i);
    }
    pass.end();
  };
  run(paint(5));
  expect(run(paint(5)).executed).toBe(5 * minimumDraws);
  expect(run(paint(2)).executed).toBe(2 * minimumDraws);
  expect(run(paint(5)).executed).toBe(2 * minimumDraws);
});

test("indirect replay retains the argument address across updates and resets on direct draws", () => {
  const run = setup();
  const commands = resources("commands").buffer;
  const replacement = resources("commands").buffer;
  const { minimumDraws } = streetWebgpuSceneBundle;
  function paint(buffer: GPUBuffer | undefined, offset: number) {
    return (pass: StreetScenePass) => {
      bind(pass);
      pass.setStencilReference(4);
      if (buffer) pass.drawIndexedIndirect!(buffer, offset);
      else pass.drawIndexed(0);
      for (let index = 1; index < minimumDraws; index++) pass.drawIndexed(3, 2, index, 0, 1);
      pass.setStencilReference(32);
      pass.drawIndexedIndirect!(ordinary.buffer, 0);
      pass.end();
    };
  }
  expect(run(paint(commands, 0))).toEqual({ built: 0, executed: 0 });
  expect(run(paint(commands, 0))).toEqual({ built: 1, executed: minimumDraws });
  commands.label = "updated";
  expect(run(paint(commands, 0))).toEqual({ built: 1, executed: minimumDraws });
  expect(run(paint(replacement, 0)).executed).toBe(0);
  expect(run(paint(replacement, 0)).executed).toBe(minimumDraws);
  expect(run(paint(replacement, 20)).executed).toBe(0);
  expect(run(paint(replacement, 20)).executed).toBe(minimumDraws);
  expect(run(paint(undefined, 0)).executed).toBe(0);
  expect(run(paint(undefined, 0)).executed).toBe(minimumDraws);
  expect(run(paint(commands, 0)).executed).toBe(0);
});

// A pass trace consumes only the pipeline, material and index range.
function opaqueBlock(
  [first, count]: [number, number],
  [next, length]: [number, number],
  tableSlot?: number,
): StreetOpaqueBlock {
  type Draw = StreetOpaqueBlock["draws"][number];
  const draws: readonly Pick<Draw, "pipeline" | "group" | "first" | "count" | "tableSlot">[] = [
    { pipeline: alternate.pipeline, group: alternate.group, first, count, tableSlot },
    { pipeline: ordinary.pipeline, group: ordinary.group, first: next, count: length },
  ];
  return { draws: draws as readonly Draw[], indexCount: count + length, textured: 2, lastSpan: 1 };
}

test("opaque block replay uses the first material and leaves the final bindings for later draws", () => {
  const run = setup();
  const block = (first: number) => opaqueBlock([first, 3], [3, 6]);
  const initial = block(0),
    next = block(9);
  const paint = (current: StreetOpaqueBlock) => (pass: StreetScenePass) => {
    bind(pass);
    pass.setBindGroup(1, ordinary.group);
    pass.drawIndexed(3);
    pass.drawOpaqueBlock!(current);
    pass.drawIndexed(12);
    pass.end();
  };
  expect(run(paint(initial)).executed).toBe(0);
  expect(run(paint(initial)).executed).toBe(4);
  expect(run(paint(next)).executed).toBe(0);
  expect(run(paint(next)).executed).toBe(4);
  const sampled = opaqueBlock([9, 3], [3, 6], 17);
  expect(run(paint(sampled)).executed).toBe(0);
  expect(run(paint(sampled)).executed).toBe(4);
});

test("opaque selection splits once, preserves stencil and bindings and keeps rejected runs direct", () => {
  const bundles = new StreetSceneBundles(
    {
      createRenderBundleEncoder: () => new Trace(),
    } as unknown as GPUDevice,
    "bgra8unorm",
  );
  const block = opaqueBlock([3, 6], [12, 9]);
  const commands = resources("selection").buffer;
  const stride = streetWebgpuOpaqueSelection.commandBytes;
  for (const start of [0, 0, 4, 4]) {
    const before = new Trace();
    const after = new Trace();
    let splits = 0,
      finished = 0;
    const selection = {
      count: 0,
      commands,
      reserve(run: StreetOpaqueBlock) {
        if (run !== block) return;
        return (start + this.count++ * 2) * stride;
      },
      resume() {
        expect(before.ended).toBeTrue();
        splits++;
        return after;
      },
      finish() {
        expect(after.ended).toBeTrue();
        finished++;
      },
    };
    const pass = bundles.begin(
      before as unknown as GPURenderPassEncoder,
      selection as unknown as StreetOpaqueSelection,
    );
    const expected = new Trace();
    for (const current of [pass, expected]) {
      bind(current);
      current.setBindGroup(1, ordinary.group);
      current.setStencilReference(17);
      current.drawIndexed(3);
    }
    expect(pass.selectsOpaque).toBeTrue();
    expect(pass.drawOpaqueBlock({ ...block }, true)).toBeFalse();
    expect(before.ended).toBeFalse();
    for (let i = 0; i < streetWebgpuSceneBundle.minimumDraws; i++) {
      expect(pass.drawOpaqueBlock(block, true)).toBeTrue();
      for (let j = 0; j < block.draws.length; j++) {
        const draw = block.draws[j];
        expected.setPipeline(draw.pipeline);
        expected.setBindGroup(1, draw.group);
        expected.drawIndexedIndirect(commands, (start + 2 * i + j) * stride);
      }
    }
    pass.setStencilReference(9);
    expected.setStencilReference(9);
    expect(pass.drawOpaqueBlock({ ...block })).toBeTrue();
    expected.drawOpaqueBlock(block);
    pass.drawIndexed(15);
    expected.drawIndexed(15);
    pass.end();
    expect(splits).toBe(1);
    expect(finished).toBe(1);
    expect([...before.draws, ...after.draws]).toEqual(expected.draws);
    expect(pass.selectsOpaque).toBeFalse();
  }
});

test("a non-indexed sky draw uses its own pipeline immediately after a retained opaque block", () => {
  const run = setup();
  const block = opaqueBlock([0, 3], [3, 6]);
  const paint = (pass: StreetScenePass) => {
    bind(pass);
    pass.setBindGroup(1, ordinary.group);
    pass.drawIndexed(3);
    pass.drawOpaqueBlock!(block);
    pass.setPipeline(sky.pipeline);
    pass.setBindGroup(0, sky.group);
    pass.draw(3);
    pass.end();
  };
  expect(run(paint).executed).toBe(0);
  expect(run(paint).executed).toBe(3);
});

test("a recorded command can change between direct, indirect and opaque blocks", () => {
  const run = setup();
  const commands = resources("arguments").buffer;
  const block = opaqueBlock([3, 9], [12, 3]);
  const direct = (pass: StreetScenePass) => pass.drawIndexed(6, 2, 3, -1, 4);
  const indirect = (pass: StreetScenePass) => pass.drawIndexedIndirect!(commands, 0);
  const group = (pass: StreetScenePass) => pass.drawOpaqueBlock!(block);
  for (const submit of [direct, indirect, group, direct, group, indirect, direct]) {
    const paint = (pass: StreetScenePass) => {
      bind(pass);
      pass.setBindGroup(1, ordinary.group);
      pass.setStencilReference(4);
      pass.drawIndexed(3);
      submit(pass);
      pass.drawIndexed(6);
      pass.end();
    };
    const length = submit === group ? 4 : 3;
    expect(run(paint).executed).toBe(0);
    expect(run(paint).executed).toBe(length);
    expect(run(paint).executed).toBe(length);
  }
});

test("texture slots and shadow bindings participate in bundle reuse", () => {
  const run = setup(true);
  const { minimumDraws } = streetWebgpuSceneBundle;
  const shadow = ordinary.group;
  const paint =
    (slot: number, group: GPUBindGroup = shadow) =>
    (pass: StreetScenePass) => {
      bind(pass);
      pass.setBindGroup(1, group);
      for (let i = 0; i < minimumDraws; i++) pass.drawIndexed(6, 1, i * 6, 0, slot + i);
      pass.end();
    };
  expect(run(paint(5)).executed).toBe(0);
  expect(run(paint(5)).executed).toBe(minimumDraws);
  expect(run(paint(6)).executed).toBe(0);
  expect(run(paint(6)).executed).toBe(minimumDraws);
  expect(run(paint(6, alternate.group)).executed).toBe(0);
});

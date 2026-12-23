import { expect, test } from "bun:test";
import { rendererReview } from "../src/explore/inspection/street-renderer-review";
import { streetGroundContact as contact } from "../src/explore/webgpu/street-webgpu-constants";
import {
  streetSceneTargets,
  createStreetGroundContacts,
} from "../src/explore/webgpu/street-webgpu-ground-contacts";
import {
  streetSceneAttachments,
  streetSceneFormats,
  StreetGroundContacts,
} from "../src/explore/webgpu/street-webgpu-scene-attachments.hot";

const color = { format: "bgra8unorm" } as const;
const view = {} as GPUTextureView;

test("opaque draws replace the contact tag, blended draws cover RGB and preserve the tag", () => {
  const targets = streetSceneTargets(color);
  expect(targets.map((target) => target.format)).toEqual(streetSceneFormats(color.format));
  expect(targets[1].format).toBe(contact.format);
  expect(targets[1].blend).toBeUndefined();
  const blend: GPUBlendState = {
    color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
    alpha: {},
  };
  const translucent = streetSceneTargets({ ...color, blend });
  expect(translucent[0].blend).toBe(blend);
  expect(translucent[1].blend).toEqual({
    color: { srcFactor: "zero", dstFactor: "one-minus-src-alpha" },
    alpha: { srcFactor: "zero", dstFactor: "one" },
  });
  for (const op of ["clear", "load"] as const) {
    const contactView = {} as GPUTextureView;
    const [main, extra] = streetSceneAttachments(view, op, contactView);
    expect(main.view).toBe(view);
    expect(extra.view).toBe(contactView);
    expect([main.loadOp, extra.loadOp]).toEqual([op, op]);
    expect(extra.storeOp).toBe("store");
    expect(extra.clearValue).toEqual([0, 0, 0, 0]);
  }
});

test("opting out preserves single-target passes and creates no contact resources", async () => {
  const saved = rendererReview.groundContacts;
  try {
    rendererReview.groundContacts = false;
    expect(streetSceneTargets(color)).toEqual([color]);
    expect(streetSceneFormats(color.format)).toEqual([color.format]);
    expect(streetSceneAttachments(view, "clear")).toHaveLength(1);
    expect(await createStreetGroundContacts({} as GPUDevice, color.format)).toBeUndefined();
  } finally {
    rendererReview.groundContacts = saved;
  }
});

test("a resized scene rebinds matching full-resolution height and depth and releases the old texture", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "GPUTextureUsage");
  Object.defineProperty(globalThis, "GPUTextureUsage", {
    configurable: true,
    value: { TEXTURE_BINDING: 2, RENDER_ATTACHMENT: 4 },
  });
  try {
    const targets: GPUTextureDescriptor[] = [];
    const freed: number[] = [];
    const groups: GPUBindGroupDescriptor[] = [];
    const device = {
      createTexture(desc: GPUTextureDescriptor) {
        const id = targets.push(desc);
        return { createView: () => ({ id }), destroy: () => freed.push(id) };
      },
      createBindGroup(desc: GPUBindGroupDescriptor) {
        groups.push(desc);
        return desc;
      },
    } as unknown as GPUDevice;
    const pipeline = { getBindGroupLayout: () => ({}) } as unknown as GPURenderPipeline;
    const pass = new StreetGroundContacts(device, pipeline);
    const camera = {} as GPUBuffer;
    for (const [i, width] of [1920, 960].entries()) {
      const height = (width * 9) / 16;
      const depth = {
        width,
        height,
        createView: (desc: GPUTextureViewDescriptor) => ({ width, aspect: desc.aspect }),
      } as unknown as GPUTexture;
      pass.resize(depth, camera);
      expect(targets[i]).toMatchObject({ format: contact.format, size: [width, height], usage: 6 });
      expect(Array.from(groups[i].entries, (entry) => entry.resource)).toEqual([
        { buffer: camera },
        { width, aspect: "depth-only" },
        pass.view!,
      ]);
      expect(pass.view).toEqual({ id: i + 1 });
      const calls: unknown[] = [];
      pass.resolve({
        setPipeline: (p: GPURenderPipeline) => calls.push(p),
        setBindGroup: (ix: number, group: GPUBindGroup) => calls.push(ix, group),
        draw: (n: number) => calls.push(n),
      } as unknown as GPURenderPassEncoder);
      expect(calls).toEqual([pipeline, 0, groups[i], 3]);
    }
    expect(freed).toEqual([1]);
    pass.dispose();
    pass.dispose();
    expect(freed).toEqual([1, 2]);
    expect(pass.view).toBeUndefined();
  } finally {
    if (original) Object.defineProperty(globalThis, "GPUTextureUsage", original);
    else Reflect.deleteProperty(globalThis, "GPUTextureUsage");
  }
});

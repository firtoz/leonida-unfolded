import { expect, test } from "bun:test";
import type { StreetOpaqueBlock } from "../src/explore/webgpu/street-webgpu-resources";
import { StreetOpaqueSelection } from "../src/explore/webgpu/street-webgpu-opaque-selection.hot";
import { streetWebgpuOpaqueSelection as layout } from "../src/explore/webgpu/street-webgpu-constants";

function block(n: number): StreetOpaqueBlock {
  const draw = { first: 45, count: 6 } as StreetOpaqueBlock["draws"][number];
  return {
    bounds: Array(n).fill([-1, -2, -3, 1, 2, 3]),
    draws: Array<StreetOpaqueBlock["draws"][number]>(n).fill(draw),
    indexCount: n * draw.count,
    textured: n,
    lastSpan: n - 1,
  };
}

test("active opaque ranges stay compact while immutable bounds keep their GPU addresses", () => {
  const previous = globalThis.GPUBufferUsage;
  globalThis.GPUBufferUsage = { STORAGE: 1, COPY_DST: 2, INDIRECT: 4 } as typeof GPUBufferUsage;
  try {
    const uploads: { id: number; start: number; data: number[] }[] = [];
    const disposed: number[] = [];
    let count = 0;
    const device = {
      createBuffer() {
        const id = count++;
        return {
          id,
          destroy() {
            disposed.push(id);
          },
        };
      },
      queue: {
        writeBuffer(
          { id }: { id: number },
          start: number,
          src: Uint32Array | Float32Array,
          from = 0,
          n = src.length,
        ) {
          uploads.push({ id, start, data: Array.from(new Uint32Array(src.buffer, from * 4, n)) });
        },
      },
    } as unknown as GPUDevice;
    const pipeline = {} as GPUComputePipeline;
    const selection = new StreetOpaqueSelection(device, {} as GPUBuffer, pipeline, pipeline);
    const begin = () =>
      selection.begin(
        {} as GPUCommandEncoder,
        {} as GPUTextureView,
        {} as GPUTexture,
        {} as GPUTextureView,
      );
    const a = block(2),
      b = block(3),
      c = block(1);
    const byte = layout.commandBytes;
    expect(selection.reserve(a)).toBeUndefined();
    begin();
    expect(selection.reserve(a)).toBe(0);
    expect(selection.reserve(a)).toBe(0);
    expect(selection.reserve(b)).toBe(2 * byte);
    expect(selection.reserve({ ...b, bounds: undefined })).toBeUndefined();
    expect(selection.count).toBe(2);
    selection.finish();
    expect(uploads[0].data).toHaveLength(5 * layout.recordWords);
    expect(uploads[0].data[layout.first]).toBe(45);
    expect(uploads[0].data[layout.count]).toBe(6);
    expect(uploads[1].data).toEqual([2, 1, 1]);
    expect(uploads[2].data).toEqual([0, 2, 2, 3]);
    uploads.length = 0;
    begin();
    expect(selection.reserve(b)).toBe(2 * byte);
    selection.finish();
    expect(uploads.map((x) => x.data)).toEqual([
      [1, 1, 1],
      [2, 3],
    ]);
    uploads.length = 0;
    begin();
    expect(selection.reserve(c)).toBe(5 * byte);
    expect(selection.reserve(block(layout.records))).toBeUndefined();
    expect(selection.reserve(a)).toBe(0);
    selection.finish();
    expect(uploads[0].start).toBe(5 * layout.recordWords * 4);
    expect(uploads[0].data).toHaveLength(layout.recordWords);
    expect(uploads[2].data).toEqual([5, 1, 0, 2]);
    begin();
    expect(selection.reserve(c)).toBe(0);
    for (let i = 1; i < layout.runs; i++) expect(selection.reserve(block(1))).toBe(i * byte);
    expect(selection.reserve(b)).toBeUndefined();
    selection.finish();
    selection.dispose();
    expect(disposed).toEqual([0, 1, 2, 3]);
  } finally {
    if (previous) globalThis.GPUBufferUsage = previous;
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

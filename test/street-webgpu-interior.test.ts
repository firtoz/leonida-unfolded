import { expect, test } from "bun:test";
import { StreetWebgpuInteriorClips } from "../src/explore/webgpu/street-webgpu-interior";
import {
  packInteriorClip,
  visibleInteriorRooms,
  type InteriorScene,
} from "../src/explore/world/street-interior";
import { StreetInteriorProjection } from "../src/explore/world/street-interior-projection.hot";

test("retained portals move with the camera and invalidate on crossing or losing a room", () => {
  const bounds = [10, -5, -5, 20, 5, 5] as const;
  const scene: InteriorScene = {
    id: "window",
    placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] },
    bounds,
    rooms: [bounds, bounds],
    portals: [
      {
        from: 0,
        to: 1,
        plane: [1, 0, 0, 10],
        corners: [
          [10, -1, -1],
          [10, 1, -1],
          [10, 1, 1],
          [10, -1, 1],
        ],
      },
    ],
  };
  const view = { eye: [7, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1, fov: 90 };
  const selected = visibleInteriorRooms(scene, view, [0]);
  const clip = packInteriorClip(selected.get(1)!)!;
  expect(clip.length).toBeGreaterThan(0);
  const projection = new StreetInteriorProjection();
  projection.add(scene, { eye: view.eye, rooms: [0] }, selected, [1], clip);
  const origin = [8, 0, 0] as const;
  const next = { ...view, eye: [-1, 0.4, 0] as const, yaw: 0.06 };
  const updated = projection.project(next, origin)?.get(clip);
  const exact = visibleInteriorRooms(scene, { ...next, eye: [7, 0.4, 0] }, [0]);
  expect(updated).toEqual(packInteriorClip(exact.get(1)!));
  expect(updated).not.toEqual(clip);
  expect(projection.project({ ...next, yaw: Math.PI }, origin)).toBeUndefined();
  expect(projection.project({ ...next, eye: [2.1, 0, 0] }, origin)).toBeUndefined();
});

test("portal uniforms retain identical edges and upload only the changed slot span", () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "GPUBufferUsage");
  Object.defineProperty(globalThis, "GPUBufferUsage", {
    value: { UNIFORM: 1, COPY_DST: 2 },
    configurable: true,
  });
  try {
    let destroyed = 0;
    const writes: { offset: number; length: number }[] = [];
    const clips = new StreetWebgpuInteriorClips({
      limits: { minUniformBufferOffsetAlignment: 256 },
      createBuffer({ size }: GPUBufferDescriptor) {
        return {
          data: new Float32Array(size / 4),
          size,
          destroy() {
            destroyed++;
          },
        };
      },
      queue: {
        writeBuffer(
          target: { data: Float32Array },
          offset: number,
          data: Float32Array,
          start: number,
          length: number,
        ) {
          writes.push({ offset, length });
          target.data.set(data.subarray(start, start + length), offset / 4);
        },
      },
    } as unknown as GPUDevice);
    const a = Float32Array.of(1, 0, 0.2, 0, -1, 0, 0.4, 1);
    const b = Float32Array.of(0, 1, 0.7, 1);
    const slot = (index: number) => clips.binding(index).resource as GPUBufferBinding;
    const read = (index: number) => {
      const { buffer, offset = 0 } = slot(index);
      const { data } = buffer as unknown as { data: Float32Array };
      const start = offset / 4;
      return data.slice(start + 4, start + 4 + 4 * data[start]);
    };
    expect(clips.prepare(undefined)).toBeTrue();
    expect(writes).toHaveLength(0);
    expect(clips.prepare([a, a, b])).toBeTrue();
    expect(destroyed).toBe(1);
    expect(writes).toHaveLength(1);
    expect(clips.index(a)).toBe(1);
    expect(clips.index(b)).toBe(2);
    expect(read(0)).toHaveLength(0);
    expect(read(1)).toEqual(a);
    expect(read(2)).toEqual(b);
    const same = a.slice();
    expect(clips.prepare([same, b])).toBeFalse();
    expect(clips.index(a)).toBe(0);
    expect(clips.index(same)).toBe(1);
    expect(writes).toHaveLength(1);
    b[2] = -0.25;
    expect(clips.prepare([same, b])).toBeFalse();
    expect(writes.at(-1)).toEqual({ offset: slot(2).offset ?? 0, length: 4 + b.length });
    expect(read(2)).toEqual(b);
    expect(clips.prepare([b, same])).toBeFalse();
    expect(read(1)).toEqual(b);
    expect(read(2)).toEqual(same);
    expect(clips.prepare([])).toBeFalse();
    expect(clips.index(b)).toBe(0);
    expect(clips.prepare([b, same])).toBeFalse();
    expect(writes).toHaveLength(3);
    expect(clips.prepare([b, same, a, b.slice()])).toBeTrue();
    expect(destroyed).toBe(2);
    expect(writes).toHaveLength(4);
    expect(read(1)).toEqual(b);
    expect(read(4)).toEqual(b);
    const full = new Float32Array(0);
    expect(clips.prepare([full, full])).toBeFalse();
    expect(clips.index(full)).toBe(1);
    expect(clips.index(undefined)).toBe(0);
    expect(read(1)).toHaveLength(0);
    expect(writes.at(-1)).toEqual({ offset: slot(1).offset ?? 0, length: 4 });
    expect(clips.prepare([full])).toBeFalse();
    expect(writes).toHaveLength(5);
    expect(clips.prepare([b])).toBeFalse();
    expect(read(1)).toEqual(b);
    expect(writes).toHaveLength(6);
    expect(clips.reproject(new Map([[a, b]]))).toBeFalse();
    expect(writes).toHaveLength(6);
    expect(clips.reproject(new Map([[b, a]]))).toBeTrue();
    expect(clips.index(b)).toBe(1);
    expect(read(1)).toEqual(a);
    expect(clips.prepare([b])).toBeFalse();
    expect(read(1)).toEqual(b);
  } finally {
    if (prior) Object.defineProperty(globalThis, "GPUBufferUsage", prior);
    else Reflect.deleteProperty(globalThis, "GPUBufferUsage");
  }
});

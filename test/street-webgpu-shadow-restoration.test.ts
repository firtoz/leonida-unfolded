import { expect, test } from "bun:test";
import { StreetWebgpuShadows } from "../src/explore/webgpu/street-webgpu-shadows";

function setup() {
  const frames = [0, 1].map((layer) => ({
    target: { layer, distant: false, size: 2048 },
    axes: [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 0],
    ],
    eye: [layer, 2, 3] as const,
  }));
  const encoded: { layer: number; eye: unknown; uniforms: unknown; load: boolean }[] = [];
  const state = {
    nearLayers: [...frames],
    nearRestorations: new Map(),
    scopedNearOmissions: new Map(),
    near: { axes: frames.map((frame) => frame.axes) },
    pending: new Map(),
    restorationUniforms: [{}, {}],
    paintCascade(
      _encoder: unknown,
      target: (typeof frames)[number]["target"],
      _axes: unknown,
      casters: unknown[],
      eye: unknown,
      _resolve: unknown,
      _handoff: unknown,
      recovery?: { load: boolean; uniforms: unknown },
    ) {
      encoded.push({
        layer: target.layer,
        eye,
        uniforms: recovery?.uniforms,
        load: recovery?.load ?? false,
      });
      drawn.push(casters);
      if (!recovery?.load) state.nearLayers[target.layer] = { ...frames[target.layer] };
    },
  };
  const drawn: unknown[][] = [];
  const shadows = Object.setPrototypeOf(
    state,
    StreetWebgpuShadows.prototype,
  ) as unknown as StreetWebgpuShadows;
  type Offer = Parameters<typeof shadows.queueNearRestoration>[0];
  const caster = {
    mesh: { kind: "foliage", instances: { affine: true, poses: new Float32Array(16 * 4) } },
    mask: {},
  } as Offer["packets"][number]["caster"];
  const resolved = {
    geometry: { vertices: {}, indices: {}, poses: {}, indexFormat: "uint32" },
    mask: {},
  } as Offer["packets"][number]["resolved"];
  const encoder = {} as GPUCommandEncoder;
  return { caster, drawn, encoded, encoder, frames, resolved, shadows, state };
}

test("restores both sampled shadow layers with separate uniforms and original eyes", () => {
  const { caster, encoded, encoder, frames, resolved, shadows, state } = setup();
  const unavailable = () => {
    throw new Error("unexpected fallback");
  };
  const packets = [{ caster, resolved }];
  for (const layer of frames) {
    expect(shadows.queueNearRestoration({ layer, packets, unavailable })).toBe(true);
    expect(shadows.queueNearRestoration({ layer, packets, unavailable })).toBe(false);
  }
  shadows.paint(encoder, () => resolved, false);
  expect(encoded).toEqual(
    frames.map(({ target, eye }) => ({
      layer: target.layer,
      eye,
      uniforms: state.restorationUniforms[target.layer],
      load: true,
    })),
  );
  expect(encoded[0].uniforms).not.toBe(encoded[1].uniforms);
  shadows.paint(encoder, () => resolved, false);
  expect(encoded).toHaveLength(2);
});

test("an expired receiver proof restores the original packet on the next paint", () => {
  const { caster, drawn, encoded, encoder, frames, resolved, shadows, state } = setup();
  const structure = { ...caster, mesh: { ...caster.mesh, kind: "structure" as const } };
  const proof = {
    excludedRanges: () => [{ first: 0, count: 4 }],
    unavailable: () => {
      throw new Error("unexpected fallback");
    },
  };
  shadows.queue({ ...frames[0], casters: [caster, structure] });
  shadows.paint(encoder, () => resolved, false, proof);
  expect(drawn).toEqual([[structure]]);
  shadows.paint(encoder, () => resolved, false, proof);
  expect(drawn).toHaveLength(1);
  shadows.paint(encoder, () => resolved, false);
  expect(drawn).toEqual([[structure], [{ ...caster, ranges: [{ first: 0, count: 4 }] }]]);
  expect(encoded[1].uniforms).toBe(state.restorationUniforms[0]);
  expect(encoded[1].load).toBe(true);
});

test("partial restoration restores the omitted instances and retains the original draw count", () => {
  const { caster, drawn, encoder, frames, resolved, shadows } = setup();
  const proof = {
    excludedRanges: () => [
      { first: 0, count: 1 },
      { first: 3, count: 1 },
    ],
    unavailable: () => {
      throw new Error("unexpected fallback");
    },
  };
  shadows.queue({ ...frames[0], casters: [caster] });
  shadows.paint(encoder, () => resolved, false, proof);
  expect(drawn).toEqual([[{ ...caster, ranges: [{ first: 1, count: 2 }] }]]);
  shadows.paint(encoder, () => resolved, false);
  expect(drawn[1]).toEqual([{ ...caster, ranges: proof.excludedRanges() }]);
});

test("a full redraw supersedes restoration and changed inputs request ordinary fallback", () => {
  const { caster, encoded, encoder, frames, resolved, shadows, state } = setup();
  let unavailable = 0;
  const packets = [{ caster, resolved }];
  for (const layer of frames) {
    expect(shadows.queueNearRestoration({ layer, packets, unavailable: () => unavailable++ })).toBe(
      true,
    );
  }
  shadows.queue({ ...frames[0], casters: [] });
  resolved.geometry.poses = {} as GPUBuffer;
  shadows.paint(encoder, () => resolved, false);
  expect(unavailable).toBe(1);
  expect(state.near.axes[1]).toBeUndefined();
  expect(encoded.map(({ layer, uniforms }) => [layer, uniforms])).toEqual([[0, undefined]]);
  expect(
    shadows.queueNearRestoration({ layer: frames[0], packets, unavailable: () => unavailable++ }),
  ).toBe(false);
});

test("an expired proof with a replaced caster repaints its full layer in the same frame", () => {
  const { caster, drawn, encoded, encoder, frames, resolved, shadows, state } = setup();
  const structure = { ...caster, mesh: { ...caster.mesh, kind: "structure" as const } };
  const stock = [caster, structure];
  let unavailable = 0;
  const proof = {
    excludedRanges: () => [{ first: 0, count: 1 }],
    unavailable: () => unavailable++,
  };
  shadows.queue({ ...frames[0], casters: stock });
  shadows.paint(encoder, () => resolved, true, proof);
  expect(drawn[0]).not.toEqual(stock);

  shadows.queue({ ...frames[1], casters: [structure] });
  const replacement = { ...resolved, geometry: { ...resolved.geometry, poses: {} as GPUBuffer } };
  shadows.paint(encoder, ({ mesh }) => (mesh === caster.mesh ? replacement : resolved), false);
  expect(drawn.slice(1)).toEqual([[structure], stock]);
  expect(encoded.slice(1)).toEqual([
    { layer: 1, eye: frames[1].eye, uniforms: undefined, load: false },
    { layer: 0, eye: frames[0].eye, uniforms: state.restorationUniforms[0], load: false },
  ]);
  expect(unavailable).toBe(1);
  shadows.paint(encoder, () => resolved, false);
  expect(encoded).toHaveLength(3);
});

import { expect, test } from "bun:test";
import { drawableLevels as layout } from "../src/explore/assets/street-drawable-constants";
import { indexedPartGroup } from "../src/explore/assets/street-drawable-format";
import { system } from "../src/explore/assets/street-drawable-pointers";

// Three models with independently ordered material slots in the same level.
function fixture(masks: number[], level = 0) {
  const data = new DataView(new ArrayBuffer(2048));
  const ptr = (at: number, value: number) => data.setBigUint64(at, BigInt(system + value), true);
  const ref = 0xa8;
  ptr(ref + layout.shaderGroup, 256);
  data.setUint16(256 + layout.materialCount, 4, true);
  ptr(ref + layout.models + layout.pointerBytes * level, 320);
  ptr(320, 352);
  data.setUint16(328, masks.length, true);
  data.setUint16(330, masks.length, true);
  // Encode two adjacent fields independently of the reader's offsets.
  const flags = ref - 0x28 + level * 4;
  data.setUint8(flags, 1);
  const summary = flags + 1;
  data.setUint8(
    summary,
    masks.reduce((all, v) => all | v, 0),
  );
  const slots = [[3, 1], [0], [2]];
  const models = masks.map((mask, i) => {
    const model = 400 + 128 * i;
    ptr(352 + i * 8, model);
    ptr(model + 8, model + 64);
    ptr(model + 32, model + 96);
    data.setUint16(model + 16, slots[i].length, true);
    data.setUint16(model + 18, slots[i].length, true);
    data.setUint8(model + layout.modelRenderMask, mask);
    data.setUint16(model + layout.modelPartCount, slots[i].length, true);
    for (const [j, slot] of slots[i].entries()) {
      ptr(model + 64 + 8 * j, 1024 + i * 256 + j * 128);
      data.setUint16(model + 96 + 2 * j, slot, true);
    }
    return model;
  });
  const group = (pass: "all" | "camera") => indexedPartGroup(data, ref, level !== 0, pass);
  return { data, models, summary, group, ptr };
}

const complete = { parts: [1024, 1152, 1280, 1536], ordinals: [3, 1, 0, 2] };

test("camera geometry excludes an alternate model while preserving both visible siblings", () => {
  const { group } = fixture([5, 2, 3]);
  expect(group("camera")).toEqual({ parts: [1024, 1152, 1536], ordinals: [3, 1, 2] });
  expect(group("all")).toEqual(complete);
  expect(fixture([2, 1, 4], 3).group("camera")).toEqual({ parts: [1280], ordinals: [0] });
});

test("absent or inconsistent masks keep the complete level", () => {
  for (const masks of [
    [0, 0, 0],
    [1, 0, 2],
    [2, 4, 6],
    [1, 3, 1],
  ]) {
    expect(fixture(masks).group("camera")).toEqual(complete);
  }
  const a = fixture([5, 2, 3]);
  a.data.setUint8(a.summary, 1);
  expect(a.group("camera")).toEqual(complete);
  const b = fixture([5, 2, 3]);
  b.data.setUint16(b.models[1] + layout.modelPartCount, 2, true);
  expect(b.group("camera")).toEqual(complete);
});

test("an alternate model still participates in validating the level", () => {
  const { data, models, group } = fixture([1, 2, 1]);
  data.setUint16(models[1] + 96, 9, true);
  expect(group("camera")).toBeUndefined();
});

test("a complete descriptor without trailing mask fields can still supply a model", () => {
  const { data, models, group, ptr } = fixture([1, 2, 1]);
  const bytes = new Uint8Array(data.buffer);
  const end = bytes.length - 40;
  bytes.copyWithin(end, models[2], models[2] + 40);
  ptr(352 + 2 * 8, end);
  expect(group("camera")).toEqual(complete);
});

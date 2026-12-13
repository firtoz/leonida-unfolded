import { nativePackedTintMaterial } from "../foliage/street-vegetation";
import {
  branchWindEncoding as branch,
  grassWindEncoding as wind,
  treeWindLayout as vertex,
} from "../foliage/street-wind-constants";
import {
  grassBatchCoverage,
  grassBatchTint as tint,
  grassBatchWindEffect,
  grassBatchLodWindEffect,
  grassBatchFacingWindEffect,
  grassBatchLodEffect,
} from "../materials/street-material-constants";
import { colorChannel } from "./street-drawable-materials";
import { systemReference } from "./street-drawable-pointers";
import { packedVertexColor } from "./street-drawable-vertices";
import type { AppearanceBuilder } from "./street-mesh-types";

export const grassWindMaterial = (effect: number) =>
  effect === grassBatchWindEffect ||
  effect === grassBatchLodWindEffect ||
  effect === grassBatchFacingWindEffect;

export const grassStaticMaterial = (effect: number) =>
  effect === tint.staticEffect || effect === grassBatchLodEffect;

export function bladeBend(weight: number, curve: number) {
  if (weight <= 0) return 0;
  return (weight * (1 + curve)) / (weight + curve);
}

// The incoming and outgoing gains multiply unsigned field samples. Keep
// their full range, including values greater than one, in two UNORM lanes.
function gainByte(gain: number) {
  return Math.min(branch.byteMaximum - 1, Math.round((branch.byteMaximum * gain) / (1 + gain)));
}

export function appendGrassMaterial(
  data: DataView,
  gpu: DataView,
  binding: number,
  effect: number,
  descriptor: number,
  count: number,
  first: number,
  vertices: number[],
  appearance: AppearanceBuilder,
) {
  const bends = grassWindMaterial(effect);
  const param = bends ? tint.windStrength : tint.staticStrength;
  const buffers = systemReference(data, binding + grassBatchCoverage.bufferTableOffset, 8);
  const cb = systemReference(data, buffers, param + Float32Array.BYTES_PER_ELEMENT);
  if (cb < 0) return;
  const read = (offset: number) => data.getFloat32(cb + offset, true);
  const strength = read(param);
  const weights =
    strength > 0 && strength <= 1
      ? colorChannel(gpu, descriptor, count, tint.colorDescriptor, 0)
      : undefined;
  if (weights) {
    const values = new Float32Array(count * 2);
    for (let j = 0; j < count; j++) {
      vertices[(first + j) * 4 + 3] = nativePackedTintMaterial;
      values[j * 2] = weights[j] / branch.byteMaximum;
      values[j * 2 + 1] = strength;
    }
    (appearance.terrainTintUV ??= []).push({ first, values });
    appearance.packedVegetationTint = true;
  }
  if (!bends || !appearance.authoredTreeNormals || appearance.coarseGeometry) return;
  const color = packedVertexColor(gpu, descriptor, count, vertex.colorDescriptor);
  if (color === undefined) return;
  const start = read(wind.gainStart),
    end = read(wind.gainEnd),
    curve = read(wind.curve);
  if (![start, end, curve].every((x) => Number.isFinite(x) && x >= 0) || (!start && !end)) return;
  const values = new Uint8Array(count * vertex.colorBytes);
  const rate = read(wind.rateEnd);
  const phase = read(wind.phase);
  if (!Number.isFinite(rate) || !Number.isFinite(phase)) return;
  const rateByte = Math.round(Math.min(branch.byteMaximum, Math.max(0, rate)));
  const delay = Math.min(1, Math.max(0, phase));
  const phaseOffsets = new Uint8Array(count);
  for (let j = 0; j < count; j++) {
    const i = j * vertex.colorBytes;
    const height = gpu.getUint8(color + i + 2);
    const weight = height / branch.byteMaximum;
    const bend = bladeBend(weight, curve);
    // The green seed stays independent of the material's scroll rate.
    values[i] = rateByte;
    phaseOffsets[j] = Math.round(delay * (branch.byteMaximum - height));
    values[i + 1] = gpu.getUint8(color + i + 1);
    values[i + 2] = gainByte(start * bend);
    values[i + 3] = gainByte(end * bend);
    vertices[(first + j) * 4 + 3] = weights ? wind.tinted : wind.untinted;
  }
  (appearance.terrainColors ??= []).push({ first, values });
  // Blade cutouts use texture alpha, leaving this byte for the time
  // offset. Compute it before quantization with the original height.
  (appearance.decalOpacity ??= []).push({ first, values: phaseOffsets });
}

import { nativeBatchTintMaterial } from "../foliage/street-vegetation";
import {
  diffuseBindingHash,
  foliageSpecBindingHash,
  normalBindingHash,
  materialBBindingHash,
  standardBatchLayout,
  propBatchLayout,
} from "../materials/street-material-constants";
import { batchReliefPrefix, batchSurfacePrefix } from "../terrain/street-terrain-material";
import { systemReference } from "./street-drawable-pointers";
import { reflectedColorBinding } from "./street-mesh-layer-materials";
import type { AppearanceBuilder } from "./street-mesh-types";

// Both placement formats use a linear RGB multiplier, a diffuse luma
// gain and a mask in material B. Other mask modes keep their fallback.
export function readBatchSurface(data: DataView, binding: number, effect: number, bucket: number) {
  const affine = effect === propBatchLayout.effect;
  const layout = affine ? propBatchLayout : standardBatchLayout;
  if (binding < 0 || effect !== layout.effect || bucket !== layout.bucket) return;
  const table = systemReference(data, binding + layout.buffers, 8);
  if (table < 0) return;
  const cb = systemReference(data, table, layout.alternateMask + Float32Array.BYTES_PER_ELEMENT);
  if (cb < 0) return;
  const read = (at: number) => data.getFloat32(cb + at, true);
  const strength = read(layout.strength),
    gain = read(layout.tintGain);
  const normalGain = read(layout.normalGain),
    grazing = read(layout.grazing);
  if (
    read(layout.maskAmount) !== 1 ||
    read(layout.alternateMask) !== 0 ||
    !(strength > 0 && strength <= 1 && gain > 0 && normalGain >= 0) ||
    ![gain, normalGain, grazing].every(Number.isFinite)
  )
    return;
  const packed = reflectedColorBinding(data, binding, materialBBindingHash);
  const spec = reflectedColorBinding(data, binding, foliageSpecBindingHash);
  const diffuse = reflectedColorBinding(data, binding, diffuseBindingHash);
  const bump = reflectedColorBinding(data, binding, normalBindingHash);
  if (
    !diffuse ||
    !bump ||
    !packed ||
    !spec ||
    diffuse === bump ||
    spec === packed ||
    packed === diffuse ||
    spec === diffuse ||
    packed === bump ||
    spec === bump
  )
    return;
  // The affine layout uses different fields here. Missing or malformed
  // relief leaves a flat receiver without discarding the tint and roughness.
  const reliefScale = affine ? 0 : read(standardBatchLayout.reliefScale);
  const reliefBias = affine ? 0 : read(standardBatchLayout.reliefBias);
  const relief =
    (reliefScale !== 0 || reliefBias !== 0) &&
    Number.isFinite(reliefScale) &&
    Number.isFinite(reliefBias);
  const prefix = relief ? batchReliefPrefix : batchSurfacePrefix;
  return {
    affine,
    strength,
    gain,
    normalGain,
    material: {
      spec: prefix + packed + ":" + spec,
      grazing,
      ...(relief ? { reliefScale, reliefBias } : {}),
    },
  };
}

export function appendBatchTint(
  batch: NonNullable<ReturnType<typeof readBatchSurface>>,
  count: number,
  first: number,
  vertices: number[],
  appearance: AppearanceBuilder,
) {
  // The packed vertex path supplies two tint weights alongside the instance.
  const values = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    vertices[(first + i) * 4 + 3] = nativeBatchTintMaterial;
    values[i * 2] = batch.gain;
    values[i * 2 + 1] = batch.strength;
  }
  (appearance.terrainTintUV ??= []).push({ first, values });
  if (batch.affine) {
    // One instance can back both ordinary and coated spans.
    if (appearance.instanceBaseColor !== "layeredBatch") appearance.instanceBaseColor = "batch";
  } else appearance.packedVegetationTint = true;
}

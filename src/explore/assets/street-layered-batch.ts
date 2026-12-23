import { nativeLayeredBatchMaterial } from "../foliage/street-vegetation";
import {
  layeredBatchLayout as layout,
  staticPropMaterialLayout as prop,
  tintPaletteBindingHash,
  layerOneDiffuseBindingHash,
  layerOneNormalBindingHash,
  layerOneMaterialABindingHash,
  layerOneMaterialBBindingHash,
  layerTwoDiffuseBindingHash,
  layerTwoNormalBindingHash,
  layerTwoMaterialABindingHash,
  layerTwoMaterialBBindingHash,
  layerControlBindingHash,
  dirtBindingHash,
} from "../materials/street-material-constants";
import { batchDetail, batchMasks } from "../terrain/street-terrain-material";
import { systemReference } from "./street-drawable-pointers";
import { materialVertexChannels, packedVertexColor } from "./street-drawable-vertices";
import { reflectedColorBinding } from "./street-mesh-layer-materials";
import type { AppearanceBuilder } from "./street-mesh-types";

// This placement stream carries an affine transform and a separate linear
// tint per instance. It does not use the local palette of a static prop.
export function readLayeredBatch(
  data: DataView,
  binding: number,
  gpu: DataView,
  vertex: number,
  count: number,
  texture: string,
) {
  if (binding < 0) return;
  const table = systemReference(data, binding + layout.buffers, 8);
  const cb = table < 0 ? -1 : systemReference(data, table, prop.minimumConstantBytes);
  if (cb < 0) return;
  const field = (offset: number) => data.getFloat32(cb + offset, true);
  const normalGain = field(layout.normalGain);
  const grazing = field(layout.grazing);
  if (
    layout.unitFields.some((offset) => field(offset) !== 1) ||
    layout.zeroFields.some((offset) => field(offset) !== 0) ||
    field(prop.secondaryUvSelector) !== prop.secondaryUv ||
    field(layout.controlUv) !== prop.secondaryUv ||
    field(prop.layerWeightPower) !== Math.fround(layout.layerPower) ||
    field(layout.dirtGainOffset) !== Math.fround(layout.dirtGain) ||
    field(layout.dirtContrastOffset) !== layout.dirtContrast ||
    field(layout.secondGrazing) !== grazing ||
    !Number.isFinite(grazing) ||
    !Number.isFinite(normalGain) ||
    normalGain <= 0
  )
    return;
  const input = (hash: number) => reflectedColorBinding(data, binding, hash);
  const normal = input(layerOneNormalBindingHash);
  if (
    !normal ||
    normal === texture ||
    input(layerOneDiffuseBindingHash) !== texture ||
    input(tintPaletteBindingHash)
  )
    return;
  const detail = [
    normal,
    input(layerOneMaterialABindingHash),
    input(layerControlBindingHash),
    input(layerTwoDiffuseBindingHash),
    input(layerTwoNormalBindingHash),
    input(layerTwoMaterialABindingHash),
  ];
  const masks = [
    input(layerOneMaterialBBindingHash),
    input(layerTwoMaterialBBindingHash),
    input(dirtBindingHash),
  ];
  const sources = [texture, ...detail, ...masks];
  if (sources.some((key) => !key) || new Set(sources).size !== sources.length) return;
  const base = packedVertexColor(gpu, vertex, count, prop.baseColorDescriptor);
  if (base === undefined) return;
  // The full vertex opacity and neutral palette index are required for this variant.
  for (let i = 0; i < count; i++) if (gpu.getUint32(base + i * 4, true) !== 0xffffffff) return;
  const layers = materialVertexChannels(gpu, vertex, count);
  if (!layers) return;
  return {
    normal,
    normalGain,
    layers,
    bump: batchDetail.prefix + detail.join(":"),
    material: { spec: batchMasks.prefix + masks.join(":"), grazing },
  };
}

export function appendLayeredBatch(
  batch: NonNullable<ReturnType<typeof readLayeredBatch>>,
  count: number,
  first: number,
  vertices: number[],
  appearance: AppearanceBuilder,
) {
  for (let i = 0; i < count; i++) vertices[(first + i) * 4 + 3] = nativeLayeredBatchMaterial;
  (appearance.terrainColors ??= []).push({ first, values: batch.layers.weights });
  (appearance.terrainTintUV ??= []).push({ first, values: batch.layers.coordinates });
  appearance.instanceBaseColor = "layeredBatch";
}

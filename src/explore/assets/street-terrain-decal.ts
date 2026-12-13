import {
  foliageSpecBindingHash,
  normalBindingHash,
  terrainDecalLayout as layout,
} from "../materials/street-material-constants";
import { colorChannel, vertexPaletteColors } from "./street-drawable-materials";
import { systemReference } from "./street-drawable-pointers";
import { terrainTangentStream } from "./street-drawable-vertices";
import { reflectedColorBinding } from "./street-mesh-layer-materials";
import type { AppearanceBuilder, TerrainDecal } from "./street-mesh-types";
import type { Placement } from "./street-placement";

export function terrainDecalSettings(data: DataView, offset: number): TerrainDecal | undefined {
  if (offset < 0 || offset + layout.byteLength > data.byteLength) return;
  const read = (field: number) => data.getFloat32(offset + field, true);
  const low = read(layout.heightLow);
  const high = read(layout.heightHigh);
  const sharpness = read(layout.blendSharpness);
  const gain = read(layout.colorGain);
  if (
    !(low >= 0 && high <= 1 && high > low) ||
    !(sharpness >= 0 && sharpness <= 1) ||
    !(gain > 0 && gain <= 1) ||
    read(layout.colorExponent) !== 1
  )
    return;
  const surface: TerrainDecal["surface"] = [
    read(layout.normalGain),
    read(layout.grazing),
    read(layout.tintAmount),
    read(layout.tintGain),
  ];
  if (!surface.every(Number.isFinite)) return;
  return { coverage: [low, high, 1 + layout.sharpnessRange * sharpness, gain], surface };
}

export function appendTerrainDecal(
  data: DataView,
  gpu: DataView,
  group: number,
  binding: number,
  vertex: number,
  count: number,
  first: number,
  placement: Placement,
  appearance: AppearanceBuilder,
) {
  // The binding order varies between effect variants. Keep the relief
  // channel on the packed specular input and read the signed normal separately.
  const packed = reflectedColorBinding(data, binding, foliageSpecBindingHash);
  const normal = reflectedColorBinding(data, binding, normalBindingHash);
  const table = systemReference(data, binding + 8, 8);
  if (!packed || !normal || table < 0) return;
  const material = terrainDecalSettings(data, systemReference(data, table, layout.byteLength));
  const alpha = colorChannel(gpu, vertex, count, 4, 3);
  if (!material || !alpha) return;
  const tangent = terrainTangentStream(gpu, vertex, count, placement);
  if (!tangent) return;
  if (material.surface[2] > 0) {
    const colors = vertexPaletteColors(data, gpu, group, binding, vertex, count, 0);
    if (colors) (appearance.terrainColors ??= []).push({ first, values: colors });
    else material.surface[2] = 0;
  }
  (appearance.terrainTangents ??= []).push({ first, values: tangent });
  // Preserve ordinary diffuse opacity. The ground pass needs the unmodified
  // vertex alpha in a separate lane to evaluate the nonlinear transition.
  (appearance.decalBlend ??= []).push({ first, values: alpha });
  const layers: [string, string] = [packed, normal];
  return { material, layers };
}

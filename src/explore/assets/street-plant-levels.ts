import { view } from "../../archives/archive";
import { treeWindCutout } from "../materials/street-material-constants";
import { drawableLevels as layout } from "./street-drawable-constants";
import {
  drawableNameReference,
  indexedPartLevel,
  type DrawableName,
  type IndexedPartGroup,
} from "./street-drawable-format";
import { systemReference } from "./street-drawable-pointers";
import { grassStaticMaterial, grassWindMaterial } from "./street-grass-material";

export type PlantPartLevel = IndexedPartGroup & { endMeters: number };

// A foliage batch has one outer fade but its model may have several inner
// meshes. Keep mixed drawables (e.g. solid trunks with leaf cutouts) on the
// existing path until their opaque passes also select individual placements.
export function indexedPlantLevels(metadata: Uint8Array, model: DrawableName) {
  const ref = drawableNameReference(metadata, model);
  const data = view(metadata);
  const shader = systemReference(data, ref + layout.shaderGroup, layout.shaderGroupBytes);
  if (
    shader < 0 ||
    ref + layout.ranges + layout.count * Float32Array.BYTES_PER_ELEMENT > data.byteLength
  )
    return;
  const materials = data.getUint16(shader + layout.materialCount, true);
  const rows = systemReference(
    data,
    shader + layout.materialTable,
    materials * layout.pointerBytes,
  );
  if (rows < 0) return;
  const groups: PlantPartLevel[] = [];
  let previous = 0;
  for (let level = 0; level < layout.count; level++) {
    const address = ref + layout.models + level * layout.pointerBytes;
    if (!data.getBigUint64(address, true)) continue;
    const endMeters = data.getFloat32(
      ref + layout.ranges + level * Float32Array.BYTES_PER_ELEMENT,
      true,
    );
    if (!Number.isFinite(endMeters) || endMeters <= previous) return;
    const group = indexedPartLevel(data, ref, level, materials);
    if (!group) return;
    for (const ordinal of group.ordinals) {
      const binding = systemReference(
        data,
        rows + ordinal * layout.pointerBytes,
        Uint32Array.BYTES_PER_ELEMENT,
      );
      if (binding < 0) return;
      const effect = data.getUint32(binding, true);
      if (
        !grassWindMaterial(effect) &&
        !grassStaticMaterial(effect) &&
        effect !== treeWindCutout.effect
      )
        return;
    }
    previous = endMeters;
    const last = groups.at(-1);
    if (
      last &&
      last.parts.length === group.parts.length &&
      last.parts.every((p, i) => p === group.parts[i] && last.ordinals[i] === group.ordinals[i])
    ) {
      last.endMeters = endMeters;
    } else {
      groups.push({ ...group, endMeters });
    }
  }
  if (groups.length > 1) return groups;
}

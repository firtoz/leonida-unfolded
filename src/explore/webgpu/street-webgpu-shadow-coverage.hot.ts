import type { StreetChunk } from "../assets/street-mesh-types";
import { streetAffineInstanceLayout } from "../world/street-instance-layout";
import type { StreetWebgpuShadowCaster } from "./street-webgpu-shadows";

// The world pass submits spans in index order. Each selected plant level
// covers its own ranges of instances and may use a different alpha texture.
export function coverPlantShadowInstances(
  mesh: StreetChunk,
  draws: readonly StreetWebgpuShadowCaster[],
  covered: Set<number>,
  insideRange: (poses: Float32Array, offset: number, limit: number) => boolean,
  resolve: (draw: StreetWebgpuShadowCaster) => unknown,
) {
  const spans = mesh.appearance?.spans;
  const instances = mesh.instances;
  if (!spans?.length || !instances?.ordinals) return;
  const { poses, ordinals } = instances;
  const levels = mesh.plantLevels;
  let cursor = 0;
  for (let level = 0; level < (levels?.length ?? 1) && cursor < draws.length; level++) {
    const start = levels?.[level].firstSpan ?? 0;
    const end = levels?.[level + 1]?.firstSpan ?? spans.length;
    const stop = spans[end]?.first ?? Infinity;
    const first = draws[cursor];
    if (first.first >= stop) continue;
    let missing = 0;
    for (let i = start; i < end; i++) {
      const span = spans[i];
      if (!span.overlay && !span.water) missing += span.count;
    }
    const begin = cursor;
    let complete = missing > 0;
    while (cursor < draws.length && draws[cursor].first < stop) {
      const draw = draws[cursor++];
      missing -= draw.count;
      if (draw.ranges !== first.ranges || draw.range !== first.range) complete = false;
    }
    // Keep this level's fallback until all its materials are resident.
    if (!complete || missing !== 0) continue;
    for (let i = begin; i < cursor; i++) {
      if (!resolve(draws[i])) {
        complete = false;
        break;
      }
    }
    if (!complete) continue;
    const range = Math.fround(first.range);
    const limit = range > 0 ? range * range : Infinity;
    const ranges = first.ranges;
    for (let i = 0; i < (ranges?.length ?? 1); i++) {
      const from = ranges?.[i].first ?? 0;
      const to = from + (ranges?.[i].count ?? ordinals.length);
      for (let slot = from; slot < to; slot++)
        if (insideRange(poses, slot * streetAffineInstanceLayout.strideFloats, limit))
          covered.add(ordinals[slot]);
    }
  }
}

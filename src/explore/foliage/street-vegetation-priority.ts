import type { Bounds } from "../../map/native-spatial";
import type { NativeVegetationSource } from "../assets/street-native-catalog";
import {
  streetFrustum,
  streetLoadPriority,
  type StreetStreamView,
} from "../streaming/street-priority";
import {
  canopyModel,
  type VegetationBatch,
  type VegetationModel,
  type VegetationSource,
} from "./street-vegetation";

type PlantRead = {
  source: VegetationSource & Pick<NativeVegetationSource, "lods">;
  batch: VegetationBatch;
  drawRadius: number;
};

// A new cell cancels unread batches. While flying, replace visible canopy
// cards before spending the whole read window on small ground placements.
// Keep the existing distance and focus order within each group.
export function prioritizeNearbyVegetation(
  jobs: PlantRead[],
  models: readonly VegetationModel[],
  view: StreetStreamView,
) {
  const priority = streetLoadPriority(view);
  const visible = view.flying && view.flightTerrain ? streetFrustum(view) : undefined;
  const altitude = view.eye[2];
  const ranks = new Map<PlantRead, number>();
  const canopies = visible && new Set<PlantRead>();
  for (const job of jobs) {
    const [model, at, , , grass, , left, bottom, right, top, , , key, vertical] = job.batch;
    const shape = models[model]?.bounds;
    const extent = shape ? Math.max(...shape.map(Math.abs)) : 0;
    const [low, high] = vertical ?? [altitude, altitude];
    const bounds: Bounds = [
      left - extent,
      bottom - extent,
      low - extent,
      right + extent,
      top + extent,
      high + extent,
    ];
    ranks.set(job, priority(bounds));
    if (
      visible &&
      !grass &&
      key !== undefined &&
      job.source.lods?.get(at)?.parent &&
      canopyModel(models[model]) &&
      visible(bounds, job.drawRadius)
    )
      canopies?.add(job);
  }
  jobs.sort((a, b) => {
    if (canopies) {
      const group = Number(canopies.has(b)) - Number(canopies.has(a));
      if (group) return group;
    }
    return ranks.get(a)! - ranks.get(b)!;
  });
}

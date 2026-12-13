import type { Archive } from "../../archives/archive.disk";
import { encodeBranchWind, type readBranchWind } from "../foliage/street-branch-wind";
import type { VegetationModel } from "../foliage/street-vegetation";
import { indexedDescriptor } from "./street-drawable-format";
import { appendDrawable } from "./street-drawable-mesh";
import { indexedDrawableBlocks, drawableBlocks } from "./street-drawable-resource.disk";
import { chunk } from "./street-mesh-placements";
import type { AppearanceBuilder, PlantLevel } from "./street-mesh-types";
import type { Placement } from "./street-placement";
import { indexedPlantLevels, type PlantPartLevel } from "./street-plant-levels";

export async function loadVegetationGeometry(
  archive: Archive,
  model: VegetationModel,
  indexed = false,
  coarseGeometry = false,
  authoredTreeNormals = false,
  wind?: () => Promise<ReturnType<typeof readBranchWind> | undefined>,
) {
  const blocks = await (indexed
    ? indexedDrawableBlocks(archive, model)
    : drawableBlocks(archive, model.streams, model.system));
  const identity: Placement = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1] };

  function decode(groups?: PlantPartLevel[]) {
    const vertices: number[] = [],
      indices: number[] = [];
    const appearance: AppearanceBuilder = {
      uv: [],
      spans: [],
      normals: [],
      foliage: true,
      authoredTreeNormals,
      windLinks: wind ? [] : undefined,
      coarseGeometry,
    };
    const levels: PlantLevel[] = [];
    for (const group of groups ?? [undefined]) {
      const firstSpan = appearance.spans.length;
      appendDrawable(
        blocks,
        model,
        0,
        0,
        identity,
        identity.position,
        66,
        vertices,
        indices,
        true,
        appearance,
        group,
        group
          ? undefined
          : (model.geometryDescriptor ??
              (indexed ? indexedDescriptor(blocks.metadata, model) : undefined)),
      );
      if (group) {
        if (firstSpan === appearance.spans.length) throw new Error("Empty plant level.");
        levels.push({ firstSpan, endMeters: group.endMeters });
      }
    }
    if (!indices.length || !appearance.spans.some((span) => span.texture || span.vertexPalette))
      throw new Error("Missing vegetation geometry or material.");
    if (groups && appearance.spans.some((span) => !span.texture || !span.cutout || span.overlay))
      throw new Error("Incomplete plant material.");
    return { vertices, indices, appearance, levels };
  }

  let result: ReturnType<typeof decode> | undefined;
  if (indexed && !coarseGeometry && authoredTreeNormals) {
    const levels = indexedPlantLevels(blocks.metadata, model);
    if (levels) {
      try {
        result = decode(levels);
      } catch {
        // Some partial graphics ranges only hold the original near mesh.
        // Rebuild it from scratch to discard any incomplete vertex streams.
      }
    }
  }
  const { vertices, indices, appearance, levels } = result ?? decode();
  if (wind && appearance.windLinks?.length) {
    const links = await wind();
    if (links) encodeBranchWind(vertices, appearance, links);
  }
  const mesh = chunk(model.name, "foliage", identity.position, vertices, indices, appearance);
  if (levels.length) mesh.plantLevels = levels;
  return mesh;
}

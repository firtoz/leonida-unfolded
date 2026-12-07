import type { StreetChunk } from "../assets/street-mesh";
import { clonedPrefabName } from "./street-lod";

export function visibilityPlacement(mesh: StreetChunk) {
  const link = mesh.placementLod;
  if (!link) return;
  return {
    key: `${link.map}:${link.ordinal}`,
    parentKey: link.parent?.join(":"),
    cloneOf: mesh.modelName && link.children === 1 ? clonedPrefabName(mesh.modelName) : undefined,
  };
}

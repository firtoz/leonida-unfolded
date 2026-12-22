import { streetAffineInstanceLayout, streetRigidInstanceLayout } from "./street-instance-layout";
import type { PropMaterialLayers, StreetChunk } from "../assets/street-mesh";
import {
  skylineRadius,
  flightTerrainRadius,
  oceanRadius,
  overviewTerrainRadius,
  overviewTerrainTileSize,
  streetTerrainTileSize,
} from "./street-grid";
import {
  authoredControlPrefix,
  authoredDiffusePrefix,
  detailAtlasSlicePrefix,
  materialMaskPrefix,
  streetBlueNoiseId,
  terrainColorPrefix,
  terrainTexturePrefix,
} from "../terrain/street-terrain-material";
import { streetHorizon, type StreetStreamView } from "../streaming/street-priority";
import { streetWebgpuMeshRecovery } from "../webgpu/street-webgpu-constants";
import type { InstanceRange } from "./street-world-types";
import { streetBudgets } from "../streaming/street-capacity";
import { canopyAtlasPrefix, nativeCanopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import { comparePriority, compareKeys } from "./street-world-visibility.hot";

export const chunkSize = streetTerrainTileSize;
export const overviewCellsPerSide = overviewTerrainTileSize / chunkSize;
export const meshHorizon = (mesh: StreetChunk) =>
  mesh.vegetation ??
  mesh.drawDistance ??
  (mesh.kind === "skyline"
    ? skylineRadius
    : mesh.overview
      ? overviewTerrainRadius
      : mesh.id.startsWith("ocean:")
        ? oceanRadius
        : mesh.kind === "terrain"
          ? flightTerrainRadius
          : streetHorizon);
export const groundTextureLimit = streetBudgets.groundTextures;
export const closeMaterialLimit = streetBudgets.materialSide === 512 ? 8 : 0;
export const dynamicTextureLimit = 24;
export const terrainTintPrefix = terrainTexturePrefix + "tint:";
const propLayerRoles = ["diffuse", "diffuse", "material-mask", "material-mask", "color"] as const;
export function propLayerTextures(layers: PropMaterialLayers) {
  const diffuse = layers.parallax ? authoredDiffusePrefix : terrainTexturePrefix + "diffuse:";
  const control = layers.parallax ? authoredControlPrefix : terrainColorPrefix;
  const mask = materialMaskPrefix;
  const ids = layers.textures.map(
    (key, index) => (index < 2 ? diffuse : index === 4 ? control : mask) + key,
  );
  if (layers.dirt) ids.push(diffuse + layers.dirt);
  if (layers.parallax)
    ids.push(
      detailAtlasSlicePrefix + "7",
      detailAtlasSlicePrefix + "4",
      streetBlueNoiseId,
      ...layers.parallax.materials.map((key) => terrainTexturePrefix + "material-a:" + key),
    );
  return ids;
}
export const terrainLoadingInputLimit = 27;
export const terrainTintLimit = 2;
export const terrainNormalLimit = 8;
export const largestTerrainWeight = 2048 * 2048;
export const terrainWeightBudget = 2 * largestTerrainWeight + 1024 * 1024;
export const terrainTextureBudget = 64 * 1024 * 1024;
// Retain recent departures within the active high-water mark, with a
// bounded margin for brief overlap while the camera crosses a tile edge.
export const terrainReturnBudget = {
  maximumBytes: 256 * 1024 * 1024,
  overlapFraction: 1 / 32,
  maximumOverlapBytes: 64 * 1024 * 1024,
} as const;
export const canopyTextureLimit = 40;
export function textureOrder(
  scores: ReadonlyMap<string, number>,
  limit = Infinity,
  descending = false,
) {
  return [...scores]
    .sort(
      ([a, x], [b, y]) =>
        (descending ? comparePriority(y, x) : comparePriority(x, y)) || compareKeys(a, b),
    )
    .slice(0, limit)
    .map(([id]) => id);
}
export const streetWaterBackdropUnit = 18;
export const matrixAttributes = [
  [2, 3, streetAffineInstanceLayout.positionOffsetBytes],
  ...streetAffineInstanceLayout.rowOffsetBytes.map((offset, row) => [3 + row, 3, offset]),
];
export const matrixExtraAttributes = [
  ...matrixAttributes,
  [15, 4, streetAffineInstanceLayout.extrasOffsetBytes],
];

export const nativeMeshFoliage = (mesh: StreetChunk) =>
  mesh.kind === "foliage" &&
  !mesh.cropCanopy &&
  !mesh.packedSlodCenter &&
  !mesh.appearance?.spans.some((span) => span.texture?.startsWith(canopyAtlasPrefix));

export function hasNearbyFoliagePlacement(
  mesh: StreetChunk,
  ranges: readonly InstanceRange[] | undefined,
  eye: StreetStreamView["eye"],
) {
  const { instances } = mesh;
  if (!instances?.affine) return false;

  // A single batch can span a hillside. Test only the selected source
  // placements, whose translations share the camera's coordinate system.
  const { poses } = instances;
  const stride = streetAffineInstanceLayout.strideFloats;
  const limit = streetWebgpuMeshRecovery.foliageRetryMeters ** 2;
  const runs = ranges?.length ?? 1;
  for (let i = 0; i < runs; i++) {
    const range = ranges?.[i];
    const start = range ? range.first * stride : 0;
    const end = range ? start + range.count * stride : poses.length;
    for (let at = start; at < end; at += stride) {
      const x = poses[at] - eye[0],
        y = poses[at + 1] - eye[1],
        z = poses[at + 2] - eye[2];
      if (x * x + y * y + z * z <= limit) return true;
    }
  }
  return false;
}

export const rigidAttributes = [
  [2, 3, streetRigidInstanceLayout.positionOffsetBytes],
  [3, 4, streetRigidInstanceLayout.rotationOffsetBytes],
  [4, 2, streetRigidInstanceLayout.scaleOffsetBytes],
];
export const canopyShadowCaster = (mesh: StreetChunk) =>
  mesh.kind === "foliage" &&
  !mesh.packedSlodCenter &&
  Boolean(mesh.appearance?.spans[0]?.texture?.startsWith(nativeCanopyAtlasPrefix));
export const shadowCaster = (mesh: StreetChunk) =>
  !mesh.interior &&
  (canopyShadowCaster(mesh) ||
    (!mesh.visualOnly &&
      !mesh.overview &&
      !mesh.id.endsWith(":lod") &&
      (mesh.kind === "terrain" ||
        mesh.kind === "structure" ||
        mesh.kind === "road" ||
        mesh.kind === "foliage" ||
        mesh.kind === "prop")));
export const distantShadowCaster = (mesh: StreetChunk) =>
  !mesh.interior &&
  (canopyShadowCaster(mesh) ||
    ((mesh.kind === "structure" || mesh.kind === "skyline") &&
      mesh.bounds[5] - mesh.bounds[2] >= 7));

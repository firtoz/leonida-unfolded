import { canopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import type { StreetChunk } from "../assets/street-mesh";
import { dynamicTerrainPrefix } from "../terrain/street-terrain-material";

type TextureCandidate = { id: string; overlay?: boolean; webgpuOnly?: true };

export type StreetTextureDemand = {
  ground?: TextureCandidate[];
  material?: TextureCandidate[];
  roadInputs?: (string | readonly string[])[];
  canopy?: string[];
  foliage?: string[];
  objectSpans?: number[];
  nativeMeshSpans?: number[];
  groundDecalSpans?: number[];
  groundMaterialSpans?: number[];
  skylineSpans?: number[];
};

export function prepareStreetTextureDemand(mesh: StreetChunk): StreetTextureDemand | undefined {
  const spans = mesh.appearance?.spans;
  if (!spans?.length) return;
  const kind = mesh.kind;
  const object = kind === "structure" || kind === "prop";
  const groundMesh = kind === "terrain" || kind === "road";
  const canopy = new Set<string>();
  const foliage = new Set<string>();
  const demand: StreetTextureDemand = {};
  for (let index = 0; index < spans.length; index++) {
    const span = spans[index];
    const { texture, overlay, noDecalColor } = span;
    const ground = span.ground ?? kind === "terrain";
    const atlas = texture?.startsWith(canopyAtlasPrefix);
    const groundId = ground ? texture : span.fallback;
    if (
      groundId &&
      !groundId.startsWith(dynamicTerrainPrefix) &&
      !groundId.startsWith(canopyAtlasPrefix)
    )
      (demand.ground ??= []).push({ id: groundId, overlay });
    if (ground && span.terrainLodDiffuse)
      (demand.ground ??= []).push({ id: span.terrainLodDiffuse.secondary, webgpuOnly: true });
    if (!ground && texture && !atlas && !texture.startsWith(dynamicTerrainPrefix))
      (demand.material ??= []).push({ id: texture, overlay });
    if (texture && (mesh.vegetation !== undefined || mesh.packedSlodCenter)) {
      if (atlas) canopy.add(texture);
      else if (mesh.vegetation !== undefined) foliage.add(texture);
    }
    // Road layers must be available as a group. Decals and overlays
    // retain their individual admission and their original span order.
    if (kind === "road" || mesh.decalBlend) {
      if (overlay && texture && (kind === "road" || span.decalLayers))
        (demand.roadInputs ??= []).push(texture);
      if (span.decalLayers)
        for (const id of span.decalLayers) if (id) (demand.roadInputs ??= []).push(id);
      if (span.road) (demand.roadInputs ??= []).push(span.road.textures);
    }
    if (object && !noDecalColor) {
      if (
        texture ||
        span.bump ||
        span.propLayers ||
        span.staticLayers ||
        span.room ||
        span.decalTintMask ||
        span.surfacePalette ||
        span.surfaceDecalBlend
      )
        (demand.objectSpans ??= []).push(index);
    }
    if (groundMesh && overlay && !noDecalColor && texture)
      (demand.groundDecalSpans ??= []).push(index);
    // Only these ground spans have an extra material priority to compute
    // as the camera moves. Base terrain layers are ranked separately.
    if (
      (kind === "road" && span.staticLayers?.bridgePalette && !overlay) ||
      (kind === "terrain" &&
        (span.staticLayers ||
          span.decalTintMasks ||
          typeof span.surfacePalette === "string" ||
          (mesh.replaces &&
            !ground &&
            !overlay &&
            span.fallback &&
            texture &&
            !texture.startsWith(dynamicTerrainPrefix))))
    )
      (demand.groundMaterialSpans ??= []).push(index);
    if (kind === "skyline" && texture && !overlay && !ground)
      (demand.skylineSpans ??= []).push(index);
    if (
      (kind === "prop" || kind === "foliage") &&
      texture &&
      !overlay &&
      !span.ground &&
      !span.water &&
      !span.terrain &&
      !span.road &&
      !span.room &&
      !span.staticLayers &&
      !span.propLayers &&
      !span.instancePalette &&
      !span.pairedSignBacking &&
      !span.surfacePaletteAlternate &&
      !span.surfacePaletteBackBlend &&
      typeof span.surfacePalette !== "string"
    )
      (demand.nativeMeshSpans ??= []).push(index);
  }
  if (canopy.size) demand.canopy = [...canopy];
  if (foliage.size) demand.foliage = [...foliage];
  return demand;
}

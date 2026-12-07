import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { ResolvedOpaqueDraw } from "../webgpu/street-webgpu-resources";
import type { StreetChunk } from "../assets/street-mesh";
import type { Bounds } from "../../map/native-spatial";
import type { Chunk } from "./street-world-types";

type StreetMaterialSpan = NonNullable<StreetChunk["appearance"]>["spans"][number];
export type StaticSpanTexture = {
  key?: string;
  base?: StreetTextureHandle | null;
  refined?: StreetTextureHandle | null;
  bumpKey?: string;
  authoredBump?: StreetTextureHandle;
};
export type ResolvedStaticSpans = {
  draw: ResolvedOpaqueDraw;
  lastSpan: number;
  sources: StaticSpanTexture[];
  generatedNormal?: StreetTextureHandle;
  lightingMaterials: boolean;
};
const staticObjectSpanBounds = (chunk: Chunk) =>
  (chunk.mesh.kind === "structure" || chunk.mesh.kind === "prop") &&
  !chunk.mesh.interior &&
  !chunk.mesh.roller
    ? chunk.spanBounds
    : undefined;
export const ordinaryObjectSpan = (span: StreetMaterialSpan) =>
  !span.overlay &&
  !span.cutout &&
  !span.ground &&
  !span.water &&
  !span.road &&
  !span.terrain &&
  !span.room;

export function hiddenOpaqueSpans(chunk: Chunk, occludes: (bounds: Bounds) => boolean) {
  const bounds = staticObjectSpanBounds(chunk);
  const spans = chunk.mesh.appearance?.spans;
  if (!bounds || !spans) return;
  let mask: Uint8Array | undefined;
  for (let index = 0; index < spans.length; index++) {
    const bound = bounds[index];
    if (bound && ordinaryObjectSpan(spans[index]) && occludes(bound))
      (mask ??= new Uint8Array(spans.length))[index] = 1;
  }
  return mask;
}

export const supportsNativeSimpleDecal = (span: StreetMaterialSpan) =>
  !span.decalLayers &&
  !span.decalTintMasks &&
  !span.decalTintMask &&
  (span.surfacePalette === undefined || span.surfacePalette === true) &&
  !span.surfacePaletteBackBlend &&
  !span.surfaceDecalBlend &&
  !span.propLayers &&
  !span.retroBlend;
export const supportsNativeLayeredExteriorDecal = (mesh: StreetChunk, span: StreetMaterialSpan) =>
  (mesh.kind === "structure" || mesh.kind === "prop") &&
  !mesh.interior &&
  !span.ground &&
  Boolean(span.decalLayers) &&
  !span.decalTintMasks &&
  !span.decalTintMask &&
  !span.surfacePalette &&
  !span.surfacePaletteAlternate &&
  !span.surfacePaletteBackBlend &&
  !span.surfaceDecalBlend &&
  !span.propLayers;

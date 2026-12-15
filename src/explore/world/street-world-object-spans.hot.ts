import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { GpuGeometry, ResolvedOpaqueDraw } from "../webgpu/street-webgpu-resources";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import type { StreetChunk } from "../assets/street-mesh";
import type { Bounds } from "../../map/native-spatial";
import type { Chunk } from "./street-world-types";
import type { StreetWorld } from "./street-world";
import { StreetMaterialMap } from "./street-world-material-map.hot";

type StreetMaterialSpan = NonNullable<StreetChunk["appearance"]>["spans"][number];
type ColorBinding = { current: boolean };
type StaticSpanRun = {
  draw: ResolvedOpaqueDraw;
  lastSpan: number;
  color?: ColorBinding;
  authoredBump?: StreetTextureHandle;
  normalRevision: number;
};
type StaticSpanPlan = {
  runs: (StaticSpanRun | undefined)[];
  qualityRevision: number;
  firstMip: number;
  lightingMaterials: boolean;
};

// Both resolutions share a key. A late close texture must invalidate a draw
// that previously saw only the base texture, even if the base never changes.
class ObjectColors extends StreetMaterialMap<string, StreetTextureHandle | null> {
  constructor(private readonly bindings: Map<string, ColorBinding>) {
    super();
  }

  protected override changed(key: string) {
    super.changed(key);
    const binding = this.bindings.get(key);
    if (binding) {
      binding.current = false;
      this.bindings.delete(key);
    }
  }

  override clear() {
    for (const key of this.keys()) this.changed(key);
    super.clear();
  }
}

export class StreetObjectSpans {
  private readonly bindings = new Map<string, ColorBinding>();
  readonly base: Map<string, StreetTextureHandle | null> = new ObjectColors(this.bindings);
  readonly close: Map<string, StreetTextureHandle | null> = new ObjectColors(this.bindings);
  private readonly plans = new WeakMap<GpuGeometry, StaticSpanPlan>();

  // Only watch keys with a resolved color. Eviction releases their entries.
  color(key: string) {
    let binding = this.bindings.get(key);
    if (!binding) this.bindings.set(key, (binding = { current: true }));
    return binding;
  }

  // Camera motion can change the mip, but does not change the draw layout.
  // Index by the resident geometry so a re-upload never reuses old buffers.
  lookup(preview: StreetWebgpuPreview, mesh: StreetChunk, lightingMaterials: boolean) {
    const geometry = preview.geometry.get(mesh);
    const plan = geometry && this.plans.get(geometry);
    if (
      plan &&
      plan.qualityRevision === preview.staticSpanQualityRevision &&
      plan.lightingMaterials === lightingMaterials &&
      (!preview.distanceQuality || plan.firstMip === preview.textureFirstMip(mesh))
    )
      return plan.runs;
  }

  create(draw: ResolvedOpaqueDraw, lightingMaterials: boolean) {
    const runs: StaticSpanPlan["runs"] = [];
    this.plans.set(draw.geometry, {
      runs,
      qualityRevision: draw.qualityRevision,
      firstMip: draw.firstMip,
      lightingMaterials,
    });
    return runs;
  }
}

// An unrelated layer may have changed. Refresh the revision without resolving
// the draw again if the selected authored or generated normal is unchanged.
export function currentSpanNormals(
  run: StaticSpanRun,
  revision: number,
  span: StreetMaterialSpan,
  world: StreetWorld,
) {
  if (
    world.lightingMaterials &&
    span.bump &&
    world.terrainTextures.get(span.bump) !== run.authoredBump
  )
    return false;
  const { texture, normalHandle } = run.draw;
  if (!run.authoredBump && texture && world.detailNormals.get(texture) !== normalHandle)
    return false;
  run.normalRevision = revision;
  return true;
}

// A run merged on a previous frame can straddle today's frustum edge. The
// caller already tested its first span and skips this for contained chunks.
export function visibleSpanTail(
  bounds: NonNullable<Chunk["spanBounds"]>,
  firstSpan: number,
  lastSpan: number,
  inView: (bounds: Bounds, horizon: number) => boolean,
) {
  for (let i = firstSpan + 1; i <= lastSpan; i++) {
    const box = bounds[i];
    if (box && !inView(box, Infinity)) return false;
  }
  return true;
}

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

import { streetDrawColorRoute } from "../materials/street-material-constants";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type {
  GpuGeometry,
  ResolvedOpaqueDraw,
  StreetOpaqueBlock,
} from "../webgpu/street-webgpu-resources";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import type { StreetChunk } from "../assets/street-mesh";
import type { Bounds } from "../../map/native-spatial";
import type { Chunk, Resident } from "./street-world-types";
import type { StreetFrameOverlay } from "./street-world-frame-types";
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
  blocks?: (StreetOpaqueBlock | undefined)[];
  cutouts?: (StreetOpaqueBlock | undefined)[];
  qualityRevision: number;
  firstMip: number;
  lightingMaterials: boolean;
};

// A preferred refinement still waiting for a GPU input may replace its
// base within the same world texture revision.
export function stableObjectColor(
  colorRoute: number,
  baseColor: StreetTextureHandle | null | undefined,
  refinedColor: StreetTextureHandle | null | undefined,
  primary: StreetTextureHandle | null,
) {
  return (
    (colorRoute === streetDrawColorRoute.base ||
      colorRoute === streetDrawColorRoute.refined ||
      colorRoute === streetDrawColorRoute.preferredRefinement) &&
    (!baseColor ||
      !refinedColor ||
      colorRoute !== streetDrawColorRoute.preferredRefinement ||
      primary === refinedColor)
  );
}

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
  readonly base: StreetMaterialMap<string, StreetTextureHandle | null> = new ObjectColors(
    this.bindings,
  );
  readonly close: StreetMaterialMap<string, StreetTextureHandle | null> = new ObjectColors(
    this.bindings,
  );
  private readonly plans = new WeakMap<GpuGeometry, StaticSpanPlan>();
  private readonly overlays = new WeakMap<StreetMaterialSpan, StreetFrameOverlay>();

  // Geometry with a new resident or a replacement color starts a new run.
  decal(mesh: StreetChunk, gpu: Resident, span: StreetMaterialSpan, texture: StreetTextureHandle) {
    const prior = this.overlays.get(span);
    if (prior && prior.gpu === gpu && prior.nativeMesh === mesh && prior.texture === texture)
      return prior;
    const fullTint = span.surfacePalette === true;
    const overlay: StreetFrameOverlay = {
      gpu,
      first: span.first,
      count: span.count,
      texture,
      nativeMesh: mesh,
      exteriorDecal: true,
      road: false,
      groundOnly: false,
      frontOnly: span.frontOnlyDecal,
      singleSided: span.singleSided,
      fullTint: fullTint || undefined,
      staticDecal: span.frontOnlyDecal
        ? fullTint
          ? "frontPaletteDecal"
          : "frontDecal"
        : fullTint
          ? "paletteDecal"
          : "decal",
    };
    this.overlays.set(span, overlay);
    return overlay;
  }

  replayDecal(world: StreetWorld, chunk: Chunk, gpu: Resident, index: number) {
    const span = chunk.mesh.appearance!.spans[index];
    if (
      !span.overlay ||
      !span.texture ||
      span.groundBlend ||
      span.terrainLodDiffuse ||
      span.terrain ||
      span.water ||
      span.vertexPalette ||
      chunk.drawColorRoutes![index] !== streetDrawColorRoute.base
    )
      return;
    const prior = this.overlays.get(span);
    if (
      prior &&
      prior.gpu === gpu &&
      prior.nativeMesh === chunk.mesh &&
      prior.texture === world.textures.get(span.texture) &&
      (span.vertexOpacity || world.alphaTextures.has(prior.texture))
    )
      return prior;
  }

  // Only watch keys with a resolved color. Eviction releases their entries.
  private color(key: string) {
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
      return plan;
  }

  finish(
    world: StreetWorld,
    preview: StreetWebgpuPreview,
    plan: StaticSpanPlan | undefined,
    first: number,
    last: number,
    count: number,
    authoredBump: StreetTextureHandle | undefined,
    normalRevision: number,
  ) {
    const draw = preview.finishResolvedOpaqueDrawCapture();
    if (draw) {
      const { mesh, texture } = draw;
      const span = mesh.appearance!.spans[first];
      const expectedNormal =
        authoredBump ??
        (texture && mesh.terrainTangents ? world.detailNormals.get(texture) : undefined);
      // A temporary vertex colour while the diffuse uploads must retry next frame.
      // The capture tracks the requested normal even while using a diffuse fallback.
      if (
        (!span.texture || texture) &&
        draw.first === span.first &&
        draw.count === count &&
        draw.normalHandle === expectedNormal
      ) {
        plan ??= this.create(draw, world.lightingMaterials);
        plan.blocks = plan.cutouts = undefined;
        plan.runs[first] = {
          draw,
          lastSpan: last,
          color: span.texture ? this.color(span.texture) : undefined,
          authoredBump,
          normalRevision,
        };
        return plan;
      }
    }
    // A missing upload may remain pending across many frames.
    // Only drop shared blocks if this span had a draw to remove.
    if (plan?.runs[first]) {
      plan.blocks = plan.cutouts = undefined;
      plan.runs[first] = undefined;
    }
    return plan;
  }

  private create(draw: ResolvedOpaqueDraw, lightingMaterials: boolean) {
    const plan: StaticSpanPlan = {
      runs: [],
      qualityRevision: draw.qualityRevision,
      firstMip: draw.firstMip,
      lightingMaterials,
    };
    this.plans.set(draw.geometry, plan);
    return plan;
  }
}

// Keep opaque and cutout commands in their original order. A gap or
// transition between them always starts a new block.
function groupOpaqueRuns(runs: StaticSpanPlan["runs"], chunk: Chunk, cutout: boolean) {
  const blocks: NonNullable<StaticSpanPlan["blocks"]> = [];
  const selectable =
    chunk.bounds && !chunk.mesh.replaces && !chunk.mesh.placementLod && !chunk.mesh.aggregate;
  if (cutout && !selectable) return blocks;
  for (let i = 0; i < runs.length;) {
    const head = runs[i];
    if (!head || Boolean(head.draw.cutout) !== cutout) {
      i++;
      continue;
    }
    const first = i;
    i = head.lastSpan + 1;
    const next = runs[i];
    if (!cutout && (!next || next.draw.cutout)) continue;
    const draws = [head.draw];
    // Texture bounds enclose each plain indexed span. Use the entire chunk
    // if the draw merged multiple consecutive spans or a bound is missing.
    const bound = (at: number, run: StaticSpanRun) =>
      run.lastSpan === at ? (chunk.spanBounds?.[at] ?? chunk.bounds) : chunk.bounds;
    const bounds = selectable ? [bound(first, head)] : undefined;
    let indexCount = head.draw.count;
    let textured = Number(Boolean(head.draw.texture));
    let tangents = head.draw.tangents;
    while (i < runs.length) {
      const run = runs[i];
      if (!run || Boolean(run.draw.cutout) !== cutout) break;
      draws.push(run.draw);
      bounds?.push(bound(i, run));
      indexCount += run.draw.count;
      if (run.draw.texture) textured++;
      tangents ??= run.draw.tangents;
      i = run.lastSpan + 1;
    }
    blocks[first] = { draws, bounds, tangents, indexCount, textured, lastSpan: i - 1 };
  }
  return blocks;
}

// A revision can change when unrelated normal maps arrive. Check the
// actual handles only for blocks that pass the visibility test.
function currentBlockMaterials(
  world: StreetWorld,
  plan: StaticSpanPlan,
  chunk: Chunk,
  first: number,
  last: number,
  normalRevision: number,
) {
  for (let index = first; index <= last;) {
    const run = plan.runs[index]!;
    if (
      run.color?.current === false ||
      (run.normalRevision !== normalRevision &&
        !currentSpanNormals(run, normalRevision, chunk.mesh.appearance!.spans[index], world))
    )
      return false;
    index = run.lastSpan + 1;
  }
  return true;
}

type ReplayFrame = {
  inView: (bounds: Bounds, horizon?: number) => boolean;
  textured: number;
};

// Reuse the painter's cursor for a frame. A failed touch leaves the current
// span to the regular path and never replays an already submitted draw.
export class StreetObjectReplay {
  indexCount = 0;

  constructor(private readonly frame: ReplayFrame) {}

  submit(
    world: StreetWorld,
    preview: StreetWebgpuPreview,
    plan: StaticSpanPlan,
    chunk: Chunk,
    first: number,
    normals: number,
    bounds: Chunk["spanBounds"],
  ) {
    const run = plan.runs[first];
    if (!run || run.color?.current === false) return first;
    const pass = preview.pass!;
    const cutout = run.draw.cutout;
    // The current-depth selector can skip static cutouts. Focus capture
    // still needs each original span, even if its pixels are hidden.
    if (
      !chunk.rigidProp &&
      pass.drawOpaqueBlock &&
      (!cutout || (pass.selectsOpaque && !preview.recordFocusCutout))
    ) {
      const blocks = cutout
        ? (plan.cutouts ??= groupOpaqueRuns(plan.runs, chunk, true))
        : (plan.blocks ??= groupOpaqueRuns(plan.runs, chunk, false));
      const block = blocks[first];
      const select = Boolean((bounds || cutout) && block?.bounds && pass.selectsOpaque);
      if (
        block &&
        (!bounds || select || visibleSpanTail(bounds, first, block.lastSpan, this.frame.inView)) &&
        currentBlockMaterials(world, plan, chunk, first, block.lastSpan, normals) &&
        preview.submitOpaqueBlock(block, select)
      ) {
        this.frame.textured += block.textured;
        this.indexCount = block.indexCount;
        return block.lastSpan + 1;
      }
    }
    if (
      (bounds &&
        run.lastSpan > first &&
        !visibleSpanTail(bounds, first, run.lastSpan, this.frame.inView)) ||
      (run.normalRevision !== normals &&
        !currentSpanNormals(run, normals, chunk.mesh.appearance!.spans[first], world)) ||
      !preview.submitResolvedOpaqueDraw(run.draw)
    )
      return first;
    this.indexCount = run.draw.count;
    if (run.draw.texture) this.frame.textured++;
    return run.lastSpan + 1;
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

import type { Bounds } from "../../map/native-spatial";
import { canopyAtlasPrefix } from "../foliage/street-canopy-atlas";
import { validStreetShadowReceiverBounds } from "../lighting/street-shadow-receivers";
import { streetDistance, type StreetStreamView } from "../streaming/street-priority";
import type { ShadowSelectionSource } from "../webgpu/street-webgpu-shadow-selection.hot";
import type { StreetWebgpuShadowCaster } from "../webgpu/street-webgpu-shadows";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import { streetAffineInstanceLayout, streetRigidInstanceLayout } from "./street-instance-layout";
import type { StreetWorld } from "./street-world";
import type { Chunk, VisibilityCell } from "./street-world-types";

type Span = { caster: StreetWebgpuShadowCaster; mask?: string };
type CasterLayout = { spans: Span[]; masked: boolean };
const layouts = new WeakMap<Chunk, CasterLayout | null>();

// The range and optional mask can change per cascade. The mesh, its material
// runs and the relationship between tile bounds and poses stay immutable.
function shadowLayout({ mesh, bounds, tiles }: Chunk): CasterLayout | null {
  const { instances, appearance } = mesh;
  if (
    mesh.packedSlodCenter ||
    mesh.plantLevels ||
    mesh.vegetationLod ||
    mesh.kind === "terrain" ||
    mesh.kind === "road" ||
    (tiles && (!instances || !tiles.length)) ||
    (!appearance && mesh.kind === "foliage")
  )
    return null;
  const stride = !instances
    ? 0
    : instances.affine
      ? streetAffineInstanceLayout.strideFloats
      : streetRigidInstanceLayout.strideFloats;
  const count = instances ? instances.poses.length / stride : 1;
  if (!Number.isInteger(count) || count <= 0 || !validStreetShadowReceiverBounds(bounds))
    return null;
  if (tiles) {
    let end = 0;
    for (const tile of tiles) {
      if (
        !validStreetShadowReceiverBounds(tile.bounds) ||
        !Number.isInteger(tile.first) ||
        !Number.isInteger(tile.count) ||
        tile.first < end ||
        tile.count <= 0 ||
        tile.first + tile.count > count
      )
        return null;
      end = tile.first + tile.count;
    }
  }
  const selection: ShadowSelectionSource = { bounds, tiles, instances: count, stride };
  const spans: Span[] = [];
  const append = (first: number, count: number, mask?: string) => {
    spans.push({ caster: { mesh, first, count, range: 0, mask: null, selection }, mask });
  };
  let masked = false;
  if (!appearance) append(0, mesh.indices.length);
  else
    for (const span of appearance.spans) {
      if (span.texture?.startsWith(canopyAtlasPrefix)) return null;
      if (span.overlay || span.water || !span.count) continue;
      if (span.cutout || (mesh.kind === "foliage" && !span.vertexPalette)) {
        // A single masked mesh already needs an exact host test for admission.
        if (!tiles) return null;
        if (span.texture) append(span.first, span.count, span.texture);
        masked = true;
      } else {
        const prior = spans.at(-1);
        if (prior && !prior.mask && prior.caster.first + prior.caster.count === span.first)
          prior.caster.count += span.count;
        else append(span.first, span.count);
      }
    }
  return { spans, masked };
}

export class StreetShadowCasters {
  private readonly cells = new Map<VisibilityCell, boolean>();
  private readonly constrained: boolean;

  constructor(
    private readonly world: StreetWorld,
    private readonly preview: StreetWebgpuPreview,
    private readonly eye: StreetStreamView["eye"],
    private readonly inside: (bounds: Bounds) => boolean,
    private readonly casters: StreetWebgpuShadowCaster[],
  ) {
    this.constrained =
      Number.isFinite(preview.residency?.geometryBytes) ||
      Number.isFinite(preview.pressure?.limit) ||
      Boolean(preview.pressure?.recovery);
  }

  append(chunk: Chunk) {
    const { mesh, bounds, tiles, visibilityCell: cell } = chunk;
    // Untiled casters only save a host test if a shared cell suffices.
    if (!tiles && (this.constrained || !cell || cell.count === 1)) return false;
    let layout = layouts.get(chunk);
    if (layout === undefined) {
      layout = shadowLayout(chunk);
      layouts.set(chunk, layout);
    }
    if (!layout) return false;
    // Only use the cell's enclosing box. Camera visibility cannot exclude
    // an offscreen building that casts onto visible ground.
    if (cell) {
      let intersects = this.cells.get(cell);
      if (intersects === undefined) {
        intersects = this.inside(cell.bounds);
        this.cells.set(cell, intersects);
      }
      if (!intersects) return true;
    }
    // Leave admission, missing-geometry retries and mask priorities exact.
    const resident = this.preview.geometry.get(mesh);
    if (!resident || (mesh.instances && !resident.poses)) return false;
    // Refreshing a resident geometry's age affects eviction under a finite
    // budget. Check membership there as well, then compact the tiles on GPU.
    const exact = layout.masked || this.constrained;
    if ((!cell || exact) && !this.inside(bounds)) return true;
    if (exact && tiles && !tiles.some((tile) => this.inside(tile.bounds))) return true;
    const distance =
      layout.masked || mesh.vegetationFadeStart !== undefined
        ? streetDistance(bounds, this.eye)
        : 0;
    const range =
      mesh.vegetationFadeStart !== undefined
        ? (mesh.vegetation ?? 0) * this.preview.modelLodScaleAt(distance, true)
        : 0;
    for (const { caster, mask } of layout.spans) {
      if (mask) {
        const texture = this.world.canopyTextures.get(mask) ?? this.world.textures.get(mask);
        if (texture) this.casters.push({ ...caster, range, mask: texture, maskDistance: distance });
      } else this.casters.push(range ? { ...caster, range } : caster);
    }
    return true;
  }
}

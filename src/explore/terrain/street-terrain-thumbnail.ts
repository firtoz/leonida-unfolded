import type { Bounds } from "../../map/native-spatial";
import { streetTerrainTileSize } from "../world/street-grid";
import type { StreetChunk } from "../assets/street-mesh";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { Image } from "../../textures/texture";

const terrainThumbnailSide = 64;
const terrainThumbnailWorkBudgetMs = 3;

export function terrainDebugTexture(base: Image, mips: readonly Image[] = []): Image {
  const image =
    mips.find((mip) => mip.width <= terrainThumbnailSide && mip.height <= terrainThumbnailSide) ??
    base;
  const width = Math.min(image.width, terrainThumbnailSide),
    height = Math.min(image.height, terrainThumbnailSide);
  if (width === image.width && height === image.height) return image;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const source =
        (Math.floor(((y + 0.5) * image.height) / height) * image.width +
          Math.floor(((x + 0.5) * image.width) / width)) *
        4;
      const out = (y * width + x) * 4;
      for (let channel = 0; channel < 4; channel++)
        rgba[out + channel] = image.rgba[source + channel];
    }
  return { width, height, rgba };
}

type TerrainSpan = NonNullable<StreetChunk["appearance"]>["spans"][number];
type TerrainPreviewSource = { direct?: Image; projected?: Image };
type TerrainThumbnailInput = {
  mesh: StreetChunk;
  bounds: Bounds;
  origin: readonly [number, number, number];
  textures: ReadonlyMap<TerrainSpan, TerrainPreviewSource>;
};

export function terrainDebugRaster({
  mesh,
  bounds,
  origin,
  textures,
}: TerrainThumbnailInput): Image {
  const [left, bottom, low, right, top, high] = bounds;
  const width = terrainThumbnailSide,
    height = terrainThumbnailSide,
    rgba = new Uint8ClampedArray(width * height * 4);
  const spanX = right - left,
    spanY = top - bottom;
  if (spanX <= 0 || spanY <= 0) return { width, height, rgba };
  const heights = new Float32Array(width * height).fill(-Infinity);
  const { vertices, indices, appearance } = mesh,
    uv = appearance?.uv;
  const scaleX = width / spanX,
    scaleY = height / spanY;
  const draw = (first: number, count: number, source?: TerrainPreviewSource, cutout = false) => {
    const projected = source?.direct ? undefined : source?.projected;
    const image = source?.direct ?? projected;
    for (let i = first; i + 2 < first + count; i += 3) {
      const a = indices[i] * 4,
        b = indices[i + 1] * 4,
        c = indices[i + 2] * 4;
      const ax = (vertices[a] - left) * scaleX,
        ay = (top - vertices[a + 1]) * scaleY;
      const bx = (vertices[b] - left) * scaleX,
        by = (top - vertices[b + 1]) * scaleY;
      const cx = (vertices[c] - left) * scaleX,
        cy = (top - vertices[c + 1]) * scaleY;
      const dx = bx - ax,
        dy = by - ay,
        ex = cx - ax,
        ey = cy - ay,
        area = dx * ey - dy * ex;
      if (!area) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)),
        y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5));
      const x1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) - 0.5)),
        y1 = Math.min(height - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
      const za = vertices[a + 2],
        zb = vertices[b + 2],
        zc = vertices[c + 2];
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5 - ax,
            py = y + 0.5 - ay;
          const v = (px * ey - py * ex) / area,
            w = (dx * py - dy * px) / area,
            u = 1 - v - w;
          if (u < 0 || v < 0 || w < 0) continue;
          const cell = y * width + x,
            depth = u * za + v * zb + w * zc;
          if (depth < heights[cell]) continue;
          const out = cell * 4;
          if (image) {
            const rawU = projected
              ? (left + (x + 0.5) / scaleX + origin[0] - mesh.origin[0]) / streetTerrainTileSize
              : u * uv![a / 2] + v * uv![b / 2] + w * uv![c / 2];
            const rawV = projected
              ? 1 - (top - (y + 0.5) / scaleY + origin[1] - mesh.origin[1]) / streetTerrainTileSize
              : u * uv![a / 2 + 1] + v * uv![b / 2 + 1] + w * uv![c / 2 + 1];
            const tx = Math.min(
              image.width - 1,
              Math.floor((projected ? Math.max(0, rawU) : rawU - Math.floor(rawU)) * image.width),
            );
            const ty = Math.min(
              image.height - 1,
              Math.floor((projected ? Math.max(0, rawV) : rawV - Math.floor(rawV)) * image.height),
            );
            const at = (ty * image.width + tx) * 4;
            if (cutout && !image.rgba[at + 3]) continue;
            rgba[out] = image.rgba[at];
            rgba[out + 1] = image.rgba[at + 1];
            rgba[out + 2] = image.rgba[at + 2];
          } else {
            const relief = (depth - low) / (high - low || 1);
            rgba[out] = 73 + relief * 46;
            rgba[out + 1] = 84 + relief * 46;
            rgba[out + 2] = 76 + relief * 40;
          }
          heights[cell] = depth;
          rgba[out + 3] = 255;
        }
    }
  };
  if (appearance?.spans.length) {
    for (const span of appearance.spans)
      if (!span.overlay && !span.water)
        draw(span.first, span.count, textures.get(span), span.cutout);
  } else draw(0, indices.length);
  return { width, height, rgba };
}

export class StreetTerrainThumbnails {
  private readonly textures = new WeakMap<StreetTextureHandle, Image>();
  private previews?: WeakMap<
    StreetChunk,
    {
      canvas: HTMLCanvasElement;
      revision: number;
      sources: ReadonlyMap<TerrainSpan, TerrainPreviewSource>;
    }
  >;
  private revision = 0;
  private deadline = 0;
  private built = false;
  pending = false;

  setEnabled(enabled: boolean) {
    if (enabled) this.previews ??= new WeakMap();
    else this.previews = undefined;
  }

  install(handle: StreetTextureHandle, image: Image, mips?: readonly Image[]) {
    this.textures.set(handle, terrainDebugTexture(image, mips));
    this.revision++;
  }

  begin() {
    this.built = false;
    this.pending = false;
    this.deadline = performance.now() + terrainThumbnailWorkBudgetMs;
  }

  preview(
    mesh: StreetChunk,
    bounds: Bounds,
    origin: TerrainThumbnailInput["origin"],
    ground: ReadonlyMap<string, StreetTextureHandle | null>,
  ) {
    if (!this.previews) return;
    const cached = this.previews.get(mesh);
    if (cached?.revision === this.revision) return cached.canvas;
    const sources = new Map<TerrainSpan, TerrainPreviewSource>();
    const hasUV = mesh.appearance?.uv.length === mesh.vertices.length / 2;
    const groundImage = (id: string | null | undefined) => {
      const handle = id ? ground.get(id) : null;
      return handle ? this.textures.get(handle) : undefined;
    };
    for (const span of mesh.appearance?.spans ?? []) {
      if (span.overlay || span.water) continue;
      const direct = hasUV && span.ground !== false ? groundImage(span.texture) : undefined;
      const projected = direct ? undefined : groundImage(span.fallback);
      if (direct || projected) sources.set(span, { direct, projected });
    }
    if (
      cached &&
      cached.sources.size === sources.size &&
      [...sources].every(([span, { direct, projected }]) => {
        const previous = cached.sources.get(span);
        return previous?.direct === direct && previous?.projected === projected;
      })
    ) {
      cached.revision = this.revision;
      return cached.canvas;
    }
    if (this.built && performance.now() >= this.deadline) {
      this.pending = true;
      return cached?.canvas;
    }
    this.built = true;
    const { width, height, rgba } = terrainDebugRaster({ mesh, bounds, origin, textures: sources });
    const canvas = cached?.canvas ?? document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.putImageData(new ImageData(rgba, width, height), 0, 0);
    this.previews.set(mesh, { canvas, revision: this.revision, sources });
    return canvas;
  }
}

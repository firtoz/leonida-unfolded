import { streetSignQuads, type StreetSignFont } from "../materials/street-sign-font";
import { signGlyphPrefix } from "../terrain/street-terrain-material";
import { appendGeometry, materialUVCoordinates } from "./street-drawable-vertices";
import type { AppearanceBuilder, Vec3 } from "./street-mesh-types";
import type { Placement } from "./street-placement";

export function appendRuntimeSign(
  gpu: DataView,
  vertex: number,
  index: number,
  placement: Placement,
  origin: Vec3,
  material: number,
  vertices: number[],
  indices: number[],
  appearance: AppearanceBuilder,
  font: StreetSignFont,
) {
  const corners: number[] = [],
    triangles: number[] = [];
  appendGeometry(gpu, vertex, index, material, placement, origin, corners, triangles);
  if (corners.length !== 16 || triangles.length !== 6) return;
  const uv = materialUVCoordinates(gpu, vertex, 4, 0x0c);
  if (!uv) return;
  const u = [uv[0], uv[2], uv[4], uv[6]],
    v = [uv[1], uv[3], uv[5], uv[7]];
  const quads = streetSignQuads(font, placement.signLabel!, [
    Math.min(...u),
    Math.min(...v),
    Math.max(...u),
    Math.max(...v),
  ]);
  if (!quads) return;
  const [a, b, c] = triangles;
  const ux = u[b] - u[a],
    uy = u[c] - u[a],
    vx = v[b] - v[a],
    vy = v[c] - v[a];
  const determinant = ux * vy - uy * vx;
  if (Math.abs(determinant) < 1e-6) return;
  const point = (s: number, t: number) => {
    const tx = ((s - u[a]) * vy - (t - v[a]) * uy) / determinant;
    const ty = ((t - v[a]) * ux - (s - u[a]) * vx) / determinant;
    return [0, 1, 2].map((axis) => {
      const start = corners[4 * a + axis];
      return start + tx * (corners[4 * b + axis] - start) + ty * (corners[4 * c + axis] - start);
    });
  };
  const fourth = [0, 1, 2, 3].find((i) => i !== a && i !== b && i !== c);
  if (
    fourth === undefined ||
    point(u[fourth], v[fourth]).some(
      (value, lane) => Math.abs(value - corners[fourth * 4 + lane]) > 0.002,
    )
  )
    return;
  const first = indices.length,
    base = vertices.length / 4;
  const { rgba } = placement.signLabel!;
  if (rgba >>> 24 !== 255) return;
  // The native layout writes normalized RGB directly to the linear color
  // target. Encode it for the viewer's sRGB vertex palette attribute.
  const color = [0, 8, 16].map((shift) => {
    const linear = ((rgba >>> shift) & 255) / 255;
    return 255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055);
  });
  color.push(255);
  const colors = new Uint8Array(quads.length * 16);
  for (const [
    i,
    {
      panel: [left, top, right, bottom],
      atlas: [x0, y0, x1, y1],
    },
  ] of quads.entries()) {
    const at = base + i * 4;
    vertices.push(
      ...point(left, top),
      material,
      ...point(right, top),
      material,
      ...point(right, bottom),
      material,
      ...point(left, bottom),
      material,
    );
    appearance.uv.push(x0, y0, x1, y0, x1, y1, x0, y1);
    if (determinant > 0) indices.push(at, at + 1, at + 2, at, at + 2, at + 3);
    else indices.push(at, at + 2, at + 1, at, at + 3, at + 2);
    for (let corner = 0; corner < 4; corner++) colors.set(color, i * 16 + corner * 4);
  }
  (appearance.terrainColors ??= []).push({ first: base, values: colors });
  appearance.spans.push({
    first,
    count: indices.length - first,
    texture: signGlyphPrefix + font.texture,
    overlay: true,
    frontOnlyDecal: true,
    surfacePalette: true,
  });
}

import { streetOverviewAlbedoColorMarker } from "../materials/street-material-constants";
import type { StreetOverviewAlbedo } from "./street-overview-albedo.disk";

export function overviewTerrainColors(
  atlas: StreetOverviewAlbedo,
  vertices: ArrayLike<number>,
  origin: readonly [number, number, number],
) {
  const {
    width,
    height,
    rgba,
    bounds: [west, south, east, north],
  } = atlas;
  const colors = new Uint8Array(vertices.length);
  for (let i = 0; i < vertices.length; i += 4) {
    const x = origin[0] + vertices[i];
    const y = origin[1] + vertices[i + 1];
    if (x < west || x > east || y < south || y > north) {
      colors[i + 3] = 255;
      continue;
    }
    const u = ((x - west) / (east - west)) * width - 0.5;
    const v = ((north - y) / (north - south)) * height - 0.5;
    const col = Math.floor(u),
      row = Math.floor(v);
    const left = Math.max(0, col),
      right = Math.min(width - 1, col + 1);
    const top = Math.max(0, row),
      bottom = Math.min(height - 1, row + 1);
    const dx = u - col,
      dy = v - row;
    for (let channel = 0; channel < 3; channel++) {
      const a = rgba[(top * width + left) * 4 + channel];
      const b = rgba[(top * width + right) * 4 + channel];
      const c = rgba[(bottom * width + left) * 4 + channel];
      const d = rgba[(bottom * width + right) * 4 + channel];
      const upper = a + dx * (b - a);
      colors[i + channel] = Math.round(upper + dy * (c + dx * (d - c) - upper));
    }
    colors[i + 3] = streetOverviewAlbedoColorMarker;
  }
  return colors;
}

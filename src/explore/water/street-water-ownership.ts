import type { Bounds } from "../../map/native-spatial";
import type { StreetChunk } from "../assets/street-mesh";
import { streetWaterOwnership as layout } from "./street-water-constants";

export type StreetWaterOwnerRange = {
  mesh: Pick<StreetChunk, "vertices" | "indices">;
  first: number;
  count: number;
};

export function packStreetWaterOwnership(
  bounds: Bounds,
  owners: readonly StreetWaterOwnerRange[],
  maximumBytes: number,
): Uint32Array | undefined {
  const [west, south, , east, north] = bounds;
  const cols = Math.max(1, Math.ceil((east - west) / layout.cellMeters));
  const rows = Math.max(1, Math.ceil((north - south) / layout.cellMeters));
  const binCount = cols * rows;
  const headerBytes = (layout.headerWords + binCount + 1) * Uint32Array.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(binCount) || headerBytes > maximumBytes) return;
  const bins = Array.from({ length: binCount }, () => [] as number[]);
  const triangles: number[] = [];
  for (const {
    mesh: { vertices, indices },
    first,
    count,
  } of owners) {
    if (first < 0 || count % 3 || first + count > indices.length) return;
    for (let at = first; at < first + count; at += 3) {
      const a = indices[at] * 4,
        b = indices[at + 1] * 4,
        c = indices[at + 2] * 4;
      const ax = vertices[a] - west,
        ay = vertices[a + 1] - south,
        bx = vertices[b] - west,
        by = vertices[b + 1] - south,
        cx = vertices[c] - west,
        cy = vertices[c + 1] - south;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (!Number.isFinite(area)) return;
      if (area === 0) continue;
      const left = Math.max(0, Math.floor(Math.min(ax, bx, cx) / layout.cellMeters));
      const right = Math.min(cols - 1, Math.floor(Math.max(ax, bx, cx) / layout.cellMeters));
      const bottom = Math.max(0, Math.floor(Math.min(ay, by, cy) / layout.cellMeters));
      const top = Math.min(rows - 1, Math.floor(Math.max(ay, by, cy) / layout.cellMeters));
      if (left > right || bottom > top) continue;
      const triangle = triangles.length / layout.triangleWords;
      triangles.push(ax, ay, bx, by, cx, cy);
      for (let y = bottom; y <= top; y++)
        for (let x = left; x <= right; x++) bins[y * cols + x].push(triangle);
    }
  }
  const addresses = layout.headerWords + bins.length + 1;
  const triangleStart = addresses + bins.reduce((sum, bin) => sum + bin.length, 0);
  const words = triangleStart + triangles.length;
  if (words * Uint32Array.BYTES_PER_ELEMENT > maximumBytes) return;
  const packed = new Uint32Array(words);
  const floats = new Float32Array(packed.buffer);
  floats.set([west, south]);
  packed.set([cols, rows, triangleStart], 2);
  let offset = addresses;
  for (const [index, bin] of bins.entries()) {
    packed[layout.headerWords + index] = offset;
    packed.set(bin, offset);
    offset += bin.length;
  }
  packed[layout.headerWords + bins.length] = offset;
  floats.set(triangles, triangleStart);
  return packed;
}

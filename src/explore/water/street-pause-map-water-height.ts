import type { ElevationGrid } from "./street-coastal-elevation";

type Point = [number, number, number];

/** Keeps the part of a polygon whose signed distance is nonnegative. */
function clipPauseMapWaterPolygon(polygon: Point[], distance: (point: Point) => number): Point[] {
  if (!polygon.length) return polygon;
  const result: Point[] = [];
  let before = polygon[polygon.length - 1];
  let beforeDistance = distance(before);
  for (const point of polygon) {
    const d = distance(point);
    if (beforeDistance < 0 !== d < 0) {
      const t = beforeDistance / (beforeDistance - d);
      result.push([
        before[0] + t * (point[0] - before[0]),
        before[1] + t * (point[1] - before[1]),
        before[2] + t * (point[2] - before[2]),
      ]);
    }
    if (d >= 0) result.push(point);
    before = point;
    beforeDistance = d;
  }
  return result;
}

/** Reads the same two terrain planes used to clip Pause Map water. */
export function samplePauseMapWaterBed(
  grid: ElevationGrid,
  x: number,
  y: number,
): number | undefined {
  const u = (x - grid.west) / grid.stepX - 0.5;
  const v = (grid.north - y) / grid.stepY - 0.5;
  const column = Math.floor(u);
  const row = Math.floor(v);
  if (column < 0 || row < 0 || column + 1 >= grid.width || row + 1 >= grid.height) return;
  const east = u - column;
  const south = v - row;
  const at = row * grid.width + column;
  const a = grid.samples[at];
  const b = grid.samples[at + 1];
  const c = grid.samples[at + grid.width];
  const d = grid.samples[at + grid.width + 1];
  const raw =
    east + south <= 1
      ? a + (b - a) * east + (c - a) * south
      : d + (c - d) * (1 - east) + (b - d) * (1 - south);
  return (raw - grid.datum) * grid.metersPerUnit;
}

/** Clips presentation water against the decoded height atlas, retaining its authored Z. */
export function clipPauseMapWaterHeight(polygon: Point[], grid: ElevationGrid): Point[][] {
  if (polygon.length < 3) return [];
  const { stepX, stepY, samples, width, height } = grid;
  const west = grid.west + stepX * 0.5;
  const north = grid.north - stepY * 0.5;
  const x0 = Math.floor((Math.min(...polygon.map((p) => p[0])) - west) / stepX);
  const x1 = Math.ceil((Math.max(...polygon.map((p) => p[0])) - west) / stepX);
  const y0 = Math.floor((north - Math.max(...polygon.map((p) => p[1]))) / stepY);
  const y1 = Math.ceil((north - Math.min(...polygon.map((p) => p[1]))) / stepY);
  // The existing map geometry provides coverage when the atlas has no samples.
  if (x0 < 0 || y0 < 0 || x1 >= width || y1 >= height) return [polygon];
  const z0 = Math.min(...polygon.map((p) => p[2]));
  const z1 = Math.max(...polygon.map((p) => p[2]));
  const terrainZ = (i: number) => (samples[i] - grid.datum) * grid.metersPerUnit;
  let lowest = Infinity,
    highest = -Infinity;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const z = terrainZ(y * width + x);
      lowest = Math.min(lowest, z);
      highest = Math.max(highest, z);
    }
  if (z0 >= highest) return [polygon];
  if (z1 <= lowest) return [];

  const result: Point[][] = [];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const sample = y * width + x;
      const a = terrainZ(sample),
        b = terrainZ(sample + 1);
      const c = terrainZ(sample + width),
        d = terrainZ(sample + width + 1);
      if (z1 <= Math.min(a, b, c, d)) continue;
      const left = west + x * stepX;
      const top = north - y * stepY;
      const east = (p: Point) => (p[0] - left) / stepX;
      const south = (p: Point) => (top - p[1]) / stepY;
      const diagonal = (p: Point) => 1 - east(p) - south(p);

      let cell = clipPauseMapWaterPolygon(polygon, east);
      cell = clipPauseMapWaterPolygon(cell, (p) => 1 - east(p));
      cell = clipPauseMapWaterPolygon(cell, south);
      cell = clipPauseMapWaterPolygon(cell, (p) => 1 - south(p));
      if (cell.length < 3) continue;
      if (z0 >= Math.max(a, b, c, d)) {
        result.push(cell);
        continue;
      }
      // Use the same north-east to south-west diagonal as the overview mesh.
      const upper = clipPauseMapWaterPolygon(
        clipPauseMapWaterPolygon(cell, diagonal),
        (p) => p[2] - (a + (b - a) * east(p) + (c - a) * south(p)),
      );
      const lower = clipPauseMapWaterPolygon(
        clipPauseMapWaterPolygon(cell, (p) => -diagonal(p)),
        (p) => p[2] - (d + (c - d) * (1 - east(p)) + (b - d) * (1 - south(p))),
      );
      if (upper.length >= 3) result.push(upper);
      if (lower.length >= 3) result.push(lower);
    }
  return result;
}

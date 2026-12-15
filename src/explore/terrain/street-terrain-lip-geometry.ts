import type { StreetChunk } from "../assets/street-mesh";
import {
  streetTerrainLipShadow as settings,
  streetTerrainLipSelection as layout,
} from "../lighting/street-shadow-constants";

type Point = readonly [number, number, number];
type LipEdge = { first: number; height: number };

export type StreetTerrainLip = { first: number; wall: number };
export type StreetTerrainLipSource = {
  offsets: Uint32Array<ArrayBuffer>;
  packed?: Uint32Array<ArrayBuffer>;
};
export type StreetTerrainLipGeometry = Pick<StreetChunk, "indices" | "vertices"> & {
  spans: readonly {
    first: number;
    count: number;
    overlay?: boolean;
    cutout?: boolean;
    water?: boolean;
  }[];
};

function weldKey(point: Point) {
  return point.map((value) => Math.round(value * settings.weldPointsPerMeter)).join(",");
}

export function findStreetTerrainLips(geometry: StreetTerrainLipGeometry): StreetTerrainLip[] {
  const lips: StreetTerrainLip[] = [];
  const edges = new Map<string, LipEdge[]>();
  const walls: { first: number; points: Point[] }[] = [];
  const { indices, vertices, spans } = geometry;
  for (const span of spans) {
    if (span.overlay || span.cutout || span.water) continue;
    for (let first = span.first; first < span.first + span.count; first += 3) {
      const points = [0, 1, 2].map((corner): Point => {
        const at = indices[first + corner] * 4;
        return [vertices[at], vertices[at + 1], vertices[at + 2]];
      });
      const [a, b, c] = points;
      const [ux, uy, uz] = b.map((value, i) => value - a[i]);
      const [vx, vy, vz] = c.map((value, i) => value - a[i]);
      const nz = ux * vy - uy * vx;
      const length = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz);
      if (!length) continue;
      const normalZ = Math.abs(nz) / length;
      if (normalZ < settings.wallNormalZMaximum) {
        walls.push({ first, points });
        continue;
      }
      if (normalZ < settings.topNormalZMinimum) continue;
      for (let i = 0; i < points.length; i++) {
        const from = points[i],
          to = points[(i + 1) % 3],
          other = points[(i + 2) % 3];
        if (Math.abs(from[2] - to[2]) > settings.maxEdgeRiseMeters) continue;
        const dx = to[0] - from[0],
          dy = to[1] - from[1];
        const edgeLength = Math.hypot(dx, dy);
        if (edgeLength < settings.minEdgeLengthMeters) continue;
        const width = Math.abs(dx * (other[1] - from[1]) - dy * (other[0] - from[0])) / edgeLength;
        if (width < settings.minLipWidthMeters || width > settings.maxLipWidthMeters) continue;
        const key = [weldKey(from), weldKey(to)].sort().join("/");
        const uses = edges.get(key) ?? [];
        uses.push({ first, height: (from[2] + to[2]) / 2 });
        edges.set(key, uses);
      }
    }
  }
  for (const { first: wall, points } of walls) {
    if (!edges.size) break;
    const keys = points.map(weldKey);
    for (let i = 0; i < points.length; i++) {
      const key = [keys[i], keys[(i + 1) % 3]].sort().join("/");
      const oppositeHeight = points[(i + 2) % 3][2];
      for (const edge of edges.get(key) ?? []) {
        const drop = edge.height - oppositeHeight;
        if (drop >= settings.minWallDropMeters && drop <= settings.maxWallDropMeters)
          lips.push({ first: edge.first, wall });
      }
    }
  }
  return lips.sort((a, b) => a.first - b.first);
}

// Keep welding and edge adjacency on the geometry worker. The distance
// test needs only XY for both triangles and the original top indices.
export function terrainLipSource(geometry: StreetTerrainLipGeometry): StreetTerrainLipSource {
  const lips = findStreetTerrainLips(geometry);
  const { edge, pair } = layout;
  // Transfer the sorted triangle offsets without cloning one object per wall.
  const offsets = new Uint32Array(lips.length * edge.words);
  for (let i = 0; i < lips.length; i++) {
    offsets[i * edge.words + edge.top] = lips[i].first;
    offsets[i * edge.words + edge.wall] = lips[i].wall;
  }
  if (lips.length < layout.minPairs || lips.length > layout.maxCellPairs) return { offsets };
  const { indices, vertices } = geometry;
  const packed = new Uint32Array(lips.length * pair.words);
  const xy = new Float32Array(packed.buffer);
  for (let i = 0; i < lips.length; i++) {
    const { first, wall } = lips[i];
    const base = i * pair.words;
    packed[base + pair.first] = first;
    for (let j = 0; j < 3; j++) {
      const top = indices[first + j];
      const side = indices[wall + j];
      packed[base + pair.indices + j] = top;
      for (let axis = 0; axis < 2; axis++) {
        xy[base + pair.top + 2 * j + axis] = vertices[4 * top + axis];
        xy[base + pair.wall + 2 * j + axis] = vertices[4 * side + axis];
      }
    }
  }
  return { offsets, packed };
}

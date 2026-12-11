import type { Archive } from "../../archives/archive.disk";
import { loadPauseMapParts } from "../../map/native-map.disk";
import { pauseMapWater } from "../../map/pause-map-constants";
import { CELL } from "../../map/recover";
import { emptyBounds, type Bounds } from "../../map/native-spatial";
import type { StreetChunk } from "../assets/street-mesh";
import { oceanRadius, streetTerrainTileSize as tileSize } from "../world/street-grid";
import type { ElevationGrid } from "./street-coastal-elevation";
import { clipPauseMapWaterHeight, samplePauseMapWaterBed } from "./street-pause-map-water-height";
import { streetWaterMaterial } from "./street-water-constants";

type Point = [number, number, number];

type SurfaceTile = {
  origin: StreetChunk["origin"];
  bounds: Bounds;
  routeAltitudes: Set<number>;
  directFootprintIndices: number;
  vertices: number[];
};

function clip(points: Point[], axis: 0 | 1, limit: number, keepGreater: boolean) {
  if (!points.length) return points;
  const result: Point[] = [];
  let before = points.at(-1)!;
  for (const point of points) {
    const beforeInside = keepGreater ? before[axis] >= limit : before[axis] <= limit;
    const inside = keepGreater ? point[axis] >= limit : point[axis] <= limit;
    if (beforeInside !== inside) {
      const t = (limit - before[axis]) / (point[axis] - before[axis]);
      const edge: Point = [
        before[0] + t * (point[0] - before[0]),
        before[1] + t * (point[1] - before[1]),
        before[2] + t * (point[2] - before[2]),
      ];
      edge[axis] = limit;
      result.push(edge);
    }
    if (inside) result.push(point);
    before = point;
  }
  return result;
}

function addPoint(tile: SurfaceTile, [worldX, worldY, z]: Point) {
  const x = worldX - tile.origin[0],
    y = worldY - tile.origin[1];
  tile.vertices.push(x, y, z, streetWaterMaterial.local);
  const { bounds } = tile;
  bounds[0] = Math.min(bounds[0], x);
  bounds[1] = Math.min(bounds[1], y);
  bounds[2] = Math.min(bounds[2], z);
  bounds[3] = Math.max(bounds[3], x);
  bounds[4] = Math.max(bounds[4], y);
  bounds[5] = Math.max(bounds[5], z);
}

export async function loadStreetPauseMapWater(
  archive: Archive,
  coastalHeight?: Promise<ElevationGrid | undefined>,
) {
  const roles = pauseMapWater;
  const [parts, height] = await Promise.all([
    loadPauseMapParts(
      archive,
      () => {},
      (name) =>
        name === roles.routeSurfaceResource ||
        name === roles.shallowsResource ||
        name === roles.baseSurfaceResource,
    ),
    coastalHeight,
  ]);

  const tiles = new Map<string, SurfaceTile>();
  const hasRouteNear = (
    altitude: number,
    left: number,
    right: number,
    bottom: number,
    top: number,
  ) => {
    for (let y = bottom - 1; y <= top + 1; y++)
      for (let x = left - 1; x <= right + 1; x++) {
        const routes = tiles.get(`${x},${y}`)?.routeAltitudes;
        if (!routes) continue;
        for (const route of routes)
          if (Math.abs(route - altitude) <= roles.adjoiningAltitudeToleranceMeters) return true;
      }
    return false;
  };
  const indexPart = (material: string) => {
    for (const { name, vertices, indices } of parts) {
      if (name !== material) continue;
      const point = (index: number): Point => [
        vertices[index * 4] * CELL,
        -vertices[index * 4 + 1] * CELL,
        vertices[index * 4 + 2] * CELL,
      ];
      for (let at = 0; at < indices.length; at += 3) {
        const a = point(indices[at]),
          b = point(indices[at + 1]),
          c = point(indices[at + 2]);
        if (Math.min(a[2], b[2], c[2]) <= roles.minimumRaisedSurfaceMeters) continue;
        const left = Math.floor(Math.min(a[0], b[0], c[0]) / tileSize),
          right = Math.floor(Math.max(a[0], b[0], c[0]) / tileSize),
          bottom = Math.floor(Math.min(a[1], b[1], c[1]) / tileSize),
          top = Math.floor(Math.max(a[1], b[1], c[1]) / tileSize);
        const altitude = (a[2] + b[2] + c[2]) / 3;
        const route = material === roles.routeSurfaceMaterial;
        const broadSurface = material === roles.baseSurfaceMaterial;
        // Base and shore materials also contain water presentation layers.
        // Keep a raised triangle when a nearby route surface supports its level.
        if (!route && !hasRouteNear(altitude, left, right, bottom, top)) continue;
        for (let y = bottom; y <= top; y++)
          for (let x = left; x <= right; x++) {
            const west = x * tileSize,
              south = y * tileSize;
            let clipped = clip([a, b, c], 0, west, true);
            clipped = clip(clipped, 0, west + tileSize, false);
            clipped = clip(clipped, 1, south, true);
            clipped = clip(clipped, 1, south + tileSize, false);
            const polygons =
              !route && height ? clipPauseMapWaterHeight(clipped, height) : [clipped];
            for (const polygon of polygons)
              for (let i = 1; i + 1 < polygon.length; i++) {
                const [u, v, w] = [polygon[0], polygon[i], polygon[i + 1]];
                if ((v[0] - u[0]) * (w[1] - u[1]) === (v[1] - u[1]) * (w[0] - u[0])) continue;
                const key = `${x},${y}`;
                let tile = tiles.get(key);
                if (!tile) {
                  tile = {
                    origin: [west, south, 0],
                    bounds: emptyBounds(),
                    routeAltitudes: new Set(),
                    directFootprintIndices: 0,
                    vertices: [],
                  };
                  tiles.set(key, tile);
                }
                if (route) tile.routeAltitudes.add(altitude);
                if (!broadSurface) tile.directFootprintIndices += 3;
                addPoint(tile, u);
                addPoint(tile, v);
                addPoint(tile, w);
              }
          }
      }
    }
  };
  // Keep the direct route and shore footprint as a single prefix before broad base water.
  indexPart(roles.routeSurfaceMaterial);
  indexPart(roles.shallowsMaterial);
  indexPart(roles.baseSurfaceMaterial);
  return ([x, y]: readonly [number, number], known: Set<string>) => {
    const wanted: string[] = [],
      meshes: StreetChunk[] = [];
    for (const [key, { origin, bounds, vertices, directFootprintIndices }] of tiles) {
      const [left, bottom, , right, top] = bounds;
      if (
        Math.hypot(
          Math.max(0, origin[0] + left - x, x - origin[0] - right),
          Math.max(0, origin[1] + bottom - y, y - origin[1] - top),
        ) > oceanRadius
      )
        continue;
      const id = `pause-map-water:${key}`;
      wanted.push(id);
      if (known.has(id)) continue;
      const count = vertices.length / 4;
      const opticalDepth = height ? new Float32Array(count * 2) : undefined;
      if (height && opticalDepth) {
        for (let first = 0; first < count; first += 3) {
          const a = first * 4;
          const b = a + 4;
          const c = b + 4;
          const bedA = samplePauseMapWaterBed(
            height,
            vertices[a] + origin[0],
            vertices[a + 1] + origin[1],
          );
          const bedB = samplePauseMapWaterBed(
            height,
            vertices[b] + origin[0],
            vertices[b + 1] + origin[1],
          );
          const bedC = samplePauseMapWaterBed(
            height,
            vertices[c] + origin[0],
            vertices[c + 1] + origin[1],
          );
          if (bedA === undefined || bedB === undefined || bedC === undefined) continue;
          // Carry signed depth until shading. Clamping corner values would
          // overstate shallow water on triangles that cross the bed.
          const uv = first * 2;
          opticalDepth[uv] = vertices[a + 2] - bedA;
          opticalDepth[uv + 1] = 1;
          opticalDepth[uv + 2] = vertices[b + 2] - bedB;
          opticalDepth[uv + 3] = 1;
          opticalDepth[uv + 4] = vertices[c + 2] - bedC;
          opticalDepth[uv + 5] = 1;
        }
      }
      meshes.push({
        id,
        origin,
        bounds,
        kind: "water",
        modelName: "Pause Map water preview",
        pauseMapWater: { directFootprintIndices },
        appearance: opticalDepth ? { uv: opticalDepth, spans: [] } : undefined,
        visualOnly: true,
        drawDistance: oceanRadius,
        vertices: Float32Array.from(vertices),
        indices: Uint32Array.from({ length: count }, (_, i) => i),
      });
    }
    return { wanted, meshes };
  };
}

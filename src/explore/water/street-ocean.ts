import {
  streetOverviewLandMaterial,
  streetOverviewSeabedMaterial,
} from "../materials/street-material-constants";
import type { StreetOverviewAlbedo } from "../terrain/street-overview-albedo.disk";
import { overviewTerrainColors } from "../terrain/street-overview-albedo";
import { readOverviewElevation } from "../../map/layers";
import { CELL, loadWorld, type Rect } from "../../map/recover";
import type { Archive } from "../../archives/archive.disk";
import type { StreetChunk } from "../assets/street-mesh";
import type { StreetWaterHeightReader } from "./street-water-height-atlas.disk";
import { buildStreetOceanShoreline, type OverviewShoreCuts } from "./street-ocean-shoreline";
import { streetOceanShorelineCache } from "./street-water-constants";
import {
  oceanConnectedSamples,
  refineCoastalElevation,
  type ElevationGrid,
} from "./street-coastal-elevation";
import {
  oceanRadius,
  overviewTerrainRadius,
  overviewTerrainTileSize as terrainTile,
} from "../world/street-grid";

const seaLevel = 27988,
  elevationScale = 0.010733639;
const minimumDepth = 0.15;
// The native water geometry shader scales the R16_UNORM height by 1600 m
// and uses signed shoreline thresholds centered on half that span.
const coastalHeightRangeMeters = 1600;
const coastalHeightUnormMax = 0xffff;

// The worker transfers output arrays and the renderer relocates vertices.
// Keep a private copy of the connected shore and the matching cut terrain
// together. Each elevation source and tide interval owns its own cache.
class ShorelineTiles {
  private readonly tiles = new Map<string, { meshes: StreetChunk[]; bytes: number }>();
  private bytes = 0;

  get(id: string) {
    const tile = this.tiles.get(id);
    if (!tile) return;
    this.tiles.delete(id);
    this.tiles.set(id, tile);
    return structuredClone(tile.meshes);
  }

  remember(id: string, meshes: StreetChunk[]) {
    const { maximumTiles, maximumBytes } = streetOceanShorelineCache;
    const bytes = meshes
      .flatMap((mesh) => (mesh.coarseCoast ? [mesh, mesh.coarseCoast] : [mesh]))
      .reduce(
        (sum, mesh) =>
          sum +
          mesh.vertices.byteLength +
          mesh.indices.byteLength +
          (mesh.appearance?.uv.byteLength ?? 0) +
          (mesh.normals?.byteLength ?? 0) +
          (mesh.terrainColors?.byteLength ?? 0),
        0,
      );
    if (bytes > maximumBytes || this.tiles.has(id)) return;
    while (this.tiles.size >= maximumTiles || this.bytes + bytes > maximumBytes) {
      const [oldest, tile] = this.tiles.entries().next().value!;
      this.tiles.delete(oldest);
      this.bytes -= tile.bytes;
    }
    this.tiles.set(id, { meshes: structuredClone(meshes), bytes });
    this.bytes += bytes;
  }
}

export async function loadStreetOcean(
  common: Archive,
  textures: Archive,
  coastalHeight?: Promise<StreetWaterHeightReader | undefined>,
  overviewAlbedo?: Promise<StreetOverviewAlbedo | undefined>,
  surfaceMeters = 0,
  lowMeters = surfaceMeters,
  coarseFromTriangles = Infinity,
) {
  const [world, { elevation, width, height }, atlas, albedo] = await Promise.all([
    loadWorld(common),
    readOverviewElevation(textures),
    coastalHeight,
    overviewAlbedo,
  ]);
  const nativeHeight = await atlas?.readGlobal().catch(() => undefined);
  return streetOceanFromElevation(
    world,
    elevation,
    width,
    height,
    nativeHeight && {
      ...nativeHeight,
      datum: coastalHeightUnormMax / 2,
      metersPerUnit: coastalHeightRangeMeters / coastalHeightUnormMax,
    },
    nativeHeight && atlas?.readRegion,
    albedo,
    surfaceMeters,
    lowMeters,
    coarseFromTriangles,
  );
}

export function streetOceanFromElevation(
  [left, top, columns, rows]: Rect,
  elevation: Uint16Array,
  width: number,
  height: number,
  coastalHeight?: ElevationGrid,
  readRegion?: StreetWaterHeightReader["readRegion"],
  overviewAlbedo?: StreetOverviewAlbedo,
  surfaceMeters = 0,
  lowMeters = surfaceMeters,
  coarseFromTriangles = Infinity,
) {
  const xStep = (columns * CELL) / width,
    yStep = (rows * CELL) / height;
  const heights = coastalHeight
    ? refineCoastalElevation(
        {
          samples: elevation,
          width,
          height,
          west: left * CELL,
          north: -top * CELL,
          stepX: xStep,
          stepY: yStep,
          datum: seaLevel,
          metersPerUnit: elevationScale,
        },
        coastalHeight,
        minimumDepth,
      )
    : elevation;
  const connected = oceanConnectedSamples(
    heights,
    width,
    height,
    seaLevel + (surfaceMeters - minimumDepth) / elevationScale,
  );
  const worldLeft = left * CELL + xStep / 2,
    worldTop = -top * CELL - yStep / 2;
  const depth = (i: number) =>
    connected[i]
      ? (seaLevel - heights[i]) * elevationScale + surfaceMeters - minimumDepth
      : Math.min(
          -minimumDepth,
          (seaLevel - heights[i]) * elevationScale + surfaceMeters - minimumDepth,
        );
  const range = surfaceMeters - lowMeters;
  const lowDepth = (i: number) => depth(i) - range;
  const emptyTerrain = new Set<string>(),
    emptyOcean = new Set<string>();
  const emptyShoreline = new Set<string>();
  const shorelines = new ShorelineTiles();
  const pairedOverview = new Set<string>();
  function tileExtent(col: number, row: number) {
    const origin: StreetChunk["origin"] = [col * terrainTile, row * terrainTile, 0];
    const x0 = Math.max(0, Math.ceil((origin[0] - worldLeft) / xStep));
    const x1 = Math.min(width - 1, Math.ceil((origin[0] + terrainTile - worldLeft) / xStep));
    const y0 = Math.max(0, Math.ceil((worldTop - origin[1] - terrainTile) / yStep));
    const y1 = Math.min(height - 1, Math.ceil((worldTop - origin[1]) / yStep));
    return { origin, x0, x1, y0, y1 };
  }
  function terrainMesh(
    col: number,
    row: number,
    id: string,
    cuts?: OverviewShoreCuts,
  ): StreetChunk | undefined {
    const { origin, x0, x1, y0, y1 } = tileExtent(col, row);
    const stride = x1 - x0 + 1;
    if (stride < 2 || y1 <= y0) return;
    const vertices: number[] = [],
      indices: number[] = [],
      normals: number[] = [];
    const bounds: StreetChunk["bounds"] = [
      worldLeft + x0 * xStep - origin[0],
      worldTop - y1 * yStep - origin[1],
      Infinity,
      worldLeft + x1 * xStep - origin[0],
      worldTop - y0 * yStep - origin[1],
      -Infinity,
    ];
    const distance = new Float32Array(stride * (y1 - y0 + 1));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const sample = y * width + x,
          z = (heights[sample] - seaLevel) * elevationScale;
        // Keep ground through the intertidal band even when the mesh is
        // generated at high water. It becomes visible as the ocean recedes.
        distance[(y - y0) * stride + x - x0] = lowDepth(sample);
        vertices.push(
          worldLeft + x * xStep - origin[0],
          worldTop - y * yStep - origin[1],
          z,
          streetOverviewLandMaterial,
        );
        // Sample both sides in the source raster so neighbouring tiles agree
        // on slope even along a clipped tile edge.
        const west = Math.max(0, x - 1),
          east = Math.min(width - 1, x + 1);
        const north = Math.max(0, y - 1),
          south = Math.min(height - 1, y + 1);
        const dx =
          ((heights[y * width + east] - heights[y * width + west]) * elevationScale) /
          ((east - west) * xStep);
        const dy =
          ((heights[north * width + x] - heights[south * width + x]) * elevationScale) /
          ((south - north) * yStep);
        const scale = 32767 / Math.sqrt(1 + dx * dx + dy * dy);
        normals.push(Math.round(-dx * scale), Math.round(-dy * scale), Math.round(scale));
        bounds[2] = Math.min(bounds[2], z);
        bounds[5] = Math.max(bounds[5], z);
      }
    function triangle(a: number, b: number, c: number) {
      if (distance[a] <= 0 && distance[b] <= 0 && distance[c] <= 0) {
        indices.push(a, b, c);
        return;
      }
      if (distance[a] > 0 && distance[b] > 0 && distance[c] > 0) return;
      const ring: number[] = [];
      let previous = c;
      for (const i of [a, b, c]) {
        if (distance[previous] > 0 !== distance[i] > 0) {
          const t = distance[previous] / (distance[previous] - distance[i]);
          ring.push(vertices.length / 4);
          const p = previous * 4,
            q = i * 4;
          vertices.push(
            vertices[p] + t * (vertices[q] - vertices[p]),
            vertices[p + 1] + t * (vertices[q + 1] - vertices[p + 1]),
            vertices[p + 2] + t * (vertices[q + 2] - vertices[p + 2]),
            streetOverviewLandMaterial,
          );
          for (let axis = 0; axis < 3; axis++) {
            const from = normals[previous * 3 + axis],
              to = normals[i * 3 + axis];
            normals.push(Math.round(from + t * (to - from)));
          }
        }
        if (distance[i] <= 0) ring.push(i);
        previous = i;
      }
      for (let i = 1; i + 1 < ring.length; i++) indices.push(ring[0], ring[i], ring[i + 1]);
    }
    const exactShoreDepthEpsilon = 1e-9;
    function clippedLand(
      polygons: [number, number, number][][],
      first: number,
      east: number,
      south: number,
      diagonal: number,
      upper: boolean,
      submerged = false,
    ) {
      const west = vertices[first * 4],
        north = vertices[first * 4 + 1];
      for (const polygon of polygons) {
        const start = vertices.length / 4;
        for (const [worldX, worldY, shoreDepth] of polygon) {
          const x = worldX - origin[0],
            y = worldY - origin[1];
          const dx = (x - west) / xStep,
            dy = (north - y) / yStep;
          function interpolate(a: number, b: number, c: number, d: number) {
            return upper
              ? a + (b - a) * dx + (c - a) * dy
              : d + (c - d) * (1 - dx) + (b - d) * (1 - dy);
          }
          const coarse = interpolate(
            vertices[first * 4 + 2],
            vertices[east * 4 + 2],
            vertices[south * 4 + 2],
            vertices[diagonal * 4 + 2],
          );
          // The cut edge meets the selected ocean level. Other dry
          // vertices keep the existing coarse geometry and its normal.
          // The replacement also supplies the opaque basin beneath the added
          // water, using the same measured bathymetry and admitting the same
          // detailed-terrain coverage as the rest of this overview mesh.
          const z = submerged
            ? surfaceMeters - Math.max(0, shoreDepth)
            : Math.abs(shoreDepth) <= exactShoreDepthEpsilon
              ? Math.min(surfaceMeters, coarse)
              : coarse;
          vertices.push(x, y, z, streetOverviewLandMaterial);
          bounds[2] = Math.min(bounds[2], z);
          bounds[5] = Math.max(bounds[5], z);
          for (let axis = 0; axis < 3; axis++)
            normals.push(
              Math.round(
                interpolate(
                  normals[first * 3 + axis],
                  normals[east * 3 + axis],
                  normals[south * 3 + axis],
                  normals[diagonal * 3 + axis],
                ),
              ),
            );
        }
        for (let i = 1; i + 1 < polygon.length; i++) {
          const [a, b, c] = [polygon[0], polygon[i], polygon[i + 1]];
          if ((b[0] - a[0]) * (c[1] - a[1]) > (b[1] - a[1]) * (c[0] - a[0]))
            indices.push(start, start + i, start + i + 1);
        }
      }
    }
    for (let y = 0; y < y1 - y0; y++)
      for (let x = 0; x < x1 - x0; x++) {
        const a = y * stride + x,
          b = a + 1,
          c = a + stride;
        const cut = cuts?.get((y0 + y) * width + x0 + x);
        if (cut) {
          clippedLand(cut.upper, a, b, c, c + 1, true);
          clippedLand(cut.lower, a, b, c, c + 1, false);
          clippedLand(cut.submergedUpper, a, b, c, c + 1, true, true);
          clippedLand(cut.submergedLower, a, b, c, c + 1, false, true);
        } else {
          triangle(a, c, b);
          triangle(b, c, c + 1);
        }
      }
    if (indices.length)
      return {
        id,
        kind: "terrain",
        overview: true,
        visualOnly: true,
        origin,
        bounds,
        vertices: Float32Array.from(vertices),
        indices: Uint32Array.from(indices),
        normals: Int16Array.from(normals),
        terrainColors: overviewAlbedo && overviewTerrainColors(overviewAlbedo, vertices, origin),
      };
  }
  function oceanMesh(
    col: number,
    row: number,
    id: string,
    dense = false,
    clipAtLow = dense && !!readRegion,
  ): StreetChunk | undefined {
    const { origin, x0, x1, y0, y1 } = tileExtent(col, row);
    if (x1 <= x0 || y1 <= y0) return;
    const signed = clipAtLow ? lowDepth : depth;
    let wet = false,
      deep = true;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const sample = y * width + x;
        if (signed(sample) > 0) wet = true;
        if (signed(sample) < 22) deep = false;
      }
    if (!wet) return;
    const vertices: number[] = [],
      indices: number[] = [],
      uv: number[] = [];
    const bounds: StreetChunk["bounds"] = [
      Infinity,
      Infinity,
      lowMeters,
      -Infinity,
      -Infinity,
      surfaceMeters,
    ];
    const stride = x1 - x0 + 1;
    const shared = deep && !dense ? undefined : new Int32Array(stride * (y1 - y0 + 1)).fill(-1);
    function vertex(px: number, py: number, z: number) {
      const index = vertices.length / 4;
      vertices.push(px, py, surfaceMeters, 71);
      uv.push(clipAtLow ? z + range : z, 0);
      bounds[0] = Math.min(bounds[0], px);
      bounds[1] = Math.min(bounds[1], py);
      bounds[3] = Math.max(bounds[3], px);
      bounds[4] = Math.max(bounds[4], py);
      return index;
    }
    function gridVertex(i: number, z: number) {
      const x = i % width,
        y = Math.floor(i / width),
        at = (y - y0) * stride + x - x0;
      if (!shared)
        return vertex(worldLeft + x * xStep - origin[0], worldTop - y * yStep - origin[1], z);
      if (shared[at] === -1)
        shared[at] = vertex(worldLeft + x * xStep - origin[0], worldTop - y * yStep - origin[1], z);
      return shared[at];
    }
    function clip(a: number, b: number, c: number) {
      const boundary: number[] = [];
      let previous = c;
      let previousDepth = signed(c);
      for (const point of [a, b, c]) {
        const currentDepth = signed(point);
        if (previousDepth > 0 !== currentDepth > 0) {
          const t = previousDepth / (previousDepth - currentDepth);
          const x = (previous % width) + ((point % width) - (previous % width)) * t;
          const y =
            Math.floor(previous / width) +
            (Math.floor(point / width) - Math.floor(previous / width)) * t;
          boundary.push(
            vertex(worldLeft + x * xStep - origin[0], worldTop - y * yStep - origin[1], 0),
          );
        }
        if (currentDepth > 0) boundary.push(gridVertex(point, currentDepth));
        previous = point;
        previousDepth = currentDepth;
      }
      for (let k = 1; k < boundary.length - 1; k++)
        indices.push(boundary[0], boundary[k], boundary[k + 1]);
    }
    if (deep && !dense) {
      const nw = gridVertex(y0 * width + x0, 22),
        ne = gridVertex(y0 * width + x1, 22);
      const sw = gridVertex(y1 * width + x0, 22),
        se = gridVertex(y1 * width + x1, 22);
      indices.push(nw, sw, ne, ne, sw, se);
    } else
      for (let j = y0; j < y1; j++)
        for (let i = x0; i < x1; i++) {
          const a = j * width + i,
            b = a + 1,
            d = a + width,
            c = d + 1;
          if (signed(a) <= 0 && signed(b) <= 0 && signed(c) <= 0 && signed(d) <= 0) continue;
          if (signed(a) > 0 && signed(b) > 0 && signed(c) > 0 && signed(d) > 0) {
            const nw = gridVertex(a, signed(a)),
              ne = gridVertex(b, signed(b));
            const sw = gridVertex(d, signed(d)),
              se = gridVertex(c, signed(c));
            indices.push(nw, sw, ne, ne, sw, se);
          } else {
            clip(a, d, b);
            clip(b, d, c);
          }
        }
    if (!indices.length) return;
    return {
      id,
      origin,
      bounds,
      kind: "water",
      vertices: new Float32Array(vertices),
      indices: new Uint32Array(indices),
      appearance: {
        uv: new Float32Array(uv),
        spans: [{ first: 0, count: indices.length, texture: null }],
      },
    };
  }
  function tiles(
    [x, y]: readonly [number, number],
    radius: number,
    known: Set<string>,
    prefix: string,
    empty: Set<string>,
    meshAt: (col: number, row: number, id: string, dense?: boolean) => StreetChunk | undefined,
  ) {
    const wanted: string[] = [],
      meshes: StreetChunk[] = [];
    const left = Math.floor((x - radius) / terrainTile),
      right = Math.floor((x + radius) / terrainTile);
    const bottom = Math.floor((y - radius) / terrainTile),
      top = Math.floor((y + radius) / terrainTile);
    for (let row = bottom; row <= top; row++)
      for (let col = left; col <= right; col++) {
        // Retained fine shoreline already owns the intertidal band. Keep
        // its low-water wave tile with it until the paired overview retires.
        const retained =
          prefix === "ocean" &&
          range > 0 &&
          pairedOverview.has(`overview:${col},${row}`) &&
          known.has(`ocean:shore:${col},${row}`) &&
          col >= Math.floor((x - overviewTerrainRadius) / terrainTile) &&
          col <= Math.floor((x + overviewTerrainRadius) / terrainTile) &&
          row >= Math.floor((y - overviewTerrainRadius) / terrainTile) &&
          row <= Math.floor((y + overviewTerrainRadius) / terrainTile);
        const dense =
          prefix === "ocean" &&
          (retained ||
            (Math.abs(col - Math.floor(x / terrainTile)) <= 1 &&
              Math.abs(row - Math.floor(y / terrainTile)) <= 1));
        const id = `${prefix}:${dense ? "wave:" : ""}${col},${row}`;
        if (empty.has(id)) continue;
        const mesh = known.has(id) ? undefined : meshAt(col, row, id, dense);
        if (mesh) meshes.push(mesh);
        if (mesh || known.has(id)) wanted.push(id);
        else empty.add(id);
      }
    return { wanted, meshes };
  }
  function seabedMesh(col: number, row: number, id: string): StreetChunk | undefined {
    const water = oceanMesh(col, row, id, false, true);
    if (!water?.appearance) return;
    const { vertices, indices, appearance } = water;
    let lowest = 0,
      highest = -Infinity;
    for (let i = 0; i < vertices.length; i += 4) {
      const z = surfaceMeters - appearance.uv[i / 2] - minimumDepth;
      vertices[i + 2] = z;
      vertices[i + 3] = streetOverviewSeabedMaterial;
      lowest = Math.min(lowest, z);
      highest = Math.max(highest, z);
    }
    if (highest <= -22) return;
    const {
      origin,
      bounds: [left, bottom, , right, top],
    } = water;
    return {
      id,
      origin,
      bounds: [left, bottom, lowest, right, top, highest],
      kind: "terrain",
      overview: true,
      visualOnly: true,
      vertices,
      indices,
    };
  }
  async function shoreline(
    [x, y]: readonly [number, number],
    known: Set<string>,
    active: () => boolean,
  ) {
    const meshes: StreetChunk[] = [],
      wanted: string[] = [];
    if (!readRegion) return { meshes, wanted };
    const centerX = Math.floor(x / terrainTile),
      centerY = Math.floor(y / terrainTile);
    const coarse = {
      west: worldLeft,
      north: worldTop,
      stepX: xStep,
      stepY: yStep,
      width,
      height,
      depth: lowDepth,
      landHeight: (index: number) => (heights[index] - seaLevel) * elevationScale - lowMeters,
    };
    const xHalo = Math.ceil(terrainTile / xStep),
      yHalo = Math.ceil(terrainTile / yStep);
    function hasSamples(x0: number, x1: number, y0: number, y1: number, wet: boolean) {
      for (let y = Math.max(0, y0); y <= Math.min(height - 1, y1); y++)
        for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x++)
          if (wet ? depth(y * width + x) > 0 : lowDepth(y * width + x) <= 0) return true;
      return false;
    }
    // Match the range of the existing nearby wave mesh. Each output uses a fixed
    // tile and one-tile halo, so camera movement cannot change its ownership or seed set.
    for (let row = centerY - 1; row <= centerY + 1 && active(); row++)
      for (let col = centerX - 1; col <= centerX + 1 && active(); col++) {
        const id = `ocean:shore:${col},${row}`;
        if (known.has(id)) {
          wanted.push(id);
          continue;
        }
        if (emptyShoreline.has(id)) continue;
        const cached = shorelines.get(id);
        if (cached) {
          for (const mesh of cached) {
            meshes.push(mesh);
            wanted.push(mesh.id);
          }
          continue;
        }
        const tile = tileExtent(col, row);
        const { x0, x1, y0, y1 } = tile;
        if (
          x1 <= x0 ||
          y1 <= y0 ||
          !hasSamples(x0, x1, y0, y1, false) ||
          !hasSamples(x0 - xHalo, x1 + xHalo, y0 - yHalo, y1 + yHalo, true)
        ) {
          emptyShoreline.add(id);
          continue;
        }
        let complete = true;
        const fine = await readRegion(
          [
            worldLeft + x0 * xStep - terrainTile,
            worldTop - y1 * yStep - terrainTile,
            worldLeft + x1 * xStep + terrainTile,
            worldTop - y0 * yStep + terrainTile,
          ],
          active,
          () => {
            complete = false;
          },
        ).catch(() => []);
        if (!active()) break;
        const cuts: OverviewShoreCuts = new Map();
        const coarseCuts: OverviewShoreCuts = new Map();
        const mesh = buildStreetOceanShoreline(
          id,
          coarse,
          tile,
          fine,
          coastalHeightUnormMax / 2,
          coastalHeightRangeMeters / coastalHeightUnormMax,
          minimumDepth,
          cuts,
          surfaceMeters,
          lowMeters,
          { minimumTriangles: coarseFromTriangles, cuts: coarseCuts },
        );
        // Don't remember absent/corrupt archive reads as an empty mesh.
        if (!mesh) continue;
        const start = meshes.length;
        if (cuts.size) {
          const overviewId = `overview:${col},${row}`;
          const replacement = terrainMesh(col, row, overviewId, cuts);
          if (!replacement) continue;
          // Only switch LOD when the paired dry land and water agree.
          if (mesh.coarseCoast) {
            replacement.coarseCoast = terrainMesh(col, row, overviewId, coarseCuts);
            if (!replacement.coarseCoast) mesh.coarseCoast = undefined;
          }
          meshes.push(replacement);
          wanted.push(overviewId);
          pairedOverview.add(overviewId);
        }
        meshes.push(mesh);
        wanted.push(id);
        // A partial read can still produce a usable intertidal fallback.
        // Revisit the archive on the next request in that case.
        if (complete && fine.length) shorelines.remember(id, meshes.slice(start));
      }
    return { meshes, wanted };
  }
  return {
    coastalHeight,
    shoreline,
    terrain: (point: readonly [number, number], known: Set<string>) => {
      const plan = tiles(
        point,
        overviewTerrainRadius,
        known,
        "overview",
        emptyTerrain,
        (col, row, id) => terrainMesh(col, row, id),
      );
      // Keep the cut terrain and its matching water until the overview tile
      // is retired. Leaving the close ring cannot expose an unfilled cut.
      for (const id of [...plan.wanted]) {
        if (!pairedOverview.has(id)) continue;
        const waterId = `ocean:shore:${id.slice("overview:".length)}`;
        if (known.has(waterId)) plan.wanted.push(waterId);
      }
      return plan;
    },
    water: (point: readonly [number, number], known: Set<string>) =>
      tiles(point, oceanRadius, known, "ocean", emptyOcean, oceanMesh),
    seabed: (point: readonly [number, number], known: Set<string>) =>
      tiles(point, 768, known, "seabed", emptyTerrain, seabedMesh),
  };
}

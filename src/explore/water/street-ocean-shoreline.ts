import type { StreetChunk } from "../assets/street-mesh";
import { streetCoarseCoast, streetWaterMaterial } from "./street-water-constants";
import type { StreetWaterHeightTile } from "./street-water-height-atlas.disk";

type CoarseOcean = {
  west: number;
  north: number;
  stepX: number;
  stepY: number;
  width: number;
  height: number;
  depth: (index: number) => number;
  landHeight?: (index: number) => number;
};

type OceanTile = {
  origin: StreetChunk["origin"];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
};

type Point = [x: number, y: number, depth: number];

export type OverviewShoreCuts = Map<
  number,
  {
    upper: Point[][];
    lower: Point[][];
    submergedUpper: Point[][];
    submergedLower: Point[][];
  }
>;

function triangleSignedDepth(nw: number, ne: number, sw: number, se: number, x: number, y: number) {
  return x + y <= 1
    ? nw + (ne - nw) * x + (sw - nw) * y
    : se + (sw - se) * (1 - x) + (ne - se) * (1 - y);
}

function coarseDepthAt(coarse: CoarseOcean, x: number, y: number) {
  const fx = (x - coarse.west) / coarse.stepX;
  const fy = (coarse.north - y) / coarse.stepY;
  const col = Math.floor(fx),
    row = Math.floor(fy);
  if (col < 0 || row < 0 || col >= coarse.width - 1 || row >= coarse.height - 1) return 0;
  const index = row * coarse.width + col;
  return triangleSignedDepth(
    coarse.depth(index),
    coarse.depth(index + 1),
    coarse.depth(index + coarse.width),
    coarse.depth(index + coarse.width + 1),
    fx - col,
    fy - row,
  );
}

function clip(points: Point[], distance: (point: Point) => number) {
  if (!points.length) return points;
  const result: Point[] = [];
  let previous = points[points.length - 1];
  let a = distance(previous);
  for (const current of points) {
    const b = distance(current);
    if (a < 0 !== b < 0) {
      const t = a / (a - b);
      result.push([
        previous[0] + t * (current[0] - previous[0]),
        previous[1] + t * (current[1] - previous[1]),
        previous[2] + t * (current[2] - previous[2]),
      ]);
    }
    if (b >= 0) result.push(current);
    previous = current;
    a = b;
  }
  return result;
}

// A seed connects its entire four-neighbour component. Discover that
// component before testing more seeds, so open water needs very few
// coarse-depth queries and no full-grid queue of individual pixel indices.
export function connectedShoreSamples(
  raw: Uint16Array,
  width: number,
  cutoff: number,
  isOcean: (x: number, y: number) => boolean,
) {
  const connected = new Uint8Array(raw.length);
  const spans: number[] = [];
  function mark(i: number) {
    // Each visit marks the whole uninterrupted wet span. Another visit
    // therefore starts in a different span, even across a narrow inlet.
    const row = i - (i % width);
    let start = i,
      end = i + 1;
    while (start > row && raw[start - 1] < cutoff) start--;
    while (end < row + width && raw[end] < cutoff) end++;
    connected.fill(1, start, end);
    spans.push(start, end);
    return end;
  }
  function visit(start: number, end: number) {
    for (let i = start; i < end;) {
      if (!connected[i] && raw[i] < cutoff) i = mark(i);
      else i++;
    }
  }
  for (let i = 0; i < raw.length;) {
    // Skip dry land without touching the connectivity bitmap.
    while (i < raw.length && raw[i] >= cutoff) i++;
    if (i === raw.length) break;
    if (connected[i] || !isOcean(i % width, Math.floor(i / width))) {
      i++;
      continue;
    }
    i = mark(i);
    while (spans.length) {
      const end = spans.pop()!,
        start = spans.pop()!;
      if (start >= width) visit(start - width, end - width);
      if (end <= raw.length - width) visit(start + width, end + width);
    }
  }
  return connected;
}

function connectFineShoreline(
  tiles: StreetWaterHeightTile[],
  coarse: CoarseOcean,
  cutoff: number,
  metersPerUnit: number,
) {
  const first = tiles[0];
  const { stepX, stepY } = first;
  if (tiles.some((tile) => tile.stepX !== stepX || tile.stepY !== stepY)) return;
  const west = Math.min(...tiles.map((tile) => tile.west));
  const east = Math.max(...tiles.map((tile) => tile.west + tile.width * stepX));
  const north = Math.max(...tiles.map((tile) => tile.north));
  const south = Math.min(...tiles.map((tile) => tile.north - tile.height * stepY));
  const width = Math.round((east - west) / stepX);
  const height = Math.round((north - south) / stepY);
  const raw = new Uint16Array(width * height).fill(0xffff);
  for (const tile of tiles) {
    const left = Math.round((tile.west - west) / stepX);
    const top = Math.round((north - tile.north) / stepY);
    for (let y = 0; y < tile.height; y++) {
      const row = y * tile.width;
      raw.set(tile.samples.subarray(row, row + tile.width), (top + y) * width + left);
    }
  }
  const centerWest = west + stepX * 0.5;
  const centerNorth = north - stepY * 0.5;
  const connected = connectedShoreSamples(
    raw,
    width,
    cutoff,
    (x, y) => coarseDepthAt(coarse, centerWest + x * stepX, centerNorth - y * stepY) > 0,
  );
  return {
    raw,
    connected,
    width,
    height,
    west: centerWest,
    north: centerNorth,
    stepX,
    stepY,
    depth: (i: number) => (cutoff - raw[i]) * metersPerUnit,
  };
}

type ConnectedShore = NonNullable<ReturnType<typeof connectFineShoreline>>;

// Preserve the full-resolution flood fill. A canal can reach the ocean via
// a passage narrower than one coarse sample. Keep the same world positions
// for the retained heights and the same unknown markers over archive holes.
function reduceConnectedShore(
  fine: ConnectedShore,
  cutoff: number,
  metersPerUnit: number,
): ConnectedShore {
  const step = streetCoarseCoast.sampleStride;
  const width = Math.ceil(fine.width / step),
    height = Math.ceil(fine.height / step);
  const raw = new Uint16Array(width * height);
  const connected = new Uint8Array(raw.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const sample = (y * fine.width + x) * step;
      raw[y * width + x] = fine.raw[sample];
      connected[y * width + x] = fine.connected[sample];
    }
  return {
    raw,
    connected,
    width,
    height,
    west: fine.west,
    north: fine.north,
    stepX: fine.stepX * step,
    stepY: fine.stepY * step,
    depth: (i) => (cutoff - raw[i]) * metersPerUnit,
  };
}

/** Fill only the connected fine-water portion that the existing overview mesh leaves uncovered. */
export function buildStreetOceanShoreline(
  id: string,
  coarse: CoarseOcean,
  tile: OceanTile,
  tiles: StreetWaterHeightTile[],
  datum: number,
  metersPerUnit: number,
  minimumDepth: number,
  landCuts?: OverviewShoreCuts,
  surfaceMeters = 0,
  lowMeters = surfaceMeters,
  reduced?: { minimumTriangles: number; cuts: OverviewShoreCuts },
): StreetChunk | undefined {
  // Dry land and new water share the nominal datum only when built as a pair.
  const cutoff = datum + (surfaceMeters - (landCuts ? 0 : minimumDepth)) / metersPerUnit;
  const connectedFine = tiles.length
    ? connectFineShoreline(tiles, coarse, cutoff, metersPerUnit)
    : undefined;
  const mesh = shoreMesh(
    id,
    coarse,
    tile,
    connectedFine,
    minimumDepth,
    landCuts,
    surfaceMeters,
    lowMeters,
  );
  if (mesh && connectedFine && reduced && mesh.indices.length >= reduced.minimumTriangles * 3) {
    const grid = reduceConnectedShore(connectedFine, cutoff, metersPerUnit);
    const low = shoreMesh(
      id,
      coarse,
      tile,
      grid,
      minimumDepth,
      reduced.cuts,
      surfaceMeters,
      lowMeters,
    );
    if (low && low.indices.length < mesh.indices.length && (landCuts?.size || !reduced.cuts.size))
      mesh.coarseCoast = low;
  }
  return mesh;
}

function shoreMesh(
  id: string,
  coarse: CoarseOcean,
  tile: OceanTile,
  connectedFine: ConnectedShore | undefined,
  minimumDepth: number,
  landCuts: OverviewShoreCuts | undefined,
  surfaceMeters: number,
  lowMeters: number,
): StreetChunk | undefined {
  const range = surfaceMeters - lowMeters;
  const surfaceCutoff = landCuts ? 0 : minimumDepth;
  if (!connectedFine && !range) return;
  const { origin, x0, x1, y0, y1 } = tile;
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

  function emit(points: Point[], cutoff: number) {
    const start = vertices.length / 4;
    for (let i = 1; i + 1 < points.length; i++) {
      const [a, b, c] = [points[0], points[i], points[i + 1]];
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (area > 0) indices.push(start, start + i, start + i + 1);
    }
    if (indices[indices.length - 1] < start || !indices.length) return;
    for (const [x, y, depth] of points) {
      const px = x - origin[0],
        py = y - origin[1];
      vertices.push(px, py, surfaceMeters, streetWaterMaterial.ocean);
      uv.push(Math.max(0, depth - cutoff), 0);
      bounds[0] = Math.min(bounds[0], px);
      bounds[1] = Math.min(bounds[1], py);
      bounds[3] = Math.max(bounds[3], px);
      bounds[4] = Math.max(bounds[4], py);
    }
  }

  for (let row = y0; row < y1; row++)
    for (let col = x0; col < x1; col++) {
      const a = row * coarse.width + col;
      const nw = coarse.depth(a),
        ne = coarse.depth(a + 1);
      const sw = coarse.depth(a + coarse.width),
        se = coarse.depth(a + coarse.width + 1);
      if (nw > 0 && ne > 0 && sw > 0 && se > 0) continue;
      const west = coarse.west + col * coarse.stepX;
      const east = coarse.west + (col + 1) * coarse.stepX;
      const north = coarse.north - row * coarse.stepY;
      const south = coarse.north - (row + 1) * coarse.stepY;
      // The wave tile ends at low water. Where a fine cell is unavailable,
      // fill only the intervening strip using the same coarse diagonal.
      function emitBand() {
        if (Math.max(nw, ne, sw, se) + range <= 0) return;
        const a: Point = [west, north, nw + range],
          b: Point = [east, north, ne + range];
        const c: Point = [west, south, sw + range],
          d: Point = [east, south, se + range];
        for (const face of [
          [a, c, b],
          [b, c, d],
        ]) {
          emit(
            clip(
              clip(face, (p) => p[2]),
              (p) => range - p[2],
            ),
            0,
          );
        }
      }
      if (!connectedFine) {
        emitBand();
        continue;
      }
      const fine = connectedFine;
      const loX = Math.max(0, Math.floor((west - fine.west) / fine.stepX));
      const hiX = Math.min(fine.width - 1, Math.ceil((east - fine.west) / fine.stepX));
      const loY = Math.max(0, Math.floor((fine.north - north) / fine.stepY));
      const hiY = Math.min(fine.height - 1, Math.ceil((fine.north - south) / fine.stepY));

      const dx = (p: Point) => (p[0] - west) / coarse.stepX;
      const dy = (p: Point) => (north - p[1]) / coarse.stepY;
      const diagonal = (p: Point) => 1 - dx(p) - dy(p);
      const upperDry = (p: Point) => -(nw + (ne - nw) * dx(p) + (sw - nw) * dy(p));
      const lowerDry = (p: Point) => -(se + (sw - se) * (1 - dx(p)) + (ne - se) * (1 - dy(p)));
      const splitCell = (points: Point[]) => {
        let clipped = clip(points, (p) => p[0] - west);
        clipped = clip(clipped, (p) => east - p[0]);
        clipped = clip(clipped, (p) => p[1] - south);
        return clip(clipped, (p) => north - p[1]);
      };
      function hasFineOcean(i: number) {
        return (
          fine.connected[i] ||
          fine.connected[i + 1] ||
          fine.connected[i + fine.width] ||
          fine.connected[i + fine.width + 1]
        );
      }
      function visitFineTriangles(
        wetOnly: boolean,
        visit: (points: Point[]) => void,
        mergeWet = false,
      ) {
        for (let y = loY; y < hiY; y++)
          for (let x = loX; x < hiX; x++) {
            const a = y * fine.width + x,
              b = a + 1,
              d = a + fine.width,
              c = d + 1;
            if (!hasFineOcean(a)) {
              if (wetOnly) continue;
              // An unbroken dry run is coplanar with the overview. Keep it as a
              // strip and subdivide only fine cells on the water edge.
              const left = fine.west + x * fine.stepX;
              const top = fine.north - y * fine.stepY;
              while (x + 1 < hiX && !hasFineOcean(y * fine.width + x + 1)) x++;
              const right = fine.west + (x + 1) * fine.stepX;
              const bottom = top - fine.stepY;
              visit([
                [left, top, -minimumDepth],
                [left, bottom, -minimumDepth],
                [right, bottom, -minimumDepth],
                [right, top, -minimumDepth],
              ]);
              continue;
            }
            if (
              fine.raw[a] === 0xffff ||
              fine.raw[b] === 0xffff ||
              fine.raw[c] === 0xffff ||
              fine.raw[d] === 0xffff
            )
              continue;
            const left = fine.west + x * fine.stepX;
            const top = fine.north - y * fine.stepY;
            const right = left + fine.stepX,
              bottom = top - fine.stepY;
            const z = (i: number) =>
              fine.connected[i] ? fine.depth(i) : Math.min(-minimumDepth, fine.depth(i));
            // Fully submerged cells with the same two integer R16 slopes
            // share one plane. Clip the resulting strip against the original
            // coarse triangle exactly as with the one-cell source triangles.
            if (mergeWet && z(a) > 0 && z(d) > 0) {
              const eastSlope = fine.raw[b] - fine.raw[a];
              const southSlope = fine.raw[d] - fine.raw[a];
              const compatible = (next: number) =>
                z(next + 1) > 0 &&
                z(next + fine.width + 1) > 0 &&
                fine.raw[next + 1] - fine.raw[next] === eastSlope &&
                fine.raw[next + fine.width + 1] - fine.raw[next + 1] === southSlope;
              if (compatible(a)) {
                let end = a;
                while (x + 1 < hiX && compatible(end + 1)) {
                  x++;
                  end++;
                }
                const endX = fine.west + (x + 1) * fine.stepX;
                visit([
                  [left, top, z(a)],
                  [left, bottom, z(d)],
                  [endX, bottom, z(end + fine.width + 1)],
                  [endX, top, z(end + 1)],
                ]);
                continue;
              }
            }
            const p: Point = [left, top, z(a)],
              q: Point = [right, top, z(b)];
            const r: Point = [left, bottom, z(d)],
              s: Point = [right, bottom, z(c)];
            if (!wetOnly || fine.connected[a] || fine.connected[b] || fine.connected[d])
              visit([p, r, q]);
            if (!wetOnly || fine.connected[b] || fine.connected[c] || fine.connected[d])
              visit([q, r, s]);
          }
      }

      let canCarve =
        Boolean(landCuts) &&
        west >= fine.west &&
        north <= fine.north &&
        east <= fine.west + (fine.width - 1) * fine.stepX &&
        south >= fine.north - (fine.height - 1) * fine.stepY;
      // A replacement cell must be complete. An archive hole retains the
      // old land and the previously admitted, deeper water threshold.
      for (let y = loY; y <= hiY && canCarve; y++)
        for (let x = loX; x <= hiX; x++)
          if (fine.raw[y * fine.width + x] === 0xffff) {
            canCarve = false;
            break;
          }
      if (!canCarve && range && landCuts) {
        emitBand();
        continue;
      }
      const fallbackCutoff = canCarve ? 0 : minimumDepth - surfaceCutoff;
      const heights =
        coarse.landHeight &&
        [a, a + 1, a + coarse.width, a + coarse.width + 1].map(coarse.landHeight);
      let obstructed = !heights;
      const firstAddedIndex = indices.length;
      function splitWet(points: Point[]): [Point[], Point[]] {
        const wet = splitCell(clip(points, (p) => p[2] - fallbackCutoff));
        if (!wet.length) return [[], []];
        const upper = nw <= 0 || ne <= 0 || sw <= 0 ? clip(clip(wet, diagonal), upperDry) : [];
        const lower =
          se <= 0 || ne <= 0 || sw <= 0
            ? clip(
                clip(wet, (p) => -diagonal(p)),
                lowerDry,
              )
            : [];
        return [upper, lower];
      }
      visitFineTriangles(true, (points) => {
        const [upper, lower] = splitWet(points);
        if (!obstructed && heights) {
          const aboveWater = (p: Point) =>
            triangleSignedDepth(heights[0], heights[1], heights[2], heights[3], dx(p), dy(p)) > 0;
          obstructed = upper.some(aboveWater) || lower.some(aboveWater);
        }
        emit(upper, fallbackCutoff);
        emit(lower, fallbackCutoff);
      });
      if (canCarve && obstructed && indices.length > firstAddedIndex) {
        const upper: Point[][] = [],
          lower: Point[][] = [];
        visitFineTriangles(false, (points) => {
          const dry = splitCell(clip(points, (p) => -p[2]));
          if (!dry.length) return;
          const a = clip(clip(dry, diagonal), upperDry);
          const b = clip(
            clip(dry, (p) => -diagonal(p)),
            lowerDry,
          );
          if (a.length >= 3) upper.push(a);
          if (b.length >= 3) lower.push(b);
        });
        const submergedUpper: Point[][] = [];
        const submergedLower: Point[][] = [];
        visitFineTriangles(
          true,
          (points) => {
            const [a, b] = splitWet(points);
            if (a.length >= 3) submergedUpper.push(a);
            if (b.length >= 3) submergedLower.push(b);
          },
          true,
        );
        landCuts!.set(a, { upper, lower, submergedUpper, submergedLower });
      }
    }

  if (!indices.length) return;
  return {
    id,
    origin,
    bounds,
    kind: "water",
    vertices: Float32Array.from(vertices),
    indices: Uint32Array.from(indices),
    appearance: {
      uv: Float32Array.from(uv),
      spans: [{ first: 0, count: indices.length, texture: null }],
    },
  };
}

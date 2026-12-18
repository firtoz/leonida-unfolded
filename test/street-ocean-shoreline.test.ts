import { expect, test } from "bun:test";
import {
  buildStreetOceanShoreline,
  connectedShoreSamples,
  type OverviewShoreCuts,
} from "../src/explore/water/street-ocean-shoreline";
import type { StreetChunk } from "../src/explore/assets/street-mesh";

const coarse = {
  west: 0.5,
  north: 3.5,
  stepX: 3,
  stepY: 3,
  width: 3,
  height: 2,
  depth: (i: number) => (i % 3 === 0 ? 1 : -0.15),
};
const left = { origin: [0, 0, 0] as [number, number, number], x0: 0, x1: 1, y0: 0, y1: 1 };
const right = { origin: [3, 0, 0] as [number, number, number], x0: 1, x1: 2, y0: 0, y1: 1 };

test("fine shoreline spans match a four-neighbour flood through inlets and holes", () => {
  let seed = 17;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  }
  for (const width of [1, 2, 7, 29, 107]) {
    for (const height of [1, 3, 16, 51]) {
      const raw = Uint16Array.from({ length: width * height }, () => random() || 0xffff);
      const seeds = Uint8Array.from(raw, () => Number(random() < 12));
      for (const cutoff of [0, 12, 70, 128, 167.5, 215, 256]) {
        const expected = new Uint8Array(raw.length);
        const queue: number[] = [];
        function add(i: number) {
          if (!expected[i] && raw[i] < cutoff) {
            expected[i] = 1;
            queue.push(i);
          }
        }
        for (let i = 0; i < raw.length; i++) if (seeds[i]) add(i);
        for (let n = 0; n < queue.length; n++) {
          const i = queue[n];
          if (i % width) add(i - 1);
          if (i % width < width - 1) add(i + 1);
          if (i >= width) add(i - width);
          if (i + width < raw.length) add(i + width);
        }
        expect(
          connectedShoreSamples(raw, width, cutoff, (x, y) => Boolean(seeds[y * width + x])),
        ).toEqual(expected);
      }
    }
  }
});

test("open water only needs a single successful seed", () => {
  const raw = new Uint16Array(200 * 300);
  let queries = 0;
  const connected = connectedShoreSamples(raw, 200, 1, () => {
    queries++;
    return true;
  });
  expect(connected.every((value) => value === 1)).toBeTrue();
  expect(queries).toBe(1);
});

function nativeTile(column: number, rows: readonly number[]) {
  return {
    column,
    row: 0,
    west: column * 4,
    north: 4,
    width: 4,
    height: 4,
    stepX: 1,
    stepY: 1,
    samples: Uint16Array.from([...rows, ...rows, ...rows, ...rows]),
  };
}

function covers(mesh: StreetChunk | undefined, x: number, y: number) {
  if (!mesh) return false;
  const { vertices, indices, origin } = mesh;
  x -= origin[0];
  y -= origin[1];
  function side(a: number, b: number) {
    return (
      (vertices[b] - vertices[a]) * (y - vertices[a + 1]) -
      (vertices[b + 1] - vertices[a + 1]) * (x - vertices[a])
    );
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = 4 * indices[i],
      b = 4 * indices[i + 1],
      c = 4 * indices[i + 2];
    if (side(a, b) > 0 && side(b, c) > 0 && side(c, a) > 0) return true;
  }
  return false;
}

test("connects fine ocean across both tile boundaries while preserving coarse water and isolated pools", () => {
  // First four samples seed the coastal channel. The fifth continues it. A
  // raised sixth sample separates an inland pool at the seventh and eighth.
  const tiles = [
    nativeTile(0, [32000, 32000, 32000, 32000]),
    nativeTile(1, [32000, 33000, 32000, 32000]),
  ];
  const make = (tile: typeof left, source = tiles) =>
    buildStreetOceanShoreline(
      "ocean:shore:test",
      coarse,
      tile,
      source,
      65535 / 2,
      1600 / 65535,
      0.15,
    );
  const a = make(left),
    b = make(right);
  expect(covers(a, 1.25, 1.81)).toBe(false); // Existing overview ocean.
  expect(covers(a, 3.49, 1.81)).toBe(true); // End of first output tile.
  expect(covers(b, 3.51, 1.81)).toBe(true);
  expect(covers(b, 3.95, 1.81)).toBe(true); // Either side of native source tile edge.
  expect(covers(b, 4.05, 1.81)).toBe(true);
  expect(covers(b, 6.25, 1.81)).toBe(false); // Disconnected pool.
  expect(make(right, [tiles[1]])).toBeUndefined(); // Source with no coarse seed.
});

test("near-zero connected water owns the matching cut in otherwise positive overview ground", () => {
  const coverage = [
    nativeTile(0, [32000, 32000, 32000, 32757]),
    nativeTile(1, [32764, 33000, 32000, 32000]),
  ];
  const coarseLand = { ...coarse, landHeight: () => 1 };
  const datum = 65535 / 2;
  const scale = 1600 / 65535;
  const old = buildStreetOceanShoreline(
    "ocean:shore:test",
    coarseLand,
    right,
    coverage,
    datum,
    scale,
    0.15,
  );
  const dryCuts: OverviewShoreCuts = new Map();
  const coastal = buildStreetOceanShoreline(
    "ocean:shore:test",
    coarseLand,
    right,
    coverage,
    datum,
    scale,
    0.15,
    dryCuts,
  );
  const insideDry = ([x, y]: [number, number]) =>
    [...dryCuts.values()].some(({ upper, lower }) =>
      [...upper, ...lower].some((polygon: [number, number, number][]) => {
        let area = 0;
        for (const [i, a] of polygon.entries()) {
          const b = polygon[(i + 1) % polygon.length];
          area += a[0] * b[1] - a[1] * b[0];
          if ((b[0] - a[0]) * (y - a[1]) < (b[1] - a[1]) * (x - a[0])) return false;
        }
        return area > 1e-9;
      }),
    );
  const shallow: [number, number] = [4.15, 1.81];
  const isolated: [number, number] = [6.28, 1.81];
  expect(covers(old, ...shallow)).toBe(false);
  expect(covers(coastal, ...shallow)).toBe(true);
  expect(insideDry(shallow)).toBe(false);
  const submerged = [...dryCuts.values()].flatMap(({ submergedUpper, submergedLower }) =>
    [...submergedUpper, ...submergedLower].flat(),
  );
  expect(submerged.some(([, , depth]) => depth > 0 && depth < 0.15)).toBe(true);
  const opticalDepth = coastal?.appearance?.uv;
  expect(opticalDepth).toBeDefined();
  expect(
    submerged.every(([x, y, depth]) => {
      for (let i = 0; i < coastal!.vertices.length; i += 4) {
        if (Math.abs(coastal!.vertices[i] + coastal!.origin[0] - x) > 0.00001) continue;
        if (Math.abs(coastal!.vertices[i + 1] + coastal!.origin[1] - y) > 0.00001) continue;
        if (Math.abs(opticalDepth![i / 2] - depth) <= 0.00001) return true;
      }
      // Degenerate clips have no output triangle.
      return depth === 0;
    }),
  ).toBe(true);
  expect(covers(coastal, ...isolated)).toBe(false);
  expect(insideDry(isolated)).toBe(true);
  const unownedCuts = new Map();
  expect(
    buildStreetOceanShoreline(
      "ocean:shore:test",
      coarseLand,
      right,
      coverage.slice(1),
      datum,
      scale,
      0.15,
      unownedCuts,
    ),
  ).toBeUndefined();
  expect(unownedCuts.size).toBe(0);
});

test("a raised ocean crosses a low fine ridge but leaves the higher barrier dry", () => {
  const tiles = [
    nativeTile(0, [32000, 32000, 32000, 32776]),
    nativeTile(1, [32776, 33000, 32000, 32000]),
  ];
  const make = (level: number) =>
    buildStreetOceanShoreline(
      "ocean:shore:test",
      coarse,
      right,
      tiles,
      65535 / 2,
      1600 / 65535,
      0.15,
      undefined,
      level,
    );
  expect(covers(make(0), 4.05, 1.81)).toBe(false);
  const raised = make(0.45);
  expect(covers(raised, 4.05, 1.81)).toBe(true);
  expect(raised?.bounds[2]).toBe(0.45);
  expect(covers(raised, 6.25, 1.81)).toBe(false);
});

test("a missing fine atlas covers only the exposed band above the low-water mesh", () => {
  const strip = buildStreetOceanShoreline(
    "ocean:shore:test",
    coarse,
    left,
    [],
    65535 / 2,
    1600 / 65535,
    0.15,
    new Map(),
    0.45,
    -0.45,
  );
  expect(strip?.bounds[2]).toBe(-0.45);
  expect(strip?.bounds[5]).toBe(0.45);
  expect(covers(strip, 1.2, 1.8)).toBe(false);
  expect(covers(strip, 3.4, 1.8)).toBe(true);
  const uv = strip!.appearance!.uv;
  for (let i = 0; i < uv.length; i += 2) {
    expect(uv[i]).toBeGreaterThanOrEqual(0);
    expect(uv[i]).toBeLessThanOrEqual(0.9);
  }
});

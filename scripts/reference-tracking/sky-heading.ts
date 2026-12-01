import { solveLinear, type Pixel, type Point, type Sample } from "./poses";

const radians = Math.PI / 180;
const minimumSkyMatches = 13;
const retainedMatchFraction = 0.72;
const maximumMedianAngularResidual = 0.028;
const maximumStepRadians = 0.3;

type Observation = { sample: Sample; points: Map<number, Pixel> };
type RayPair = { before: Point; after: Point };
type SkyHeadingRow = {
  time: number;
  heading?: number;
  matches: number;
  skippedSteps: number;
  status: "anchor" | "estimated" | "insufficient" | "cut";
};

const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = ([x, y, z]: Point, [a, b, c]: Point): Point => [
  y * c - z * b,
  z * a - x * c,
  x * b - y * a,
];

function fit(pairs: RayPair[]) {
  const matrix = Array.from({ length: 3 }, () => [0, 0, 0]);
  const rhs = [0, 0, 0];
  for (const { before, after } of pairs) {
    const step = cross(after, before);
    for (let i = 0; i < 3; i++) {
      rhs[i] += step[i];
      for (let j = 0; j < 3; j++) matrix[i][j] += Number(i === j) - after[i] * after[j];
    }
  }
  return solveLinear(matrix, rhs) as Point | undefined;
}

function estimateStep(pairs: RayPair[]) {
  if (pairs.length < minimumSkyMatches) return;
  const initial = fit(pairs);
  if (!initial) return;
  const ranked = pairs
    .map((pair) => {
      const moved = cross(initial, pair.after);
      const error = Math.hypot(...moved.map((value, i) => pair.after[i] + value - pair.before[i]));
      return { pair, error };
    })
    .sort((a, b) => a.error - b.error);
  if (ranked[Math.floor(ranked.length / 2)].error > maximumMedianAngularResidual) return;
  const count = Math.ceil(ranked.length * retainedMatchFraction);
  const step = fit(ranked.slice(0, count).map(({ pair }) => pair));
  return step && Math.hypot(...step) <= maximumStepRadians ? step : undefined;
}

function rotateBasis(basis: Point[], step: Point) {
  const angle = Math.hypot(...step);
  if (!angle) return basis;
  const axis = step.map((value) => value / angle) as Point;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const worldRows = basis[0].map((_, j) => basis.map((column) => column[j]) as Point);
  return (
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] satisfies Point[]
  ).map((column) => {
    const perpendicular = cross(axis, column);
    const along = dot(axis, column) * (1 - c);
    const rotated = column.map(
      (value, i) => value * c + perpendicular[i] * s + axis[i] * along,
    ) as Point;
    return worldRows.map((row) => dot(row, rotated)) as Point;
  });
}

export async function trackSkyHeading(
  observations: AsyncIterable<Observation>,
  { size, heading, fov }: { size: Pixel; heading: number; fov: number },
) {
  if (!Number.isFinite(heading) || !Number.isFinite(fov) || fov <= 0 || fov >= 180)
    throw Error("Supply a finite anchor heading and a vertical FOV between 0 and 180 degrees");
  const [width, height] = size;
  const focal = height / (2 * Math.tan((fov * radians) / 2));
  function ray([x, y]: Pixel): Point {
    const local: Point = [(x - width / 2) / focal, (height / 2 - y) / focal, 1];
    const length = Math.hypot(...local);
    return local.map((value) => value / length) as Point;
  }
  const normalize = (value: number) => ((value % 360) + 360) % 360;
  const rows: SkyHeadingRow[] = [];
  let previous = new Map<number, Pixel>();
  let basis: Point[] = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  let cut = false;
  let skippedSteps = 0;
  for await (const { sample, points } of observations) {
    if (!rows.length) {
      rows.push({
        time: sample.time,
        heading: normalize(heading),
        matches: 0,
        skippedSteps,
        status: "anchor",
      });
    } else {
      cut ||= sample.possibleCut;
      const pairs = [];
      if (!cut) {
        for (const [id, pixel] of points) {
          const before = previous.get(id);
          if (before) pairs.push({ before: ray(before), after: ray(pixel) });
        }
      }
      const rotation = estimateStep(pairs);
      if (rotation) {
        basis = rotateBasis(basis, rotation);
        const [x, , z] = basis[2];
        const estimate = normalize(heading + Math.atan2(x, z) / radians);
        rows.push({
          time: sample.time,
          heading: estimate,
          matches: pairs.length,
          skippedSteps,
          status: "estimated",
        });
      } else {
        skippedSteps++;
        rows.push({
          time: sample.time,
          matches: pairs.length,
          skippedSteps,
          status: cut ? "cut" : "insufficient",
        });
      }
    }
    previous = points;
  }
  if (!rows.length) throw Error("No source frames decoded");
  return rows;
}

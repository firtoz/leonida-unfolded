const eyeHeightMeters = 1.62;
const minimumBaselineMeters = 0.12;
const minimumDepthMeters = 0.25;
const maximumDepthMeters = 250;
const minimumInliers = 18;
const inlierPixels = 3;
const triangulationPixels = 2;
const minimumImageSpread = 0.08;
const differenceStep = 0.001;
const maxPendingRays = 10;
const radians = Math.PI / 180;

export type Pixel = [number, number];
export type Point = [number, number, number];
export type Pose = [number, number, number, number, number, number, number];
export type Anchor = { time: number; pose: number[] };
export type Sample = {
  frame: number;
  time: number;
  features: number;
  surviving: number;
  imageChange: number;
  possibleCut: boolean;
};
type Observation = { sample: Sample; points: Map<number, Pixel> };
type TrackedSample = Sample & {
  pose?: Pose;
  status: "anchor" | "propagated" | "untracked";
  reason?: string;
  inliers?: number;
  heldPoints?: number;
  heldPixels?: number;
  fitPixels?: number;
};

const dot = (a: readonly number[], b: readonly number[]) =>
  a.reduce((sum, value, i) => sum + value * b[i], 0);
const norm = (a: readonly number[]) => Math.hypot(...a);
const difference = (a: readonly number[], b: readonly number[]) =>
  a.map((value, i) => value - b[i]);
const heading = (value: number) => ((value % 360) + 360) % 360;

export function asPose(values: number[]): Pose {
  if (
    ![6, 7].includes(values.length) ||
    !values.every(Number.isFinite) ||
    !(values[5] > 0 && values[5] < 175)
  )
    throw Error("Expected XYZ, heading, pitch, vertical FOV, and optional roll");
  return [...values.slice(0, 6), values[6] ?? 0] as Pose;
}

function camera(pose: Pose, center: Pixel) {
  const h = pose[3] * radians,
    p = pose[4] * radians,
    r = pose[6] * radians;
  const right: Point = [Math.cos(h), -Math.sin(h), 0];
  const up: Point = [-Math.sin(h) * Math.sin(p), -Math.cos(h) * Math.sin(p), Math.cos(p)];
  const forward: Point = [Math.sin(h) * Math.cos(p), Math.cos(h) * Math.cos(p), Math.sin(p)];
  return {
    eye: [pose[0], pose[1], pose[2] + eyeHeightMeters] as Point,
    side: right.map((value, i) => value * Math.cos(r) + up[i] * Math.sin(r)) as Point,
    down: right.map((value, i) => value * Math.sin(r) - up[i] * Math.cos(r)) as Point,
    forward,
    focal: center[1] / Math.tan((pose[5] * radians) / 2),
  };
}

type Camera = ReturnType<typeof camera>;

function project(camera: Camera, point: Point, center: Pixel) {
  const relative = difference(point, camera.eye);
  const depth = dot(relative, camera.forward);
  const scale = camera.focal / Math.max(0.05, depth);
  return {
    pixel: [
      center[0] + scale * dot(relative, camera.side),
      center[1] + scale * dot(relative, camera.down),
    ] as Pixel,
    depth,
  };
}

type Ray = { camera: Camera; pixel: Pixel; direction: Point };

function makeRay(camera: Camera, pixel: Pixel, center: Pixel): Ray {
  const x = (pixel[0] - center[0]) / camera.focal,
    y = (pixel[1] - center[1]) / camera.focal;
  const vector = camera.forward.map((value, i) => value + x * camera.side[i] + y * camera.down[i]);
  const length = norm(vector);
  return { camera, pixel, direction: vector.map((value) => value / length) as Point };
}

export function bookmarkRay(pose: Pose, size: Pixel, pixel: Pixel) {
  const center: Pixel = [size[0] / 2, size[1] / 2];
  const view = camera(pose, center);
  return { eye: view.eye, direction: makeRay(view, pixel, center).direction };
}

export function solveLinear(matrix: number[][], vector: number[], minRelativePivot = 1e-10) {
  const size = vector.length;
  const system = matrix.map((row, i) => [...row, vector[i]]);
  const minimumPivot = Math.max(...matrix.map((row, i) => Math.abs(row[i]))) * minRelativePivot;
  for (let column = 0; column < size; column++) {
    let best = column;
    for (let row = column + 1; row < size; row++)
      if (Math.abs(system[row][column]) > Math.abs(system[best][column])) best = row;
    [system[best], system[column]] = [system[column], system[best]];
    const pivot = system[column][column];
    if (pivot === 0 || Math.abs(pivot) < minimumPivot) return undefined;
    for (let j = column; j <= size; j++) system[column][j] /= pivot;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const ratio = system[row][column];
      for (let j = column; j <= size; j++) system[row][j] -= ratio * system[column][j];
    }
  }
  const result = system.map((row) => row[size]);
  return result.every(Number.isFinite) ? result : undefined;
}

function spread(points: readonly (readonly number[])[], axis: number) {
  const values = points.map((point) => point[axis]);
  return Math.max(...values) - Math.min(...values);
}

function triangulate(rays: Ray[], center: Pixel) {
  const positions = rays.map((ray) => ray.camera.eye);
  if (norm([0, 1, 2].map((axis) => spread(positions, axis))) < minimumBaselineMeters) return;
  const normal = Array.from({ length: 3 }, () => [0, 0, 0]);
  const vector = [0, 0, 0];
  for (const { camera, direction } of rays) {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const value = Number(i === j) - direction[i] * direction[j];
        normal[i][j] += value;
        vector[i] += value * camera.eye[j];
      }
    }
  }
  const point = solveLinear(normal, vector, 1 / 8000) as Point | undefined;
  if (!point) return;
  for (const ray of rays) {
    const view = project(ray.camera, point, center);
    if (
      view.depth <= minimumDepthMeters ||
      view.depth >= maximumDepthMeters ||
      norm(difference(view.pixel, ray.pixel)) > triangulationPixels
    )
      return;
  }
  return point;
}

function refine(
  start: Pose,
  world: Point[],
  pixels: Pixel[],
  center: Pixel,
  fitFov = false,
  pixelTolerance = inlierPixels,
  constraints: Pick<LandmarkAnchor, "fixedElevation" | "fixedRoll"> = {},
): Pose {
  let pose = [...start] as Pose;
  const indices = [0, 1, 2, 3, 4, 5, 6].filter(
    (index) =>
      (index !== 2 || !constraints.fixedElevation) &&
      (index !== 5 || fitFov) &&
      (index !== 6 || !constraints.fixedRoll),
  );
  const prior = [2, 2, 4, 0.2, 0.4, 0.5, 0.5];
  const residual = (candidate: Pose) => {
    const view = camera(candidate, center);
    return [
      ...world.flatMap((point, i) => difference(project(view, point, center).pixel, pixels[i])),
      ...indices.map((i) => (candidate[i] - start[i]) * prior[i]),
    ];
  };
  const cost = (error: number[]) =>
    error.reduce((sum, value) => sum + Math.log1p((value / pixelTolerance) ** 2), 0);
  let damping = 1;
  for (let iteration = 0; iteration < (fitFov ? 40 : 18); iteration++) {
    const error = residual(pose);
    const weights = error.map((value) => 1 / (1 + (value / pixelTolerance) ** 2));
    const jacobian = indices.map((i) => {
      const shifted = [...pose] as Pose;
      shifted[i] += differenceStep;
      return residual(shifted).map((value, column) => (value - error[column]) / differenceStep);
    });
    const weighted = jacobian.map((row) => row.map((value, i) => value * weights[i]));
    const normal = weighted.map((row, i) =>
      jacobian.map((column, j) => dot(row, column) + (i === j ? damping : 0)),
    );
    const update = solveLinear(
      normal,
      weighted.map((row) => -dot(row, error)),
    );
    if (!update) break;
    const trial = [...pose] as Pose;
    indices.forEach((index, i) => (trial[index] += update[i]));
    if (fitFov) trial[5] = Math.min(174, Math.max(5, trial[5]));
    if (cost(residual(trial)) < cost(error)) {
      pose = trial;
      damping = Math.max(0.01, damping * 0.4);
    } else {
      damping *= 5;
    }
    if (norm(update) < 0.0002) break;
  }
  return pose;
}

const median = (values: number[]) => {
  const ordered = [...values].sort((a, b) => a - b);
  return (
    (ordered[Math.floor((ordered.length - 1) / 2)] + ordered[Math.floor(ordered.length / 2)]) / 2
  );
};

export type LandmarkAnchor = Anchor & {
  size: Pixel;
  pixelTolerance?: number;
  fixedFov?: boolean;
  fixedElevation?: boolean;
  fixedRoll?: boolean;
  landmarks: { world: Point; pixel: Pixel; holdout?: boolean }[];
};

export function localize(document: LandmarkAnchor) {
  const pose = asPose(document.pose);
  const pixelTolerance = document.pixelTolerance ?? inlierPixels;
  if (!(Number.isFinite(pixelTolerance) && pixelTolerance > 0))
    throw Error("Pixel tolerance must be positive and finite");
  const center = document.size.map((value) => value / 2) as Pixel;
  if (
    center.length !== 2 ||
    center.some((value) => !(value > 0 && Number.isFinite(value))) ||
    !Number.isFinite(document.time) ||
    document.time < 0
  )
    throw Error("Invalid timestamp or resolution");
  const train = document.landmarks.filter((point) => !point.holdout);
  const held = document.landmarks.filter((point) => point.holdout);
  if (train.length < 6 || held.length < 2)
    throw Error("Supply at least six fit landmarks and two holdouts");
  for (const { world, pixel } of document.landmarks) {
    if (world.length !== 3 || pixel.length !== 2 || ![...world, ...pixel].every(Number.isFinite))
      throw Error("Invalid landmark");
  }
  const result = refine(
    pose,
    train.map((x) => x.world),
    train.map((x) => x.pixel),
    center,
    !document.fixedFov,
    pixelTolerance,
    document,
  );
  result[3] = heading(result[3]);
  const view = camera(result, center);
  const errors = document.landmarks.map(({ world, pixel, holdout }) => {
    const point = project(view, world, center);
    if (point.depth <= 0) throw Error("At least one landmark lies behind the fitted camera");
    return { pixels: norm(difference(point.pixel, pixel)), holdout };
  });
  return {
    time: document.time,
    pose: result,
    fitMedianPixels: median(errors.filter((e) => !e.holdout).map((e) => e.pixels)),
    holdoutMedianPixels: median(errors.filter((e) => e.holdout).map((e) => e.pixels)),
    landmarkPixels: errors.map((e) => e.pixels),
  };
}

export async function* trackLandmarks(
  rows: AsyncIterable<Observation>,
  anchor: LandmarkAnchor,
  limits: { fitPixels: number; holdoutPixels: number },
): AsyncGenerator<TrackedSample> {
  let pose = asPose(anchor.pose);
  let cut = false;
  for await (const { sample, points } of rows) {
    cut ||= sample.possibleCut;
    const row: TrackedSample = { ...sample, status: "untracked" };
    const landmarks = [...points].map(([id, pixel]) => ({ ...anchor.landmarks[id], pixel }));
    const held = landmarks.filter((point) => point.holdout).length;
    if (cut) {
      row.reason = "needs_anchor";
    } else if (landmarks.length - held < 6 || held < 2) {
      row.reason = "insufficient_3d_support";
    } else {
      try {
        const result = localize({ ...anchor, time: sample.time, pose, landmarks, fixedFov: true });
        row.fitPixels = result.fitMedianPixels;
        row.heldPixels = result.holdoutMedianPixels;
        row.heldPoints = held;
        if (
          result.fitMedianPixels <= limits.fitPixels &&
          result.holdoutMedianPixels <= limits.holdoutPixels
        ) {
          pose = result.pose;
          row.status = sample.frame === 0 ? "anchor" : "propagated";
          row.pose = pose;
        } else {
          row.reason = "poor_reprojection";
        }
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes("behind the fitted camera"))
          throw error;
        row.reason = "poor_reprojection";
      }
    }
    yield row;
  }
}

export async function* fit(
  rows: AsyncIterable<Observation>,
  anchors: Anchor[],
  settings: {
    start: number;
    end: number;
    fps: number;
    width: number;
    height: number;
    maxUnanchored: number;
  },
): AsyncGenerator<TrackedSample> {
  const { start, end, fps, width, height, maxUnanchored } = settings;
  const pinned = new Map<number, Pose>();
  for (const { time, pose } of anchors) {
    if (!Number.isFinite(time)) throw Error("Anchor time must be finite");
    if (time < start || time >= end) continue;
    const frame = Math.round((time - start) * fps);
    if (Math.abs(start + frame / fps - time) > 0.0001 || pinned.has(frame))
      throw Error("Anchor times must match distinct samples on the requested analysis grid");
    pinned.set(frame, asPose(pose));
  }
  if (!pinned.size) throw Error("No anchors in the requested time range");
  const center: Pixel = [width / 2, height / 2];
  const world = new Map<number, Point>(),
    pending = new Map<number, Ray[]>();
  let last: Pose | undefined,
    previous: Pose | undefined,
    lastAnchor = -Infinity;
  for await (const { sample, points } of rows) {
    if (sample.possibleCut) {
      world.clear();
      pending.clear();
      last = previous = undefined;
      lastAnchor = -Infinity;
    }
    for (const id of world.keys()) if (!points.has(id)) world.delete(id);
    for (const id of pending.keys()) if (!points.has(id)) pending.delete(id);
    let pose = pinned.get(sample.frame);
    const row: TrackedSample = { ...sample, status: pose ? "anchor" : "untracked" };
    if (pose) {
      lastAnchor = sample.time;
      const view = camera(pose, center);
      for (const [id, point] of world) {
        const position = project(view, point, center);
        if (position.depth <= 0 || norm(difference(position.pixel, points.get(id)!)) > inlierPixels)
          world.delete(id);
      }
    } else if (!last || sample.time - lastAnchor > maxUnanchored) {
      row.reason = "needs_anchor";
    } else {
      const train: number[] = [],
        held: number[] = [];
      for (const id of world.keys()) (id % 5 === 0 ? held : train).push(id);
      if (train.length < minimumInliers || held.length < 4) {
        row.reason = "insufficient_3d_support";
      } else {
        const guess = previous
          ? (last.map((value, i) => (i === 5 ? value : 2 * value - previous![i])) as Pose)
          : last;
        const estimate = refine(
          guess,
          train.map((id) => world.get(id)!),
          train.map((id) => points.get(id)!),
          center,
        );
        const view = camera(estimate, center);
        const error = (id: number) => {
          const reprojection = project(view, world.get(id)!, center);
          return reprojection.depth > 0
            ? norm(difference(reprojection.pixel, points.get(id)!))
            : Infinity;
        };
        const accepted = train
          .filter((id) => error(id) < inlierPixels)
          .map((id) => points.get(id)!);
        const holdouts = held.map(error);
        const heldPixels = median(holdouts);
        if (
          accepted.length >= minimumInliers &&
          spread(accepted, 0) > width * minimumImageSpread &&
          spread(accepted, 1) > height * minimumImageSpread &&
          heldPixels < 1.5 * inlierPixels &&
          holdouts.filter((value) => value < inlierPixels).length >= held.length / 2
        ) {
          pose = estimate;
          Object.assign(row, {
            status: "propagated",
            inliers: accepted.length,
            heldPoints: held.length,
            heldPixels,
          });
        } else {
          row.reason = "poor_reprojection";
        }
      }
    }
    if (pose) {
      const next = [...pose] as Pose;
      if (last) next[3] = last[3] + heading(next[3] - last[3] + 180) - 180;
      previous = last;
      last = next;
      const view = camera(next, center);
      for (const [id, pixel] of points) {
        if (world.has(id)) continue;
        const rays = pending.get(id) ?? [];
        const prior = rays.at(-1);
        if (prior && norm(difference(prior.camera.eye, view.eye)) < minimumBaselineMeters / 2)
          continue;
        rays.push(makeRay(view, pixel, center));
        pending.set(id, rays);
        if (rays.length < 2) continue;
        const point = triangulate(rays, center);
        if (point) {
          world.set(id, point);
          pending.delete(id);
        } else if (rays.length === maxPendingRays) {
          rays.shift();
        }
      }
      row.pose = [...next] as Pose;
      row.pose[3] = heading(next[3]);
    } else {
      previous = undefined;
    }
    yield row;
  }
}

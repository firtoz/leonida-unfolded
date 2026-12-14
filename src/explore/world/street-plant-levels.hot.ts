import type { PlantLevel, StreetChunk } from "../assets/street-mesh-types";
import { plantLevelSettings } from "../foliage/street-plant-level-constants";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import { streetProjection } from "../view/street-destination";
import { streetAffineInstanceLayout } from "./street-instance-layout";
import { sameStreetInstanceRanges } from "./street-visible-instances";
import type { InstanceRange } from "./street-world-types";

const normalProjection = streetProjection(plantLevelSettings.referenceVerticalDegrees);
export const plantProjectionScale = (verticalDegrees?: number) =>
  Math.max(1, streetProjection(verticalDegrees) / normalProjection);

export type PlantLevelDraw = {
  // Original instance indices are used by shadows, inspection and the
  // draw fallback while visibility preparation is still in flight.
  ranges: InstanceRange[];
  // Pack all the levels into the same instance buffer, once per selection.
  packedRanges: InstanceRange[];
  first: number;
  count: number;
};

type Selection = {
  source: Float32Array;
  visible?: InstanceRange[];
  ready: number;
  scale: number;
  x: number;
  y: number;
  z: number;
  levels: readonly PlantLevel[];
  draws: PlantLevelDraw[];
  assignments: Uint8Array;
  // Squared tier distances. nearestFar is zero unless all accepted pivots
  // were beyond every selection cut at the last full scan.
  cuts: Float64Array;
  farCut: number;
  nearestFar: number;
  residentLevels: Uint8Array;
};

const colorSelections = new WeakMap<StreetChunk, Selection>();
const shadowSelections = new WeakMap<StreetChunk, Selection>();

export function residentPlantLevels(
  mesh: StreetChunk,
  base: ReadonlyMap<string, StreetTextureHandle | null>,
  refined?: ReadonlyMap<string, StreetTextureHandle | null>,
) {
  const spans = mesh.appearance!.spans;
  const levels = mesh.plantLevels!;
  let ready = 0;
  for (let i = 0; i < levels.length; i++) {
    const end = levels[i + 1]?.firstSpan ?? spans.length;
    let span = levels[i].firstSpan;
    for (; span < end; span++) {
      const key = spans[span].texture;
      if (!key || !(base.get(key) || refined?.get(key))) break;
    }
    if (span === end) ready |= 1 << i;
  }
  return ready;
}

function configureLevels(state: Selection, scale: number, ready: number) {
  state.scale = scale;
  state.ready = ready;
  state.farCut = 0;
  let previous = 0;
  for (let i = 0; i < state.levels.length; i++) {
    const end = state.levels[i].endMeters * scale;
    const width = Math.min(plantLevelSettings.maximumBlendMeters[i] ?? 0, (end - previous) / 2);
    state.cuts[i] = (end - width / 2) ** 2;
    if (i + 1 < state.levels.length) state.farCut = Math.max(state.farCut, state.cuts[i]);
    previous = end;
    // A mesh may change atlases between levels. Fall back to a complete
    // finer model first, then a coarser one, until the requested maps arrive.
    let nearest = i;
    if (ready) {
      while (nearest > 0 && !(ready & (1 << nearest))) nearest--;
      while (!(ready & (1 << nearest))) nearest++;
    }
    state.residentLevels[i] = nearest;
  }
}

// Pose translations have already been rebased to the same origin as eye.
// Treat each accepted placement exactly once, even when its tile straddles
// several thresholds. A depth/AA replay can retain the original ranges.
export function selectPlantLevels(
  mesh: StreetChunk,
  eye: readonly [number, number, number],
  scale: number,
  visible: InstanceRange[] | undefined,
  ready: number,
  shadow = false,
) {
  if (mesh.packedPlantRange) scale *= plantLevelSettings.packedRangeScale;
  const cache = shadow ? shadowSelections : colorSelections;
  const levels = mesh.plantLevels!;
  const poses = mesh.instances!.poses;
  const stride = streetAffineInstanceLayout.strideFloats;
  const total = poses.length / stride;
  let state = cache.get(mesh);
  if (!state || state.source !== poses || state.levels !== levels) {
    state = {
      source: poses,
      levels,
      ready: -1,
      farCut: 0,
      nearestFar: 0,
      scale: 0,
      x: NaN,
      y: NaN,
      z: NaN,
      draws: [],
      assignments: new Uint8Array(total),
      cuts: new Float64Array(levels.length),
      residentLevels: new Uint8Array(levels.length),
    };
    cache.set(mesh, state);
  }
  let changed =
    !state.draws.length ||
    !(
      state.visible === visible ||
      (visible && state.visible && sameStreetInstanceRanges(visible, state.visible))
    );
  const far = levels.length - 1;
  const previousFar = state.residentLevels[far];
  if (state.scale !== scale || state.ready !== ready) configureLevels(state, scale, ready);
  else if (!changed && state.x === eye[0] && state.y === eye[1] && state.z === eye[2])
    return state.draws;

  const { assignments, cuts, residentLevels, farCut, nearestFar } = state;
  // Measure from the last scan so skipped moves accumulate. Even if the
  // range scale changes, every pivot stays in the last tier for moves < d-r.
  // For prior minimum distance d and new far cut r, (d²-r²)/(2d) <= d-r.
  if (!changed && nearestFar > farCut && previousFar === residentLevels[far]) {
    const x = eye[0] - state.x,
      y = eye[1] - state.y,
      z = eye[2] - state.z;
    // Subtract a roundoff margin before squaring. At an exact cut,
    // cancellation in the difference of two squared distances matters.
    const gap = nearestFar - farCut - nearestFar * Math.sqrt(Number.EPSILON);
    if (gap > 0 && 4 * nearestFar * (x * x + y * y + z * z) < gap * gap) return state.draws;
  }
  let nearest = Infinity;
  state.x = eye[0];
  state.y = eye[1];
  state.z = eye[2];
  state.visible = visible;
  const ranges = visible?.length ?? 1;
  for (let r = 0; r < ranges; r++) {
    const start = visible?.[r].first ?? 0;
    const end = start + (visible?.[r].count ?? total);
    for (let i = start, at = start * stride; i < end; i++, at += stride) {
      const dx = poses[at] - eye[0],
        dy = poses[at + 1] - eye[1],
        dz = poses[at + 2] - eye[2];
      const distance = dx * dx + dy * dy + dz * dz;
      nearest = Math.min(nearest, distance);
      let level = distance > farCut ? far : 0;
      while (level < far && distance > cuts[level]) level++;
      const selected = residentLevels[level];
      if (selected !== assignments[i]) {
        assignments[i] = selected;
        changed = true;
      }
    }
  }
  state.nearestFar = nearest > farCut && Number.isFinite(nearest) ? nearest : 0;
  if (!changed) return state.draws;

  // Publish new ranges only on a transition. Previously queued cascades and
  // worker packets may still refer to the prior selection.
  const packedRanges: InstanceRange[] = [];
  const draws: PlantLevelDraw[] = levels.map(() => ({
    ranges: [],
    packedRanges,
    first: 0,
    count: 0,
  }));
  for (let r = 0; r < ranges; r++) {
    const start = visible?.[r].first ?? 0;
    const end = start + (visible?.[r].count ?? total);
    for (let i = start; i < end;) {
      const first = i,
        selected = assignments[i++];
      while (i < end && assignments[i] === selected) i++;
      const draw = draws[selected];
      draw.ranges.push({ first, count: i - first });
      draw.count += i - first;
    }
  }
  let offset = 0;
  for (const draw of draws) {
    draw.first = offset;
    offset += draw.count;
    for (const range of draw.ranges) packedRanges.push(range);
  }
  state.draws = draws;
  return draws;
}

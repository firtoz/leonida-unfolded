import type { Bounds } from "../../map/native-spatial";
import type { StreetStreamView } from "../streaming/street-priority";
import type { Chunk, StreetDrawSpan } from "../world/street-world-types";
import { streetWaterReflection } from "./street-water-constants";
import {
  streetWaterReflectionCandidate,
  streetWaterReflectionSpan,
} from "./street-water-reflection-view";

type Candidates = {
  camera: StreetStreamView;
  plane: number;
  chunks: Chunk[];
};
type Input = { span: StreetDrawSpan; bounds?: Bounds };
const candidates = new WeakMap<readonly Chunk[], Candidates>();
const inputs = new WeakMap<Chunk, Input[]>();

// Each visibility plan publishes a new list and distance order. Lighting
// and material refreshes can reuse it, but never the caller's live residents.
export function waterReflectionCandidates(
  camera: StreetStreamView,
  plane: number,
  visible: readonly Chunk[],
) {
  const prior = candidates.get(visible);
  const view = prior?.camera;
  if (
    prior &&
    view &&
    plane === prior.plane &&
    view.yaw === camera.yaw &&
    view.pitch === camera.pitch &&
    view.aspect === camera.aspect &&
    view.fov === camera.fov &&
    view.roll === camera.roll &&
    view.nearPlane === camera.nearPlane &&
    view.farPlane === camera.farPlane &&
    view.eye.every((value, i) => value === camera.eye[i])
  )
    return prior.chunks;
  const chunks = visible
    .filter(streetWaterReflectionCandidate(camera, plane))
    .sort((a, b) => a.drawDistance - b.drawDistance);
  candidates.set(visible, { camera: { ...camera, eye: [...camera.eye] }, plane, chunks });
  return chunks;
}

export function waterReflectionInputs(chunk: Chunk) {
  const prior = inputs.get(chunk);
  if (prior) return prior;
  const { mesh } = chunk;
  const result: Input[] = [];
  const fixed = !mesh.instances && !mesh.roller && !mesh.dynamic;
  const spans = mesh.appearance?.spans;
  if (spans)
    for (let i = 0; i < spans.length; i++) {
      const span = spans[i];
      if (!streetWaterReflectionSpan(span, streetWaterReflection.maximumIndices)) continue;
      // locate() places these in the same origin as the uploaded positions.
      // Missing per-span boxes can use their containing tile conservatively.
      result.push({ span, bounds: fixed ? (chunk.spanBounds?.[i] ?? chunk.bounds) : undefined });
    }
  inputs.set(chunk, result);
  return result;
}

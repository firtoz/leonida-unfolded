import { streetTexturePlanning } from "../streaming/street-streaming-constants";
import type { StreetStreamView } from "../streaming/street-priority";
import { defaultStreetFov } from "../view/street-destination";
import type { StreetWorld } from "./street-world";
import type { Chunk, StreetDrawSpan } from "./street-world-types";

type PlanState = Pick<
  StreetWorld,
  "usesNativeRenderer" | "loading" | "textureView" | "textureSelectionDirty"
>;

export function paceStreetTextureSelection({
  webgpuPreview,
  streamingDebug,
}: Pick<StreetWorld, "webgpuPreview" | "streamingDebug">) {
  return Boolean(
    webgpuPreview?.pacedWorker && !webgpuPreview.inspection?.active && !streamingDebug,
  );
}

function sameParents(a: ReadonlySet<Chunk>, b: ReadonlySet<Chunk>) {
  if (a.size !== b.size) return false;
  for (const parent of a) if (!b.has(parent)) return false;
  return true;
}

// Retain even small changes until the next plan. Only camera motion can
// extend the interval. New resources and coverage always take precedence.
export function streetTexturePlanTiming(
  world: PlanState,
  camera: StreetStreamView,
  moving: boolean,
  time: number,
  readyParents: ReadonlySet<Chunk>,
  cameraOcclusion: ReadonlySet<Chunk> | undefined,
  centerCutout: StreetDrawSpan | undefined,
  deferEdgeSamples = moving,
) {
  const previous = world.textureView;
  const warm = world.usesNativeRenderer && !world.loading;
  const interval = warm
    ? streetTexturePlanning.warmWebgpuMilliseconds
    : streetTexturePlanning.regularMilliseconds;
  if (!previous) return { interval, due: true };

  const {
    eye: [x, y, z],
    pitch,
    yaw,
    fov = defaultStreetFov,
  } = camera;
  const travel = (previous.x - x) ** 2 + (previous.y - y) ** 2 + (previous.z - z) ** 2;
  const turn = Math.abs(previous.yaw - yaw) + Math.abs(previous.pitch - pitch);
  if (
    (centerCutout && centerCutout !== previous.centerCutout) ||
    (!deferEdgeSamples && previous.deferredEdgeSamples) ||
    camera.aspect !== previous.aspect ||
    (camera.roll ?? 0) !== (previous.roll ?? 0) ||
    camera.pixelHeight !== previous.pixelHeight ||
    Math.abs(fov - previous.fov) > streetTexturePlanning.immediateZoomDegrees ||
    travel > streetTexturePlanning.immediateMoveMeters ** 2 ||
    turn > streetTexturePlanning.immediateTurnRadians
  )
    return { interval, due: true };

  if (
    previous.cameraOcclusion !== cameraOcclusion ||
    previous.fov !== fov ||
    !sameParents(readyParents, previous.readyParents)
  )
    world.textureSelectionDirty = true;
  else if ((travel || turn) && !world.textureSelectionDirty) world.textureSelectionDirty = "camera";

  const age = time - previous.time;
  // Keep the existing wake-up for short taps. A pending timer outlives a
  // movement, so only extend it once the original deadline has passed.
  if (!world.textureSelectionDirty || age < interval) return { interval, due: false };
  if (
    warm &&
    moving &&
    world.textureSelectionDirty === "camera" &&
    centerCutout === previous.centerCutout &&
    age < streetTexturePlanning.smallMotionMilliseconds &&
    travel <= streetTexturePlanning.smallMoveMeters ** 2 &&
    turn <=
      Math.min(
        streetTexturePlanning.smallTurnRadians,
        ((fov * Math.PI) / 180) * streetTexturePlanning.smallTurnFovFraction,
      )
  )
    return { interval: streetTexturePlanning.smallMotionMilliseconds, due: false };
  return { interval, due: true };
}

import type { StreetStreamView } from "../streaming/street-priority";
import { streetCameraAxes, streetCameraClipOffset } from "../view/street-camera-projection.hot";
import { streetProjection } from "../view/street-destination";
import { streetWebgpuFramePacing as pacing } from "../webgpu/street-webgpu-constants";
import type { VisibilityPlan } from "./street-world-types";

export function streetSelectionView(camera: StreetStreamView): StreetStreamView {
  return camera.selectionYaw === undefined ? camera : { ...camera, yaw: camera.selectionYaw };
}

// An angular limit alone cannot protect the trailing corners of a wide
// display or a zoomed lens. Project the four current rays into the padded
// selection. Translation has a separate distance budget.
export function streetSelectionCoversTurn(
  prior: StreetStreamView,
  camera: StreetStreamView,
  fraction = 1,
) {
  const selection = streetSelectionView(prior);
  if (selection.yaw === camera.yaw && selection.pitch === camera.pitch) return true;
  const project = streetCameraClipOffset(selection);
  const { forward, right, up } = streetCameraAxes(camera);
  const height = 1 / streetProjection(camera.fov);
  const width = height * camera.aspect;
  const margin = 1 + (pacing.frustumMargin - 1) * fraction;
  for (let corner = 0; corner < 4; corner++) {
    const x = corner & 1 ? width : -width;
    const y = corner & 2 ? height : -height;
    const [side, top, depth] = project(
      forward[0] + x * right[0] + y * up[0],
      forward[1] + x * right[1] + y * up[1],
      forward[2] + x * right[2] + y * up[2],
    );
    if (Math.max(Math.abs(side), Math.abs(top)) > depth * margin) return false;
  }
  return true;
}

// Consume a speculative selection at most once. A region install, visibility
// change or quality switch already clears world.visibilityPlan. Interior clips
// and occlusion proofs require the exact camera used to construct them.
export function takePreparedVisibility(plan: VisibilityPlan, camera: StreetStreamView) {
  if (!plan.prepared) return false;
  plan.prepared = false;
  const prior = plan.camera;
  // A prepared turn has less spare coverage on the trailing edge.
  if (
    prior.selectionYaw !== undefined &&
    (camera.yaw - prior.yaw) * (prior.selectionYaw - prior.yaw) < 0
  )
    return false;
  return (
    !plan.interiorProjection &&
    !plan.interiorClipEdges?.length &&
    prior.aspect === camera.aspect &&
    prior.fov === camera.fov &&
    prior.roll === camera.roll &&
    prior.pixelHeight === camera.pixelHeight &&
    prior.farPlane === camera.farPlane &&
    Math.abs(prior.yaw - camera.yaw) + Math.abs(prior.pitch - camera.pitch) <
      pacing.preparedTurnRadians &&
    (prior.eye[0] - camera.eye[0]) ** 2 +
      (prior.eye[1] - camera.eye[1]) ** 2 +
      (prior.eye[2] - camera.eye[2]) ** 2 <
      pacing.preparedTravelMeters ** 2 &&
    streetSelectionCoversTurn(prior, camera)
  );
}

import { streetFrustum, type StreetStreamView } from "../streaming/street-priority";
import { streetCameraAxes, streetCameraClipOffset } from "../view/street-camera-projection.hot";
import { streetProjection } from "../view/street-destination";
import { streetWebgpuFramePacing as pacing } from "../webgpu/street-webgpu-constants";
import type { StreetRetainedScene } from "../webgpu/street-webgpu-retained-scene.hot";
import type { StreetWorld } from "./street-world";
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
    prior.nearPlane === camera.nearPlane &&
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

// Spend the CPU time after a retained submission on just one part of the
// next selection. Only full frames publish new geometry and shadow maps.
export function prepareStreetSelection(
  world: StreetWorld,
  scene: StreetRetainedScene,
  camera: StreetStreamView,
  moving: boolean,
) {
  const plan = world.pendingTexturePlan;
  if (plan) {
    world.pendingTexturePlan = undefined;
    if (plan.revision !== world.chunkRevision) {
      // A streamed replacement may have retired an owner since submission.
      plan.input[0] = plan.input[0].filter(
        (chunk) =>
          world.chunks.get(chunk.mesh.id) === chunk ||
          world.navigation.get(chunk.mesh.id) === chunk,
      );
      world.textureSelectionDirty = true;
    }
    world.prepareTextures(...plan.input);
    world.textureView = plan.view;
    world.requestPlannedTextures();
    return;
  }
  // Keep presenting until the selection expires. Forcing a rebuild on the
  // very next tick puts the cost of both stages into one display interval.
  if (
    scene.prepared ||
    scene.interiorProjection ||
    (!moving && world.visibilityPlan) ||
    !scene.prepareNext(camera, world.loading)
  )
    return;
  const inView = streetFrustum(streetSelectionView(camera), moving ? pacing.frustumMargin : 1);
  const visibility = world.visibleChunks(camera, inView, true, moving);
  visibility.prepared = moving;
  scene.prepared = true;
}

// The shadow camera needs an approximate altitude band. Constructing a full
// triangle index for every cell crossed in flight can block an entire frame.
// Use conservative bounds only for this estimate. Landings still use faces.
export function streetShadowFloor(world: StreetWorld, x: number, y: number, z: number) {
  let floor = -Infinity;
  for (const bounds of world.shadowFloorBounds) {
    if (x < bounds[0] || y < bounds[1] || x > bounds[3] || y > bounds[4] || z < bounds[2]) continue;
    floor = Math.max(floor, Math.min(z, bounds[5]));
  }
  return Number.isFinite(floor) ? floor : null;
}

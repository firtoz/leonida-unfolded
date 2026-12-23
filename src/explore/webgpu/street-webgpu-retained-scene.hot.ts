import { streetSceneAttachments } from "./street-webgpu-scene-attachments.hot";
import { streetGpuTrace, streetRendererTrace } from "../inspection/street-pipeline-trace";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetStreamView } from "../streaming/street-priority";
import {
  streetCameraClipDepths,
  streetReversedDepthProjection,
} from "../view/street-camera-projection.hot";
import { defaultStreetFov, streetProjection } from "../view/street-destination";
import type { StreetOceanWaves } from "../water/street-ocean-waves";
import type { StreetInteriorProjection } from "../world/street-interior-projection.hot";
import { streetSelectionCoversTurn } from "../world/street-world-preparation.hot";
import {
  streetWebgpuFramePacing as pacing,
  streetWebgpuDepthClear,
  streetWebgpuFrameSkyIrradianceWord,
  streetWebgpuMaterialArrival,
} from "./street-webgpu-constants";
import { exploreMemory } from "./street-webgpu-memory";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";
import { StreetRecordedPass } from "./street-webgpu-scene-bundles.hot";
import type { StreetWebgpuWater } from "./street-webgpu-water";

type WaterArgs = Parameters<StreetWebgpuWater["draw"]>;
type WaterSelection = Pick<
  WaterArgs[1],
  "refraction" | "requireBottom" | "seaLevel" | "oceanPhase" | "reflection" | "shadowGroup"
> & {
  draws: WaterArgs[2];
  commands: NonNullable<WaterArgs[4]>;
};

function turnLimit(camera: StreetStreamView) {
  return Math.min(
    pacing.maximumTurnRadians,
    (((camera.fov ?? defaultStreetFov) * Math.PI) / 180) * pacing.turnFovFraction,
  );
}

// Predict only from look input. Never extrapolate a teleport or alter the
// projection matrix, including the one used by temporal anti-aliasing.
export function streetTurnSelectionYaw(camera: StreetStreamView, turn: number, seconds: number) {
  const limit = turnLimit(camera);
  if (!turn || camera.roll || seconds <= 0 || Math.abs(turn) >= limit) return undefined;
  const vertical = 1 / streetProjection(camera.fov);
  const horizontal = vertical * camera.aspect;
  // At unit depth a corner ray moves at most its length times the angle.
  // A yaw only moves the ray horizontally in world space. Its contributions
  // to camera up and depth are bounded by sin(pitch) and cos(pitch).
  const corner = Math.hypot(1, horizontal, vertical);
  const side = Math.max(1 / horizontal, Math.abs(Math.sin(camera.pitch)) / vertical);
  const depth = pacing.frustumMargin * Math.abs(Math.cos(camera.pitch));
  const spare = (pacing.frustumMargin - 1) / (corner * (side + depth));
  const lead = Math.min(
    spare,
    limit * pacing.turnLeadFraction,
    (Math.abs(turn) * pacing.turnLeadMilliseconds) / (seconds * 1000),
  );
  return camera.yaw + Math.sign(turn) * lead;
}

// Keep draw commands and their resource bindings. Colour and depth are
// rasterized again from the current pose, including on a stationary frame.
export class StreetRetainedScene {
  readonly color = new StreetRecordedPass();
  readonly historyDepth = new StreetRecordedPass();
  water?: WaterSelection;
  contactRevision?: number;
  submittedAt = 0;
  prepared = false;
  dirty = false;

  constructor(
    readonly camera: StreetStreamView,
    readonly width: number,
    readonly height: number,
    readonly lighting: StreetLighting | undefined,
    readonly stationary: boolean,
    readonly interiorProjection?: StreetInteriorProjection,
    private readonly originZ = 0,
  ) {}

  covers(camera: StreetStreamView, width: number, height: number, moving: boolean, fraction = 1) {
    const prior = this.camera;
    if (
      this.width !== width ||
      this.height !== height ||
      this.stationary === moving ||
      // A stationary depth snapshot belongs to one projection. A retained
      // selection can otherwise cover a small camera move without regathering.
      (rendererReview.groundCones &&
        !moving &&
        (prior.yaw !== camera.yaw ||
          prior.pitch !== camera.pitch ||
          prior.eye[0] !== camera.eye[0] ||
          prior.eye[1] !== camera.eye[1] ||
          prior.eye[2] !== camera.eye[2])) ||
      prior.fov !== camera.fov ||
      prior.nearPlane !== camera.nearPlane ||
      prior.farPlane !== camera.farPlane ||
      prior.roll !== camera.roll ||
      prior.aspect !== camera.aspect
    )
      return false;
    const heading = this.interiorProjection ? prior.yaw : (prior.selectionYaw ?? prior.yaw);
    const turn = Math.abs(heading - camera.yaw) + Math.abs(prior.pitch - camera.pitch);
    const limit = turnLimit(camera);
    const travel =
      (prior.eye[0] - camera.eye[0]) ** 2 +
      (prior.eye[1] - camera.eye[1]) ** 2 +
      (prior.eye[2] - camera.eye[2]) ** 2;
    // At high speed even a single frame can cross the street-level limit.
    // Allow more travel only during continuous outdoor flight. Bound it by
    // height and by the distance flown over one ordinary refresh period.
    const airborne =
      prior.flightSpeed && camera.flightSpeed && !this.interiorProjection
        ? Math.min(
            pacing.maximumFlightTravelMeters,
            (Math.min(prior.eye[2], camera.eye[2]) + this.originZ) *
              pacing.flightTravelPerMeterOfAltitude,
            (Math.min(prior.flightSpeed, camera.flightSpeed) * pacing.refreshMilliseconds) / 1000,
          )
        : 0;
    const distance = Math.max(pacing.maximumTravelMeters, airborne);
    return (
      turn < limit * fraction &&
      travel < (distance * fraction) ** 2 &&
      streetSelectionCoversTurn(prior, camera, fraction)
    );
  }

  lifetime(loading: boolean) {
    if (!this.stationary) return pacing.refreshMilliseconds;
    if (loading) return pacing.streamingMilliseconds;
    return this.dirty ? pacing.stationaryMilliseconds : pacing.settledMilliseconds;
  }

  prepareNext(camera: StreetStreamView, loading: boolean) {
    return (
      performance.now() - this.submittedAt >=
        this.lifetime(loading) - pacing.preparationLeadMilliseconds ||
      !this.covers(camera, this.width, this.height, !this.stationary, pacing.prepareAtFraction)
    );
  }
}

export function canRetainStreetScene(p: StreetWebgpuPreview) {
  return (
    p.pacedWorker &&
    !p.disposed &&
    !p.usesBindlessTextures &&
    !rendererReview.active &&
    !streetRendererTrace &&
    !streetGpuTrace &&
    !p.inspection?.active &&
    !p.meshDebugDraws &&
    !p.terrainDebugDraws &&
    !p.pressure.recovery &&
    !p.usesFoliageRayShadows
  );
}

export function releaseStreetScene(p: StreetWebgpuPreview) {
  p.retainedScene = undefined;
  exploreMemory(p.device)?.releaseScene();
}

export function streetColorTarget(
  p: StreetWebgpuPreview,
  camera: StreetStreamView,
  width: number,
  height: number,
) {
  const destination = p.context.getCurrentTexture();
  const requested = p.quality.antialiasing ?? "off";
  const mode = p.inspection?.active && requested === "temporal" ? "high" : requested;
  let color = destination;
  if (mode !== "off") {
    color = p.antialiasingPass.target(width, height);
    const temporal = p.antialiasingPass.setTemporal(mode === "temporal", p.depth!);
    temporal?.camera.prepare(
      p.frameUniform,
      p.worldOrigin,
      streetCameraClipDepths(camera).scale,
      width,
      height,
      camera.nearPlane,
    );
    p.antialiasingFrame = { destination, mode };
  } else p.antialiasingPass?.releaseTarget();
  p.cameraUpdates.write(p.device.queue, p.camera, p.frameUniform);
  return color;
}

export function resolveStreetTarget(p: StreetWebgpuPreview, encoder: GPUCommandEncoder) {
  const aa = p.antialiasingFrame;
  if (aa) {
    p.antialiasingPass.paint(encoder, aa.destination, aa.mode);
    p.antialiasingFrame = undefined;
  }
}

export function trackStreetSubmission(p: StreetWebgpuPreview) {
  // Bound outstanding submissions on both paths. A completion must also
  // wake a new selection if the last frame used the retained scene.
  p.framesInFlight++;
  const endDrain = streetGpuTrace?.(
    "GPU queue drain",
    `Frame ${p.frame} submitted to queue completion`,
  );
  const completed = () => {
    endDrain?.();
    p.framesInFlight--;
    const wake = p.wakeFrame;
    p.wakeFrame = undefined;
    wake?.();
  };
  void p.device.queue.onSubmittedWorkDone().then(completed, completed);
}

function scenePass(
  encoder: GPUCommandEncoder,
  color: GPUTexture,
  depth: GPUTextureView,
  load: GPULoadOp,
  contacts?: GPUTextureView,
) {
  return encoder.beginRenderPass({
    label: load === "clear" ? "Scene · Retained geometry" : "Scene · Retained foliage depth",
    colorAttachments: streetSceneAttachments(color.createView(), load, contacts),
    depthStencilAttachment: {
      view: depth,
      depthClearValue: streetWebgpuDepthClear,
      depthLoadOp: load,
      depthStoreOp: "store",
      stencilClearValue: 0,
      stencilLoadOp: load,
      stencilStoreOp: "store",
    },
  });
}

export function redrawStreetScene(
  p: StreetWebgpuPreview,
  camera: StreetStreamView,
  width: number,
  height: number,
  lighting: StreetLighting | undefined,
  moving: boolean,
  loading: boolean,
  waves?: StreetOceanWaves,
  changed = false,
) {
  const scene = p.retainedScene;
  // Preserve a one-off invalidation until its next eligible selection.
  if (scene && changed) scene.dirty = true;
  if (
    !scene ||
    !p.ready ||
    !p.depth ||
    !p.depthView ||
    !p.cameraGroup ||
    scene.color.empty ||
    scene.lighting !== lighting ||
    performance.now() - scene.submittedAt >= scene.lifetime(loading) ||
    !scene.covers(camera, width, height, moving) ||
    !canRetainStreetScene(p) ||
    !exploreMemory(p.device)?.sceneRetained
  )
    return false;

  // This path must not advance the selection frame used to age geometry,
  // atlas origins, instance ranges or upload reservations.
  const { device, frameUniform, worldOrigin: origin } = p;
  if (moving && scene.interiorProjection) {
    const clips = scene.interiorProjection.project(camera, origin);
    if (!clips || !p.interiorClips.reproject(clips)) return false;
  }
  if (p.needsDirectionalAmbientFrame) {
    // The gather was queued after the previous opaque pass. Its field and
    // control buffer are already bound in the bundles. Enable the sample
    // only for the exact stationary depth view that produced it.
    const ambient = p.directionalAmbient;
    if (
      moving ||
      p.foliageRayWarmup ||
      !ambient?.needsFrame ||
      (!p.quality.directionalAmbientOcclusion && !rendererReview.groundCones)
    )
      return false;
    ambient.prepare(p.depth, camera, true);
    if (!ambient.applied) return false;
  }
  const encoder = device.createCommandEncoder();
  frameUniform.set(streetReversedDepthProjection(camera));
  frameUniform.set(camera.eye, 16);
  frameUniform[streetWebgpuMaterialArrival.clockWord] = performance.now();
  if (lighting) frameUniform[47] = camera.eye[2] + origin[2];
  if (lighting && p.usesFoliageCoverage) p.foliageCoverage?.prepare(encoder, camera.eye);
  p.sky.prepare(encoder, camera, lighting, origin, p.skyMotion);
  frameUniform[streetWebgpuFrameSkyIrradianceWord + 3] = p.sky.copyIrradiance(encoder, p.camera);
  frameUniform[55] = 0;
  if (p.sky.cloudShadowSample && lighting) frameUniform.set(p.sky.cloudShadowSample, 52);
  const color = streetColorTarget(p, camera, width, height);
  const ground = p.contactShadows?.ground;
  scene.color.draw(scenePass(encoder, color, p.depthView, "clear", ground?.view));
  // A contact mask is screen-space. Reproject from the new depth on a
  // moving frame, and composite even a reused stationary mask before water.
  if (lighting) {
    const resolveGround = ground?.receiverFrame === p.frame && lighting.sunDirection[2] > 0;
    const contact =
      scene.contactRevision === undefined
        ? undefined
        : p.contactShadows.prepare(
            p.depth,
            camera,
            lighting,
            scene.contactRevision,
            moving,
            false,
            p.quality.ambientOcclusion,
          );
    if (contact || resolveGround)
      p.contactShadows.paint(encoder, color, contact, resolveGround).end();
  }
  if (scene.water) {
    const { draws, commands, ...water } = scene.water;
    if (water.oceanPhase && waves && lighting?.oceanBeaufort !== undefined)
      water.oceanPhase = waves.update(
        performance.now(),
        lighting.oceanBeaufort,
        true,
        !water.requireBottom,
      );
    const submitted = p.water.draw(
      encoder,
      {
        ...water,
        camera,
        lighting,
        origin,
        color,
        time: p.waterTime,
        depth: p.depth,
        depthView: p.depthView,
        cameraGroup: p.cameraGroup,
        sky: p.sky.waterEnvironment,
      },
      draws,
      (texture, count, layer) => p.encodeTextureMips(texture, count, layer, encoder),
      commands,
    );
    submitted.pass.end();
  }
  if (!scene.historyDepth.empty)
    scene.historyDepth.draw(scenePass(encoder, color, p.depthView, "load", ground?.view));
  resolveStreetTarget(p, encoder);
  device.queue.submit([encoder.finish()]);
  p.workerFrameListener?.(performance.timeOrigin + performance.now());
  if (p.sceneDraws) p.onSceneDraws?.(p.sceneDraws);
  trackStreetSubmission(p);
  return true;
}

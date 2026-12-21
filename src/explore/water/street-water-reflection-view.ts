import type { Bounds } from "../../map/native-spatial";
import type { StreetChunk } from "../assets/street-mesh";
import {
  streetDistance,
  streetFrustum,
  type StreetGeometryContribution,
  type StreetStreamView,
} from "../streaming/street-priority";
import { streetWaterReflection as settings, streetWaterWave } from "./street-water-constants";

type ReflectionSpan = NonNullable<StreetChunk["appearance"]>["spans"][number];

export function streetWaterReflectionSpan(span: ReflectionSpan, remainingIndices: number) {
  return (
    !span.overlay &&
    !span.water &&
    !span.terrain &&
    span.count > 0 &&
    span.count <= remainingIndices
  );
}

export function streetWaterReflectionDrawable(mesh: Pick<StreetChunk, "appearance" | "instances">) {
  return (
    !mesh.instances?.poses.length &&
    mesh.appearance?.spans.some((span) =>
      streetWaterReflectionSpan(span, settings.maximumIndices),
    ) === true
  );
}

export function streetWaterReflectionReceiverBounds(
  [left, bottom, low, right, top, high]: Bounds,
  waveStrength: number,
): Bounds {
  const swell =
    (Math.abs(streetWaterWave.primaryHeight) + Math.abs(streetWaterWave.secondaryHeight)) *
    Math.abs(Math.fround(waveStrength));
  return [left, bottom, low - swell, right, top, high + swell];
}

export function streetWaterExpandedOccluder(
  covers?: (bounds: Bounds) => boolean,
  waveStrength?: number,
) {
  if (!covers || waveStrength === undefined || !Number.isFinite(Math.fround(waveStrength))) return;
  return (bounds: Bounds) => covers(streetWaterReflectionReceiverBounds(bounds, waveStrength));
}

export function streetWaterReflectionCandidate(camera: StreetStreamView, plane: number) {
  const inView = streetFrustum(camera, settings.casterFrustumScale);
  const reflected: Bounds = [0, 0, 0, 0, 0, 0];
  const clearance = plane + settings.casterPlaneClearanceMeters;
  const roadHeight = plane + settings.elevatedRoadMeters;
  return (chunk: {
    mesh: Pick<StreetChunk, "kind">;
    bounds: Bounds;
    visibilityKind?: StreetChunk["kind"];
  }) => {
    // Streaming jobs have only a mesh kind. Located chunks already carry it.
    const kind = chunk.visibilityKind ?? chunk.mesh.kind;
    if (kind !== "structure" && kind !== "skyline" && kind !== "road") return false;
    const { bounds } = chunk;
    if (!(bounds[5] > clearance) || (kind === "road" && !(bounds[5] > roadHeight))) return false;
    reflected[0] = bounds[0];
    reflected[1] = bounds[1];
    reflected[2] = 2 * plane - bounds[5];
    reflected[3] = bounds[3];
    reflected[4] = bounds[4];
    reflected[5] = 2 * plane - Math.max(plane, bounds[2]);
    return inView(reflected, settings.casterRadiusMeters);
  };
}

export function streetWaterReflectionStreamCandidate(
  camera: StreetStreamView,
  plane: number,
): StreetGeometryContribution {
  const candidate = streetWaterReflectionCandidate(camera, plane);
  return (bounds, job) =>
    !job.reflectionIneligible && candidate({ mesh: { kind: "structure" }, bounds });
}

export function streetReflectionSize(aspect: number) {
  const step = settings.sizeBucketPixels;
  const bucket = (n: number) => Math.max(step, Math.round(n / step) * step);
  const width = bucket(Math.min(settings.maximumWidth, settings.maximumHeight * aspect));
  return [width, Math.min(settings.maximumHeight, bucket(width / aspect))] as const;
}

export class StreetWaterReflectionView {
  private camera?: StreetStreamView;
  private signature = "";
  private lighting?: object;
  private drawnAt = -Infinity;

  needsRefresh(
    view: StreetStreamView,
    revision: string,
    lighting: object,
    now: number,
    moving: boolean,
  ) {
    const previous = this.camera;
    const displaced = previous
      ? streetDistance([...previous.eye, ...previous.eye], view.eye)
      : Infinity;
    const rotated = previous
      ? Math.hypot(
          Math.sin(view.yaw) - Math.sin(previous.yaw),
          Math.cos(view.yaw) - Math.cos(previous.yaw),
        ) + Math.abs(view.pitch - previous.pitch)
      : Infinity;
    const projectionChanged =
      previous &&
      (previous.aspect !== view.aspect ||
        (previous.roll ?? 0) !== (view.roll ?? 0) ||
        previous.fov !== view.fov ||
        previous.nearPlane !== view.nearPlane ||
        previous.farPlane !== view.farPlane);
    const viewpointChanged =
      !previous || displaced > settings.settleDistanceSquared || rotated > settings.settleRotation;
    const overdue = now - this.drawnAt >= settings.refreshMs;
    return (
      Boolean(projectionChanged) ||
      (viewpointChanged &&
        (!moving ||
          overdue ||
          displaced > settings.immediateDistanceSquared ||
          rotated > settings.immediateRotation)) ||
      this.lighting !== lighting ||
      (revision !== this.signature && overdue)
    );
  }

  store(camera: StreetStreamView, revision: string, lighting: object, now: number) {
    this.camera = { ...camera, eye: [...camera.eye] };
    this.signature = revision;
    this.lighting = lighting;
    this.drawnAt = now;
  }

  get current() {
    return this.camera;
  }

  reset() {
    this.camera = undefined;
  }
}

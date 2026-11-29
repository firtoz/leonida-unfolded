import { streetDistance, type StreetStreamView } from "./street-priority";
import { streetWaterReflection as settings } from "./street-water-constants";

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
    const viewpointChanged =
      !previous ||
      displaced > settings.settleDistanceSquared ||
      rotated > settings.settleRotation ||
      previous.fov !== view.fov;
    const overdue = now - this.drawnAt >= settings.refreshMs;
    return (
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
    this.camera = camera;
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

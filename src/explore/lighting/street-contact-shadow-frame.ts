import { streetProjection } from "../view/street-destination";
import { streetFarPlane } from "../world/street-grid";
import type { StreetLighting } from "./street-lighting";
import type { StreetStreamView } from "../streaming/street-priority";
import { rendererReview } from "../inspection/street-renderer-review";
import { streetContactShadow } from "./street-shadow-constants";

export function streetContactShadowFrame(
  camera: StreetStreamView,
  lighting: StreetLighting,
  width: number,
  height: number,
  moving: boolean,
  ambient = rendererReview.ambientOcclusion,
) {
  const { contactShadow, sunDirection, sunlight } = lighting;
  const settings = streetContactShadow;
  const contact =
    contactShadow &&
    sunDirection[2] >= settings.minimumSunElevation &&
    sunlight[0] >= settings.minimumSunlight
      ? contactShadow
      : ([0, 0] as const);
  if (!ambient && contact[0] <= 0) return;
  const divisor = moving ? settings.movingDivisor : settings.stillDivisor;
  const maskWidth = Math.min(settings.maximumWidth, Math.max(1, Math.floor(width / divisor)));
  const maskHeight = Math.min(settings.maximumHeight, Math.max(1, Math.floor(height / divisor)));
  const { yaw, pitch, aspect, fov } = camera;
  const cx = Math.cos(yaw),
    sy = Math.sin(yaw),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  const ahead = sunDirection[0] * cx + sunDirection[1] * sy,
    projection = streetProjection(fov);
  const sun = [
    sunDirection[0] * sy - sunDirection[1] * cx,
    sunDirection[2] * cp - ahead * sp,
    ahead * cp + sunDirection[2] * sp,
  ] as const;
  return {
    ambient,
    contact,
    maskWidth,
    maskHeight,
    sun: camera.roll
      ? ([
          sun[0] * Math.cos(camera.roll) + sun[1] * Math.sin(camera.roll),
          sun[1] * Math.cos(camera.roll) - sun[0] * Math.sin(camera.roll),
          sun[2],
        ] as const)
      : sun,
    projection: [projection / aspect, projection] as const,
    inverseFar: 1 / (camera.farPlane ?? streetFarPlane),
    strength:
      settings.sunlightOpacity *
      Math.min(1, sunlight[0]) *
      (1 - settings.cloudOpacityLoss * lighting.cloudCover),
    ambientStrength: ambient ? settings.ambientOpacity : 0,
  };
}

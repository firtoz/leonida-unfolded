import { streetProjection } from "./street-destination";
import { streetFarPlane, streetNearPlane } from "../world/street-grid";
import type { StreetStreamView } from "../streaming/street-priority";

type Point3 = readonly [number, number, number];

export function streetCameraClipDepths(view: StreetStreamView) {
  const far = view.farPlane ?? streetFarPlane;
  const offset = view.nearPlane ?? streetNearPlane;
  const scale = 1 + offset / far;
  // The perspective depth equation is clipZ = scale * depth - nearPlane.
  return { near: offset / scale, far, scale, offset };
}

export function streetCameraAxes({ yaw, pitch, roll }: StreetStreamView) {
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  if (roll) {
    const c = Math.cos(roll),
      s = Math.sin(roll);
    return {
      right: [sin * c - cos * sp * s, -cos * c - sin * sp * s, cp * s] as Point3,
      up: [-cos * sp * c - sin * s, -sin * sp * c + cos * s, cp * c] as Point3,
      forward: [cos * cp, sin * cp, sp] as Point3,
    };
  }
  return {
    right: [sin, -cos, 0] as Point3,
    up: [-cos * sp, -sin * sp, cp] as Point3,
    forward: [cos * cp, sin * cp, sp] as Point3,
  };
}

// Eye-relative clip coordinates for CPU visibility. Defer the divide
// until callers have clipped apertures against the near plane.
export function streetCameraClipOffset(view: StreetStreamView) {
  const vertical = streetProjection(view.fov);
  if (!view.roll) {
    const cos = Math.cos(view.yaw),
      sin = Math.sin(view.yaw);
    const ct = Math.cos(view.pitch),
      st = Math.sin(view.pitch);
    return (x: number, y: number, z: number): [number, number, number] => {
      const ahead = x * cos + y * sin;
      return [
        ((x * sin - y * cos) * vertical) / view.aspect,
        (z * ct - ahead * st) * vertical,
        ahead * ct + z * st,
      ];
    };
  }
  const { right, up, forward } = streetCameraAxes(view);
  const horizontal = vertical / view.aspect;
  return (x: number, y: number, z: number): [number, number, number] => [
    (x * right[0] + y * right[1] + z * right[2]) * horizontal,
    (x * up[0] + y * up[1] + z * up[2]) * vertical,
    x * forward[0] + y * forward[1] + z * forward[2],
  ];
}

// Screen offsets here have already been scaled by the horizontal and
// vertical field of view. Rotate them back before tracing world rays.
export function streetUnrollOffset(roll: number) {
  const c = Math.cos(roll),
    s = Math.sin(roll);
  return (right: number, up: number) => [right * c - up * s, right * s + up * c] as const;
}

export function streetWebgpuProjection(view: StreetStreamView) {
  const { right, up, forward } = streetCameraAxes(view);
  const { scale: depthScale, offset } = streetCameraClipDepths(view);
  const vertical = streetProjection(view.fov),
    horizontal = vertical / view.aspect;
  const dot = (axis: Point3) =>
    axis[0] * view.eye[0] + axis[1] * view.eye[1] + axis[2] * view.eye[2];
  return new Float32Array([
    right[0] * horizontal,
    up[0] * vertical,
    forward[0] * depthScale,
    forward[0],
    right[1] * horizontal,
    up[1] * vertical,
    forward[1] * depthScale,
    forward[1],
    right[2] * horizontal,
    up[2] * vertical,
    forward[2] * depthScale,
    forward[2],
    -dot(right) * horizontal,
    -dot(up) * vertical,
    -dot(forward) * depthScale - offset,
    -dot(forward),
  ]);
}

// The same camera with clip depth replaced by clipW - clipZ, so near is 1.
export function streetReversedDepthProjection(view: StreetStreamView) {
  const matrix = streetWebgpuProjection(view);
  const { scale, offset } = streetCameraClipDepths(view);
  const shift = 1 - scale;
  for (let column = 0; column < 4; column++)
    matrix[column * 4 + 2] = shift * matrix[column * 4 + 3];
  matrix[14] += offset;
  return matrix;
}

// Eye-relative unprojection of the four NDC corners at each clip plane.
export function streetCameraFrustumCorners(view: StreetStreamView): Point3[] {
  const { right, up, forward } = streetCameraAxes(view);
  const { near, far } = streetCameraClipDepths(view);
  const vertical = streetProjection(view.fov),
    horizontal = vertical / view.aspect;
  const corners: Point3[] = [];
  for (const depth of [near, far]) {
    for (const v of [-depth / vertical, depth / vertical]) {
      for (const u of [-depth / horizontal, depth / horizontal]) {
        corners.push([
          forward[0] * depth + right[0] * u + up[0] * v,
          forward[1] * depth + right[1] * u + up[1] * v,
          forward[2] * depth + right[2] * u + up[2] * v,
        ]);
      }
    }
  }
  return corners;
}

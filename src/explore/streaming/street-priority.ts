import {
  streetGeometryStreaming,
  streetMaterialStreaming,
  streetStreamingFocus,
} from "./street-streaming-constants";
import type { Bounds } from "../../map/native-spatial";
import type { PlacementLodLink } from "../inspection/street-placement-probe";
import {
  flightTerrainRadius,
  overviewTerrainRadius,
  skylineRadius,
  streetNearPlane,
} from "../world/street-grid";
import { defaultStreetFov, streetProjection } from "../view/street-destination";
import {
  streetUnrollOffset,
  streetCameraAxes,
  streetCameraClipOffset,
  streetCameraClipDepths,
} from "../view/street-camera-projection.hot";
import { streetAffineInstanceLayout } from "../world/street-instance-layout";

export type StreetStreamView = {
  roll?: number;
  eye: readonly [number, number, number];
  yaw: number;
  // Heading of the padded visibility frustum only. Rendering, input,
  // collision and streaming always use the camera's actual orientation.
  selectionYaw?: number;
  pitch: number;
  aspect: number;
  pixelHeight?: number;
  fov?: number;
  nearPlane?: number;
  farPlane?: number;
  // A flight can start or pause above rooftops before it has any speed.
  flying?: boolean;
  // Metres per second, only while translating horizontally in flight.
  flightSpeed?: number;
  flightTerrain?: boolean;
  distantCanopy?: boolean;
};
export type StreetPendingBox = { id: string; bounds: Bounds; kind?: string; archive?: number };
export const streetHorizon = 315;
export const streetRegionSize = 64;

// Upper floors can still occupy a large part of a flying view when the
// street ends. Keep only the intermediate shell for up to one extra cell.
export function streetFacadeHorizon(bounds: readonly number[], link?: PlacementLodLink) {
  if (!link?.parent || !link.children || link.distance !== undefined) return streetHorizon;
  const height = bounds[5] - bounds[2];
  return height >= streetRegionSize
    ? streetHorizon + Math.min(streetRegionSize, height / 2)
    : streetHorizon;
}

export function streetViewChanged(view: StreetStreamView, previous: StreetStreamView) {
  return (
    Math.sin(view.pitch) * Math.sin(previous.pitch) +
      Math.cos(view.pitch) * Math.cos(previous.pitch) * Math.cos(view.yaw - previous.yaw) <
      Math.cos(Math.PI / 6) ||
    Math.abs((view.fov ?? defaultStreetFov) - (previous.fov ?? defaultStreetFov)) >= 8 ||
    Math.abs(view.aspect / previous.aspect - 1) >= 0.12 ||
    view.nearPlane !== previous.nearPlane ||
    (view.roll ?? 0) !== (previous.roll ?? 0)
  );
}

export function streetFrustum(
  camera: StreetStreamView,
  margin = 1,
  farDepth = Infinity,
  nearDepth = 0,
) {
  const {
    eye: [x, y, z],
    yaw,
    pitch,
    aspect,
    fov,
  } = camera;
  const axes = camera.roll ? streetCameraAxes(camera) : undefined;
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw),
    ct = Math.cos(pitch),
    st = Math.sin(pitch);
  const vertical = streetProjection(fov) / margin,
    horizontal = vertical / aspect;
  const forward = [cos * ct, sin * ct, st],
    right = axes
      ? axes.right.map((value) => value * horizontal)
      : [sin * horizontal, -cos * horizontal, 0];
  const up = axes
    ? axes.up.map((value) => value * vertical)
    : [-cos * st * vertical, -sin * st * vertical, ct * vertical];
  const plane = (axis: number[], sign: number) => forward.map((v, i) => v + axis[i] * sign);
  const makePlane = ([a, b, c]: number[], offset = 0) =>
    [
      a,
      b,
      c,
      a * x + b * y + c * z + offset,
      a < 0 ? 0 : 3,
      b < 0 ? 1 : 4,
      c < 0 ? 2 : 5,
      a < 0 ? 3 : 0,
      b < 0 ? 4 : 1,
      c < 0 ? 5 : 2,
    ] as const;
  const planes = [
    makePlane(forward, nearDepth),
    ...[plane(right, 1), plane(right, -1), plane(up, 1), plane(up, -1)].map((axis) =>
      makePlane(axis),
    ),
  ];
  if (Number.isFinite(farDepth))
    planes.push(
      makePlane(
        forward.map((value) => -value),
        -farDepth,
      ),
    );
  const visibleTile = (bounds: Bounds | Float64Array, horizon = streetHorizon, offset = 0) => {
    if (
      x + horizon < bounds[offset] ||
      x - horizon > bounds[offset + 3] ||
      y + horizon < bounds[offset + 1] ||
      y - horizon > bounds[offset + 4]
    )
      return false;
    for (let i = 0; i < planes.length; i++) {
      const p = planes[i];
      if (
        p[0] * bounds[offset + p[4]] + p[1] * bounds[offset + p[5]] + p[2] * bounds[offset + p[6]] <
        p[3]
      )
        return false;
    }
    return true;
  };
  const visible = (bounds: Bounds, horizon = streetHorizon) => visibleTile(bounds, horizon, 0);
  return Object.assign(visible, {
    margin,
    planes,
    visibleTile,
    contains(bounds: Bounds) {
      for (let i = 0; i < planes.length; i++) {
        const p = planes[i];
        if (p[0] * bounds[p[7]] + p[1] * bounds[p[8]] + p[2] * bounds[p[9]] < p[3]) return false;
      }
      return true;
    },
  });
}

export function streetDistance(bounds: Bounds, eye: StreetStreamView["eye"]) {
  const dx = Math.max(0, bounds[0] - eye[0], eye[0] - bounds[3]);
  const dy = Math.max(0, bounds[1] - eye[1], eye[1] - bounds[4]);
  const dz = Math.max(0, bounds[2] - eye[2], eye[2] - bounds[5]);
  return dx * dx + dy * dy + dz * dz;
}

export function streetTerrainRange(view: StreetStreamView) {
  return view.flightTerrain ? flightTerrainRadius : streetHorizon;
}

export function streetTerrainFrustum(view: StreetStreamView, margin = 1) {
  const { far, near } = streetCameraClipDepths(view);
  const intersects = streetFrustum(view, margin, far, near);
  const detailRange = streetTerrainRange(view);
  return (bounds: Bounds, overview = false) =>
    intersects(bounds, overview ? overviewTerrainRadius : detailRange);
}

// Undefined means the bounds can cross the near plane, so a caller
// cannot safely use the projected rectangle to prove separation.
export function streetScreenBounds(bounds: Bounds, camera: StreetStreamView) {
  if (camera.roll) return rotatedScreenProjector(camera)(bounds);
  const { eye, yaw, pitch, aspect, fov } = camera;
  return projectStreetBounds(
    bounds,
    eye,
    Math.cos(yaw),
    Math.sin(yaw),
    Math.cos(pitch),
    Math.sin(pitch),
    streetProjection(fov),
    aspect,
    camera.nearPlane ?? streetNearPlane,
  );
}

export function streetScreenProjector(camera: StreetStreamView, reuseCornerTerms = false) {
  if (camera.roll) return rotatedScreenProjector(camera);
  const { eye, yaw, pitch, aspect, fov } = camera;
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw),
    ct = Math.cos(pitch),
    st = Math.sin(pitch),
    scale = streetProjection(fov);
  const project = reuseCornerTerms ? projectStreetBoundsWithSharedCornerTerms : projectStreetBounds;
  const near = camera.nearPlane ?? streetNearPlane;
  return (bounds: Bounds) => project(bounds, eye, cos, sin, ct, st, scale, aspect, near);
}

function rotatedScreenProjector(camera: StreetStreamView) {
  const clip = streetCameraClipOffset(camera);
  const { eye, nearPlane: near = streetNearPlane } = camera;
  return (bounds: Bounds) => {
    const result: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < 8; i++) {
      const [x, y, depth] = clip(
        bounds[i & 1 ? 3 : 0] - eye[0],
        bounds[i & 2 ? 4 : 1] - eye[1],
        bounds[i & 4 ? 5 : 2] - eye[2],
      );
      if (depth <= near) return;
      const right = x / depth,
        up = y / depth;
      result[0] = Math.min(result[0], right);
      result[1] = Math.min(result[1], up);
      result[2] = Math.max(result[2], right);
      result[3] = Math.max(result[3], up);
    }
    return result;
  };
}

function projectStreetBounds(
  bounds: Bounds,
  eye: StreetStreamView["eye"],
  cos: number,
  sin: number,
  ct: number,
  st: number,
  scale: number,
  aspect: number,
  near: number,
) {
  const result: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner++) {
    const x = bounds[corner & 1 ? 3 : 0] - eye[0],
      y = bounds[corner & 2 ? 4 : 1] - eye[1],
      z = bounds[corner & 4 ? 5 : 2] - eye[2];
    const ahead = x * cos + y * sin,
      depth = ahead * ct + z * st;
    if (depth <= near) return;
    const right = ((x * sin - y * cos) * scale) / (depth * aspect),
      up = ((z * ct - ahead * st) * scale) / depth;
    result[0] = Math.min(result[0], right);
    result[1] = Math.min(result[1], up);
    result[2] = Math.max(result[2], right);
    result[3] = Math.max(result[3], up);
  }
  return result;
}

// Both heights above each XY corner share the horizontal basis terms.
function projectStreetBoundsWithSharedCornerTerms(
  bounds: Bounds,
  eye: StreetStreamView["eye"],
  cos: number,
  sin: number,
  ct: number,
  st: number,
  scale: number,
  aspect: number,
  near: number,
) {
  const lowZ = bounds[2] - eye[2];
  const highZ = bounds[5] - eye[2];
  const lowDepth = lowZ * st,
    highDepth = highZ * st,
    lowUp = lowZ * ct,
    highUp = highZ * ct;
  let left = Infinity,
    bottom = Infinity,
    right = -Infinity,
    top = -Infinity;
  for (let corner = 0; corner < 4; corner++) {
    const x = bounds[corner & 1 ? 3 : 0] - eye[0];
    const y = bounds[corner & 2 ? 4 : 1] - eye[1];
    const ahead = x * cos + y * sin;
    const depthXY = ahead * ct;
    const depth0 = depthXY + lowDepth,
      depth1 = depthXY + highDepth;
    if (depth0 <= near || depth1 <= near) return;
    const side = (x * sin - y * cos) * scale;
    const vertical = ahead * st;
    const r0 = side / (depth0 * aspect),
      r1 = side / (depth1 * aspect);
    const u0 = ((lowUp - vertical) * scale) / depth0,
      u1 = ((highUp - vertical) * scale) / depth1;
    left = Math.min(left, r0, r1);
    bottom = Math.min(bottom, u0, u1);
    right = Math.max(right, r0, r1);
    top = Math.max(top, u0, u1);
  }
  return [left, bottom, right, top] as [number, number, number, number];
}

export function streetProjectedPixels(
  bounds: Bounds,
  view: StreetStreamView,
  project?: ReturnType<typeof streetScreenProjector>,
) {
  const rectangle = project ? project(bounds) : streetScreenBounds(bounds, view);
  if (!rectangle || !view.pixelHeight) return Infinity;
  const [left, bottom, right, top] = rectangle;
  const width = Math.max(0, Math.min(1, right) - Math.max(-1, left));
  const height = Math.max(0, Math.min(1, top) - Math.max(-1, bottom));
  return Math.max(width * view.aspect, height) * view.pixelHeight * 0.5;
}

export function streetGeometryFrustum(view: StreetStreamView) {
  const { near, far } = streetCameraClipDepths(view);
  return streetFrustum(view, 1, far, near);
}

// Give nearby silhouettes time to arrive during a turn. Offscreen reads
// retain their normal lower priority and never admit a fine detail job.
export function streetGeometryApproach(view: StreetStreamView) {
  const { near, far } = streetCameraClipDepths(view);
  const { turnFrustumMargin, turnRadiusMeters, turnMinExtentPerMeter } = streetGeometryStreaming;
  const nearView = streetFrustum(view, turnFrustumMargin, far, near);
  return (bounds: Bounds) => {
    const distanceSquared = streetDistance(bounds, view.eye);
    if (distanceSquared >= turnRadiusMeters ** 2) return false;
    const extent = Math.max(bounds[3] - bounds[0], bounds[4] - bounds[1], bounds[5] - bounds[2]);
    return extent ** 2 > distanceSquared * turnMinExtentPerMeter ** 2 && nearView(bounds);
  };
}

export type StreetDeferredGeometry = {
  bounds: Bounds[];
  minimumPixels?: number;
  detail?: Bounds;
  reflectionIneligible?: true;
};
export type StreetGeometryContribution = (bounds: Bounds, job: StreetDeferredGeometry) => boolean;
export type StreetGeometryGate = {
  view: StreetStreamView;
  visible: ReturnType<typeof streetFrustum>;
  approach?: (bounds: Bounds) => boolean;
  occludes?: (bounds: Bounds) => boolean;
  admits?: (bounds: Bounds) => boolean;
  dependent?: StreetGeometryContribution;
};

export type StreetGeometryStreamingPriority = {
  occludes: StreetGeometryContribution;
  contribution: StreetGeometryContribution;
};

export function reorderStreetReadPriority<Job>(
  stockOrder: readonly { job: Job; group: number }[],
  waiting: Job[],
  hidden: (job: Job) => boolean,
  nextIndex?: number,
) {
  if (nextIndex !== undefined && (nextIndex >= waiting.length || !hidden(waiting[nextIndex])))
    return false;
  const pending = new Set(waiting);
  const delayed: Job[] = [];
  let group = stockOrder[0]?.group;
  let next = 0;
  for (const row of stockOrder) {
    if (!pending.has(row.job)) continue;
    if (row.group !== group) {
      for (const job of delayed) waiting[next++] = job;
      delayed.length = 0;
      group = row.group;
    }
    if (hidden(row.job)) delayed.push(row.job);
    else waiting[next++] = row.job;
  }
  for (const job of delayed) waiting[next++] = job;
  return true;
}

export function streetGeometryDepthAdmission(
  occludes: StreetGeometryGate["occludes"],
  priority?: StreetGeometryStreamingPriority,
) {
  // The camera depth gate and dependent passes have different viewing volumes.
  return {
    occludes,
    dependent: priority?.contribution,
  };
}

export function isDistantStreetGeometryOccluded(
  job: StreetDeferredGeometry,
  eye: StreetStreamView["eye"],
  warmMeters: number,
  occludes: StreetGeometryContribution,
) {
  return (
    job.bounds.length > 0 &&
    job.bounds.every(
      (bounds) => streetDistance(bounds, eye) >= warmMeters ** 2 && occludes(bounds, job),
    )
  );
}

export function allowsStreetGeometry(job: StreetDeferredGeometry, gate: StreetGeometryGate) {
  if (
    !job.bounds.some((bounds) => {
      if (gate.admits?.(bounds) === false) return false;
      return (
        ((gate.visible(bounds, Infinity) || (!job.detail && gate.approach?.(bounds))) &&
          !gate.occludes?.(bounds)) ||
        (!job.detail && gate.dependent?.(bounds, job))
      );
    })
  )
    return false;
  return !job.detail || streetProjectedPixels(job.detail, gate.view) >= (job.minimumPixels ?? 0);
}

export function streetScreenMipSide(
  bounds: Bounds,
  view: StreetStreamView,
  maximumSide: number,
  project?: ReturnType<typeof streetScreenProjector>,
) {
  const pixels =
    streetProjectedPixels(bounds, view, project) * streetMaterialStreaming.texelsPerPixel;
  return Math.min(
    maximumSide,
    Math.max(streetMaterialStreaming.minimumSide, 2 ** Math.ceil(Math.log2(pixels))),
  );
}

export function streetLoadPriority(camera: StreetStreamView) {
  const visible = streetFrustum(camera, 1.18);
  const focused = streetFocusPriority(camera);
  return (bounds: Bounds, skyline = false) => {
    return visible(bounds, skyline ? skylineRadius : streetHorizon)
      ? focused(bounds)
      : streetDistance(bounds, camera.eye) + 1_000_000;
  };
}

export function streetFocusPriority(
  camera: StreetStreamView,
  project = streetScreenProjector(camera),
) {
  return (bounds: Bounds, distance = streetDistance(bounds, camera.eye)) => {
    const rectangle = project(bounds);
    if (!rectangle) return distance;
    const [left, bottom, right, top] = rectangle;
    // Score the closest part of the projected bounds to the middle of the view.
    // A large foreground surface may cover the center while its midpoint is offscreen.
    const x = Math.max(0, left, -right),
      y = Math.max(0, bottom, -top);
    const offset = Math.min(1, x * x + y * y);
    const { edgeDistanceMultiplier, minimumDistanceMeters } = streetStreamingFocus;
    return (
      distance + Math.max(distance, minimumDistanceMeters ** 2) * offset * edgeDistanceMultiplier
    );
  };
}

// Test the actual center ray after a mesh has arrived. A wide part can overlap
// the center in its bounds while leaving empty space between its triangles.
export function streetCenterSurface(
  { eye, yaw, pitch, roll, aspect, fov, nearPlane = streetNearPlane }: StreetStreamView,
  screenX = 0,
  screenY = 0,
) {
  const projection = streetProjection(fov);
  let right = (screenX * aspect) / projection;
  let up = screenY / projection;
  if (roll) [right, up] = streetUnrollOffset(roll)(right, up);
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw),
    ct = Math.cos(pitch),
    st = Math.sin(pitch);
  const dx = cos * (ct - up * st) + sin * right;
  const dy = sin * (ct - up * st) - cos * right;
  const dz = st + up * ct;
  const direction = [dx, dy, dz] as const;
  const originAt = (poses: Float32Array, offset: number) =>
    [eye[0] - poses[offset], eye[1] - poses[offset + 1], eye[2] - poses[offset + 2]] as const;
  return {
    ...streetSurfaceRay(eye, direction, nearPlane),
    rigidPose(poses: Float32Array, offset: number) {
      const scaleXY = poses[offset + 7],
        scaleZ = poses[offset + 8];
      if (!scaleXY || !scaleZ) return;
      const x = -poses[offset + 3],
        y = -poses[offset + 4],
        z = -poses[offset + 5],
        w = poses[offset + 6];
      const local = ([a, b, c]: readonly number[]) => {
        const tx = 2 * (y * c - z * b),
          ty = 2 * (z * a - x * c),
          tz = 2 * (x * b - y * a);
        return [
          (a + w * tx + y * tz - z * ty) / scaleXY,
          (b + w * ty + z * tx - x * tz) / scaleXY,
          (c + w * tz + x * ty - y * tx) / scaleZ,
        ] as const;
      };
      // Transform the ray into the model's coordinates without normalizing.
      // Intersection depths then remain comparable across different scales.
      return streetSurfaceRay(local(originAt(poses, offset)), local(direction), nearPlane);
    },
    affinePose(poses: Float32Array, offset: number) {
      const start =
        offset + streetAffineInstanceLayout.rowOffsetBytes[0] / Float32Array.BYTES_PER_ELEMENT;
      const [a, b, c, d, e, f, g, h, i] = poses.subarray(start, start + 9);
      const cx = [e * i - f * h, f * g - d * i, d * h - e * g];
      const cy = [h * c - i * b, i * a - g * c, g * b - h * a];
      const cz = [b * f - c * e, c * d - a * f, a * e - b * d];
      const determinant = a * cx[0] + b * cx[1] + c * cx[2];
      if (!determinant || !Number.isFinite(determinant)) return;
      // The adjugate's columns are the cross products of the transform rows.
      // Keep the ray's depth parameter in scene units, including for shears.
      const local = ([x, y, z]: StreetStreamView["eye"]) =>
        [
          (cx[0] * x + cy[0] * y + cz[0] * z) / determinant,
          (cx[1] * x + cy[1] * y + cz[1] * z) / determinant,
          (cx[2] * x + cy[2] * y + cz[2] * z) / determinant,
        ] as const;
      return streetSurfaceRay(local(originAt(poses, offset)), local(direction), nearPlane);
    },
  };
}

function streetSurfaceRay(
  eye: StreetStreamView["eye"],
  direction: StreetStreamView["eye"],
  nearPlane: number,
) {
  const [dx, dy, dz] = direction;
  const boundsEntry = (
    bounds: Bounds | Float64Array,
    limit: number,
    minimum = nearPlane,
    offset = 0,
  ) => {
    let near = minimum;
    let far = limit;
    for (let axis = 0; axis < 3; axis++) {
      const start = bounds[offset + axis] - eye[axis];
      const end = bounds[offset + axis + 3] - eye[axis];
      const step = direction[axis];
      if (step === 0) {
        if (start > 0 || end < 0) return;
        continue;
      }
      near = Math.max(near, Math.min(start / step, end / step));
      far = Math.min(far, Math.max(start / step, end / step));
      if (near > far) return;
    }
    return near;
  };
  const depth = (
    vertices: ArrayLike<number>,
    indices: ArrayLike<number>,
    first: number,
    count: number,
    limit: number,
    minimum = nearPlane,
  ) => {
    let closest = limit;
    for (let at = first; at + 2 < first + count; at += 3) {
      const a = indices[at] * 4,
        b = indices[at + 1] * 4,
        c = indices[at + 2] * 4;
      const bx = vertices[b] - vertices[a],
        by = vertices[b + 1] - vertices[a + 1],
        bz = vertices[b + 2] - vertices[a + 2];
      const cx = vertices[c] - vertices[a],
        cy = vertices[c + 1] - vertices[a + 1],
        cz = vertices[c + 2] - vertices[a + 2];
      const px = dy * cz - dz * cy,
        py = dz * cx - dx * cz,
        pz = dx * cy - dy * cx;
      const determinant = bx * px + by * py + bz * pz;
      if (!determinant) continue;
      const x = eye[0] - vertices[a],
        y = eye[1] - vertices[a + 1],
        z = eye[2] - vertices[a + 2];
      const u = (x * px + y * py + z * pz) / determinant;
      if (u < 0 || u > 1) continue;
      const qx = y * bz - z * by,
        qy = z * bx - x * bz,
        qz = x * by - y * bx;
      const v = (dx * qx + dy * qy + dz * qz) / determinant;
      if (v < 0 || u + v > 1) continue;
      const hit = (cx * qx + cy * qy + cz * qz) / determinant;
      if (hit >= minimum && hit < closest) closest = hit;
    }
    return closest;
  };
  return {
    eye,
    direction,
    boundsEntry,
    intersects: (bounds: Bounds, limit: number, minimum?: number) =>
      boundsEntry(bounds, limit, minimum) !== undefined,
    depth,
  };
}

import type { Bounds } from "../../map/native-spatial";
import { defaultStreetFov, streetProjection } from "../view/street-destination";
import { streetNearPlane } from "./street-grid";
import type { StreetChunk } from "../assets/street-mesh";
import type { StreetStreamView } from "../streaming/street-priority";
import type { StreetSolidDepthDraw } from "../webgpu/street-webgpu-occlusion";

type Point = StreetStreamView["eye"];
type Camera = Pick<StreetStreamView, "eye" | "aspect" | "fov" | "nearPlane">;
type Plane = readonly [number, number, number, number];
type Face = { plane: Plane; edges: Plane[] };

const garageMotion = {
  eyeHalfWidthMeters: 1,
  eyeHalfHeightMeters: 0.15,
  clearanceMeters: 0.04,
  wallMinimumSquareMeters: 100,
  wallMaximumNormalZ: 0.05,
  maxWallFaces: 16,
  staticVertexStride: 4,
} as const;

const delta = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const signedDistance = (plane: Plane, point: Point) =>
  plane[0] * point[0] + plane[1] * point[1] + plane[2] * point[2] + plane[3];
const corners = (box: Bounds): Point[] =>
  Array.from({ length: 8 }, (_, i) => [box[i & 1 ? 3 : 0], box[i & 2 ? 4 : 1], box[i & 4 ? 5 : 2]]);
const validBox = (box: Bounds) =>
  box.every((value, axis) => Number.isFinite(value) && (axis >= 3 || value <= box[axis + 3]));
const cornerRayLength = ({ aspect, fov = defaultStreetFov }: Camera) => {
  if (!(aspect > 0 && fov > 0 && fov < 180)) return Infinity;
  const vertical = 1 / streetProjection(fov);
  return Math.hypot(1, vertical, aspect * vertical);
};

function unitPlane(normal: Point, point: Point): Plane | undefined {
  const magnitude = Math.hypot(...normal);
  if (!(magnitude > 0)) return;
  return [
    normal[0] / magnitude,
    normal[1] / magnitude,
    normal[2] / magnitude,
    -dot(normal, point) / magnitude,
  ];
}

function wallFace(points: readonly Point[]) {
  const [origin, b, c, extra] = points;
  const normal = cross(delta(b, origin), delta(c, origin));
  if (extra && dot(normal, delta(extra, origin)) !== 0) return;
  const plane = unitPlane(normal, origin);
  if (!plane || Math.abs(plane[2]) > garageMotion.wallMaximumNormalZ) return;
  const triangleArea = Math.hypot(...normal) * 0.5;
  const remainingArea = extra
    ? Math.hypot(...cross(delta(c, origin), delta(extra, origin))) * 0.5
    : 0;
  const area = triangleArea + remainingArea;
  if (area < garageMotion.wallMinimumSquareMeters) return;
  const edges: Plane[] = [];
  for (let i = 0; i < points.length; i++) {
    const from = points[i];
    const edge = unitPlane(cross(normal, delta(points[(i + 1) % points.length], from)), from);
    if (!edge || points.some((point) => signedDistance(edge, point) < -1e-7)) return;
    edges.push(edge);
  }
  return { plane, edges, area };
}

function proxyWalls(mesh: StreetChunk, draws: readonly StreetSolidDepthDraw[]): Face[] {
  const { vertices, indices } = mesh;
  const point = (index: number): Point => {
    const at = index * garageMotion.staticVertexStride;
    return [vertices[at], vertices[at + 1], vertices[at + 2]];
  };
  const faces: NonNullable<ReturnType<typeof wallFace>>[] = [];
  // Proof uses only geometry already emitted as double-sided, ordinary opaque
  // proxy draws. An unpaired or non-coplanar triangle stays a separate face.
  const edges = new Map<string, Point>();
  for (const { first, count, singleSided } of draws) {
    if (singleSided || first < 0 || count < 3 || count % 3 || first + count > indices.length)
      continue;
    for (let at = first; at < first + count; at += 3) {
      const vertices = [point(indices[at]), point(indices[at + 1]), point(indices[at + 2])];
      const triangle = wallFace(vertices);
      if (triangle) faces.push(triangle);
      for (let edge = 0; edge < 3; edge++) {
        const from = vertices[edge];
        const to = vertices[(edge + 1) % 3];
        const opposite = vertices[(edge + 2) % 3];
        const peer = edges.get(`${to.join(",")}:${from.join(",")}`);
        if (peer) {
          const quad = wallFace([to, opposite, from, peer]);
          if (quad) faces.push(quad);
        }
        edges.set(`${from.join(",")}:${to.join(",")}`, opposite);
      }
    }
  }
  return faces.sort((a, b) => b.area - a.area).slice(0, garageMotion.maxWallFaces);
}

function motionOccluder(walls: readonly Face[], eyeBox: Bounds, nearDistance: number) {
  const eyes = corners(eyeBox);
  const margin = garageMotion.clearanceMeters;
  const usable = walls.flatMap((face) => {
    const side = signedDistance(face.plane, eyes[0]) < 0 ? -1 : 1;
    const eyeDistances = eyes.map((eye) => side * signedDistance(face.plane, eye));
    if (eyeDistances.some((distance) => !(distance > nearDistance + margin))) return [];
    const eyeEdges = face.edges.map((edge) =>
      eyes.map((eye) => signedDistance(edge, eye) - margin),
    );
    return [{ face, side, eyeDistances, eyeEdges }];
  });
  return (target: Bounds) => {
    if (!validBox(target)) return false;
    let points: Point[] | undefined;
    nextFace: for (const { face, side, eyeDistances, eyeEdges } of usable) {
      const axis = face.plane;
      const furthestTowardEye =
        side *
        (axis[0] * target[side * axis[0] < 0 ? 0 : 3] +
          axis[1] * target[side * axis[1] < 0 ? 1 : 4] +
          axis[2] * target[side * axis[2] < 0 ? 2 : 5] +
          axis[3]);
      if (!(furthestTowardEye < -margin)) continue;
      points ??= corners(target);
      for (const point of points) {
        const targetDepth = side * signedDistance(face.plane, point);
        for (let index = 0; index < face.edges.length; index++) {
          const targetEdge = signedDistance(face.edges[index], point) - margin;
          // The intersection's edge distance has a positive denominator.
          // Its numerator is affine in either endpoint with the other fixed.
          // Testing both sets of corners proves the entire pair of boxes.
          for (let eye = 0; eye < eyes.length; eye++)
            if (!(eyeDistances[eye] * targetEdge - targetDepth * eyeEdges[index][eye] > 0))
              continue nextFace;
        }
      }
      return true;
    }
    return false;
  };
}

export function prepareGarageMotionOcclusion(
  proxy: StreetChunk,
  draws: readonly StreetSolidDepthDraw[],
  camera: Camera,
) {
  const proofDraws = draws.filter(({ owner, singleSided }) => owner === proxy.id && !singleSided);
  if (!proofDraws.length || proxy.instances || proxy.roller || proxy.interior) return;
  const walls = proxyWalls(proxy, proofDraws);
  if (!walls.length) return;
  const rayLength = cornerRayLength(camera);
  if (!Number.isFinite(rayLength)) return;
  const { eye } = camera;
  const { eyeHalfWidthMeters: xy, eyeHalfHeightMeters: z } = garageMotion;
  const box: Bounds = [eye[0] - xy, eye[1] - xy, eye[2] - z, eye[0] + xy, eye[1] + xy, eye[2] + z];
  if (!validBox(box)) return;
  return {
    proxy: [proxy],
    draws: proofDraws,
    contains: (view: Camera) => {
      const [x, y, z] = view.eye;
      return (
        cornerRayLength(view) <= rayLength &&
        x >= box[0] &&
        x <= box[3] &&
        y >= box[1] &&
        y <= box[4] &&
        z >= box[2] &&
        z <= box[5]
      );
    },
    // A corner ray is slanted relative to camera depth. Its intersection
    // must remain beyond the near plane as the view rotates within the box.
    occludes: motionOccluder(walls, box, (camera.nearPlane ?? streetNearPlane) * rayLength),
  };
}

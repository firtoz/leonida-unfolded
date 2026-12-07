import type { Bounds } from "../../map/native-spatial";
import { streetNearPlane } from "../world/street-grid";
import { streetProjection } from "../view/street-destination";
import type { StreetStreamView } from "../streaming/street-priority";

type Point = [number, number];
type ClipPoint = [number, number, number];

function clip<T extends number[]>(points: readonly T[], distance: (point: T) => number): T[] {
  const result: T[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length],
      start = distance(a),
      end = distance(b);
    if (start >= 0) result.push(a);
    if (start < 0 !== end < 0)
      result.push(a.map((value, lane) => value + ((b[lane] - value) * start) / (start - end)) as T);
  }
  return result;
}

function area(points: readonly Point[]) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i],
      [nextX, nextY] = points[(i + 1) % points.length];
    sum += x * nextY - y * nextX;
  }
  return Math.abs(sum) * 0.5;
}

function footprint(points: Point[]) {
  const sorted = points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (order: Point[]) => {
    const hull: Point[] = [];
    for (const point of order) {
      while (hull.length >= 2) {
        const a = hull[hull.length - 2],
          b = hull[hull.length - 1];
        if ((b[0] - a[0]) * (point[1] - a[1]) > (b[1] - a[1]) * (point[0] - a[0])) break;
        hull.pop();
      }
      hull.push(point);
    }
    hull.pop();
    return hull;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

export function streetCanopyShadowPriority(
  camera: StreetStreamView,
  receiverZ: number,
  sunAxis: readonly number[],
) {
  const { eye, yaw, pitch, aspect, fov } = camera;
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw),
    ct = Math.cos(pitch),
    st = Math.sin(pitch);
  const scale = streetProjection(fov),
    height = receiverZ - eye[2];
  const shiftX = sunAxis[0] / sunAxis[2],
    shiftY = sunAxis[1] / sunAxis[2];
  if (!Number.isFinite(shiftX) || !Number.isFinite(shiftY)) return () => 0;
  const project = ([x, y]: Point): ClipPoint => {
    const dx = x - eye[0],
      dy = y - eye[1],
      ahead = dx * cos + dy * sin;
    return [
      ((dx * sin - dy * cos) * scale) / aspect,
      (height * ct - ahead * st) * scale,
      ahead * ct + height * st,
    ];
  };
  return (bounds: Bounds) => {
    const points: Point[] = [];
    for (const z of [bounds[2], bounds[5]]) {
      const height = Math.max(0, z - receiverZ);
      for (const x of [bounds[0], bounds[3]])
        for (const y of [bounds[1], bounds[4]])
          points.push([x - height * shiftX, y - height * shiftY]);
    }
    const world = footprint(points);
    const projected = clip(world.map(project), (point) => point[2] - streetNearPlane);
    let visible: Point[] = projected.map(([x, y, z]) => [x / z, y / z]);
    for (const sign of [-1, 1])
      for (const axis of [0, 1]) visible = clip(visible, (point) => 1 + sign * point[axis]);
    return area(visible) / Math.max(1, area(world));
  };
}

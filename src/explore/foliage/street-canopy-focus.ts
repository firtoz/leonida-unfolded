import { streetCanopyBasis as basis } from "./street-canopy-atlas";
import { streetImposterExtentLayout, streetImposterShapeMode } from "./street-imposter-constants";
import { streetAffineInstanceLayout } from "../world/street-instance-layout";
import type { StreetChunk } from "../assets/street-mesh";

type Point = readonly [number, number, number];
type ShapeMode = (typeof streetImposterShapeMode)[keyof typeof streetImposterShapeMode];

export type StreetCanopyFocusShape = {
  mode: ShapeMode;
  fade?: readonly [near: number, far: number, linear: number];
};

const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const { extrasOffsetBytes, rowOffsetBytes } = streetAffineInstanceLayout;
const firstRow = rowOffsetBytes[0] / Float32Array.BYTES_PER_ELEMENT;
const rowStride = (rowOffsetBytes[1] - rowOffsetBytes[0]) / Float32Array.BYTES_PER_ELEMENT;
const firstLimit = extrasOffsetBytes / Float32Array.BYTES_PER_ELEMENT;

export function streetCanopyFocusPlacement(
  mesh: StreetChunk,
  poses: Float32Array,
  offset: number,
  eye: Point,
  { fade }: StreetCanopyFocusShape,
) {
  const dx = poses[offset] - eye[0],
    dy = poses[offset + 1] - eye[1],
    dz = poses[offset + 2] - eye[2];
  const squared = dx * dx + dy * dy + dz * dz;
  if (fade && fade[1] > 0) {
    const farSquared = fade[1] * fade[1];
    if (fade[0] >= fade[1] ? squared > farSquared : squared >= farSquared) return false;
  }
  if (!mesh.packedSlodCenter) return true;
  const [outer, near, min, max] = poses.subarray(offset + firstLimit, offset + firstLimit + 4);
  if (squared > outer * outer || squared <= near * near) return false;
  const scale = Math.hypot(
    poses[offset + firstRow],
    poses[offset + firstRow + rowStride],
    poses[offset + firstRow + 2 * rowStride],
  );
  const [x, y, z] = mesh.packedSlodCenter;
  const centerSquared = (dx + x * scale) ** 2 + (dy + y * scale) ** 2 + (dz + z * scale) ** 2;
  return centerSquared >= min * min && centerSquared <= max * max;
}

function insideExtent(
  extents: Uint8Array,
  mode: ShapeMode,
  [x, y, z]: Point,
  u: number,
  v: number,
) {
  const layout = streetImposterExtentLayout;
  const side = Math.sqrt(layout.views),
    span = side - 1,
    fold = 2 * span;
  const up = clamp((z + 1 / fold) * (fold / (fold + 1)), 0, 1);
  const total = Math.max(basis.minimumOctahedralDenominator, Math.abs(x) + Math.abs(y) + up);
  const s = (span / 2) * clamp(1 + (y + x) / total, 0, 2),
    t = (span / 2) * clamp(1 + (y - x) / total, 0, 2);
  const col = Math.floor(s),
    row = Math.floor(t),
    diagonal = Number(s - col + (t - row) > 1);
  const index = (a: number, b: number) => a + b * side;
  const right = Math.min(col + 1, span),
    top = Math.min(row + 1, span);
  const a = index(diagonal ? right : col, diagonal ? top : row) * layout.viewBytes,
    b = index(right, row) * layout.viewBytes,
    c = index(col, top) * layout.viewBytes;
  const contains = (lane: number, value: number) =>
    value >= Math.min(extents[a + lane], extents[b + lane], extents[c + lane]) &&
    value <= Math.max(extents[a + lane + 1], extents[b + lane + 1], extents[c + lane + 1]);
  const vExtent = ((v + 1) / 2) * layout.endpointMaximum;
  if (!contains(layout.verticalOffsetBytes, vExtent)) return false;
  const uExtent = ((u + 1) / 2) * layout.endpointMaximum;
  if (mode === streetImposterShapeMode.crop) return contains(layout.horizontalOffsetBytes, uExtent);
  const band = Math.min(
    layout.bands - 1,
    Math.floor((vExtent * layout.bands) / layout.endpointMaximum),
  );
  return contains(layout.bandsOffsetBytes + 2 * band, uExtent);
}

// The affine-local ray retains view depth as its parameter. All atlas shape
// modes lie on the same plane, with the GPU supplying the alpha/depth test.
export function streetCanopyCardDepth(
  eye: Point,
  direction: Point,
  mesh: StreetChunk,
  vertex: number,
  shape: StreetCanopyFocusShape,
  min: number,
  max: number,
) {
  const uv = mesh.appearance?.uv;
  if (!uv) return max;
  const point = vertex * 4;
  const delta: Point = [
    eye[0] - mesh.vertices[point],
    eye[1] - mesh.vertices[point + 1],
    eye[2] - mesh.vertices[point + 2],
  ];
  const distance = Math.hypot(...delta);
  const toward: Point =
    dot(delta, delta) > basis.minimumEyeDistanceSquared
      ? [delta[0] / distance, delta[1] / distance, delta[2] / distance]
      : [1, 0, 0];
  const depth = -dot(delta, toward) / dot(direction, toward);
  if (!(depth >= min && depth < max)) return max;
  const radius = uv[vertex * 2];
  if (!(radius > 0)) return max;
  const axisId = uv[vertex * 2 + 1];
  const axis: Point = axisId === 0 ? [1, 0, 0] : axisId === 1 ? [0, 1, 0] : [0, 0, 1];
  let right = cross(axis, toward);
  // Mirrors the viewer's vertex shader basis at a near-parallel axis.
  if (dot(right, right) < basis.minimumRightLengthSquared)
    right = cross(
      Math.abs(toward[0]) < basis.alternateAxisMaximumX ? [1, 0, 0] : [0, 1, 0],
      toward,
    );
  const rightLength = Math.hypot(...right);
  const up = cross(right, toward);
  const local: Point = [
    delta[0] + direction[0] * depth,
    delta[1] + direction[1] * depth,
    delta[2] + direction[2] * depth,
  ];
  const cropX = mesh.terrainTangents?.[point] ?? 0;
  const cropY = mesh.terrainTangents?.[point + 1] ?? 0;
  const snorm16Maximum = (1 << 15) - 1;
  const aspectX = cropX > 0 ? cropX / snorm16Maximum : 1;
  const aspectY = cropX > 0 ? cropY / snorm16Maximum : 1;
  const u = dot(local, right) / (rightLength * radius * aspectX);
  const v = dot(local, up) / (rightLength * radius * aspectY);
  if (!(Math.abs(u) <= 1 && Math.abs(v) <= 1)) return max;
  if (
    shape.mode !== streetImposterShapeMode.full &&
    (!mesh.canopyExtents || !insideExtent(mesh.canopyExtents, shape.mode, toward, u, v))
  )
    return max;
  return depth;
}

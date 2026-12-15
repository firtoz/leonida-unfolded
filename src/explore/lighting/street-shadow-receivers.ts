import { emptyBounds, extendBounds, type Bounds } from "../../map/native-spatial";
import { streetAffineInstanceLayout } from "../world/street-instance-layout";
import type { StreetChunk } from "../assets/street-mesh";
import { streetCameraClipDepths, streetUnrollOffset } from "../view/street-camera-projection.hot";
import { streetProjection } from "../view/street-destination";
import { streetNearPlane } from "../world/street-grid";
import type { StreetStreamView } from "../streaming/street-priority";
import {
  streetFrontDecalNormalOffsetMeters,
  streetNavigationStyle,
} from "../materials/street-material-constants";
import {
  streetShadowDecalReceiverGroupTriangles,
  streetShadowReceiver,
} from "./street-shadow-constants";
import { isValidStreetShadowAxes } from "./street-shadows";
import { streetWebgpuOcclusion } from "../webgpu/street-webgpu-constants";
import { streetOpaqueOccluder, type StreetDepthTiles } from "../webgpu/street-webgpu-occlusion";
import { streetFrustum } from "../streaming/street-priority";
import type { StreetInstanceRange } from "../world/street-visible-instances";

type Point = readonly [number, number, number];
type Rect = [number, number, number, number];

export function validStreetShadowReceiverBounds(bounds: Bounds) {
  return bounds.every(
    (value, index) => Number.isFinite(value) && (index >= 3 || value <= bounds[index + 3]),
  );
}

const intersects = (a: Rect, b: Rect) =>
  a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export function trimStreetShadowInstanceRanges(
  original: readonly StreetInstanceRange[] | undefined,
  count: number,
  excluded: readonly StreetInstanceRange[],
) {
  if (!Number.isSafeInteger(count) || count <= 0 || !excluded.length) return;
  const valid = (ranges: readonly StreetInstanceRange[]) => {
    let end = 0;
    return ranges.every((range) => {
      if (
        !Number.isSafeInteger(range.first) ||
        !Number.isSafeInteger(range.count) ||
        range.first < end ||
        range.count <= 0 ||
        range.first > count - range.count
      )
        return false;
      end = range.first + range.count;
      return true;
    });
  };
  const stock = original ?? [{ first: 0, count }];
  if (!valid(stock) || !valid(excluded)) return;
  const hidden: { first: number; end: number }[] = [];
  for (const range of excluded) {
    const tail = hidden.at(-1);
    if (tail?.end === range.first) tail.end += range.count;
    else hidden.push({ first: range.first, end: range.first + range.count });
  }
  const retained: StreetInstanceRange[] = [],
    omitted: StreetInstanceRange[] = [];
  let cursor = 0;
  for (const range of stock) {
    const end = range.first + range.count;
    while (cursor < hidden.length && hidden[cursor].end <= range.first) cursor++;
    const head = hidden[cursor];
    const first = head && head.first <= range.first ? Math.min(head.end, end) : range.first;
    if (first === end) {
      omitted.push(range);
      continue;
    }
    // Trimming the two ends leaves at most one draw per stock range even
    // when an interior hole has no contribution of its own.
    while (cursor + 1 < hidden.length && hidden[cursor + 1].first < end) cursor++;
    const tail = hidden[cursor];
    const last = tail && tail.first < end && tail.end >= end ? tail.first : end;
    if (last <= first) return;
    if (first > range.first) omitted.push({ first: range.first, count: first - range.first });
    if (last < end) omitted.push({ first: last, count: end - last });
    retained.push({ first, count: last - first });
  }
  if (omitted.length) return { retained, omitted };
}

// The caller must include a conservative world bound for every receiver
// whose shadow lookup can lie outside the ordinary camera-depth envelope.
// This includes depth-biased geometry and reprojected canopy positions.
export function streetShadowReceiverFootprints(
  camera: StreetStreamView,
  { width, height, columns }: StreetDepthTiles,
  confirmed: Float32Array,
  exceptional: readonly Bounds[],
) {
  const { tilePixels, depthMargin } = streetWebgpuOcclusion;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    columns !== Math.ceil(width / tilePixels) ||
    confirmed.length !== columns * Math.ceil(height / tilePixels) ||
    exceptional.some((bounds) => !validStreetShadowReceiverBounds(bounds))
  )
    return;
  const { scale } = streetCameraClipDepths(camera);
  const tanHalf = 1 / streetProjection(camera.fov);
  if (
    ![...camera.eye, camera.yaw, camera.pitch, scale, tanHalf, camera.aspect].every(
      Number.isFinite,
    ) ||
    camera.aspect <= 0 ||
    tanHalf <= 0 ||
    scale < 1
  )
    return;
  const c = Math.cos(camera.yaw),
    s = Math.sin(camera.yaw);
  const cp = Math.cos(camera.pitch),
    sp = Math.sin(camera.pitch);
  const unroll = camera.roll ? streetUnrollOffset(camera.roll) : undefined;
  const tiles: Point[][] = [];
  for (const [index, z] of confirmed.entries()) {
    if (!(z >= 0 && z + depthMargin < 1)) return;
    const distance = streetNearPlane / (scale - z - depthMargin);
    const left = (index % columns) * tilePixels;
    const top = Math.floor(index / columns) * tilePixels;
    const points: Point[] = [camera.eye];
    for (const pixelX of [left, Math.min(left + tilePixels, width)]) {
      for (const pixelY of [top, Math.min(top + tilePixels, height)]) {
        let x = ((2 * pixelX) / width - 1) * tanHalf * camera.aspect;
        let y = (1 - (2 * pixelY) / height) * tanHalf;
        if (unroll) [x, y] = unroll(x, y);
        points.push([
          camera.eye[0] + distance * (c * cp + s * x - c * sp * y),
          camera.eye[1] + distance * (s * cp - c * x - s * sp * y),
          camera.eye[2] + distance * (sp + cp * y),
        ]);
      }
    }
    tiles.push(points);
  }

  return (axes: number[][], size: number, cascade: "near" | "distant") => {
    if (!isValidStreetShadowAxes(axes) || !Number.isInteger(size) || size <= 0) return;
    const [x, y] = axes;
    const project = ([a, b, c, d]: number[], p: Point) => a * p[0] + b * p[1] + c * p[2] + d;
    const box = ([left, bottom, low, right, top, high]: Bounds): Rect => {
      const interval = ([a, b, c, d]: number[]) => [
        d + a * (a >= 0 ? left : right) + b * (b >= 0 ? bottom : top) + c * (c >= 0 ? low : high),
        d + a * (a >= 0 ? right : left) + b * (b >= 0 ? top : bottom) + c * (c >= 0 ? high : low),
      ];
      const horizontal = interval(x),
        vertical = interval(y);
      return [horizontal[0], vertical[0], horizontal[1], vertical[1]];
    };
    // A comparison sample can touch an adjacent texel. Allow one full texel
    // in NDC in addition to the normal offset for this directional cascade.
    const normalOffset =
      cascade === "distant"
        ? streetShadowReceiver.distantNormalOffsetMeters
        : streetShadowReceiver.nearNormalOffsetMeters;
    const dilation = ([a, b, c]: number[]) => normalOffset * Math.hypot(a, b, c) + 2 / size;
    const dx = dilation(x),
      dy = dilation(y);
    const receivers = [
      ...tiles.map((points): Rect => {
        const xs = points.map((point) => project(x, point));
        const ys = points.map((point) => project(y, point));
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      }),
      ...exceptional.map(box),
    ];
    if (!receivers.every((bounds) => bounds.every(Number.isFinite))) return;
    return (bounds: Bounds) => {
      if (!validStreetShadowReceiverBounds(bounds)) return false;
      const [l, b, r, t] = box(bounds);
      const footprint: Rect = [l - dx, b - dy, r + dx, t + dy];
      return (
        footprint.every(Number.isFinite) &&
        !receivers.some((receiver) => intersects(footprint, receiver))
      );
    };
  };
}

// Bound both the generated card and its front/back depth reprojection.
// The authored crop lanes are SNORM and the atlas corner lanes stay in [-1,1].
type CanopyReceiverMesh = Pick<StreetChunk, "vertices"> & {
  appearance?: Pick<NonNullable<StreetChunk["appearance"]>, "uv">;
  instances?: Pick<NonNullable<StreetChunk["instances"]>, "affine" | "poses" | "tiles">;
};

export function streetCanopyReceiverBounds(mesh: CanopyReceiverMesh) {
  const poses = mesh.instances?.affine ? mesh.instances.poses : undefined;
  const uv = mesh.appearance?.uv;
  const vertexLanes = 4,
    uvLanes = 2;
  const { strideFloats } = streetAffineInstanceLayout;
  const { depthMargin } = streetWebgpuOcclusion;
  if (
    !poses?.length ||
    poses.length % strideFloats ||
    !uv?.length ||
    !mesh.vertices.length ||
    mesh.vertices.length % vertexLanes ||
    uv.length * vertexLanes !== mesh.vertices.length * uvLanes
  )
    return;
  const center = emptyBounds();
  let radius = 0;
  for (let index = 0; index < mesh.vertices.length / vertexLanes; index++) {
    const at = index * vertexLanes,
      r = uv[index * uvLanes];
    if (!Number.isFinite(r)) return;
    radius = Math.max(radius, Math.abs(r));
    for (let axis = 0; axis < 3; axis++) {
      const value = mesh.vertices[at + axis];
      if (!Number.isFinite(value)) return;
      center[axis] = Math.min(center[axis], value);
      center[axis + 3] = Math.max(center[axis + 3], value);
    }
  }
  const writePoseBounds = (index: number, raster: Bounds, shaded: Bounds) => {
    const offset = index * strideFloats;
    const rows = offset + 3;
    let squaredNorm = 0;
    for (let at = rows; at < offset + 12; at++) squaredNorm += poses[at] * poses[at];
    const shift = radius * Math.sqrt(squaredNorm);
    for (let axis = 0; axis < 3; axis++) {
      let min = poses[offset + axis],
        max = min;
      const at = rows + axis * 3;
      let rowNorm = 0;
      for (let col = 0; col < 3; col++) {
        const coefficient = poses[at + col];
        const a = coefficient * center[col],
          b = coefficient * center[col + 3];
        min += Math.min(a, b);
        max += Math.max(a, b);
        rowNorm += coefficient * coefficient;
      }
      const card = Math.SQRT2 * radius * Math.sqrt(rowNorm);
      const slack = depthMargin * (1 + Math.max(Math.abs(min), Math.abs(max)) + card + shift);
      raster[axis] = min - card - slack;
      raster[axis + 3] = max + card + slack;
      shaded[axis] = min - card - shift - slack;
      shaded[axis + 3] = max + card + shift + slack;
    }
  };
  const poseBounds = (index: number) => {
    const raster = emptyBounds(),
      shaded = emptyBounds();
    writePoseBounds(index, raster, shaded);
    return { raster, shaded };
  };
  const count = poses.length / strideFloats;
  const tiles = mesh.instances?.tiles;
  // Use only exhaustive tile memberships. A missing or malformed layout
  // still checks every authored pose.
  let next = 0;
  const useTiles =
    tiles?.length &&
    tiles.every(({ first, count }) => {
      if (first !== next || !Number.isInteger(count) || count <= 0) return false;
      next += count;
      return true;
    }) &&
    next === count;
  const raster = emptyBounds(),
    shaded = emptyBounds();
  const poseRaster = emptyBounds(),
    poseShaded = emptyBounds();
  const groups = [];
  for (const range of useTiles ? tiles : [{ first: 0, count }]) {
    const groupRaster = emptyBounds(),
      groupShaded = emptyBounds();
    for (let index = range.first; index < range.first + range.count; index++) {
      writePoseBounds(index, poseRaster, poseShaded);
      if (
        !validStreetShadowReceiverBounds(poseRaster) ||
        !validStreetShadowReceiverBounds(poseShaded)
      )
        return;
      extendBounds(groupRaster, poseRaster);
      extendBounds(groupShaded, poseShaded);
    }
    extendBounds(raster, groupRaster);
    extendBounds(shaded, groupShaded);
    groups.push({
      first: range.first,
      count: range.count,
      raster: groupRaster,
      shaded: groupShaded,
    });
  }
  return { raster, shaded, groups, poseBounds };
}

// Depth bias can expose a decal behind the opaque depth. Use the real indexed
// receiver locations and allow for the vertex shader's small clip offset.
export function streetDecalReceiverBounds(
  mesh: Pick<StreetChunk, "vertices" | "indices"> & { instances?: unknown; roller?: unknown },
  first: number,
  count: number,
) {
  const vertexLanes = 4,
    triangleLanes = 3;
  const groupIndices = streetShadowDecalReceiverGroupTriangles * triangleLanes;
  if (
    mesh.instances ||
    mesh.roller ||
    !Number.isInteger(first) ||
    !Number.isInteger(count) ||
    first < 0 ||
    count <= 0 ||
    count % triangleLanes ||
    first + count > mesh.indices.length ||
    mesh.vertices.length % vertexLanes
  )
    return;
  const groups: Bounds[] = [];
  for (let start = first; start < first + count; start += groupIndices) {
    const box = emptyBounds();
    for (let at = start; at < Math.min(start + groupIndices, first + count); at++) {
      const vertex = mesh.indices[at] * vertexLanes;
      if (vertex >= mesh.vertices.length) return;
      for (let axis = 0; axis < 3; axis++) {
        const value = mesh.vertices[vertex + axis];
        box[axis] = Math.min(box[axis], value);
        box[axis + 3] = Math.max(box[axis + 3], value);
      }
    }
    if (!validStreetShadowReceiverBounds(box)) return;
    groups.push(box);
  }
  return groups;
}

export function streetDecalReceiverInView(
  bounds: Bounds,
  inView: (bounds: Bounds, horizon: number) => boolean,
) {
  const margin = streetFrontDecalNormalOffsetMeters + streetNavigationStyle.offsetMeters;
  return inView(
    bounds.map((value, axis) => value + (axis < 3 ? -margin : margin)) as Bounds,
    Infinity,
  );
}

export type StreetShadowReceiverJob = {
  camera: StreetStreamView;
  tiles: StreetDepthTiles;
  confirmed: Float32Array;
  canopy: CanopyReceiverMesh[];
  decalFallback: Bounds[];
  cachedDecals: Bounds[][];
  decals: {
    vertices: StreetChunk["vertices"];
    indices: StreetChunk["indices"];
    ranges: { first: number; count: number; bounds: Bounds }[];
  }[];
};

export function collectStreetShadowReceivers({
  camera,
  tiles,
  confirmed,
  canopy,
  decalFallback,
  cachedDecals,
  decals,
}: StreetShadowReceiverJob) {
  const inView = streetFrustum(camera, 1 + 2 / Math.min(tiles.width, tiles.height));
  const occludes = streetOpaqueOccluder(camera, { ...tiles, solid: confirmed }, true);
  const exceptional = [...decalFallback];
  const decalGroups = decals.map((decal) =>
    decal.ranges.map(
      ({ first, count, bounds }) => streetDecalReceiverBounds(decal, first, count) ?? [bounds],
    ),
  );
  const appendVisibleDecals = (groups: Bounds[][]) => {
    for (const group of groups)
      for (const receiver of group)
        if (streetDecalReceiverInView(receiver, inView)) exceptional.push(receiver);
  };
  appendVisibleDecals(cachedDecals);
  for (const group of decalGroups) appendVisibleDecals(group);
  for (const mesh of canopy) {
    const bounds = streetCanopyReceiverBounds(mesh);
    if (!bounds) return;
    if (!inView(bounds.raster, Infinity) || occludes(bounds.raster)) continue;
    for (const group of bounds.groups) {
      if (!inView(group.raster, Infinity) || occludes(group.raster)) continue;
      for (let index = group.first; index < group.first + group.count; index++) {
        const card = bounds.poseBounds(index);
        if (inView(card.raster, Infinity) && !occludes(card.raster)) exceptional.push(card.shaded);
      }
    }
  }
  return { exceptional, decalGroups };
}

import { CELL } from "./recover";
import type { NativePart } from "./native-spatial";
import {
  pauseMapBuildingMaterial,
  pauseMapVertexLayout,
  pauseMapBuildingPalette,
  pauseMapEntryMatching,
} from "./pause-map-constants";
import {
  interiorPortalVisibilityOnly,
  type StreetInterior,
} from "../explore/world/street-interior";
import { placementMatrix, type Placement } from "../explore/assets/street-placement";

export type PauseMapEntry = readonly [x: number, y: number, z: number];

export function pauseMapEntries(
  definition: Pick<StreetInterior, "rooms" | "portals">,
  placement: Placement,
): PauseMapEntry[] {
  const [a, b, c, d, e, f, g, h, k, x, y, z] = placementMatrix(placement, [0, 0, 0]);
  const rooms = new Set<number>();
  const world = (u: number, v: number, w: number): PauseMapEntry => [
    a * u + b * v + c * w + x,
    d * u + e * v + f * w + y,
    g * u + h * v + k * w + z,
  ];
  const entries = definition.portals.flatMap(({ from, to, flags, corners }) => {
    if ((from === 0) === (to === 0) || (flags & interiorPortalVisibilityOnly) !== 0) return [];
    const room = definition.rooms[from || to];
    if (!room) return [];
    rooms.add(from || to);
    const [u, v, w] = corners.reduce(
      ([u, v, w], [px, py, pz]) => [
        u + px / corners.length,
        v + py / corners.length,
        w + pz / corners.length,
      ],
      [0, 0, 0],
    );
    const [left, bottom, , right, top] = room.bounds;
    const dx = (left + right) * 0.5 - u,
      dy = (bottom + top) * 0.5 - v;
    const distance = Math.hypot(dx, dy);
    // Place the probe just inside the portal so it falls on the footprint.
    const inset = distance ? Math.min(0.5, pauseMapEntryMatching.insetMeters / distance) : 0;
    const px = u + dx * inset,
      py = v + dy * inset;
    return [world(px, py, w)];
  });
  for (const id of rooms) {
    const [left, bottom, low, right, top] = definition.rooms[id].bounds;
    entries.push(world((left + right) * 0.5, (bottom + top) * 0.5, low));
  }
  return entries;
}

export function shadePauseMapEntries(
  parts: readonly NativePart[],
  entries: readonly PauseMapEntry[],
  onVertex?: (part: NativePart, index: number) => void,
) {
  const cell = pauseMapEntryMatching.cellMeters / CELL;
  const bins = new Map<number, Map<number, number[]>>();
  const probes = entries.map(([x, y, z]) => [x / CELL, -y / CELL, z / CELL] as const);
  probes.forEach(([x, y], index) => {
    const column = Math.floor(x / cell),
      row = Math.floor(y / cell);
    let rows = bins.get(column);
    if (!rows) bins.set(column, (rows = new Map()));
    const bucket = rows.get(row);
    if (bucket) bucket.push(index);
    else rows.set(row, [index]);
  });
  function* probesInCells(left: number, top: number, right: number, bottom: number) {
    for (let x = Math.floor(left / cell); x <= Math.floor(right / cell); x++) {
      const column = bins.get(x);
      if (!column) continue;
      for (let y = Math.floor(top / cell); y <= Math.floor(bottom / cell); y++) {
        const ids = column.get(y);
        if (ids) yield* ids;
      }
    }
  }
  const roofs = new Map<number, { part: NativePart; vertex: number; height: number }>();
  for (const part of parts) {
    if (part.name !== pauseMapBuildingMaterial) continue;
    const [left, top, , right, bottom] = part.bounds;
    const { vertices, indices } = part;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 4,
        b = indices[i + 1] * 4,
        c = indices[i + 2] * 4;
      const x = vertices[a],
        y = vertices[a + 1],
        bx = vertices[b] - x,
        by = vertices[b + 1] - y;
      const cx = vertices[c] - x,
        cy = vertices[c + 1] - y,
        area = bx * cy - by * cx;
      if (!area) continue;
      // Preserve the order of probes and the tie break between equal roofs.
      // A triangle can cover only probes in cells touched by its bounds.
      const lowX = Math.max(left, Math.min(x, vertices[b], vertices[c]));
      const highX = Math.min(right, Math.max(x, vertices[b], vertices[c]));
      const lowY = Math.max(top, Math.min(y, vertices[b + 1], vertices[c + 1]));
      const highY = Math.min(bottom, Math.max(y, vertices[b + 1], vertices[c + 1]));
      for (const id of probesInCells(lowX, lowY, highX, highY)) {
        const [u, v, z] = probes[id];
        if (u < left || u > right || v < top || v > bottom) continue;
        const dx = u - x,
          dy = v - y;
        const s = (dx * cy - dy * cx) / area,
          t = (bx * dy - by * dx) / area;
        if (s < 0 || t < 0 || s + t > 1) continue;
        const height =
          vertices[a + 2] +
          s * (vertices[b + 2] - vertices[a + 2]) +
          t * (vertices[c + 2] - vertices[a + 2]);
        if (
          height < z - pauseMapEntryMatching.roofHeightToleranceMeters / CELL ||
          height <= (roofs.get(id)?.height ?? -Infinity)
        )
          continue;
        roofs.set(id, { part, vertex: indices[i], height });
      }
    }
  }
  const matches = new Map<NativePart, number[]>();
  for (const { part, vertex } of roofs.values()) {
    const vertices = matches.get(part);
    if (vertices) vertices.push(vertex);
    else matches.set(part, [vertex]);
  }
  let buildings = 0;
  for (const [part, matched] of matches) {
    const count = part.vertices.length / 4;
    const parents = Uint32Array.from({ length: count }, (_, i) => i);
    function root(vertex: number) {
      while (parents[vertex] !== vertex) {
        parents[vertex] = parents[parents[vertex]];
        vertex = parents[vertex];
      }
      return vertex;
    }
    const { indices, vertices } = part;
    // Roof and wall faces can carry separate vertices at the same corner.
    const corners = new Map<string, number>();
    for (let i = 0; i < count; i++) {
      const at = i * 4,
        key = `${vertices[at]},${vertices[at + 1]},${vertices[at + 2]}`;
      const corner = corners.get(key);
      if (corner === undefined) corners.set(key, i);
      else parents[i] = corner;
    }
    for (let i = 0; i < indices.length; i += 3) {
      const first = root(indices[i]);
      parents[root(indices[i + 1])] = first;
      parents[root(indices[i + 2])] = first;
    }
    const highlighted = new Set(matched.map(root));
    const colors = new Uint8Array(part.vertices.buffer);
    for (let i = 0; i < count; i++) {
      if (highlighted.has(root(i))) {
        colors.set(
          pauseMapBuildingPalette.exteriorEntry,
          i * pauseMapVertexLayout.strideBytes + pauseMapVertexLayout.colorOffsetBytes,
        );
        onVertex?.(part, i);
      }
    }
    buildings += highlighted.size;
  }
  return buildings;
}

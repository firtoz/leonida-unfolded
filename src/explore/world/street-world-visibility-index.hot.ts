import { extendBounds, type Bounds } from "../../map/native-spatial";
import type { Chunk, VisibilityCell } from "./street-world-types";
import type { StreetWorld } from "./street-world";
import { packedVisibilityCellMeters } from "./street-grid";
import { streetFacadeHorizon, streetHorizon } from "../streaming/street-priority";

const minimapColors = {
  terrain: "#3a4943",
  water: "#234d61",
  road: "#969080",
  structure: "#6d6776",
} as const;

export type StreetMinimapLayers = Record<keyof typeof minimapColors, Map<Chunk, Bounds>>;

function minimapLayer(layers: StreetMinimapLayers, chunk: Chunk) {
  const { kind, replaces, visualOnly } = chunk.mesh;
  if (replaces || visualOnly) return;
  if (kind === "terrain" || kind === "water" || kind === "road" || kind === "structure")
    return layers[kind];
}

// New chunks append in map order. Replacements and removals invalidate the
// order below, but an ordinary stream of additions can extend the bitsets.
function appendVisibilityChunk(
  order: NonNullable<StreetWorld["visibilityOrder"]>,
  chunk: Chunk,
  fallback: boolean,
) {
  const ordinal = order.chunks.length;
  const word = ordinal >>> 5;
  const bit = 1 << (ordinal & 31);
  if (word >= order.fallback.length) {
    const previous = order.fallback;
    order.fallback = new Uint32Array(Math.max(1, previous.length * 2));
    order.fallback.set(previous);
    order.candidates = new Uint32Array(order.fallback.length);
  }
  order.chunks.push(chunk);
  if (fallback) {
    order.fallback[word] |= bit;
    return;
  }
  const cell = chunk.visibilityCell;
  if (!cell) return;
  let mask = order.masks.get(cell);
  if (!mask) order.masks.set(cell, (mask = []));
  const last = mask.length - 1;
  if (mask[last - 1] === word) mask[last] |= bit;
  else mask.push(word, bit);
}

export interface StreetWorldVisibilityIndexHotMethods {
  paintMinimap(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    x: number,
    y: number,
    span: number,
  ): void;
  addVisibilityCell(chunk: Chunk): void;
  removeVisibilityCell(chunk: Chunk): void;
  visibilityCandidates(): Chunk[];
}

export const streetWorldVisibilityIndexHot: StreetWorldVisibilityIndexHotMethods &
  ThisType<StreetWorld> = {
  paintMinimap(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    x: number,
    y: number,
    span: number,
  ) {
    const { width, height } = ctx.canvas;
    const left = x - span / 2,
      top = y + span / 2;
    ctx.fillStyle = "#161f2b";
    ctx.fillRect(0, 0, width, height);
    // Build only for the geometric minimap. Streaming keeps the four layers
    // current so HUD updates can skip all unrelated mesh and material data.
    if (!this.minimapLayers) {
      this.minimapLayers = {
        terrain: new Map(),
        water: new Map(),
        road: new Map(),
        structure: new Map(),
      };
      for (const chunk of this.chunks.values())
        minimapLayer(this.minimapLayers, chunk)?.set(chunk, chunk.bounds);
    }
    for (const kind of ["terrain", "water", "road", "structure"] as const) {
      ctx.fillStyle = minimapColors[kind];
      for (const bounds of this.minimapLayers[kind].values()) {
        const x0 = bounds[0],
          y0 = bounds[1],
          x1 = bounds[3],
          y1 = bounds[4];
        if (x0 > left + span || x1 < left || y0 > top || y1 < top - span) continue;
        if (kind !== "terrain" && Math.min(x1 - x0, y1 - y0) > span / 2) continue;
        ctx.fillRect(
          ((x0 - left) * width) / span,
          ((top - y1) * height) / span,
          ((x1 - x0) * width) / span,
          ((y1 - y0) * height) / span,
        );
      }
    }
  },

  addVisibilityCell(chunk: Chunk) {
    const { mesh, bounds } = chunk,
      [left, bottom, , right, top] = bounds;
    if (this.minimapLayers) minimapLayer(this.minimapLayers, chunk)?.set(chunk, bounds);
    if (!mesh.overview && (mesh.kind === "terrain" || mesh.kind === "road"))
      this.shadowFloorBounds.add(bounds);
    if (mesh.kind === "collision") return;
    // Packed batches span large areas, but their tiles share many spatial
    // cells with other models. Keep tile order and enclose every footprint.
    if (mesh.packedSlodCenter && chunk.tiles) {
      const [originX, originY] = this.origin;
      chunk.packedTileCells = chunk.tiles.map(({ bounds }) => {
        const x = (bounds[0] + bounds[3]) * 0.5 + originX;
        const y = (bounds[1] + bounds[4]) * 0.5 + originY;
        const key = `${Math.floor(x / packedVisibilityCellMeters)},${Math.floor(y / packedVisibilityCellMeters)}`;
        let cell = this.packedTileCells.get(key);
        if (!cell) {
          cell = {
            key,
            bounds: [...bounds],
            count: 0,
            visible: false,
            coveredRadius: Infinity,
            minimumPriority: 0,
          };
          this.packedTileCells.set(key, cell);
        } else extendBounds(cell.bounds, bounds);
        cell.count++;
        return cell;
      });
    }
    if (right - left > 192 || top - bottom > 192) {
      this.visibilityFallback.add(chunk);
      if (this.visibilityOrder) appendVisibilityChunk(this.visibilityOrder, chunk, true);
      return;
    }
    const key = `${Math.floor((left + right) / 192)},${Math.floor((bottom + top) / 192)}`;
    const cells = (this.visibilityCells ??= new Map());
    let cell = cells.get(key);
    // A cell is only a broad-phase test. Include the tallest linked shell
    // it can contain without extending unrelated cells during flight.
    const horizon =
      chunk.staticObject &&
      mesh.kind === "structure" &&
      chunk.horizon === streetHorizon &&
      mesh.drawDistance === undefined
        ? streetFacadeHorizon(bounds, mesh.placementLod)
        : chunk.horizon;
    if (!cell) {
      cell = {
        key,
        bounds: [...bounds],
        count: 0,
        drawCandidateCount: 0,
        horizon,
        visible: false,
        contained: false,
        candidate: false,
      };
      cells.set(key, cell);
    } else {
      for (let i = 0; i < 3; i++) {
        cell.bounds[i] = Math.min(cell.bounds[i], bounds[i]);
        cell.bounds[i + 3] = Math.max(cell.bounds[i + 3], bounds[i + 3]);
      }
      cell.horizon = Math.max(horizon, cell.horizon);
    }
    cell.count++;
    chunk.visibilityCell = cell;
    // Terrain has a separate frustum. Interior tracking runs even when the
    // owning chunk is outside the view.
    const fallback = mesh.kind === "terrain" || Boolean(mesh.interior);
    if (fallback) this.visibilityFallback.add(chunk);
    else cell.drawCandidateCount++;
    if (this.visibilityOrder) appendVisibilityChunk(this.visibilityOrder, chunk, fallback);
  },

  removeVisibilityCell(chunk: Chunk) {
    this.visibilityOrder = undefined;
    if (this.minimapLayers) minimapLayer(this.minimapLayers, chunk)?.delete(chunk);
    this.shadowFloorBounds.delete(chunk.bounds);
    if (chunk.packedTileCells)
      for (const cell of chunk.packedTileCells)
        if (!--cell.count) this.packedTileCells.delete(cell.key);
    const fallback = this.visibilityFallback.delete(chunk);
    const cell = chunk.visibilityCell;
    if (cell) {
      if (!fallback) cell.drawCandidateCount--;
      if (!--cell.count) this.visibilityCells?.delete(cell.key);
    }
  },

  visibilityCandidates() {
    if (!this.visibilityOrder) {
      const words = Math.ceil(this.chunks.size / 32);
      this.visibilityOrder = {
        chunks: [],
        masks: new Map<VisibilityCell, number[]>(),
        fallback: new Uint32Array(words),
        candidates: new Uint32Array(words),
        selected: [],
      };
      for (const chunk of this.chunks.values())
        appendVisibilityChunk(this.visibilityOrder, chunk, this.visibilityFallback.has(chunk));
    }
    const { chunks, masks, fallback, candidates, selected } = this.visibilityOrder;
    candidates.set(fallback);
    for (const [cell, mask] of masks) {
      if (!cell.candidate) continue;
      for (let i = 0; i < mask.length; i += 2) candidates[mask[i]] |= mask[i + 1];
    }
    // Read set bits in map order so representation selection and equal
    // sort keys are stable even when replacements move to another cell.
    selected.length = 0;
    for (let word = 0; word < candidates.length; word++) {
      let bits = candidates[word];
      while (bits !== 0) {
        const bit = 31 - Math.clz32(bits & -bits);
        selected.push(chunks[(word << 5) + bit]);
        bits &= bits - 1;
      }
    }
    return selected;
  },
};

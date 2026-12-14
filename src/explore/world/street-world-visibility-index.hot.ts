import { extendBounds, type Bounds } from "../../map/native-spatial";
import type { Chunk, VisibilityCell } from "./street-world-types";
import type { StreetWorld } from "./street-world";
import { packedVisibilityCellMeters } from "./street-grid";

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
    const colors = {
      terrain: "#3a4943",
      water: "#234d61",
      road: "#969080",
      structure: "#6d6776",
    } as const;
    const boxes: Record<keyof typeof colors, Bounds[]> = {
      terrain: [],
      water: [],
      road: [],
      structure: [],
    };
    for (const { mesh, bounds } of this.chunks.values()) {
      const { kind } = mesh;
      if (
        (kind !== "terrain" && kind !== "water" && kind !== "road" && kind !== "structure") ||
        mesh.replaces ||
        mesh.visualOnly
      )
        continue;
      const [x0, y0, , x1, y1] = bounds;
      if (x0 > left + span || x1 < left || y0 > top || y1 < top - span) continue;
      if (kind !== "terrain" && Math.min(x1 - x0, y1 - y0) > span / 2) continue;
      boxes[kind].push(bounds);
    }
    for (const kind of ["terrain", "water", "road", "structure"] as const) {
      ctx.fillStyle = colors[kind];
      for (const [x0, y0, , x1, y1] of boxes[kind]) {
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
    this.visibilityOrder = undefined;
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
            priorityDistance: 0,
          };
          this.packedTileCells.set(key, cell);
        } else extendBounds(cell.bounds, bounds);
        cell.count++;
        return cell;
      });
    }
    if (right - left > 192 || top - bottom > 192) {
      this.visibilityFallback.add(chunk);
      return;
    }
    const key = `${Math.floor((left + right) / 192)},${Math.floor((bottom + top) / 192)}`;
    const cells = (this.visibilityCells ??= new Map());
    let cell = cells.get(key);
    const { horizon } = chunk;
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
    if (mesh.kind === "terrain" || mesh.interior) this.visibilityFallback.add(chunk);
    else cell.drawCandidateCount++;
  },

  removeVisibilityCell(chunk: Chunk) {
    this.visibilityOrder = undefined;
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
      const chunks = [...this.chunks.values()];
      const fallback = new Uint32Array(Math.ceil(chunks.length / 32));
      const masks = new Map<VisibilityCell, number[]>();
      for (let ordinal = 0; ordinal < chunks.length; ordinal++) {
        const chunk = chunks[ordinal];
        const word = ordinal >>> 5;
        const bit = 1 << (ordinal & 31);
        if (this.visibilityFallback.has(chunk)) {
          fallback[word] |= bit;
          continue;
        }
        const cell = chunk.visibilityCell;
        if (!cell) continue;
        let mask = masks.get(cell);
        if (!mask) masks.set(cell, (mask = []));
        const last = mask.length - 1;
        if (mask[last - 1] === word) mask[last] |= bit;
        else mask.push(word, bit);
      }
      this.visibilityOrder = {
        chunks,
        masks,
        fallback,
        candidates: new Uint32Array(fallback.length),
        selected: [],
      };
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

import { CELL, type Rect } from "../../map/recover";
import type { StreetWorld } from "../world/street-world";

type MinimapCanvas = {
  width: number;
  height: number;
  getContext(kind: "2d"): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
};

export function drawStreetMinimap(
  canvas: MinimapCanvas,
  x: number,
  y: number,
  previous: [number, number] | null,
  world: StreetWorld | null,
  imagery?: {
    canvas: HTMLCanvasElement | OffscreenCanvas;
    bounds: Rect;
  },
): [number, number] | null {
  const span = CELL * 3;
  if (!imagery) {
    const column = Math.round(x);
    const row = Math.round(y);
    if (previous?.[0] === column && previous[1] === row) return previous;
    const ctx = canvas.getContext("2d");
    if (ctx && world) world.paintMinimap(ctx, column, row, span);
    return [column, row];
  }

  const [left, top, width] = imagery.bounds;
  const density = imagery.canvas.width / width;
  const column = Math.round((x - left - span / 2) * density);
  const row = Math.round((-y - top - span / 2) * density);
  if (previous?.[0] === column && previous[1] === row) return previous;
  const ctx = canvas.getContext("2d");
  if (!ctx) return previous;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(
    imagery.canvas,
    column,
    row,
    span * density,
    span * density,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return [column, row];
}

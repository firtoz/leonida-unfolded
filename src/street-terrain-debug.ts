import { streetControlValue } from "./street-controls";
import {
  streetMeshMapDefaultZoom,
  streetMeshMapMaximumRadiusMeters,
  streetMeshMapMinimumRadiusMeters,
} from "./street-culling-debug-constants";
import { streetCameraFrustumCorners } from "./street-camera-projection";
import { streetTerrainRange, type StreetStreamView } from "./street-priority";
import type { Bounds } from "./native-spatial";

type Point = readonly [number, number];
type TerrainTile = {
  bounds: Bounds;
  visible: boolean;
  resident: boolean;
  rendered: boolean;
  overview?: boolean;
  detail?: boolean;
  image?: CanvasImageSource;
};
export type StreetDebugMode = "terrain" | "meshes" | "mesh-closeup";
const terrainDebugCoverageMultiplier = 2;
const meshDebugCloseupRadiusMeters = 32;
const terrainDebugPalette = {
  rendered: "#6ce6c4",
  loaded: "#8ebaff",
  unloaded: "#97a5bb",
  visible: "#ffc177",
  frustum: "#f0f5ff",
  range: "#dda0ff",
};
export function streetMeshDebugRange(
  camera: StreetStreamView,
  closeup: boolean,
  zoom = streetMeshMapDefaultZoom,
) {
  const radius = closeup
    ? meshDebugCloseupRadiusMeters
    : streetTerrainRange(camera) * terrainDebugCoverageMultiplier;
  return streetControlValue(1 - zoom, {
    minimum: streetMeshMapMinimumRadiusMeters,
    standard: radius,
    maximum: streetMeshMapMaximumRadiusMeters,
  });
}

function footprint(camera: StreetStreamView) {
  const points: Point[] = streetCameraFrustumCorners(camera).map(([x, y]) => [x, y]);
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (vertices: Point[]) => {
    const edge: Point[] = [];
    for (const p of vertices) {
      while (edge.length > 1) {
        const [a, b] = edge.slice(-2);
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        edge.pop();
      }
      edge.push(p);
    }
    edge.pop();
    return edge;
  };
  return [...half(points), ...half(points.reverse())];
}

function debugMap(
  canvas: HTMLCanvasElement,
  camera: StreetStreamView,
  range: number,
  transparent = false,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas,
    [x, y] = camera.eye;
  const scale = Math.min(width, height) / (2 * range);
  const px = (east: number) => width / 2 + east * scale;
  const py = (north: number) => height / 2 - north * scale;
  if (transparent) ctx.clearRect(0, 0, width, height);
  else {
    ctx.fillStyle = "#151c29";
    ctx.fillRect(0, 0, width, height);
  }
  const inMap = ([left, bottom, , right, top]: Bounds) =>
    left <= x + range && right >= x - range && bottom <= y + range && top >= y - range;
  return { ctx, px, py, x, y, scale, inMap };
}

export function paintStreetTerrainDebug(
  canvas: HTMLCanvasElement,
  camera: StreetStreamView,
  tiles: TerrainTile[],
) {
  const terrainRange = streetTerrainRange(camera);
  const map = debugMap(canvas, camera, terrainRange * terrainDebugCoverageMultiplier);
  if (!map) return;
  const { ctx, px, py, x, y, scale, inMap } = map;
  const drawImagery = ({ bounds: [left, bottom, , right, top], image }: TerrainTile) => {
    if (image)
      ctx.drawImage(
        image,
        px(left - x),
        py(top - y),
        (right - left) * scale,
        (top - bottom) * scale,
      );
  };
  const local = tiles.filter((tile) => inMap(tile.bounds));
  for (const tile of local) if (tile.overview) drawImagery(tile);
  for (const tile of local) if (!tile.overview && !tile.detail) drawImagery(tile);
  for (const tile of local) if (tile.detail) drawImagery(tile);
  const drawTile = ({
    bounds: [left, bottom, , right, top],
    resident,
    rendered,
    visible,
    overview,
  }: TerrainTile) => {
    const w = (right - left) * scale,
      h = (top - bottom) * scale;
    const color = rendered
      ? terrainDebugPalette.rendered
      : resident
        ? terrainDebugPalette.loaded
        : terrainDebugPalette.unloaded;
    const sx = px(left - x),
      sy = py(top - y);
    ctx.strokeStyle = color;
    ctx.globalAlpha = overview ? 0.35 : visible || rendered ? 0.95 : 0.6;
    ctx.lineWidth = overview ? 1 : 1.5;
    ctx.setLineDash(resident ? [] : [3, 3]);
    ctx.strokeRect(sx, sy, w, h);
    if (visible && !overview && Math.min(w, h) > 6) {
      ctx.strokeStyle = terrainDebugPalette.visible;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.strokeRect(sx + 2, sy + 2, w - 4, h - 4);
    }
  };
  for (const tile of local) if (tile.overview) drawTile(tile);
  for (const tile of local) if (!tile.overview && !tile.resident) drawTile(tile);
  for (const tile of local) if (!tile.overview && tile.resident && !tile.rendered) drawTile(tile);
  for (const tile of local) if (!tile.overview && tile.rendered) drawTile(tile);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = terrainDebugPalette.range;
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 5]);
  ctx.strokeRect(
    px(-terrainRange),
    py(terrainRange),
    2 * terrainRange * scale,
    2 * terrainRange * scale,
  );
  drawFrustum(map, camera);
}

export function paintStreetMeshFrustum(
  canvas: HTMLCanvasElement,
  camera: StreetStreamView,
  range: number,
) {
  const map = debugMap(canvas, camera, range, true);
  if (map) drawFrustum(map, camera);
}

function drawFrustum(
  { ctx, px, py }: NonNullable<ReturnType<typeof debugMap>>,
  camera: StreetStreamView,
) {
  ctx.globalAlpha = 1;
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  ctx.strokeStyle = terrainDebugPalette.frustum;
  ctx.beginPath();
  for (const [i, [east, north]] of footprint(camera).entries()) {
    if (i === 0) ctx.moveTo(px(east), py(north));
    else ctx.lineTo(px(east), py(north));
  }
  ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = terrainDebugPalette.frustum;
  ctx.beginPath();
  ctx.arc(px(0), py(0), 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = "bold 12px sans-serif";
  ctx.fillText("N", px(0) - 4, 15);
}

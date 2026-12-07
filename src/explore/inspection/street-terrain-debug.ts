import { streetControlValue } from "../view/street-controls";
import {
  streetMeshMapDefaultZoom,
  streetMeshMapMaximumRadiusMeters,
  streetMeshMapMinimumRadiusMeters,
  streetStreamingTintBands,
  streetTerrainStreamingViewportPages,
} from "./street-culling-debug-constants";
import { streetCameraFrustumCorners } from "../view/street-camera-projection.hot";
import {
  streetDistance,
  streetScreenProjector,
  streetTerrainRange,
  type StreetStreamView,
} from "../streaming/street-priority";
import type { Bounds } from "../../map/native-spatial";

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
export type StreetDebugMode = "terrain" | "meshes" | "mesh-closeup" | "terrain-streaming";
export type TerrainStreamingPage = {
  bounds: Bounds;
  rank: number;
  pageRank?: number;
  kind: string;
  geometry?: true;
  terrainGeometry?: true;
  anchor?: readonly [number, number];
  materialIssue?: string;
  textureStatus?: Exclude<TerrainStreamingPage["status"], "Unsupported material">;
  status:
    | "Not queued"
    | "Queued"
    | "Loading"
    | "Loading terrain"
    | "Reading archive"
    | "Decoding geometry"
    | "Baking"
    | "Awaiting upload"
    | "Needs reload"
    | "Reloading"
    | "Source unavailable"
    | "Resident"
    | "Fallback"
    | "Unsupported material";
};

function streamingStatusLabel({
  status,
  materialIssue,
  textureStatus,
  pageRank,
}: TerrainStreamingPage) {
  const label = materialIssue ?? status;
  const material = textureStatus ? `${label} · Texture ${textureStatus.toLowerCase()}` : label;
  return pageRank === undefined ? material : `${material} · Page #${pageRank}`;
}

const streamingPageColors: Record<TerrainStreamingPage["status"], string> = {
  "Not queued": "#81899b",
  Queued: "#97a5bb",
  Loading: "#ffc177",
  "Loading terrain": "#ffc177",
  "Reading archive": "#ffc177",
  "Decoding geometry": "#8ebaff",
  Baking: "#ffc177",
  "Awaiting upload": "#8ebaff",
  "Needs reload": "#97a5bb",
  Reloading: "#ffc177",
  "Source unavailable": "#fa9ab8",
  Resident: "#6ce6c4",
  Fallback: "#fa9ab8",
  "Unsupported material": "#dda0ff",
};

const streamingTints = streetStreamingTintBands.map(({ maximumRank, strength: falloff }) => ({
  maximumRank,
  colors: new Map(
    Object.entries(streamingPageColors).map(([status, css]) => {
      const color = Number.parseInt(css.slice(1), 16);
      const strength = (status === "Resident" ? 0.24 : 0.55) * falloff;
      const tint: GPUColor = [
        1 - strength * (1 - ((color >>> 16) & 255) / 255),
        1 - strength * (1 - ((color >>> 8) & 255) / 255),
        1 - strength * (1 - (color & 255) / 255),
        1,
      ];
      return [status, tint] as const;
    }),
  ),
}));

export function streetStreamingTint(status: TerrainStreamingPage["status"], rank: number) {
  return streamingTints.find(({ maximumRank }) => rank <= maximumRank)!.colors.get(status)!;
}

export function paintStreetTerrainStreaming(
  canvas: HTMLCanvasElement,
  camera: StreetStreamView,
  pages: readonly TerrainStreamingPage[],
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.fillStyle = "#151c29";
  ctx.fillRect(0, 0, width, height);
  ctx.font = "14px system-ui";
  ctx.textBaseline = "top";
  const margin = 10;
  const legendTop = height * 0.62;
  const step = 17;
  const limit = Math.floor((height - legendTop - margin) / step) - 1;
  const geometry = pages
    .filter((page) => page.geometry)
    .sort(
      (a, b) => Number(a.status === "Queued") - Number(b.status === "Queued") || a.rank - b.rank,
    )
    .slice(0, Math.floor(limit / 2));
  const rows = [
    ...pages.filter((page) => !page.geometry).slice(0, limit - geometry.length),
    ...geometry,
  ];
  const [east, north] = camera.eye;
  const viewHeight = legendTop - 2 * margin;
  const viewWidth = width - 2 * margin;
  // Fit the displayed bounds around the eye so close surfaces remain visible
  // even when their volumes extend behind the camera.
  let span = 1;
  for (const {
    bounds: [left, bottom, , right, top],
  } of rows)
    span = Math.max(
      span,
      east - left,
      right - east,
      ((north - bottom) * viewWidth) / viewHeight,
      ((top - north) * viewWidth) / viewHeight,
    );
  const scale = (viewWidth / 2 - margin) / span;
  const x = (u: number) => width / 2 + (u - east) * scale;
  const y = (v: number) => legendTop / 2 - (v - north) * scale;
  ctx.strokeStyle = "#657187";
  ctx.strokeRect(margin, margin, viewWidth, viewHeight);
  for (const {
    bounds: [left, bottom, , right, top],
    rank,
    status,
    geometry: queuedGeometry,
    terrainGeometry,
  } of [...rows].reverse()) {
    const color = streamingPageColors[status];
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.strokeRect(x(left), y(top), x(right) - x(left), y(bottom) - y(top));
    const tag = terrainGeometry ? `T${rank}` : queuedGeometry ? `G${rank}` : String(rank);
    ctx.fillText(tag, x(left) + 3, y(top) + 2);
  }
  ctx.fillStyle = "#f0f5ff";
  ctx.strokeStyle = "#f0f5ff";
  ctx.beginPath();
  ctx.arc(x(east), y(north), 2.5, 0, 2 * Math.PI);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x(east), y(north));
  ctx.lineTo(x(east) + 16 * Math.cos(camera.yaw), y(north) - 16 * Math.sin(camera.yaw));
  ctx.stroke();
  const caption = pages.length
    ? `Loading priority · ${Math.round(viewWidth / scale)} m across`
    : "No detail in view";
  ctx.fillText(caption, margin, legendTop);
  for (const [index, page] of rows.entries()) {
    const { bounds, rank, kind, status, geometry, terrainGeometry } = page;
    ctx.fillStyle = streamingPageColors[status];
    const distance = Math.sqrt(streetDistance(bounds, camera.eye));
    const details = page.textureStatus ? "" : ` · ${distance.toFixed(1)} m`;
    ctx.fillText(
      `${terrainGeometry ? "T" : geometry ? "G" : ""}${rank}. ${kind} · ${streamingStatusLabel(page)}${details}`,
      margin,
      legendTop + (index + 1) * step,
      viewWidth,
    );
  }
}

export function paintStreetTerrainStreamingOverlay(
  canvas: HTMLCanvasElement,
  camera: StreetStreamView,
  pages: readonly TerrainStreamingPage[],
) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!width || !height) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);
  const project = streetScreenProjector(camera);
  const labels = pages
    .filter((page) => !page.geometry)
    .slice(0, streetTerrainStreamingViewportPages)
    .flatMap((page) => {
      if (page.anchor) {
        const [x, y] = page.anchor;
        return [{ x: ((1 + x) * width) / 2, y: ((1 - y) * height) / 2, page }];
      }
      const rect = project(page.bounds);
      if (!rect) return [];
      const [left, bottom, right, top] = rect;
      const x = (Math.max(-1, left) + Math.min(1, right)) / 2;
      const y = (Math.max(-1, bottom) + Math.min(1, top)) / 2;
      return [{ x: ((1 + x) * width) / 2, y: ((1 - y) * height) / 2, page }];
    });
  ctx.font = "bold 13px system-ui";
  ctx.textBaseline = "middle";
  const occupied: { x: number; y: number; width: number }[] = [];
  const labelHeight = 20;
  for (const { x, y, page } of labels) {
    const text = `${page.rank}. ${page.kind} · ${streamingStatusLabel(page)}`;
    const labelWidth = ctx.measureText(text).width + 12;
    const left = Math.max(0, Math.min(width - labelWidth, x + 4));
    let top = Math.max(0, y - labelHeight);
    while (
      occupied.some(
        (label) =>
          left < label.x + label.width &&
          left + labelWidth > label.x &&
          top < label.y + labelHeight &&
          top + labelHeight > label.y,
      )
    )
      top += labelHeight;
    if (top + labelHeight > height) continue;
    occupied.push({ x: left, y: top, width: labelWidth });
    ctx.fillStyle = "#101725e8";
    ctx.fillRect(left, top, labelWidth, labelHeight);
    ctx.fillStyle = streamingPageColors[page.status];
    ctx.fillText(text, left + 6, top + labelHeight / 2);
  }
}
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

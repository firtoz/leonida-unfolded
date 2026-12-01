import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { asPose, bookmarkRay, type Pixel, type Point } from "./poses";

export async function pixelGrid(input: string, output: string, step: number, region?: string) {
  if (!Number.isSafeInteger(step) || step < 12) throw Error("Grid step must be at least 12 pixels");
  if (await Bun.file(output).exists()) throw Error("Choose a new grid output file");
  const source = resolve(input),
    target = resolve(output);
  const result = Bun.spawnSync(["magick", "identify", "-ping", "-format", "%w %h", source]);
  const [width, height] = result.stdout.toString().split(" ").map(Number);
  if (result.exitCode || !(width > 0 && height > 0))
    throw Error("Could not read the image dimensions");
  const crop = region ? region.split(",").map(Number) : [0, 0, width, height];
  const [left, top, w, h] = crop;
  if (
    crop.length !== 4 ||
    !crop.every(Number.isSafeInteger) ||
    left < 0 ||
    top < 0 ||
    w < 1 ||
    h < 1 ||
    left + w > width ||
    top + h > height
  ) {
    throw Error("Crop must be left,top,width,height in original-image pixels");
  }
  const draw = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">`];
  const labelSpacing = Math.ceil(34 / step) * step;
  const label = (x: number, y: number, value: number) =>
    `<text x="${x}" y="${y}" fill="#ffec71" stroke="#202020" stroke-width=".35" font-family="monospace" font-size="12">${value}</text>`;
  for (let x = Math.ceil(left / step) * step; x < left + w; x += step) {
    draw.push(`<path d="M${x} ${top}v${h}" stroke="#fff" opacity=".42"/>`);
    if (x % labelSpacing === 0) draw.push(label(x + 3, top + 13, x));
  }
  for (let y = Math.ceil(top / step) * step; y < top + h; y += step) {
    draw.push(`<path d="M${left} ${y}h${w}" stroke="#fff" opacity=".42"/>`);
    if (y - top > 18) draw.push(label(left + 3, y - 3, y));
  }
  draw.push("</svg>");
  const svg = draw.join("");
  const temporary = await mkdtemp(join(tmpdir(), "leonida-landmark-grid-"));
  try {
    const overlay = join(temporary, "grid.svg");
    await writeFile(overlay, svg);
    const compose = Bun.spawnSync(
      [
        "magick",
        source,
        "-background",
        "none",
        overlay,
        "-compose",
        "over",
        "-composite",
        "-crop",
        `${w}x${h}+${left}+${top}`,
        "+repage",
        target,
      ],
      { stderr: "inherit" },
    );
    if (compose.exitCode) throw Error("ImageMagick could not write the grid");
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

type Mesh = { vertices: Point[]; indices: number[] };
type Mark = { viewerPixel: Pixel; pixel: Pixel; holdout?: boolean };
type PickDocument = {
  time: number;
  size: Pixel;
  pose: number[];
  viewer: { size: Pixel; pose: number[] };
  meshes: Mesh[];
  marks: Mark[];
};

function difference(a: Point, b: Point): Point {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Point, b: Point): Point {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const inside = ([x, y]: Pixel, [w, h]: Pixel) =>
  Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < w && y < h;

function intersect(eye: Point, direction: Point, a: Point, b: Point, c: Point) {
  const e1 = difference(b, a),
    e2 = difference(c, a);
  const p = cross(direction, e2),
    det = dot(e1, p);
  if (Math.abs(det) < 1e-9) return Infinity;
  const t = difference(eye, a);
  const u = dot(t, p) / det;
  if (u < 0 || u > 1) return Infinity;
  const q = cross(t, e1),
    v = dot(direction, q) / det;
  if (v < 0 || u + v > 1) return Infinity;
  const distance = dot(e2, q) / det;
  return distance > 0 ? distance : Infinity;
}

export function pickLandmarks({ time, size, pose, viewer, meshes, marks }: PickDocument) {
  if (
    !Number.isFinite(time) ||
    time < 0 ||
    [size, viewer.size].some(
      (extent) => extent.length !== 2 || !extent.every((x) => Number.isFinite(x) && x > 0),
    )
  )
    throw Error("Invalid source time or image dimensions");
  const renderedPose = asPose(viewer.pose),
    seed = asPose(pose);
  for (const { vertices, indices } of meshes) {
    if (
      vertices.some((p) => p.length !== 3 || !p.every(Number.isFinite)) ||
      indices.length % 3 ||
      indices.some((index) => !Number.isSafeInteger(index) || index < 0 || index >= vertices.length)
    )
      throw Error("Mesh must contain world XYZ vertices and valid triangle indices");
  }
  const landmarks: { world: Point; pixel: Pixel; holdout: boolean }[] = [];
  const missed: Mark[] = [];
  for (const mark of marks) {
    if (!inside(mark.viewerPixel, viewer.size) || !inside(mark.pixel, size))
      throw Error("Landmark pixels must lie within their images");
    const { eye, direction } = bookmarkRay(renderedPose, viewer.size, mark.viewerPixel);
    let nearest = Infinity;
    for (const { vertices, indices } of meshes) {
      for (let i = 0; i < indices.length; i += 3) {
        nearest = Math.min(
          nearest,
          intersect(
            eye,
            direction,
            vertices[indices[i]],
            vertices[indices[i + 1]],
            vertices[indices[i + 2]],
          ),
        );
      }
    }
    if (Number.isFinite(nearest)) {
      const world = eye.map((value, axis) => value + direction[axis] * nearest) as Point;
      landmarks.push({ world, pixel: mark.pixel, holdout: !!mark.holdout });
    } else {
      missed.push(mark);
    }
  }
  return { time, size, pose: seed, landmarks, missed };
}

type NamedMesh = Pick<Mesh, "vertices"> & { name: string };

export function meshProfiles(meshes: NamedMesh[]) {
  if (!meshes.length) throw Error("Supply at least one mesh");
  // Use the major horizontal axis so the side profile exposes support count.
  const cellWidth = 450,
    cellHeight = 140,
    columns = Math.min(2, meshes.length);
  const escape = (value: string) =>
    value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const width = columns * cellWidth,
    height = Math.ceil(meshes.length / columns) * cellHeight;
  const draw = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#15212b"/>`,
  ];
  for (const [i, { name, vertices }] of meshes.entries()) {
    if (
      typeof name !== "string" ||
      vertices.length < 3 ||
      vertices.some((point) => point.length !== 3 || !point.every(Number.isFinite))
    )
      throw Error("Expected named meshes with finite world XYZ vertices");
    let cx = 0,
      cy = 0,
      bottom = Infinity,
      top = -Infinity;
    for (const [x, y, z] of vertices) {
      cx += x;
      cy += y;
      bottom = Math.min(bottom, z);
      top = Math.max(top, z);
    }
    cx /= vertices.length;
    cy /= vertices.length;
    let xx = 0,
      yy = 0,
      xy = 0;
    for (const [x, y] of vertices) {
      xx += (x - cx) ** 2;
      yy += (y - cy) ** 2;
      xy += (x - cx) * (y - cy);
    }
    const theta = Math.atan2(2 * xy, xx - yy) / 2;
    const along = ([x, y]: Point) => (x - cx) * Math.cos(theta) + (y - cy) * Math.sin(theta);
    let west = Infinity,
      east = -Infinity;
    for (const p of vertices) {
      const coordinate = along(p);
      west = Math.min(west, coordinate);
      east = Math.max(east, coordinate);
    }
    const span = east - west;
    const x = (i % columns) * cellWidth,
      y = Math.floor(i / columns) * cellHeight;
    const xScale = (cellWidth - 36) / Math.max(1, span);
    const zScale = (cellHeight - 45) / Math.max(1, top - bottom);
    const azimuth = ((-theta * 180) / Math.PI + 360) % 360;
    const zero = y + cellHeight - 16 + bottom * zScale;
    draw.push(
      `<text x="${x + 8}" y="${y + 20}" fill="#fff" font-family="monospace" font-size="12">${escape(name)}  ${span.toFixed(1)} m  normal ${azimuth.toFixed(0)}°</text>`,
    );
    if (bottom <= 0 && top >= 0)
      draw.push(`<path d="M${x} ${zero}h${cellWidth}" stroke="#3b799b"/>`);
    const points = new Set<string>();
    for (const p of vertices) {
      const px = Math.round(x + 18 + (along(p) - west) * xScale);
      const py = Math.round(y + cellHeight - 16 - (p[2] - bottom) * zScale);
      points.add(`M${px} ${py}h1`);
    }
    draw.push(`<path d="${[...points].join("")}" stroke="#c3dcea" opacity=".62"/>`);
  }
  return draw.join("") + "</svg>";
}

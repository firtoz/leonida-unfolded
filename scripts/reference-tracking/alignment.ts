const panelWidth = 192;
const panelHeight = 108;

export type ComparisonLayout = "stacked" | "side-by-side";
const minimumGradient = 44;
const gradientScale = 140;
const sampleInsetX = 14;
const sampleTop = 20;
const sampleBottom = 83;
const searchRadiusX = 76;
const searchRadiusY = 14;
const searchStep = 2;

type Mask = readonly [left: number, top: number, width: number, height: number];
type Shift = { dx: number; dy: number; score: number };

function edges(image: Uint8Array) {
  const x = new Float32Array(image.length);
  const y = new Float32Array(image.length);
  const weight = new Float32Array(image.length);
  for (let row = 2; row < panelHeight - 2; row++) {
    for (let col = 2; col < panelWidth - 2; col++) {
      const i = row * panelWidth + col;
      const horizontal =
        2 * (image[i + 2] - image[i - 2]) +
        image[i - panelWidth + 2] -
        image[i - panelWidth - 2] +
        image[i + panelWidth + 2] -
        image[i + panelWidth - 2];
      const vertical =
        2 * (image[i + 2 * panelWidth] - image[i - 2 * panelWidth]) +
        image[i - 1 + 2 * panelWidth] -
        image[i - 1 - 2 * panelWidth] +
        image[i + 1 + 2 * panelWidth] -
        image[i + 1 - 2 * panelWidth];
      const magnitude = Math.hypot(horizontal, vertical);
      if (magnitude < minimumGradient) continue;
      x[i] = horizontal / magnitude;
      y[i] = vertical / magnitude;
      weight[i] = Math.min(2, magnitude / gradientScale);
    }
  }
  return { x, y, weight };
}

function samplePoints(masks: readonly Mask[]) {
  const points: [number, number][] = [];
  for (let y = sampleTop; y < sampleBottom; y += searchStep) {
    for (let x = sampleInsetX; x < panelWidth - sampleInsetX; x += searchStep) {
      const outsideMasks = masks.every(
        ([left, top, width, height]) =>
          x < left * panelWidth ||
          x >= (left + width) * panelWidth ||
          y < top * panelHeight ||
          y >= (top + height) * panelHeight,
      );
      if (outsideMasks) points.push([x, y]);
    }
  }
  if (!points.length) throw Error("The exclusion masks cover the alignment sample area");
  return points;
}

function compare(source: Uint8Array, viewer: Uint8Array, points: readonly [number, number][]) {
  const a = edges(source);
  const b = edges(viewer);
  function score(dx: number, dy: number) {
    let aligned = 0;
    let sourceEnergy = 0;
    let viewerEnergy = 0;
    let overlap = 0;
    for (const [x, y] of points) {
      const col = x + dx;
      const row = y + dy;
      if (col < 2 || col >= panelWidth - 2 || row < 2 || row >= panelHeight - 2) continue;
      const i = y * panelWidth + x;
      const j = row * panelWidth + col;
      const u = a.weight[i];
      const v = b.weight[j];
      const direction = a.x[i] * b.x[j] + a.y[i] * b.y[j];
      aligned += u * v * (0.25 + 0.75 * direction * direction);
      sourceEnergy += u * u;
      viewerEnergy += v * v;
      overlap++;
    }
    return (
      (aligned / Math.sqrt(Math.max(1, sourceEnergy * viewerEnergy))) *
      (overlap / points.length) ** 0.35
    );
  }
  const atPose = score(0, 0);
  let best: Shift = { dx: 0, dy: 0, score: atPose };
  for (let dy = -searchRadiusY; dy <= searchRadiusY; dy += searchStep) {
    for (let dx = -searchRadiusX; dx <= searchRadiusX; dx += searchStep) {
      const current = score(dx, dy);
      if (current > best.score) best = { dx, dy, score: current };
    }
  }
  return { atPose, best, improvement: best.score - atPose };
}

export async function alignmentAudit(
  video: string,
  start: number,
  fps: number,
  masks: readonly Mask[],
  layout: ComparisonLayout,
) {
  const points = samplePoints(masks);
  const scale = `scale=${panelWidth}:${panelHeight * 2}:flags=area,format=gray`;
  const filter =
    layout === "side-by-side"
      ? `[0:v]split=2[a][b];[a]crop=iw/2:ih:0:0[left];[b]crop=iw/2:ih:iw/2:0[right];[left][right]vstack,${scale}[out]`
      : `[0:v]${scale}[out]`;
  const decoder = Bun.spawn(
    [
      "ffmpeg",
      "-nostdin",
      "-v",
      "error",
      "-threads",
      "2",
      "-i",
      video,
      "-filter_complex_threads",
      "2",
      "-filter_complex",
      filter,
      "-map",
      "[out]",
      "-fps_mode",
      "passthrough",
      "-f",
      "rawvideo",
      "pipe:1",
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  const pixelsPerPanel = panelWidth * panelHeight;
  const frame = new Uint8Array(2 * pixelsPerPanel);
  const rows: ({ time: number } & ReturnType<typeof compare>)[] = [];
  let filled = 0;
  for await (const chunk of decoder.stdout) {
    for (let offset = 0; offset < chunk.length;) {
      const bytes = Math.min(chunk.length - offset, frame.length - filled);
      frame.set(chunk.subarray(offset, offset + bytes), filled);
      offset += bytes;
      filled += bytes;
      if (filled !== frame.length) continue;
      rows.push({
        time: start + rows.length / fps,
        ...compare(frame.subarray(0, pixelsPerPanel), frame.subarray(pixelsPerPanel), points),
      });
      filled = 0;
    }
  }
  if ((await decoder.exited) !== 0 || filled || !rows.length)
    throw Error("Unable to decode the full comparison video");
  return { panelSize: [panelWidth, panelHeight], rows };
}

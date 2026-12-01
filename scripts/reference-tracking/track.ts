import { spawn, type ChildProcess } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { alignmentAudit, type ComparisonLayout } from "./alignment";
import { meshProfiles, pickLandmarks, pixelGrid } from "./landmarks";
import { trackSkyHeading } from "./sky-heading";
import { stitchTracks } from "./stitch";
import {
  fit,
  localize,
  trackLandmarks,
  type Anchor,
  type LandmarkAnchor,
  type Sample,
} from "./poses";

const help = `Usage: bun scripts/reference-tracking/track.ts COMMAND ...

  survey VIDEO OUTPUT [--start SECONDS] [--end SECONDS] [--fps 10] [--width 640]
  fit VIDEO OUTPUT --anchors ANCHORS.json [same options as survey]
  grid IMAGE OUTPUT [--step 32] [--crop LEFT,TOP,WIDTH,HEIGHT]
  profile NAMED_MESHES.json OUTPUT.svg
  pick MARKS_AND_MESHES.json OUTPUT
  anchor LANDMARKS.json OUTPUT
  landmark-track VIDEO OUTPUT --landmarks FILE --start SECONDS --end SECONDS [--fps 20]
  replay TRACK.jsonl OUTPUT --start SECONDS --end SECONDS
  stitch MANIFEST.json OUTPUT
  compare VIDEO FRAME_PATTERN OUTPUT --start SECONDS [--fps 20] [--layout side-by-side]
  audit COMPARISON.mp4 OUTPUT.json --start SECONDS --fps RATE [--layout side-by-side]
    [--exclude LEFT,TOP,WIDTH,HEIGHT]
  sky-heading VIDEO OUTPUT.json --start SECONDS --end SECONDS --heading DEGREES --vfov DEGREES

Survey and fit accept repeatable --exclude LEFT,TOP,WIDTH,HEIGHT masks in normalized
source coordinates and --worker FILE to reuse a compiled optical flow helper.
`;

function run(args: string[], capture = false) {
  const result = Bun.spawnSync(args, { stdout: capture ? "pipe" : "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw Error(`${args[0]} failed with exit code ${result.exitCode}`);
  return result.stdout?.toString() ?? "";
}

function videoInfo(path: string) {
  const data = JSON.parse(
    run(
      [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height:format=duration",
        "-of",
        "json",
        path,
      ],
      true,
    ),
  );
  const stream = data.streams?.[0];
  const duration = Number(data.format?.duration);
  if (!(stream?.width && stream?.height && Number.isFinite(duration) && duration > 0))
    throw Error("Expected a local video with a known duration and dimensions");
  return { width: Number(stream.width), height: Number(stream.height), duration };
}

function normalizedMask(value: string) {
  const dimensions = value.split(",").map(Number);
  const [left, top, w, h] = dimensions;
  if (
    dimensions.length !== 4 ||
    !dimensions.every(Number.isFinite) ||
    left < 0 ||
    top < 0 ||
    w <= 0 ||
    h <= 0 ||
    left + w > 1 ||
    top + h > 1
  )
    throw Error("Mask must be normalized left,top,width,height inside the video");
  return [left, top, w, h] as const;
}

function maskPixels(value: string, width: number, height: number) {
  const [left, top, w, h] = normalizedMask(value);
  const x = Math.round(left * width),
    y = Math.round(top * height);
  return [x, y, Math.round((left + w) * width) - x, Math.round((top + h) * height) - y].map(String);
}

async function* observations(
  lines: AsyncIterable<string>,
  start: number,
  fps: number,
  direction = 1,
) {
  for await (const line of lines) {
    const fields = line.split(" ").map(Number);
    const [frame, surviving, imageChange, cut] = fields;
    const points = new Map<number, [number, number]>();
    for (let i = 4; i < fields.length; i += 3)
      points.set(fields[i], [fields[i + 1], fields[i + 2]]);
    const sample: Sample = {
      frame,
      time: start + (direction * frame) / fps,
      features: points.size,
      surviving,
      imageChange,
      possibleCut: cut !== 0,
    };
    yield { sample, points };
  }
}

async function* survey(rows: ReturnType<typeof observations>) {
  for await (const { sample } of rows) yield sample;
}

function completion(process: ChildProcess) {
  const ended = once(process, "close").then(([code, signal]) => {
    if (code !== 0) throw Error(`${process.spawnfile} failed (${code ?? signal})`);
  });
  // Register before reading to avoid an early process error becoming unhandled.
  void ended.catch(() => {});
  return ended;
}

type VideoWindow = {
  video: string;
  start: number;
  end: number;
  fps: number;
  width: number;
  height: number;
  masks: string[];
};

async function decodeObservations<T>(
  options: VideoWindow,
  workerPath: string,
  read: (rows: ReturnType<typeof observations>) => Promise<T>,
  frameLimit?: number,
  seeds?: string,
  reverse = false,
) {
  const { start, end, fps, video, width, height } = options;
  const scale = `fps=fps=${fps}:start_time=0:round=up,scale=${width}:${height}:flags=area,format=gray`;
  const filter = frameLimit
    ? `${scale},trim=end_frame=${frameLimit}${reverse ? ",reverse" : ""}`
    : scale;
  const masks = options.masks.flatMap((mask) => maskPixels(mask, width, height));
  const command = [
    "ffmpeg",
    "-nostdin",
    "-v",
    "error",
    "-threads",
    "2",
    "-filter_threads",
    "2",
    "-ss",
    String(start),
    "-noautorotate",
    "-i",
    video,
    "-map",
    "0:v:0",
    ...(frameLimit ? [] : ["-t", String(end - start)]),
    "-an",
    "-sn",
    "-dn",
    "-vf",
    filter,
    "-c:v",
    "rawvideo",
    "-threads",
    "1",
    "-f",
    "rawvideo",
    "pipe:1",
  ];
  const pipeline =
    'set -o pipefail; worker="$1"; count="$2"; shift 2; params=("${@:1:count}"); shift "$count"; "$@" | "$worker" "${params[@]}"';
  const workerArgs = [
    String(width),
    String(height),
    ...(seeds ? ["--seeds", seeds] : []),
    ...masks,
  ];
  const worker = spawn(
    "bash",
    [
      "-c",
      pipeline,
      "reference-tracking",
      resolve(workerPath),
      String(workerArgs.length),
      ...workerArgs,
      ...command,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const tracked = completion(worker);
  const lines = createInterface({ input: worker.stdout! });
  const firstTime = reverse ? start + (frameLimit! - 1) / fps : start;
  try {
    const result = await read(observations(lines, firstTime, fps, reverse ? -1 : 1));
    await tracked;
    return result;
  } finally {
    lines.close();
    if (worker.exitCode === null) {
      worker.stdout?.destroy();
      worker.kill();
    }
  }
}

async function withWorker<T>(
  prebuilt: string | undefined,
  read: (path: string, folder: string) => Promise<T>,
) {
  const folder = await mkdtemp(join(tmpdir(), "leonida-track-"));
  try {
    const workerPath = prebuilt ?? join(folder, "features");
    if (!prebuilt) run(["bash", join(import.meta.dir, "build-features.sh"), workerPath]);
    return await read(workerPath, folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function processVideo(
  options: VideoWindow & {
    output: string;
    anchors?: Anchor[];
    worker?: string;
    maxUnanchored: number;
  },
) {
  await withWorker(options.worker, (workerPath) =>
    decodeObservations(options, workerPath, async (rows) => {
      const stream = createWriteStream(options.output, { flags: "wx" });
      const closed = once(stream, "close");
      void closed.catch(() => {});
      try {
        await once(stream, "open");
        let count = 0;
        for await (const row of options.anchors
          ? fit(rows, options.anchors, options)
          : survey(rows)) {
          if (!stream.write(JSON.stringify(row) + "\n")) await once(stream, "drain");
          count++;
        }
        if (!count) throw Error("No source frames decoded");
      } finally {
        stream.end();
        await closed;
      }
    }),
  );
}

const maxReverseLandmarkBytes = 192 * 1024 ** 2;

async function processLandmarkVideo(
  options: VideoWindow & { output: string; worker?: string },
  anchor: LandmarkAnchor,
  limits: { fitPixels: number; holdoutPixels: number },
) {
  if (await Bun.file(options.output).exists()) throw Error("Choose a new landmark track output");
  const { start, end, fps, width, height } = options;
  const anchorFrame = Math.round((anchor.time - start) * fps);
  if (
    !Number.isFinite(anchor.time) ||
    anchor.time < start ||
    anchor.time >= end ||
    Math.abs(start + anchorFrame / fps - anchor.time) > 1e-5
  )
    throw Error("Anchor time must match a frame on the requested sample grid");
  if (
    !limits.fitPixels ||
    !limits.holdoutPixels ||
    !Object.values(limits).every((x) => Number.isFinite(x) && x > 0)
  )
    throw Error("Reprojection limits must be finite and positive");
  if ((anchorFrame + 1) * width * height > maxReverseLandmarkBytes)
    throw Error("Reverse scan exceeds the memory allowance. Shorten the pre-anchor window");
  if (
    anchor.landmarks.length > 360 ||
    anchor.landmarks.some(({ pixel: [x, y] }) => x < 0 || x >= width || y < 0 || y >= height)
  )
    throw Error("Landmark seed pixels must fit inside the reference frame");
  localize({ ...anchor, fixedFov: true });
  await withWorker(options.worker, async (workerPath, folder) => {
    const seeds = join(folder, "seeds.tsv");
    await writeFile(
      seeds,
      anchor.landmarks.map(({ pixel }, i) => `${i} ${pixel[0]} ${pixel[1]}\n`).join(""),
    );
    const track = (rows: ReturnType<typeof observations>) =>
      Array.fromAsync(trackLandmarks(rows, anchor, limits));
    const before = anchorFrame
      ? await decodeObservations(options, workerPath, track, anchorFrame + 1, seeds, true)
      : [];
    if (anchorFrame && before.length !== anchorFrame + 1)
      throw Error("Source did not provide all frames through the reverse anchor");
    const forwardCount = Math.ceil((end - anchor.time) * fps - 1e-6);
    const after = await decodeObservations(
      { ...options, start: anchor.time },
      workerPath,
      track,
      forwardCount,
      seeds,
    );
    if (!after.length || after[0].status !== "anchor")
      throw Error("Landmarks did not fit at the supplied anchor time");
    const combined = before.reverse().slice(0, -1).concat(after);
    await writeFile(
      options.output,
      combined.map((row, frame) => JSON.stringify({ ...row, frame }) + "\n").join(""),
      { flag: "wx" },
    );
  });
}

function compare(
  video: string,
  frames: string,
  output: string,
  start: number,
  fps: number,
  width: number,
  height: number,
  first: number,
  layout: ComparisonLayout,
) {
  const stack = layout === "side-by-side" ? "hstack" : "vstack";
  run([
    "ffmpeg",
    "-nostdin",
    "-v",
    "error",
    "-threads",
    "2",
    "-ss",
    String(start),
    "-i",
    video,
    "-framerate",
    String(fps),
    "-start_number",
    String(first),
    "-i",
    frames,
    "-filter_complex_threads",
    "2",
    "-filter_complex",
    `[0:v]fps=fps=${fps}:start_time=0:round=up,scale=${width}:${height},setsar=1[a];` +
      `[1:v]scale=${width}:${height},setsar=1[b];[a][b]${stack}=shortest=1[v]`,
    "-map",
    "[v]",
    "-an",
    "-r",
    String(fps),
    "-fps_mode",
    "cfr",
    "-c:v",
    "libx264",
    "-threads",
    "4",
    "-crf",
    "17",
    "-movflags",
    "+faststart",
    "-n",
    output,
  ]);
}

async function replay(input: string, output: string, start: number, end: number) {
  if (start > end) throw Error("Start must come before end");
  const chosen: {
    frame: number;
    time: number;
    pose?: number[];
    possibleCut: boolean;
    status?: string;
  }[] = [];
  const lines = createInterface({ input: createReadStream(input) });
  for await (const line of lines) {
    const row = JSON.parse(line);
    if (row.time >= start - 1e-6 && row.time <= end + 1e-6) chosen.push(row);
  }
  if (!chosen.length) throw Error("No track samples in range");
  if (
    chosen.some((row, i) => !row.pose || (row.possibleCut && (i !== 0 || row.status !== "anchor")))
  )
    throw Error("Replay range crosses an unsupported sample or possible cut");
  if (chosen.some((row, i) => i > 0 && row.frame !== chosen[i - 1].frame + 1))
    throw Error("Replay range is missing source samples");
  await jsonOutput(
    output,
    chosen.map(({ time, pose }, i) => ({
      id: `frame-${String(i).padStart(5, "0")}`,
      time,
      pose,
    })),
  );
}

async function stitch(manifest: string, output: string) {
  const settings: {
    start: number;
    end: number;
    fps: number;
    segments: { first: number; last: number; track: string }[];
  } = JSON.parse(await readFile(manifest, "utf8"));
  const root = dirname(resolve(manifest));
  const tracks = new Map<string, Promise<string>>();
  const segments = await Promise.all(
    settings.segments.map(async (segment) => {
      const path = resolve(root, segment.track);
      if (!tracks.has(path)) tracks.set(path, readFile(path, "utf8"));
      const data = await tracks.get(path)!;
      const rows = data
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      return { ...segment, rows };
    }),
  );
  await jsonOutput(output, stitchTracks(settings, segments));
}

function jsonOutput(path: string, value: unknown) {
  return writeFile(path, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
}

async function main() {
  const [command, ...args] = Bun.argv.slice(2);
  if (!command || [command, ...args].includes("--help")) {
    console.log(help);
    return;
  }
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      start: { type: "string" },
      crop: { type: "string" },
      step: { type: "string" },
      end: { type: "string" },
      fps: { type: "string" },
      heading: { type: "string" },
      vfov: { type: "string" },
      anchors: { type: "string" },
      landmarks: { type: "string" },
      "fit-limit": { type: "string" },
      "holdout-limit": { type: "string" },
      width: { type: "string" },
      height: { type: "string" },
      layout: { type: "string" },
      worker: { type: "string" },
      first: { type: "string" },
      "max-unanchored": { type: "string" },
      exclude: { type: "string", multiple: true },
    },
  });
  const [input, second, third] = positionals;
  if (!input || !second || positionals.length !== (command === "compare" ? 3 : 2))
    throw Error(help);
  if (command === "grid") {
    await pixelGrid(input, second, Number(values.step ?? 32), values.crop);
    return;
  }
  if (command === "profile") {
    await writeFile(second, meshProfiles(JSON.parse(await readFile(input, "utf8"))), {
      flag: "wx",
    });
    return;
  }
  if (command === "pick") {
    await jsonOutput(second, pickLandmarks(JSON.parse(await readFile(input, "utf8"))));
    return;
  }
  if (command === "anchor") {
    await jsonOutput(second, localize(JSON.parse(await readFile(input, "utf8"))));
    return;
  }
  const start = Number(values.start ?? 0),
    end = Number(values.end ?? Infinity);
  const fps = Number(
    values.fps ?? (command === "compare" || command === "landmark-track" ? 20 : 10),
  );
  if (
    !Number.isFinite(start) ||
    start < 0 ||
    Number.isNaN(end) ||
    !Number.isFinite(fps) ||
    (command !== "compare" && command !== "audit" && !Number.isInteger(fps)) ||
    fps <= 0
  )
    throw Error("Invalid time range or sample rate");
  if (command === "stitch") {
    await stitch(input, second);
    return;
  }
  if (command === "replay") {
    await replay(input, second, start, end);
    return;
  }
  const layout = values.layout ?? "stacked";
  if (layout !== "stacked" && layout !== "side-by-side")
    throw Error("Expected --layout stacked or side-by-side");
  if (command === "compare") {
    compare(
      input,
      second,
      third,
      start,
      fps,
      Number(values.width ?? 1280),
      Number(values.height ?? 720),
      Number(values.first ?? 0),
      layout,
    );
    return;
  }
  if (command === "audit") {
    if (values.fps === undefined) throw Error("Supply the comparison video's sample rate");
    await jsonOutput(
      second,
      await alignmentAudit(input, start, fps, (values.exclude ?? []).map(normalizedMask), layout),
    );
    return;
  }
  if (!["fit", "survey", "landmark-track", "sky-heading"].includes(command)) throw Error(help);
  const info = videoInfo(input);
  let landmarkAnchor: LandmarkAnchor | undefined;
  if (command === "landmark-track") {
    if (!values.landmarks || !Number.isFinite(end))
      throw Error("Landmark tracking requires --landmarks and --end");
    landmarkAnchor = JSON.parse(await readFile(values.landmarks, "utf8"));
  }
  const width = landmarkAnchor?.size[0] ?? Number(values.width ?? 640),
    height = landmarkAnchor?.size[1] ?? Math.round((info.height * width) / info.width / 2) * 2;
  const maxUnanchored = Number(values["max-unanchored"] ?? 12);
  if (
    start >= Math.min(end, info.duration) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 80 ||
    width > 3840 ||
    height < 80 ||
    height > 2160 ||
    !Number.isFinite(maxUnanchored) ||
    maxUnanchored <= 0
  )
    throw Error("Invalid time range or analysis size");
  if (landmarkAnchor) {
    await processLandmarkVideo(
      {
        video: input,
        output: second,
        worker: values.worker,
        masks: values.exclude ?? [],
        start,
        end: Math.min(end, info.duration),
        fps,
        width,
        height,
      },
      landmarkAnchor,
      {
        fitPixels: Number(values["fit-limit"] ?? 5),
        holdoutPixels: Number(values["holdout-limit"] ?? 9),
      },
    );
    return;
  }
  if (command === "sky-heading") {
    if (
      values.heading === undefined ||
      values.vfov === undefined ||
      !Number.isFinite(end) ||
      !values.exclude?.length
    )
      throw Error(
        "Sky heading requires --heading, --vfov, --end and --exclude masks over non-sky areas",
      );
    const rows = await withWorker(values.worker, (workerPath) =>
      decodeObservations(
        {
          video: input,
          start,
          end: Math.min(end, info.duration),
          fps,
          width,
          height,
          masks: values.exclude!,
        },
        workerPath,
        (observations) =>
          trackSkyHeading(observations, {
            size: [width, height],
            heading: Number(values.heading),
            fov: Number(values.vfov),
          }),
      ),
    );
    await jsonOutput(second, rows);
    return;
  }
  let anchors: Anchor[] | undefined;
  if (command === "fit") {
    if (!values.anchors) throw Error("Fit requires --anchors");
    const data = JSON.parse(await readFile(values.anchors, "utf8"));
    anchors = Array.isArray(data) ? data : data?.anchors;
    if (!Array.isArray(anchors)) throw Error("Expected an array of anchors");
  }
  await processVideo({
    video: input,
    output: second,
    anchors,
    worker: values.worker,
    masks: values.exclude ?? [],
    start,
    end: Math.min(end, info.duration),
    fps,
    width,
    height,
    maxUnanchored,
  });
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

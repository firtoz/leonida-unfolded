import { readFile, writeFile } from "node:fs/promises";
import { asPose, type Anchor } from "./poses";
import { stitchTracks, timeEpsilon, type TrackRow } from "./stitch";

const wrapHeading = (value: number) => ((value % 360) + 360) % 360;
const shortestTurn = (value: number) => wrapHeading(value + 180) - 180;

export function correctDraft(
  draft: TrackRow[],
  anchors: Anchor[],
  draftFps: number,
  outputFps: number,
) {
  if (anchors.length < 2) throw Error("Supply two or more landmarks within one continuous shot");
  const stride = draftFps / outputFps;
  if (
    !Number.isSafeInteger(outputFps) ||
    outputFps <= 0 ||
    !Number.isSafeInteger(stride) ||
    stride < 1
  )
    throw Error("Output FPS must be a positive integer divisor of the draft FPS");
  const start = anchors[0].time;
  const end = anchors[anchors.length - 1].time;
  const samples = stitchTracks({ start, end, fps: draftFps }, [
    { first: start, last: end, rows: draft },
  ]);
  if ((samples.length - 1) % stride !== 0) throw Error("Final anchor must be on the output grid");

  let previousFrame = -1;
  const corrections = anchors.map((anchor) => {
    const frame = Math.round((anchor.time - start) * draftFps);
    const sample = samples[frame];
    if (!sample || Math.abs(sample.time - anchor.time) > timeEpsilon || frame <= previousFrame)
      throw Error("Anchors must be in ascending order on the draft grid");
    previousFrame = frame;
    const pose = asPose(anchor.pose);
    const delta = pose.map((component, i) => component - sample.pose[i]);
    delta[3] = shortestTurn(delta[3]);
    return { frame, pose, delta };
  });

  let next = 1;
  return samples
    .filter((_, frame) => frame % stride === 0)
    .map(({ time, pose }, i) => {
      const frame = i * stride;
      while (frame > corrections[next].frame) next++;
      const before = corrections[next - 1];
      const after = corrections[next];
      const exact = frame === before.frame ? before : frame === after.frame ? after : undefined;
      const t = (frame - before.frame) / (after.frame - before.frame);
      const corrected =
        exact?.pose ??
        asPose(
          pose.map((value, axis) => {
            const change = after.delta[axis] - before.delta[axis];
            const result =
              value + before.delta[axis] + t * (axis === 3 ? shortestTurn(change) : change);
            return axis === 3 ? wrapHeading(result) : result;
          }),
        );
      return {
        id: `frame-${String(i).padStart(5, "0")}`,
        time,
        pose: corrected,
        provenance: exact ? "landmark pose" : "interpolated correction",
      };
    });
}

if (import.meta.main) {
  const [draft, anchors, output, draftFps, outputFps] = Bun.argv.slice(2);
  if (!outputFps)
    throw Error(
      "Usage: bun correct-draft.ts DRAFT.json ANCHORS.json OUTPUT.json DRAFT_FPS OUTPUT_FPS",
    );
  const [draftRows, anchorRows] = await Promise.all([
    readFile(draft, "utf8").then(JSON.parse),
    readFile(anchors, "utf8").then(JSON.parse),
  ]);
  const rows = correctDraft(draftRows, anchorRows, Number(draftFps), Number(outputFps));
  await writeFile(output, JSON.stringify(rows, null, 2) + "\n", { flag: "wx" });
}

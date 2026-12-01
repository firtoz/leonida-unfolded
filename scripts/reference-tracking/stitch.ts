import { asPose, type Pose } from "./poses";

export type TrackRow = { time: number; pose?: number[]; status?: string; possibleCut?: boolean };
export type Segment = { first: number; last: number; rows: Iterable<TrackRow> };

export const timeEpsilon = 1e-6;

export function stitchTracks(
  { start, end, fps }: { start: number; end: number; fps: number },
  segments: Segment[],
) {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < start ||
    !Number.isSafeInteger(fps) ||
    fps <= 0
  )
    throw Error("Invalid stitch time range or frame rate");
  const endFrame = Math.round((end - start) * fps);
  if (Math.abs(start + endFrame / fps - end) > timeEpsilon)
    throw Error("Stitch end must be on the requested time grid");

  const poses = new Map<number, Pose>();
  for (const { first, last, rows } of segments) {
    if (
      !Number.isFinite(first) ||
      !Number.isFinite(last) ||
      first < start ||
      last > end ||
      first > last
    )
      throw Error("Segment bounds must be within the stitch range");
    for (const row of rows) {
      if (!Number.isFinite(row.time)) throw Error("Invalid sample time in track");
      if (row.time < first - timeEpsilon || row.time > last + timeEpsilon) continue;
      const frame = Math.round((row.time - start) * fps);
      if (Math.abs(start + frame / fps - row.time) > timeEpsilon) continue;
      if (
        !row.pose ||
        row.status === "untracked" ||
        (row.possibleCut && (frame !== 0 || row.status !== "anchor"))
      )
        throw Error(`Unsupported sample at ${row.time.toFixed(6)} s`);
      if (poses.has(frame)) throw Error(`Overlapping segment at ${row.time.toFixed(6)} s`);
      poses.set(frame, asPose(row.pose));
    }
  }
  const stitched = [];
  for (let frame = 0; frame <= endFrame; frame++) {
    const time = start + frame / fps;
    const pose = poses.get(frame);
    if (!pose) throw Error(`Missing sample at ${time.toFixed(6)} s`);
    stitched.push({ id: `frame-${String(frame).padStart(5, "0")}`, time, pose });
  }
  return stitched;
}

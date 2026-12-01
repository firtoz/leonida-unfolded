import { expect, test } from "bun:test";
import { correctDraft } from "../scripts/reference-tracking/correct-draft";
import { pickLandmarks } from "../scripts/reference-tracking/landmarks";
import { fit, localize, trackLandmarks } from "../scripts/reference-tracking/poses";
import { trackSkyHeading } from "../scripts/reference-tracking/sky-heading";
import { stitchTracks } from "../scripts/reference-tracking/stitch";

const width = 640;
const height = 360;
const verticalFov = 60;
const focal = height / 2 / Math.tan(Math.PI / 6);
const world = Array.from(
  { length: 70 },
  (_, i) =>
    [((i % 10) - 4.5) * 0.9, 6 + ((i * 7) % 13) * 0.35, Math.floor(i / 10) * 0.8] as [
      number,
      number,
      number,
    ],
);
const pose = (x: number) => [x, 0, 1.38, 0, 0, verticalFov, 0];
const pixel = (point: [number, number, number], x: number): [number, number] => [
  width / 2 + (focal * (point[0] - x)) / point[1],
  height / 2 - (focal * (point[2] - 3)) / point[1],
];

test("draft corrections preserve the rapid turn between sparse anchors", () => {
  const draft = [350, 351, 10, 80, 81].map((heading, i) => ({
    time: i / 4,
    pose: [i, 0, 1.38, heading, 0, verticalFov, 0],
  }));
  const anchors = [
    { time: 0, pose: [1, 0, 1.38, 355, 0, verticalFov, 0] },
    { time: 1, pose: [7, 0, 1.38, 96, 0, verticalFov, 0] },
  ];
  const corrected = correctDraft(draft, anchors, 4, 2);
  expect(corrected.map((row) => row.provenance)).toEqual([
    "landmark pose",
    "interpolated correction",
    "landmark pose",
  ]);
  expect(corrected[0].pose).toEqual(anchors[0].pose);
  expect(corrected[2].pose).toEqual(anchors[1].pose);
  expect(corrected[1].pose[0]).toBe(4);
  expect(corrected[1].pose[3]).toBe(20);
  expect(() =>
    correctDraft(
      draft.filter((row) => row.time !== 0.25),
      anchors,
      4,
      2,
    ),
  ).toThrow("Missing");
  expect(() =>
    correctDraft(
      draft.map((row) => ({ ...row, possibleCut: row.time === 0.25 })),
      anchors,
      4,
      2,
    ),
  ).toThrow("Unsupported");
});

test("sky heading follows yaw across north and stops at a cut", async () => {
  async function* observations() {
    const rays = Array.from({ length: 36 }, (_, i) => [
      ((i % 9) - 4) * 0.08,
      0.15 + Math.floor(i / 9) * 0.06,
      1,
    ]);
    for (let frame = 0; frame < 7; frame++) {
      const yaw = (frame * 5 * Math.PI) / 180;
      const points = new Map(
        rays.map(([x, y, z], i) => {
          const depth = x * Math.sin(yaw) + z * Math.cos(yaw);
          return [
            i,
            [
              width / 2 + (focal * (x * Math.cos(yaw) - z * Math.sin(yaw))) / depth,
              height / 2 - (focal * y) / depth,
            ] as [number, number],
          ];
        }),
      );
      yield {
        sample: {
          frame,
          time: frame / 10,
          features: points.size,
          surviving: points.size,
          imageChange: 0,
          possibleCut: frame === 5,
        },
        points,
      };
    }
  }
  const rows = await trackSkyHeading(observations(), {
    size: [width, height],
    heading: 350,
    fov: verticalFov,
  });
  expect(rows[0].status).toBe("anchor");
  expect(rows[4].heading).toBeCloseTo(10, 0);
  expect(rows[5].status).toBe("cut");
  expect(rows[6].heading).toBeUndefined();
});

test("reference tracking requires new world anchors after a cut", async () => {
  async function* source() {
    for (let frame = 0; frame < 14; frame++) {
      const time = frame / 10;
      const points = new Map(
        world.map((point, i) => [frame < 8 ? i : i + world.length, pixel(point, time)]),
      );
      yield {
        sample: {
          frame,
          time,
          features: points.size,
          surviving: points.size,
          imageChange: 0,
          possibleCut: frame === 8,
        },
        points,
      };
    }
  }
  const rows = await Array.fromAsync(
    fit(
      source(),
      [
        { time: 0, pose: pose(0) },
        { time: 0.3, pose: pose(0.3) },
        { time: 0.9, pose: pose(0.9) },
        { time: 1.2, pose: pose(1.2) },
      ],
      { start: 0, end: 1.4, fps: 10, width, height, maxUnanchored: 2 },
    ),
  );
  expect(rows[6].status).toBe("propagated");
  expect(rows[6].pose?.[0]).toBeCloseTo(0.6, 1);
  expect(rows[8].pose).toBeUndefined();
  expect(rows[8].reason).toBe("needs_anchor");
  expect(rows[13].status).toBe("propagated");
  expect(rows[13].pose?.[0]).toBeCloseTo(1.3, 1);
});

test("landmark refinement checks points held out from the camera solve", () => {
  const landmarks = world.map((point, i) => ({
    world: point,
    pixel: pixel(point, 0.4),
    holdout: i % 5 === 0,
  }));
  const fitted = localize({ time: 2, pose: pose(0.15), size: [width, height], landmarks });
  expect(fitted.pose[0]).toBeCloseTo(0.4, 2);
  expect(fitted.holdoutMedianPixels).toBeLessThan(0.1);
});

test("landmark fits preserve explicitly fixed elevation and roll", () => {
  const angle = (6 * Math.PI) / 180;
  const landmarks = world.map((point, i) => {
    const horizontal = (focal * (point[0] - 0.4)) / point[1];
    const vertical = (-focal * (point[2] - 3.25)) / point[1];
    return {
      world: point,
      pixel: [
        width / 2 + horizontal * Math.cos(angle) - vertical * Math.sin(angle),
        height / 2 + horizontal * Math.sin(angle) + vertical * Math.cos(angle),
      ] as [number, number],
      holdout: i % 5 === 0,
    };
  });
  const start = pose(0.15);
  const document = { time: 2, pose: start, size: [width, height] as [number, number], landmarks };
  const unconstrained = localize({ ...document, fixedFov: true });
  const constrained = localize({
    ...document,
    fixedFov: true,
    fixedElevation: true,
    fixedRoll: true,
  });
  expect(unconstrained.pose[2]).toBeCloseTo(1.63, 1);
  expect(unconstrained.pose[6]).toBeCloseTo(6, 1);
  expect(constrained.pose[2]).toBe(start[2]);
  expect(constrained.pose[6]).toBe(start[6]);
  expect(constrained.holdoutMedianPixels).toBeGreaterThan(unconstrained.holdoutMedianPixels);
});

test("pixel picking keeps the foreground hit and reports source landmarks with no mesh hit", () => {
  const mesh = (distance: number) => ({
    vertices: [
      [-1, distance, 2],
      [1, distance, 2],
      [0, distance, 4],
    ] as [number, number, number][],
    indices: [0, 1, 2],
  });
  const selected = pickLandmarks({
    time: 4,
    size: [width, height],
    pose: pose(0),
    viewer: { size: [width, height], pose: pose(0) },
    meshes: [mesh(20), mesh(10)],
    marks: [
      { viewerPixel: [width / 2, height / 2], pixel: [101, 209], holdout: true },
      { viewerPixel: [width - 10, height / 2], pixel: [201, 209] },
    ],
  });
  expect(selected.landmarks).toEqual([{ world: [0, 10, 3], pixel: [101, 209], holdout: true }]);
  expect(selected.missed).toHaveLength(1);
});

test("fixed-world landmark tracking keeps its lens and drops old points at cuts", async () => {
  const landmarks = world.map((point, i) => ({
    world: point,
    pixel: pixel(point, 0),
    holdout: i % 5 === 0,
  }));
  async function* source() {
    for (let frame = 0; frame < 4; frame++) {
      const points = new Map(world.map((point, i) => [i, pixel(point, frame / 10)]));
      yield {
        sample: {
          frame,
          time: frame / 10,
          features: points.size,
          surviving: points.size,
          imageChange: 0,
          possibleCut: frame === 2,
        },
        points,
      };
    }
  }
  const rows = await Array.fromAsync(
    trackLandmarks(
      source(),
      {
        time: 0,
        pose: pose(0),
        size: [width, height],
        landmarks,
        fixedElevation: true,
        fixedRoll: true,
      },
      { fitPixels: 3, holdoutPixels: 3 },
    ),
  );
  expect(rows[0].status).toBe("anchor");
  expect(rows[1].pose?.[0]).toBeCloseTo(0.1, 2);
  expect(rows[1].pose?.[5]).toBe(verticalFov);
  expect(rows[1].pose?.[2]).toBe(pose(0)[2]);
  expect(rows[1].pose?.[6]).toBe(pose(0)[6]);
  expect(rows.slice(2).every((row) => row.reason === "needs_anchor" && !row.pose)).toBe(true);
});

test("stitching resamples exact timestamps and rejects gaps or an unreviewed cut", () => {
  const timeline = { start: 20, end: 20.3, fps: 10 };
  const a = {
    first: 20,
    last: 20.1,
    rows: [20, 20.05, 20.1].map((time) => ({ time, pose: pose(time) })),
  };
  const b = {
    first: 20.2,
    last: 20.3,
    rows: [20.2, 20.3].map((time) => ({ time, pose: pose(time) })),
  };
  expect(stitchTracks(timeline, [a, b]).map((row) => row.time)).toEqual([20, 20.1, 20.2, 20.3]);
  expect(() => stitchTracks(timeline, [a])).toThrow("Missing sample at 20.200000 s");
  expect(() => stitchTracks(timeline, [a, a, b])).toThrow("Overlapping segment");
  expect(() =>
    stitchTracks(timeline, [
      a,
      {
        ...b,
        rows: b.rows.map((row) => ({ ...row, possibleCut: true })),
      },
    ]),
  ).toThrow("Unsupported sample");
});

# Match reference footage to Explore

The tracker reads a local video and uses stable features to carry known Explore bookmarks forward. World scale comes from the distance between anchor cameras. One still or an unscaled optical flow track cannot determine an absolute position.

Requirements are Bun, FFmpeg and FFprobe, and a C++17 compiler with OpenCV 4 or 5 development libraries. No browser is required to solve a track. Use the hardware renderer and the shared workstation queue when verifying it.

## Fit a shot

Make a JSON file with dated Explore poses. The timestamp is in seconds from the start of the source and must lie on the requested sample grid. The entries are X, Y, player Z, clockwise heading from north, pitch positive up, vertical FOV, and optional camera roll, in degrees. The solver adds the viewer's eye offset internally.

```json
{
  "anchors": [
    { "time": 2, "pose": [100, 200, 3, 90, -12, 54] },
    { "time": 2.6, "pose": [101, 200, 3, 90, -12, 54] }
  ]
}
```

For a starting pose, use Explore's Copy view and refine it against rigid landmarks across the view, including points at different depths. Save additional anchors with real translation, especially just after cuts. Crop out letterboxing before fitting. Exclusion rectangles use normalized left, top, width and height. Repeat the option for HUD, character, water or overlays that can mislead the tracker.

```sh
bun scripts/reference-tracking/track.ts fit "$REFERENCE" "$WORK/track.jsonl" \
  --start 2 --end 18 --fps 10 --anchors "$WORK/anchors.json" \
  --exclude 0,.75,.18,.25 --exclude .35,.5,.28,.5
```

Each output line records the time, tracked feature counts, a possible-cut flag, and one of these statuses.

| Status       | Meaning                                                                                                   |
| ------------ | --------------------------------------------------------------------------------------------------------- |
| `anchor`     | A supplied world pose at this timestamp                                                                   |
| `propagated` | Triangulated feature tracks support the fit, including observations withheld from that frame's pose solve |
| `untracked`  | No supported pose. Inspect the cause and add or revise anchors                                            |

Cross-check propagated poses with settled viewer renders. Low held-out pixel error within this solver can coexist with world drift if the triangulated features drift together. `--max-unanchored` limits the time the solver may coast from the last supplied pose. For apparent cuts or prolonged loss, add fresh, independent seeds. Avoid interpolating across cuts or unsupported intervals.

## Build a world anchor from landmarks

1. Scout competing locations using stable clues such as map labels, shoreline shape, deck and pier count, and fixed props. Render the likely candidates at roughly the source angle. Use `profile NAMED_MESHES.json OUTPUT.svg` for a quick side view of candidates such as bridges. Each input row has `name` and world XYZ `vertices`. The side projection aligns to the main horizontal axis and fits each mesh to its own panel. Compare the pier pattern visually and use the reported world span for scale. For a scene with near-symmetry, reserve a pole, bank feature, or other detail at a different depth as a check.
2. Export an exact-time source still and the matching viewer still. Add a pixel grid when its detail is hard to label. The `grid` command requires ImageMagick 7. A cropped grid retains coordinates relative to the original image. Prepare any resized or letterbox-cropped input before adding the grid, then use that image's dimensions consistently.
3. Select points at the same physical details in the two stills. Prefer corners on a visible face just inside its silhouette. Avoid silhouette guesses where a click could hit the bank or a rear pier. If you already have world coordinates, go directly to `anchor`. Otherwise use `pick` on a local triangle mesh with vertices in world XYZ. Check `missed` and inspect hits whenever a mesh is incomplete or a landmark could be occluded.
4. Reserve at least two holdouts, preferably from a different face, depth or object, and keep at least six points for fitting. Compare the resulting pose against the original frame and the holdout landmarks. Check neighboring source frames before treating it as a track.

```sh
bun scripts/reference-tracking/track.ts grid "$WORK/source.jpg" "$WORK/source-grid.png" \
  --step 20 --crop 260,180,500,120
bun scripts/reference-tracking/track.ts pick "$WORK/marks-and-meshes.json" "$WORK/landmarks.json"
bun scripts/reference-tracking/track.ts anchor "$WORK/landmarks.json" "$WORK/anchor.json"
```

The `pick` input has `time`, source `size` as `[width,height]`, a nearby `pose` to seed the source fit, and a `viewer` object with the capture's `size` and exact `pose`. Provide `meshes` as an array of `{ "vertices": [[x,y,z], ...], "indices": [0,1,2,...] }` and `marks` as an array of `{ "viewerPixel": [x,y], "pixel": [x,y], "holdout": true }`. Omit `holdout` on fit points. If preparing a mesh from a viewer chunk, apply its origin and any instance transforms first. Include only geometry that could legitimately receive the marked rays. Keep the mesh and the marks file local.

The `anchor` input can also be authored directly with `time`, `size`, `pose` and `landmarks`, where each landmark has a three-number `world` and a two-number source `pixel` with optional `holdout`. The optional positive `pixelTolerance` sets the robust loss scale during fitting. For a rough initial guess with accurate correspondences, try a larger value if the solver only fits a cluster of nearby pixels, then tighten it around the better fit. Judge success from independent pixel errors and the render.

When several trees use the same model, identify the individual placements using their ground positions and which trunk passes in front of the others during camera motion. Use the transformed instance mesh for picking branch junctions. Hold out a different tree or a distant snag when possible. Large errors on those controls can reveal a wrong instance even when the fitted branch points agree.

## Track marked geometry around an anchor

Use `landmark-track` when source features already correspond to known world points. Put the reviewed `pose` from `anchor` back into the landmark document alongside the original `time`, `size` and `landmarks`. Start and end on a short interval covering the same camera shot.

```sh
bun scripts/reference-tracking/track.ts landmark-track "$REFERENCE" "$WORK/landmark-track.jsonl" \
  --landmarks "$WORK/reviewed-landmarks.json" --start 211 --end 223 --fps 20
```

The command follows the marked source pixels forward and backward while keeping the anchor's vertical FOV fixed. It records missing support, cuts and high reprojection error without supplying a replacement pose. Pick more than six fit points and more than two holdouts so losing a point doesn't immediately stop the track. Shorten the reverse window if the decoder memory check rejects it. Use `--fit-limit` and `--holdout-limit` to set the median error limits in the landmark document's pixel units.

Render checkpoints at both ends of the interval and around turns. On the Pelican River approach, distant bridge points gave a plausible pixel fit while the camera drifted toward the bank. Nearby channel markers or shoreline details at a different depth help resolve that ambiguity. Start a new anchor when the marked object leaves the view. Keep disputed portions labelled as drafts in the local catalogue.

When a foreground landmark moves out of the frame, mark an overlap where both it and the next landmark are still visible. Compare fits with the lens locked and with it free. If both fit the visible points, check which pose reproduces when foreground geometry leaves the frame. For a short transition with weak optical flow, mark exact source frames individually and compare a contiguous replay before adopting the new poses. Record any motion or lens assumptions with the result.

If the scene establishes a stable camera elevation or level horizon over a short interval, set
`fixedElevation` or `fixedRoll` to `true` in the landmark document to keep that component of the
supplied `pose` fixed during fitting and tracking. Verify the constraint on independent landmarks
and a replay. Leave either component free when the footage shows it changing.

## Survey and compare

Run `survey` with the same start, end, masks and sample rate to locate weak texture support and possible cuts without fitting a pose. A possible cut is a review hint and should be inspected in the source.

If a long stretch has few landmarks, estimate how the camera turns by tracking only distant sky features. Start with a known heading and a reasonable vertical field of view. Mask the ground, water, HUD and anything that moves independently of the distant sky.

```sh
bun scripts/reference-tracking/track.ts sky-heading "$REFERENCE" "$WORK/headings.json" \
  --start 228 --end 275 --fps 10 --width 480 --heading 339.48 --vfov 72 \
  --exclude 0,.38,1,.62
```

Use the heading estimates to narrow the search for the next world landmark. The command records skipped steps and stops at a possible cut. Cloud motion, an incorrect field of view and missing steps can accumulate heading error. Translation and camera position still require world landmarks.

If one shot needed several anchors, use `stitch` to assemble already fitted samples on one output time grid. Supply a manifest with `start`, `end`, `fps` and `segments`. Each segment names a `track` JSONL file relative to the manifest and inclusive source-time bounds `first` and `last`. Choose the overlap boundary yourself where both fits have been reviewed. The command selects exact samples and rejects gaps, overlaps, untracked samples or a possible cut inside the shot.

```sh
bun scripts/reference-tracking/track.ts stitch "$WORK/shot-manifest.json" "$WORK/poses.json"
```

If a dense draft follows the timing of a continuous shot but drifts in world coordinates, use
`correct-draft.ts` with reviewed world poses on either side of the drift. Both input JSON files
contain arrays of `{time, pose}` rows. Supply the draft and output frame rates as integers. The
output rate must divide the draft rate, and the last anchor must fall on the output time grid.

```sh
bun scripts/reference-tracking/correct-draft.ts "$WORK/draft.json" "$WORK/anchors.json" \
  "$WORK/corrected-draft.json" 60 5
```

The helper interpolates each anchor's adjustment to the draft and labels every output pose
`landmark pose` or `interpolated correction`. It rejects missing samples and marked cuts or
untracked samples. Review the source for any unmarked cuts first. Compare independent landmarks
between anchors as well as at the endpoints, especially during a fast turn. Keep these ranges
labelled as draft until the intermediate motion is verified.

The capture runner expects a dedicated hardware-backed Chromium profile with remote debugging enabled on loopback and one blank tab. It opens a capture tab and closes that tab at the end. After each move it waits for nearby geometry, vegetation and textures to settle before capturing a submitted frame. The quiet interval defaults to 1,500 ms and the maximum wait per pose is two minutes. Override these with `REPLAY_SETTLE_MS` and `REPLAY_STREAM_TIMEOUT_MS`. A timeout records the pending stream and source frame in `settling-timeout.json` and stops the capture. Inspect the captured geometry and materials separately. Prepare the replay build in a new local output directory. This build adds a temporary camera hook for precise positions and roll while keeping the original checkout intact.

```sh
bun scripts/reference-tracking/track.ts replay "$WORK/track.jsonl" "$WORK/poses.json" \
  --start 2.6 --end 3.8
bash scripts/reference-tracking/build-replay.sh "$WORK/viewer"
bun scripts/reference-tracking/capture.ts "$PROFILE" "$WORK/viewer" "$GAME_FOLDER" \
  "$WORK/poses.json" "$WORK/frames" "$EXPECTED_GPU"
```

Use the development skill's GPU launcher on hybrid machines. The capture runner names each image from its pose ID. Use `frame-%05d.jpg` with the padded IDs from `replay` and `stitch`, or `frame-%d.jpg` with manually numbered IDs such as `frame-0`. Choose only contiguous supported samples for comparison. Set the first exact source timestamp and use the same analysis rate.

For a lighting comparison, use the same poses in two output directories. Set `REPLAY_LIGHTING=1` to enable lighting. Set `REPLAY_LIGHTING_MINUTE=870` for 14:30 and `REPLAY_CLOUD_PERCENT=30` for 30 percent cloud cover. Pass a JSON graphics preference in `REPLAY_WEBGPU_QUALITY`, for example `{"ambientOcclusion":"directional-sky-ground","shadowDetail":"detail"}`. For directional AO, the capture waits until the renderer consumes the depth sample for the current view. `verification.json` records the graphics preference, lighting controls and whether directional AO was applied.

With lighting enabled and `"foliageShading":"direct-rays"`, the capture waits for a submitted frame that uses the direct foliage shadow mask. `verification.json` marks each accepted frame with `directFoliageRayApplied`. If you add a draw diagnostic to a replay, record its state when the pending capture is accepted in `present()`. Image encoding can finish after a later frame has updated the renderer state.

For a local material or lighting check, set `REPLAY_FOCUS_RECT=128,315,224,140` before running `capture.ts`. The four integers are the left, top, width and height in the 1280×720 replay. The focus rectangle retains the camera and pixel coordinates, gives intersecting materials higher streaming priority, and limits main-view rasterization to a padded region. The capture waits for the rectangle's pixels to settle and records the state of the remaining streams. Capture dimensions stay at 1280×720. When the relevant draw IDs are known, pass `REPLAY_FOCUS_DRAWS` as a JSON array of `{id,first}` records to require those mesh IDs and first indices before accepting a frame. Add `"route":"static-layers"` to a record when the capture must contain the layered material draw. A plain diffuse fallback cannot satisfy that record. If settling times out, `settling-timeout.json` lists the missing draws.

Set `REPLAY_FOCUS_ISOLATE=1` with a focus rectangle to also narrow deferred geometry selection and main-view culling. To exclude more of the surroundings, set `REPLAY_FOCUS_PADDING_PX=16` for a 16-pixel margin on each side. The default margin is 96 pixels. This margin applies to both rasterization and isolated geometry selection. Off-rectangle geometry can contribute shadows, reflections, occlusion data and LOD transitions, so compare the requested rectangle against a full replay before using focused output as fidelity evidence.

Set `REPLAY_OMIT_WATER=1` to skip drawing water surfaces and their overlays during a replay. Use it for land-only material checks and leave it off when comparing water or reflections.

Set `REPLAY_SPATIAL_SAMPLES=4` to average four quarter-pixel offsets at each settled pose. The replay shifts the main WebGPU scene projection and combines the samples in linear light. It keeps the same output size, frame IDs and camera path. The default is one centered sample. This option works with the focus rectangle and checks any required draws in every sample. Use the same sample count across material comparisons. Check thin edges and nearby static surfaces, since depth-dependent effects and other passes can respond differently to the shifted projection. The offsets are recorded in `verification.json`.

```sh
bun scripts/reference-tracking/track.ts compare "$REFERENCE" \
  "$WORK/frames/frame-%05d.jpg" "$WORK/comparison.mp4" --start 2.6 --fps 10 --layout side-by-side
```

With `--layout side-by-side`, the MP4 puts the source on the left and the viewer on the right. The default stacked layout puts the source above the viewer. Inspect the beginning, end, turns and nearby depth changes, especially where a missed anchor could keep the track smooth but offset. For a longer audit at one capture every two seconds, use `compare --fps 0.5` with viewer frames sampled on that same grid. Supply both `--width` and `--height` to resize each panel.

```sh
bun scripts/reference-tracking/track.ts audit "$WORK/comparison.mp4" "$WORK/audit.json" \
  --start 40 --fps 0.5 --layout side-by-side --exclude .35,.45,.25,.55
```

Use the same start time, rate and layout as the comparison. The audit rates edge agreement at the recorded pose and after translating one panel over the other. It reports that translation in pixels of its reduced panel. A large improvement suggests a frame worth inspecting. Shadows, foliage, moving characters and missing props can also change the score. Use `--exclude` to mask the player in the source and check suspect frames on rigid landmarks before refitting.

## Save references

Keep video URLs, local clip and capture paths, and raw results in a private catalogue. Use a shared format such as `{ "id": { "url": "...", "source": "...", "start": { "time": 2, "pose": [...] }, "landmark": "...", "reviewedIntervals": [[2, 8]] } }`. Record time against the exact local file, including any differences from the online timeline. Ordinary Explore bookmarks and sanitized instructions belong in the repository.

### Starting bookmarks

| Reference                     | Source time | Explore bookmark                                     |
| ----------------------------- | ----------- | ---------------------------------------------------- |
| Swamp driftwood and mangroves | 0:01.6      | `-3421.203, -5247.607, 1.336, 210.998, -9.160, 54`   |
| Ocean Drive at Hotel Neptune  | 0:20.0      | `1959.459, 547.817, 2.525, 224.395, -10.625, 48.479` |

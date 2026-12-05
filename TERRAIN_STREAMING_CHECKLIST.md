# Terrain streaming experiment

## Scope

- [x] Start with the terrain page pipeline, using the current isolated-center bake as the baseline.
- [x] Keep the user-selected game files read-only.
- [x] Trace direct scene and material archive reads separately from the terrain broker.

## Read scheduling and workers

- [x] Send terrain archive byte ranges through a bounded reader worker.
- [x] Give the center bake priority and return its reserved read capacity when it finishes.
- [x] Join identical in-flight range requests and give each recipient its own transferable buffer.
- [x] Keep decoding and baking on their existing workers.
- [x] Verify recovery in a browser when the archive reader fails during an active bake.

## Validation

- [x] Verify byte ranges, buffer ownership and read error handling in a focused test.
- [x] Compare cold RTX 4070 runs with direct reads, a fixed reservation and a reservation released after the center bake.
- [x] Match the four tracked color hashes and all eight settled authored cliff spans.
- [x] Record sampled browser memory alongside center, main face, adjacent pair and final tracked face timings.
- [x] Run the full viewer checks and replay both the cliff and warehouse with the integrated code.
- [ ] Quantify how many duplicate reads and decodes remain across workers.

## Shared memory

- [x] Use transferable buffers for the first experiment.
- [ ] Consider a bounded shared cache only if duplicate decoded inputs are still a material cost.
- [x] Verify browser isolation and keep the transferable path available.

## Worker timeline

In Explore, open **Sidebar** and turn on **Show Explore pipeline**. Choose **Full screen** to expand the same capture. Press Escape or choose **Exit full screen** to go back. Use **Whole capture** for the retained history. Pause and use the slider to move a shorter window through the capture. Hover over an interval for the job or wait reason and elapsed time.

- [x] Record archive queue time and read time separately.
- [x] Show normal and center decode and bake lanes, page waits, worker handoff, and renderer upload submission.
- [x] Keep profiling off unless **Show Explore pipeline** is on. Turning it off stops timeline drawing and releases the chart canvas and GPU timestamp resources.
- [x] Verify the live chart and its controls on the hardware replay.
- [x] Show how many ranges are active or queued, whether the archive reader has no work or is at a limit, and how many pages are preparing or ready to shade.
- [x] Export the trace as JSON for agent analysis. It includes relative millisecond timestamps, span IDs, queue snapshots, counters, and the count of events trimmed from long sessions.
- [x] Capture and verify a JSON export from a cold hardware replay.
- [x] Draw queue-state intervals as outlines for no work, pending dependencies and capacity or dispatch waits. Hover to see the reason and elapsed time. Each worker has an activity band for measured work and confirmed idle, with request waits and operations in flight shown underneath.
- [x] Trace scene geometry, vegetation mesh loads, ordinary materials, and frame preparation alongside terrain.
- [x] Measure supported WebGPU command-buffer execution with timestamp queries, separately from CPU submission and queue completion.

Use **Export JSON** in the pipeline panel to save a local trace. Review exports for asset names and file details before sharing. Enable **Prioritize terrain by current view** under **Terrain streaming** to capture the scheduler. The URL flags remain available for repeatable test runs. The export includes events from the capture rather than only the timeline's visible window.

Green marks time inside an instrumented synchronous stage. Purple marks an operation in flight, such as a browser file read, a decoder request or a worker handoff. Solid, unfilled outlines on the activity band show confirmed idle periods. Queue and dependency outlines appear on the separate request band. An edge is open where the interval continues past the chart window. The same worker row can show a request outstanding while it performs other work. A blank activity band means the worker's state was unmeasured for that interval. Times are elapsed, and CPU submission events do not record GPU completion.

The Explore pipeline includes terrain worker delivery, asset-cache lookups, direct archive reads, scene and vegetation mesh loading, ordinary texture requests, frame preparation, and upload submission. Native catalog, graphics readers, index, ocean, cloud, instance, and shadow workers get their own rows when they run. The terrain archive row counts only ranges sent through the terrain broker. Where WebGPU timestamp queries are available, the GPU lane marks the readback time and labels the measured duration of the sampled frame command buffers. Queue-drain intervals include earlier queued work and scheduling delay.

In the first exported cold cliff replay, the terrain reader had no outstanding ranges for 20.10 of the 20.95 seconds from the first page request to the last tracked draw. The ordinary bake worker spent 7.02 seconds shading with at least one other prepared page ready. This is one replay of the terrain queues. It does not measure physical disk utilization or work outside the instrumented lanes.

## Dependency-aware bake scheduler

The comparison uses `?pipelineTrace=1` for both captures and adds `&terrainScheduler=1` for the scheduler run.

- [x] Track terrain pages that are waiting for inputs separately from pages ready to shade.
- [x] Let the next page start preparing as soon as a page leaves input preparation.
- [x] Give the highest-priority ready page the next ordinary bake slot.
- [x] Keep the isolated center worker and limit pending input preparation to the existing budget.
- [x] Verify priority ordering and that a waiting input cannot block an already-ready page.
- [x] Compare the baseline and scheduler at the same cold bookmark with matched chart captures.
- [x] Verify exact center and neighboring draw times, color hashes, settled cliff faces, and memory.
- [x] Check that the toolbar, footer and complete timeline fit in the real browser viewport.
- [x] Refresh waiting input and shade priorities when a newer viewport changes the page plan.
- [x] Repeat the warehouse hardware replay before enabling the scheduler on capable local origins.

The first four fixed-size RTX 4070 runs brought the last tracked face from 25.88 s to 23.15 s median, while delaying the center from 6.89 s to 7.83 s. The next variant waits for the cold center before expanding input preparation. The matched native-viewport replay passed all four tracked color hashes and rendered all eight inspected faces in both modes. Those runs used the opt-in scheduler. The current local viewer enables viewport scheduling automatically on capable isolated origins unless the user has saved a preference.

## Second ordinary bake worker

Under **Terrain streaming**, choose **2 (experimental)** for ordinary bake workers to try the helper. The helper runs the same sector-page shade function as the ordinary worker. Archive reads, input preparation, caching and texture decoding stay on the existing pipeline. The handoff shares decoded inputs on capable isolated origins and uses copies elsewhere. Finished images are transferred back. The isolated center bake can split a large composed page across two workers within its handoff budget.

- [x] Dispatch the next eligible ready page to a single helper while the ordinary worker shades.
- [x] Verify ready rank and local retry when the helper handoff fails.
- [x] Compare native-viewport runs with the helper disabled and enabled. Record exact center and visible face timings, overlap, ready queue, handoff time, hashes and browser memory.

Four native-viewport cliff replays in 1–2–2–1 order matched four texture hashes and all eight tracked faces. Medians from two runs per arm:

| Measurement                             | One ordinary bake worker | With helper |
| --------------------------------------- | -----------------------: | ----------: |
| First tracked face                      |                   5.90 s |      6.19 s |
| Exact center                            |                   7.77 s |      8.63 s |
| Last tracked face                       |                  25.62 s |     25.02 s |
| Total ready-queue wait across all pages |                  44.24 s |     22.00 s |
| Sampled peak browser PSS                |                 4.43 GiB |    4.90 GiB |

The helper shaded three pages per run, overlapping with ordinary shading for 3.05 s median. Posting its input copies cost 0.57 s total per run. Keep the helper opt-in: the measured reduction in queue wait produced only a small last-face improvement, and first detail was slower in these samples.

## Next measurements

- [x] Start authored local colors, heights and normals alongside sector metadata and map loading, using the center's existing read budget. Keep inputs that need sector metadata on their dependency path.
- [x] Track when faces first become candidates and verify that waiting pages receive the new order during a hardware camera turn.
- [ ] Compare the time to first nearby detail over a repeatable moving route with re-ranking enabled and disabled.
- [x] Compare requested mip policies and returned image layouts for inputs decoded by both workers.
- [ ] Test a bounded transfer of same-policy decoded inputs when the center worker exits. Measure time to the first nearby detail and peak memory.

Four cold cliff replays compared isolated center reads in baseline–overlap–overlap–baseline order. All four matched the same four texture hashes and eight tracked faces. Median request-to-shade time fell from 4.36 s to 3.56 s, and the exact center draw moved from 8.62 s to 7.79 s. The first tracked face elsewhere moved from 5.90 s to 6.16 s. The last tracked face moved from 24.41 s to 22.37 s. There were two runs per arm.

The instrumented cold and turn replays recorded 221 and 220 successful decode requests. Shared requests matched on mip policy and returned layout. A simulated 32 MiB handoff at center-worker retirement would cover five later decode misses in each run. The matching requests represented 4.46 s of summed request time in the cold replay and 1.49 s on the turn, with overlapping requests. A transfer experiment is needed to measure the effect on frame visibility.

At the coast bookmark `-5760.55, 7829.175, 3.644, 333.738, -5.214, 71.857`, a cold replay recorded a 2.01 s page dispatch-to-receipt delay. A synchronous shade job on the receiving terrain worker occupied 1.85 s of it. The longest terrain image cache lookup in that run was 16.1 ms. The warm replay's longest timed IndexedDB result was 34.4 ms. An earlier warm replay had a 1.21 s cache lookup that overlapped 1.06 s of shading on the same worker. These are elapsed times through JavaScript completion. The original export did not trace receipt or cache lookup.

## Preliminary cold results

Four RTX 4070 runs compared the released-reservation variant with direct reads. These are small-sample medians in seconds.

| First authored draw | Direct reads | Shared reader |
| ------------------- | -----------: | ------------: |
| Exact center        |         7.31 |          7.11 |
| Main cliff face     |         5.32 |          4.91 |
| Adjacent pair       |         7.43 |          6.98 |
| Last tracked face   |        22.89 |         19.87 |

Sampled peak browser memory was 4.55 GiB median with direct reads and 4.57 GiB with the shared reader.

The integrated viewer passed type checking, formatting and all 330 tests. Its cold cliff replay drew the exact center at 6.79 s and the last tracked face at 22.62 s with matching hashes. That wider variation leaves the last-face gain open for another paired check. The warehouse replay preserved the layered floor and showed the van's ordinary textures becoming resident after about 0.41 s when centered. The native paint data is a separate issue.

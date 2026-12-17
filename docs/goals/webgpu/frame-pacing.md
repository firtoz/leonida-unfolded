# Interactive WebGPU frame pacing

[WebGPU Explore notes](../opt-in-webgpu-renderer.md)

The goal is at least 40 new scene frames in every rolling second during streaming, idle, walking, turning and flight. Check long frames separately. A one-second window can contain 40 updates and still include a noticeable pause. Record loading-screen responsiveness and time to first scene before starting the scene counter.

**The target remains open.** First repeat the beach, Cliff and garage tests on the current revision. Check what becomes visible as well as how frequently the worker submits frames.

## Reproduce a result

1. Follow the [local build instructions](../../../README.md#run-locally). Serve production builds on loopback. Use the [WebGPU benchmark procedure](../../../.agents/skills/leonida-webgpu-benchmark/SKILL.md) for browser launch, adapter checks, the worker probe, matched motion and cleanup. Confirm a visible **WebGPU · Render worker** with advancing submissions. The main thread and a loading worker can both produce misleading results.
2. Use two comparisons. Run the same camera poses with a fixed render target to isolate changes. Then exercise actual input with adaptive resolution and temporal antialiasing, including input during loading. Match the quality settings and record the effective render size, shadow size, visible detail, power limits and clocks. Use one visible tab. Keep captures and profiling outside timed passes.
3. For each continuous action, count submissions in every complete rolling second. Include gaps during streaming and transitions. Report the minimum count, p95 and p99 intervals, the worst gap and counts over 25 and 100 ms. Measure time to the first usable foreground and to settled detail. Keep idle animation, browser swaps, newly presented scene images and physical display refresh distinct.

Use the City, Cliff, Ocean Drive and Farmyard bookmarks from the benchmark procedure along with these additional views. Set the time to 16:00, cloud cover to 25% and lighting on.

| View      | X, Y, Z, heading, pitch, FOV                | Check                                                                                                   |
| --------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Beach     | `-8726.062,84.236,2.697,231.543,-2.215,63`  | Start in flight at 24 m/s. Check the waterline and nearby grass during small turns.                     |
| Garage    | `-240.387,-1206.047,2.278,9.88,0,72`        | Start on foot at 4.5 m/s. Jump, strafe, turn and walk. Record actual travel and time blocked by a wall. |
| High city | `-762.298,-1589.716,450,289.459,-31.465,60` | Fly at 60 m/s. Watch the ground below the camera, distant trees and the skyline.                        |

## Development measurements

These earlier builds show where to focus a repeat. The baseline was `06ab2c1`. Changes to terrain ranges, tile transfers, wakeups, turn coverage and texture scheduling came after these measurements and still need live verification.

| Scene       | Original submissions/s | Changed submissions/s | Original p99 ms | Changed p99 ms |
| ----------- | ---------------------: | --------------------: | --------------: | -------------: |
| City        |                   16.7 |                  88.0 |           121.5 |           34.0 |
| Cliff       |                   16.9 |                  76.0 |           112.2 |           49.6 |
| Beach       |                  117.0 |                 116.3 |            16.3 |           22.5 |
| Ocean Drive |                   26.4 |                  26.3 |            77.7 |          103.6 |
| Farmyard    |                   29.4 |                  49.5 |            63.8 |           96.2 |

Tests used Brave 1.101.66 on Linux Wayland with an RTX 4070 Laptop GPU. Each build contributed four warm passes in both orders combined, 576 intervals per scene. The render target was 1920 × 1080. Both used Standard models and foliage, High textures and antialiasing, uncapped residency, bindless off and identical viewer capacity inputs of 15 threads and 8 GiB. Each build used its own drawing distances and shadows. The near sun map went from 3072 to 1536 pixels.

The GPU reported a 10 W limit during parts of the changed Ocean Drive and Farmyard runs. Repeating the affected pairs for both builds without that limit gave 23.0 → 78.3 and 30.5 → 83.1 submissions/s respectively. Other samples ranged from 24 to 33 W. At the beach, five intervals exceeded 25 ms in the changed build and zero in the baseline. All five fell between redraws of an existing selection.

A separate 24-minute input test with adaptive resolution and temporal antialiasing had four of 89 segments below 40 submissions in a rolling second. The lows were 36, 37 and 38 during beach, Cliff and city streaming and 25 walking in the garage. Of 130,521 intervals, 5.29% exceeded 25 ms and 63 exceeded 100 ms. A compositor trace estimated as few as 32 new scene images in a second while Cliff streamed. A browser swap can reuse a previous scene image.

## Where to look next

- **Expensive selections.** The [frame loop](../../../src/explore/view/street-view-frame.hot.ts) can [replay recorded commands](../../../src/explore/webgpu/street-webgpu-retained-scene.hot.ts) with a fresh camera, water, sky and antialiasing. Measure selection, recording and replay separately. Include [preparation after submission](../../../src/explore/world/street-world-preparation.hot.ts) when explaining a gap.
- **Lost detail.** The [selection budget](../../../src/explore/webgpu/street-webgpu-selection-budget.hot.ts) shortens draw distances when selections are slow. The [resolution controller](../../../src/explore/webgpu/street-webgpu-resolution.hot.ts) responds to a full GPU queue. Compare near foliage, road markings, shadow edges and skyline coverage during movement and after settling. Verify that geometry and textures return after a slowdown.
- **Streaming and correctness.** Check the [upload budget](../../../src/explore/webgpu/street-webgpu-geometry-admission.hot.ts), coarse terrain coverage and the first draw of each replacement. Try rapid turn reversals, narrow fields of view, ultrawide windows, doors, pause and resume, and reduced motion. Verify that the view keeps its corners and that textures finish loading when animation stops.

Keep game files read-only and retain screenshots, traces and instrumented builds privately. Share aggregate results and the conditions needed to reproduce them according to the [contribution guidelines](../../../CONTRIBUTING.md).

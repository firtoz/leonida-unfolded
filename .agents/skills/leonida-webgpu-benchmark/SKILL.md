---
name: leonida-webgpu-benchmark
description: Use for visible Leonida Unfolded Explore checks, captures, and FPS comparisons on hardware WebGPU. Verify the render worker in one browser tab and compare matched frame submissions.
---

# Check Explore on WebGPU

For a smoke test, confirm that a visible scene renders, moves and stops. For a performance claim, also run the matched comparison below. Keep game inputs read-only and profiles, logs, instrumented builds and captures outside the checkout.

## Open one visible tab

Use the [development skill](../leonida-development/SKILL.md) for viewer setup. Serve the viewer on loopback with `bun run dev` for interactive checks or `bun run build` followed by `bun run preview` for measurements. Use the same build mode on both sides. Coordinate access to shared hardware.

The [TypeScript helpers](scripts/webgpu.ts) work with a Bun harness using the Chrome DevTools Protocol (CDP). The harness owns the processes. Use the requested browser and the current desktop display. For Brave, choose the browser executable directly so that a launcher cannot append conflicting flags.

1. Create a fresh profile with `await mkdtemp(join(tmpdir(), "leonida-"))` from Node's filesystem, path and OS modules. Launch the executable with `browserArgs(profile)`. Add only the graphics options needed for the host. Keep the browser visible and software rasterization disabled.
2. Read the fresh profile's `DevToolsActivePort` and connect on loopback. Wait for the initial blank page. Pass the browser's `Target.getTargets` result to `singlePage(targetInfos)`. Attach to that ID. Navigate this same page for each build and call `Page.bringToFront`. Verify the window is on the active display. Recheck `singlePage(targetInfos, id)` before and after each pass. If pages are restored or duplicated, close the owned instance and start fresh.
3. Install `workerProbe` with `Page.addScriptToEvaluateOnNewDocument` before navigation. Use `workerUrl(localBookmark)` for automated worker checks. Preserve the original URL when testing onboarding or renderer selection.
4. Before choosing any files, request the high-performance WebGPU adapter. Pass explicit `adapter.info` fields for `vendor`, `description` and `isFallbackAdapter` to `checkHardware(observed, expected)`. Set the expected vendor independently from the intended device. When checking a particular model, include the unmasked renderer from the development skill in both arguments. Reject missing, software or unintended adapters. Check the worker's own adapter too when instrumenting it.
5. In cleanup, use `Browser.close` on the dedicated instance, including on failure and cancellation. Verify that no process still uses the exact test profile before removing it. Stop owned servers and monitors. Leave personal windows and other agents' sessions alone.

On hybrid Linux with NVIDIA PRIME, the launch prefix can be `prime-run`. For native Wayland with ANGLE GL interop, a working combination is `--ozone-platform=wayland --use-gl=angle --use-angle=gl --enable-features=ForceEnableWebGpuInterop`. Resolve the intended GPU's render node locally if `--render-node-override` is needed. On other systems use the platform's hardware selection. Record the actual adapter and effective options.

## Verify the worker and dimensions

**Auto** normally tries the render worker first. **`exploreRenderer=webgpu` explicitly selects the main thread.** Use `exploreRenderer=webgpu-worker` for worker measurements. [Worker startup](../../../src/app.ts) can retry on the main thread. The requested URL and the presence of loading workers cannot confirm the renderer.

- Read `document.querySelector("#street-source").textContent` and `window.__exploreProbe` in the page. Call `checkWorker(label, state, expectedBindless)` before and after each pass. Expect **WebGPU · Render worker**, with the Bindless suffix only when active. Confirm that `state.last` advances during movement. Stop on fallback, a worker restart, device loss or validation errors.
- For the reference workload, pass `viewport` to `Emulation.setDeviceMetricsOverride` and check `{ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, visible: !document.hidden }` with `checkViewport`. Fractional desktop scaling can produce small DPR rounding differences.
- Check the backing dimensions of the visible `.street-webgpu-preview` canvas separately. The controls can reduce its height. Record the observed dimensions for a smoke test. For reference timing require a **1920 × 1080 render target** on every sample. Use identical private instrumentation for both builds if needed.
- `window.__exploreProbe.times` records [worker submission timestamps](../../../src/explore/webgpu/street-render.hot.worker.ts). A quick movement check may include streaming. Label it separately from settled measurements. The WebGL-oriented `bun run bench:fps` cannot validate worker FPS.

## Check experimental bindless textures

Use this procedure only for a requested bindless experiment. Keep ordinary benchmarks on the standard launch. Chromium's [Unsafe WebGPU Support](https://toji.dev/2026/10/06/webgpu-bindless.html) is a development feature. In a fresh, disposable instance, add `--enable-unsafe-webgpu` to the launch arguments before `about:blank`. Serve only the trusted local build, restrict network access to loopback and leave personal profiles and persistent browser flags untouched.

1. Check the hardware adapter for [the viewer's table feature](../../../src/explore/webgpu/street-webgpu-constants.ts), `chromium-experimental-sampling-resource-table`. Record an unsupported adapter as such. A successful ordinary render can hide a fallback.
2. Set `bindless=1` on the local bookmark. Require `checkWorker(label, state, true)` and **WebGPU · Render worker · Bindless**. In a private diagnostic build also verify the device feature and count draws that sample real table slots. Check for validation errors.
3. For a paired comparison, use the same build and launch flags in both orders. Change only the bookmark to `bindless=0` for the control and require `checkWorker(label, state, false)`. Check matching views, including materials that stream in or change mip. Record experimental results separately.

## Compare matched movement

1. Hold the bookmark, flight mode, lighting, quality, residency and bindless setting constant. The reference uses 16:00, 25% clouds, standard mesh and foliage detail, high textures and anti-aliasing, and uncapped residency. Record effective settings, including shadow resolution. Fresh profiles can report different memory and thread counts, changing [viewer budgets](../../../src/explore/streaming/street-capacity.ts), shadow targets and parallel terrain work. Compare the effective tiers across both orders. If they vary, use identical capacity inputs for private comparison builds, preserve the original readings and disclose the override. Leave browser privacy settings alone. Turn off profiling, tracing and captures during timing.
2. Wait for the requested pose, no streaming or uploads and stable geometry, textures, chunks and draw counts for 4.3 seconds. Warm the route and settle again. Check readiness at the start of every pass. Reject a timed start if loading resumes.
3. Drive motion per worker submission in a private instrumented build. From the initial pose, use `t = 2π × (i mod 144) / 144`. Strafe `1.5 sin(t)` metres, offset yaw by `6 sin(t)` degrees and pitch by `sin(2t)` degrees. Verify the poses match between builds.
4. Run both build orders, with two measured passes per build in each order. Discard the first 12 steps. Pass indices 12 through 156 inclusive to `motionStats(frames)`. Each sample needs a pass `tag`, index `i`, `frameId`, render `viewport` as a width and height pair, `queuedBeforeSubmit` and `submittedAt` in milliseconds. The basic probe alone cannot provide those instrumented fields.
5. Pool FPS as `1000 × total intervals / total elapsed milliseconds`. Include stalls. Report p95 and p99 submission gaps, counts over 100 ms, power, clocks and temperature when available. Distinguish submissions from display presentation. Check moving and stopped images separately, including nearby foliage and road details.

## Release each build

A single tab can keep earlier loading workers alive. The render worker has a separate lifetime. Check the test page ID before releasing it and after each navigation.

1. Call `window.__releaseExploreWorker(expectedOrigin)` on the viewer with the loopback origin saved by the harness. Then call `location.replace("about:blank")` in that page. Wait for the blank document to load and use `Page.resetNavigationHistory` in the disposable profile.
2. Verify that the viewer's worker targets have disappeared. Where available, check worker threads and renderer memory for the exact test profile too.
3. If the blank renderer still holds substantial memory after the workers have stopped, navigate the same tab to an empty page on a second loopback site you control. For example, serve a blank HTML file at `localhost` on the same port when the viewer uses `127.0.0.1`. Verify the URL and page load. Return to `about:blank`, wait for it to load and reset the navigation history again.
4. Check that CPU and GPU memory settle near their starting levels. If workers or allocations remain, close the dedicated browser and verify cleanup before starting the next build in a fresh profile.

## Clean up each capture batch

Keep separate scratch and result directories for each run. Estimate raw storage from frame count, dimensions and bytes per pixel for each channel. Check free space before repeating a route. Stream frames to an encoder when practical and keep capture work outside timed passes.

After the encoder and analysis jobs finish, verify that the export decodes and has the expected frame count. Confirm that any depth comparison has finished separately. A color video alone cannot replace depth data.

Remove this run’s disposable numbered `.rgba` and `.depth` files as soon as their last consumer finishes. Keep requested raw deliverables, final clips, comparison evidence, measurements, camera paths and reproduction scripts. Close the dedicated test browser before removing its temporary profile. Leave shared profiles and other runs alone.

On failure, retry or handoff, check the run directory again. Retain any inputs still needed for recovery or investigation. Report remaining large files, their size and why they are needed, along with the space recovered.

## Reference bookmarks

| Scene       | Bookmark values for x, y, z, heading, pitch, FOV   |
| ----------- | -------------------------------------------------- |
| Ocean Drive | `1910,267,4.8,46,-29,65`                           |
| Cliff       | `-3059.092,7145.497,160.15,202.932,-29.794,71.857` |
| Farmyard    | `-3773.5,2932.3,30.1,217,-9,53`                    |
| City        | `-762.298,-1589.716,26.247,289.459,-13.465,60`     |

Run `bun test ./.agents/skills/leonida-webgpu-benchmark/scripts/webgpu.test.ts` from the repository root to check the helpers offline. A hardware run is still needed to validate the renderer.

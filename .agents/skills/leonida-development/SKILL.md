---
name: leonida-development
description: Validate Leonida Unfolded viewer changes with local browser previews, Explore bookmarks, captures, and performance tests.
---

# Leonida Unfolded development

- Add `?skipExploreControls=1` to the viewer URL for automated Explore runs. Use `URL.searchParams.set("skipExploreControls", "1")` if the URL already has query parameters. The FPS benchmark supplies this flag automatically.
- The flag suppresses the automatic first-visit popup for that page load. Keep the flag off when testing onboarding. In a fresh profile, confirm that the popup opens, dismiss it, then reload and enter Explore again to check that the dismissal persists. The Controls button can reopen it.

## Checking shaders

In a new worktree, run `bun install --frozen-lockfile` before the checks.

After changing WGSL, run `bun run check:shaders`. The renderer composes its shaders from TypeScript strings, so the script runs the pipeline setup against a stand-in device and validates each resulting module. It needs no GPU, browser or game files. Pass `--keep` to keep the composed `.wgsl` files for inspection, or `--sites` to list the setup lines that created modules.

The script uses whichever of these tools is on `PATH`. Install both:

- [Naga](https://github.com/gfx-rs/wgpu/tree/trunk/naga-cli), the validator used by wgpu and Firefox: `cargo install naga-cli --locked`.
- [Tint](https://dawn.googlesource.com/dawn), the compiler used by Chromium browsers: take `bin/tint` from a [Dawn release archive](https://github.com/google/dawn/releases) and put it on `PATH`. Tint also checks modules that use Chrome's experimental WGSL extensions, which Naga cannot parse.

A passing run shows that the WGSL is valid. It does not check bind group layouts against the pipelines or what reaches the screen, so verify rendering changes in a browser too.

When adding a pass that creates its shader module on first use, construct it in the script.

## GPU rendering

Use a hardware GPU for Explore tests, captures, and benchmarks. On a hybrid Linux workstation configured for NVIDIA PRIME offload, launch the test browser or harness under `prime-run`. On other systems, use the launcher or OS graphics preference that selects the intended hardware GPU.

Before opening game files, check the selected adapter. A tiny WebGL 2 context can report `WEBGL_debug_renderer_info.UNMASKED_RENDERER_WEBGL`. For a WebGPU run, verify the WebGPU adapter as well. Fix GPU selection if either check selects software or the wrong hardware. Type checks and decoding tests can run without a browser.

For Explore WebGPU runs, follow the [WebGPU benchmark skill](../leonida-webgpu-benchmark/SKILL.md). Use one visible tab and verify the active render worker. The query `exploreRenderer=webgpu` selects the main thread.

For an explicitly requested WebGL benchmark, use your local game folder and a private output directory. Set `FPS_EXPECT_GPU` to a substring of the intended adapter’s renderer name. The benchmark rejects software WebGL, including SwiftShader and llvmpipe. Set `FPS_PROFILE_ROOT` when you need to put its temporary browser profiles on a different disk.

```sh
TERRAIN_TEST_GAME_FOLDER="$GAME_FOLDER" FPS_RESULTS="$RESULTS_DIR" \
  FPS_EXPECT_GPU="$EXPECTED_GPU" bun run bench:fps
```

Use one capture browser at a time. For a rendering check, load the supplied Explore bookmark and wait for the affected geometry and materials to stream before capturing.

Keep game inputs read-only and captures local. Use a camera bookmark and a short description when the result needs to be shared.

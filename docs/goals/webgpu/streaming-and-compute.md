# Streaming and GPU preparation

[WebGPU Explore notes](../opt-in-webgpu-renderer.md)

The viewer streams geometry and materials independently. Trace request, decode, staging, upload, and first draw when investigating stalls. A texture being decoded or staged does not guarantee that a frame can use it.

## Reproduce and verify

- Capture a cold entry and a return to the same viewpoint after movement. Record first geometry, first textured frame, frame times, pending requests, and memory use.
- Include a stationary hold for cases where the last visible asset never appears. Distinguish bytes waiting for a slot from bytes already resident.
- Preserve a valid coarse texture until its replacement can draw. Protect visible reloads from eviction and repeated staging.
- Measure CPU work and GPU completion when evaluating block untile, vertex packing, or other compute preparation. Use deterministic inputs to check that CPU and GPU outputs agree before testing a live route.

For hardware work, use the [shared workflow](../../../.agents/skills/leonida-webgpu-team/SKILL.md). Follow the [WebGPU benchmark procedure](../../../.agents/skills/leonida-webgpu-benchmark/SKILL.md) to measure [worker frame pacing](frame-pacing.md). The `bun run bench:fps` script measures the WebGL path.

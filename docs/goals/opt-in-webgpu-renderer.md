# WebGPU Explore

These notes are for contributors working on the Explore renderer. For setup and the renderer menu, see the [viewer README](../../README.md).

Explore defaults to **Auto**. It selects WebGPU when the browser provides a hardware adapter with BC texture compression. WebGPU device failure leaves the choice to switch to WebGL with the current camera view. The native WebGPU path owns its rendering and shares the viewer's scene data, camera, and controls.

## Work areas

- [Renderer and material coverage](webgpu/initial-renderer.md)
- [Scene ownership and visibility](webgpu/native-scene-and-visibility.md)
- [Streaming and GPU preparation](webgpu/streaming-and-compute.md)
- [Interactive worker frame pacing and regression checks](webgpu/frame-pacing.md)
- [Neptune visual replay](webgpu/neptune-fidelity.md)
- [Road and shadow replay methodology](webgpu/road-and-shadow-replays.md)
- [Reference matching and impostors](webgpu/visual-matching-and-impostors.md)

Use the [development skill](../../.agents/skills/leonida-development/SKILL.md) for hardware checks and the [WebGPU workflow](../../.agents/skills/leonida-webgpu-team/SKILL.md) for coordinating shared hardware. Publish reproducible conditions and aggregate results under the [contribution guidelines](../../CONTRIBUTING.md).

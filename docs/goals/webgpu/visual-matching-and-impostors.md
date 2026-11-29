# Reference matching and impostors

[WebGPU Explore notes](../opt-in-webgpu-renderer.md)

Use matched gameplay views to evaluate fidelity. Fix camera position, heading, pitch, field of view, and viewport before judging surfaces. Record lighting and streaming differences that affect the comparison. Keep evaluation material local under the [contribution guidelines](../../../CONTRIBUTING.md).

## Evaluate canopy impostors

Compare full cards, tighter silhouette bounds, and strip-based coverage using the same source views, mip selection, and fade. Measure fragment cost and frame time on both a stable view and a moving route. Look for holes during view blending, shifting silhouettes, and mismatched shadow coverage. Keep experimental modes optional until they pass both the visual and performance checks.

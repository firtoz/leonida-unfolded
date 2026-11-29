# Neptune visual replay

[WebGPU Explore notes](../opt-in-webgpu-renderer.md)

Use the Hotel Neptune frontage as a repeatable reference for frontage materials, road surfaces, foliage, and shadows. A route starting bookmark is `1959.459, 547.817, 2.525, 224.395, -10.625, 48.479`.

Match the camera, viewport, and lighting before comparing colors. Hold those settings while testing one material change. Wait for the affected inputs to finish streaming, then verify the same area during motion and after returning to the starting view. Record gaps in indirect lighting, asphalt contrast, and shadow coverage separately from texture residency.

When publishing a result, use the bookmark, settings, and aggregate measurements. Follow the [contribution guidelines](../../../CONTRIBUTING.md) for visual references.

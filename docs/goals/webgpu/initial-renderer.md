# Renderer and material coverage

[WebGPU Explore notes](../opt-in-webgpu-renderer.md)

The native backend draws opaque world geometry, layered roads and terrain, decals, vegetation, and water. Reuse existing scene data and material recipes when adding coverage. Keep shader variants scoped to the material inputs they support.

## Validate a material change

1. Record a camera bookmark and reproduce the symptom after the relevant inputs stream.
2. Identify the draw and distinguish color, normal, and packed material inputs.
3. Compare the material in place with its surroundings. Check its behavior as textures arrive and after revisiting the same view.
4. If the full material cannot be evaluated, preserve a valid base layer and record which detail is missing.

Validate normal entry, unsupported adapters, and explicit same-view recovery when changing renderer selection or device lifecycle.

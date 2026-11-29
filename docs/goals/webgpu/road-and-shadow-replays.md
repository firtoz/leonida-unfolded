# Road and shadow replay methodology

[WebGPU Explore notes](../opt-in-webgpu-renderer.md) · [Neptune visual replay](neptune-fidelity.md)

For road work, compare clean asphalt, paint, and wear in separate patches. Match the camera, lighting, and material coverage. Verify the layered base and each overlay independently before changing overall contrast or texture sampling. Compare the same patches after a turn and return to catch texture residency issues.

For shadows, hold exposure fixed and check the same lit and shaded receivers. Change one part of the lighting at a time, such as direct cascade coverage, contact shadows, or indirect lighting. Measure shadow position and luminance separately.

Report the renderer revision, hardware adapter, browser, resolution, camera poses, and stream completion criteria with aggregate measurements.

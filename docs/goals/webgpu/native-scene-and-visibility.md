# Scene ownership and GPU visibility

[WebGPU Explore notes](../opt-in-webgpu-renderer.md)

The native renderer consumes the viewer's scene, camera, and streaming state directly. Advance an experiment by isolating renderer ownership, visibility, or submission cost before changing all three.

The Explore **Terrain frustum** overlay shows which terrain is in view, resident, and drawn. Nearby Terrain covers twice the detail loading range and clips the exact projected camera frustum to the map. The outline marks the detail range. The coarse terrain fallback has a separate range.

Verify the following when changing visibility:

- Visible terrain loads before offscreen detail. Coarse terrain remains available while detail streams.
- Turning changes the submission list without forcing resident tiles to reload.
- Pausing, switching views, and returning preserve streaming state or restart it cleanly.
- GPU culling experiments preserve LOD, fallback coverage, and draw order before performance is compared.

Treat tile residency and draw submission as separate measures.

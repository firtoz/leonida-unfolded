# Three.js renderer evaluation

Keep the existing renderer. A synthetic Three.js r187 WebGPU fixture showed that render bundles can reduce CPU submission time for stable draws. The viewer's production opaque pass did not show a sufficient advantage to justify a port. Streaming, changing visibility, and material residency make the synthetic result an unreliable estimate of whole-scene performance.

| Candidate         | Where it helps                                                                      | Work that remains                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Three.js and TSL  | Scene tooling, material composition, compressed textures, and reusable draw bundles | Port and validate terrain and road blending, camera projection, stencil order, water, shadows, and resource lifetimes |
| Existing renderer | Direct access to the viewer's vertex formats, streaming state, and draw order       | Improve batching, measure actual bottlenecks, and move suitable work to GPU compute                                   |

Revisit a port only if a representative moving route shows an advantage at equivalent material coverage. Keep camera poses, resolution, adapter, stream state, and benchmark order in the report. Compare CPU submission and GPU completion separately. Verify the same visible geometry and textures before interpreting an FPS difference. [WebGPU render bundles](https://threejs.org/docs/pages/BundleGroup.html)

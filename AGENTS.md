# Leonida Unfolded

Use the [review-public-contributions skill](.agents/skills/review-public-contributions/SKILL.md) when drafting or reviewing public documentation, preparing commits, writing issue or pull request text, or packaging release content. Read the linked skill directly if skill discovery is unavailable.

Use the [leonida-constants skill](.agents/skills/leonida-constants/SKILL.md) when adding or changing fixed values such as native IDs, cache versions, shader modes, or renderer thresholds.

Use the [leonida-renderer-structure skill](.agents/skills/leonida-renderer-structure/SKILL.md) when organizing renderer modules or changing Explore frame, streaming, cache, or worker paths.

Develop and validate renderer improvements on WebGPU. Keep the existing WebGL renderer available. Only pursue WebGL changes or browser comparisons when explicitly requested. Keep shared code compatible with both backends.

Use the [WebGPU benchmark skill](.agents/skills/leonida-webgpu-benchmark/SKILL.md) for Explore browser checks, captures, and frame-time comparisons. Follow its capture cleanup steps after each batch and at handoff.

Follow the [contribution guidelines](CONTRIBUTING.md). Keep game files and private evidence local. Use TypeScript for viewer changes and keep game inputs read-only.

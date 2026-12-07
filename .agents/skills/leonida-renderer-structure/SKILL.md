---
name: leonida-renderer-structure
description: Organize Leonida Unfolded renderer code and protect frame performance. Use when splitting or moving Explore modules, changing frame-loop work, or reviewing renderer streaming, storage, and worker boundaries.
---

# Renderer structure

## Group by subsystem

- Put related hot, setup, storage, and worker modules near the subsystem that owns them. For example, WebGPU owns frame encoding and GPU resource setup, world owns visibility and scene streaming, and view owns camera and UI integration. Create folders where an existing file family has a clear boundary.
- Aim for roughly 2,000 lines per module. Split at a responsibility or lifecycle boundary. Preserve public entry points and import direction during moves.

## Mark the execution boundary

| Suffix       | Use when                                                                                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.hot.ts`    | Code runs on the regular frame path, including frame work on the render worker. Move setup, diagnostics preparation, and storage access into their own modules. |
| `.disk.ts`   | Code reads or writes file or archive bytes, including local `File` slices.                                                                                      |
| `.idb.ts`    | Code owns IndexedDB connections, transactions, or database cache lifecycle.                                                                                     |
| `.worker.ts` | Code is a worker entry point or a worker-owned implementation. Shared types and helpers can use plain `.ts`.                                                    |

Combine suffixes when both apply, as in `.hot.worker.ts` and `.disk.worker.ts`. Follow the render callback through its callees to classify work. A frame can enqueue streaming requests through a bounded handoff while file reads, IndexedDB transactions, and decoding proceed independently.

## Review the cost at frame frequency

- Identify which thread runs the change and how often it runs per frame, chunk, or draw. Preserve buffer reuse, incremental invalidation, and batching when extracting code. Check for new allocations, scans, sorts, and repeated lookups at the inner call sites.
- Keep blocking I/O, bulk decode and packing, and GPU completion waits off the frame's critical path. Prepare data ahead of use. Transfer buffers where the receiver can take ownership, and amortize expensive handoffs and uploads across frames when they affect pacing. Preserve ordering, cancellation, and resource lifetimes.
- Gate profiling at the producer so the normal path skips timing calls, event allocation, and chart work. Where instrumentation allows, distinguish time waiting for inputs or a worker slot from execution, transfer, and GPU completion.
- Use the [development skill](../leonida-development/SKILL.md) for browser verification. For changes that can affect frame cost, compare the same scenes, quality settings, worker modes, and residency. Use a moving run for visibility or priority, and a settled run for draw encoding. Measure frame pacing with profiling off, then use an opt-in trace to explain differences. For streaming changes, check when the requested detail becomes visible.

When moving worker entries, check [the worker mapping](../../../scripts/viewer-workers.ts), [the dev server](../../../vite.config.ts), and [the production build](../../../scripts/build.ts). Preserve published worker URLs and verify relative source URLs from the importing modules.

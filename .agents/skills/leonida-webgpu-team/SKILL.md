---
name: leonida-webgpu-team
description: Coordinate parallel subagents fixing and validating specific WebGPU Explore problems in Leonida Unfolded using isolated worktrees, the shared hardware queue, and local main integration.
---

# Coordinate WebGPU work

Start agents, servers, or experiments when the user asks to begin. Saving or revising this workflow is preparation only.

Keep the coordinating chat focused on assigning problems, avoiding overlapping edits, sequencing shared resources, announcing merges, and reporting results. Delegate investigation, implementation, and verification to subagents. Frame each assignment as a WebGPU symptom with a reproducible scene or workload and a clear result to verify. Use the current WebGPU behavior as the baseline for fixes and use gameplay footage or screenshots as the visual reference. Skip WebGL versus WebGPU comparisons unless the user asks for one.

## Assign work

Choose specialties suited to the active problems. Typical assignments include:

- **Shaders and ambient occlusion** — isolate lighting, shading, or shadow issues and verify changes at the affected scene.
- **Asset loading** — trace missing assets, redundant requests, and the path from request to upload and draw.
- **Performance and resources** — measure FPS, frame times, CPU, RAM, GPU, and VRAM for a repeatable WebGPU workload.
- **Visual fidelity** — match camera, field of view, and relevant lighting to gameplay references, then identify visible differences and verify fixes.

Give each agent its own local branch and worktree based on current `main`, its own server and localhost port, and a private output directory. Assign ownership of overlapping renderer files before agents edit them. If agent slots are limited, queue an assignment or combine closely related investigations.

## Share the test browser and hardware

Follow [leonida-development](../leonida-development/SKILL.md) and the [WebGPU benchmark skill](../leonida-webgpu-benchmark/SKILL.md). Each hardware reservation owns one visible browser with a fresh test profile. Reuse its single tab for each test server. Check the adapter and render worker, then close the test browser and owned servers before releasing the reservation. Leave other agents’ tabs, profiles and caches alone.

Use the workstation’s shared queue for browser captures, GPU tests, and workloads that could interfere with measurements. Agree on the queue path and pool with other agents. For a Resource Queue installation, set `LEONIDA_QUEUE_CLI` to its CLI entry point, `LEONIDA_QUEUE_DIR` to the shared queue directory, and `LEONIDA_QUEUE_POOL` to the configured pool. Run the submission from the agent’s worktree with `WEBGPU_HARNESS` pointing to the private Bun script for the selected workload.

```sh
bun "$LEONIDA_QUEUE_CLI" --queue "$LEONIDA_QUEUE_DIR" submit \
  --require "${LEONIDA_QUEUE_POOL}=1" --cwd "$PWD" \
  --label "Explore WebGPU check" -- bun "$WEBGPU_HARNESS"
```

Reuse the active dispatcher and track the returned job ID. On a machine without a queue, coordinate one hardware run at a time. Keep game files read-only and store captures and raw diagnostics outside the checkout.

## Integrate locally

When an agent has verified its fix and is satisfied with it, it commits its own changes and tells the coordinator it is ready. Include the branch and commit, verification evidence, and any remaining issue. Follow [review-public-contributions](../review-public-contributions/SKILL.md) when preparing commits.

Serialize writes to local `main`. The coordinator hands off the merge slot to one ready agent at a time. That agent merges its verified commit into local `main` and reports the resulting SHA. Preserve unrelated work and resolve conflicts with the agents who own the affected files. If a merge would overwrite uncommitted work, stop at that conflict and report it to the coordinator.

After each merge, the coordinator tells the other agents the new `main` SHA and which files changed. Each agent syncs its worktree with local `main`, preserving its own edits, before editing an affected file or running another verification. Rerun checks affected by integration. Keep branches, commits, merges, and syncs local. Publishing requires separate user authorization.

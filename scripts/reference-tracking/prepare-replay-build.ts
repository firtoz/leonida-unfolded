import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const directory = Bun.argv[2];
if (!directory) throw Error("Expected a temporary viewer source directory");
const replayFocusPaddingPixels = 96;
const replayOmitsWater = "(globalThis as any).referenceReplayOmitWater";

async function replace(file: string, before: string, after: string) {
  const path = join(directory, "src", file);
  const source = await readFile(path, "utf8");
  if (source.split(before).length !== 2) throw Error(`Replay hook changed in ${file}`);
  await writeFile(path, source.replace(before, after));
}

await replace(
  "explore/view/street-view.ts",
  "    this.resize = this.observeCanvas();\n  }",
  "    this.resize = this.observeCanvas();\n    (globalThis as any).referenceReplayAttach?.(this);\n  }",
);
await replace(
  "explore/view/street-view-frame.hot.ts",
  "    const [cssWidth, cssHeight] = this.canvasSize;\n    let ratio = Math.min(2, (this.workerHost ? this.pixelRatio : devicePixelRatio) || 1);",
  "    const [cssWidth, cssHeight] = [1280, 720];\n    let ratio = 1;",
);
await replace(
  "explore/view/street-view-frame.hot.ts",
  "    if (this.world && moving)\n      ratio = Math.min(ratio, Math.sqrt(movingPixelBudget / (cssWidth * cssHeight))) * movingScale;",
  "",
);
await replace(
  "app.ts",
  "const textureJob = (id: string, ground: boolean) => ",
  `let replayVegetationSerial: number | undefined;
(globalThis as any).referenceReplayStreamState = () => ({
  vegetation: replayVegetationSerial ?? null,
  nearbyTextures: pendingTextures.size,
});
const textureJob = (id: string, ground: boolean) => `,
);
await replace(
  "app.ts",
  "  if (!target) return;\n  switch (message.kind) {",
  `  if (!target) return;
  if (message.kind === "streetVegetation")
    replayVegetationSerial = message.point ? message.serial : undefined;
  else if (message.kind === "cancelStreetRegion") replayVegetationSerial = undefined;
  switch (message.kind) {`,
);
await replace(
  "app.ts",
  '    case "streetVegetation":\n      if (worldEntry && event.serial === vegetationSerial) {',
  `    case "streetVegetation":
      if (event.serial === replayVegetationSerial && event.wanted !== null &&
        !("referenceReplayVegetationInterim" in event)) replayVegetationSerial = undefined;
      if (worldEntry && event.serial === vegetationSerial) {`,
);
await replace(
  "explore/streaming/street-scene.worker.ts",
  "              nativeGrass: nativeGrassPlaced,\n              nativeWoody: nativeWoodyPlaced,",
  `              nativeGrass: nativeGrassPlaced,
              nativeWoody: nativeWoodyPlaced,
              ...(includeDistant ? { referenceReplayVegetationInterim: true } : {}),`,
);
await replace(
  "explore/view/street-camera-projection.hot.ts",
  "  const { right, up, forward } = streetCameraAxes(view);\n  const { scale: depthScale }",
  `  const axes = streetCameraAxes(view);
  const roll = (globalThis as any).referenceReplayRoll ?? 0;
  const right = axes.right.map((value, i) => value * Math.cos(roll) + axes.up[i] * Math.sin(roll)) as unknown as Point3;
  const up = axes.up.map((value, i) => value * Math.cos(roll) - axes.right[i] * Math.sin(roll)) as unknown as Point3;
  const { forward } = axes;
  const { scale: depthScale }`,
);
await replace(
  "explore/lighting/street-contact-shadow-frame.ts",
  "  const sun = [\n    sunDirection[0] * sy - sunDirection[1] * cx,\n    sunDirection[2] * cp - ahead * sp,",
  `  const roll = (globalThis as any).referenceReplayRoll ?? 0;
  const right = sunDirection[0] * sy - sunDirection[1] * cx;
  const up = sunDirection[2] * cp - ahead * sp;
  const sun = [
    right * Math.cos(roll) + up * Math.sin(roll),
    up * Math.cos(roll) - right * Math.sin(roll),`,
);

// Focused replays keep the original projection and clip only the main view.
// The guard band supplies nearby pixels to screen-space effects.
await replace(
  "explore/webgpu/street-webgpu-frame.hot.ts",
  "export const streetWebgpuFrameHot:",
  `function replayScissor(pass: GPURenderPassEncoder) {
    const focus = (globalThis as any).referenceReplayFocus as number[] | undefined;
    if (!focus) return;
    const [x, y, width, height] = focus;
    const padding = (globalThis as any).referenceReplayFocusPadding ?? ${replayFocusPaddingPixels};
    const left = Math.max(0, x - padding);
    const top = Math.max(0, y - padding);
    const right = Math.min(1280, x + width + padding);
    const bottom = Math.min(720, y + height + padding);
    pass.setScissorRect(left, top, right - left, bottom - top);
}

export const streetWebgpuFrameHot:`,
);
await replace(
  "explore/webgpu/street-webgpu-frame.hot.ts",
  "    const pass = encoder.beginRenderPass(attachments);\n    pass.setBindGroup",
  "    const pass = encoder.beginRenderPass(attachments);\n    replayScissor(pass);\n    pass.setBindGroup",
);
await replace(
  "explore/webgpu/street-webgpu-frame.hot.ts",
  "    this.pass = encoder.beginRenderPass(attachments);\n    this.pass.setBindGroup",
  "    this.pass = encoder.beginRenderPass(attachments);\n    replayScissor(this.pass);\n    this.pass.setBindGroup",
);
await replace(
  "explore/streaming/street-priority.ts",
  "  nearDepth = 0,\n) {\n  const cos = Math.cos(yaw)",
  `  nearDepth = 0,
  focus?: readonly number[],
  focusRoll = (globalThis as any).referenceReplayRoll ?? 0,
  focusPadding = (globalThis as any).referenceReplayFocusPadding ?? ${replayFocusPaddingPixels},
) {
  const cos = Math.cos(yaw)`,
);
await replace(
  "explore/streaming/street-priority.ts",
  "  const planes = [\n    makePlane(forward, nearDepth),",
  `  let focusedPlanes: ReturnType<typeof makePlane>[] | undefined;
  if (focus) {
    const [left, top, width, height] = focus;
    const padding = focusPadding;
    const bounds = [
      2 * Math.max(0, left - padding) / 1280 - 1,
      1 - 2 * Math.min(720, top + height + padding) / 720,
      2 * Math.min(1280, left + width + padding) / 1280 - 1,
      1 - 2 * Math.max(0, top - padding) / 720,
    ];
    const c = Math.cos(focusRoll), s = Math.sin(focusRoll);
    const h = right.map((value, i) => value*c + up[i]*s/aspect);
    const v = up.map((value, i) => value*c - right[i]*s*aspect);
    const edge = (axis: number[], limit: number, sign: number) =>
      makePlane(axis.map((value, i) => sign * (value - limit * forward[i])));
    focusedPlanes = [edge(h, bounds[0], 1), edge(h, bounds[2], -1),
      edge(v, bounds[1], 1), edge(v, bounds[3], -1)];
  }
  const planes = [
    makePlane(forward, nearDepth),`,
);
await replace(
  "explore/streaming/street-priority.ts",
  "    ...[plane(right, 1), plane(right, -1), plane(up, 1), plane(up, -1)].map((axis) =>\n      makePlane(axis),\n    ),",
  "    ...(focusedPlanes ?? [plane(right, 1), plane(right, -1), plane(up, 1), plane(up, -1)].map((axis) => makePlane(axis))),",
);
await replace(
  "explore/world/street-world-texture-selection.hot.ts",
  "    const onScreen = streetFrustum(camera);\n    const mipTargets",
  `    const replayFocus = (globalThis as any).referenceReplayFocus;
    const focused = replayFocus ? streetFrustum(camera, 1, Infinity, 0, replayFocus) : undefined;
    const onScreen = (globalThis as any).referenceReplayIsolateFocus && focused
      ? focused : streetFrustum(camera);
    const mipTargets`,
);
await replace(
  "explore/world/street-world-texture-selection.hot.ts",
  "        (Math.max(dx * dy, dx * dz, dy * dz) / (25 + range)) *",
  "        (focused?.(bounds) ? 8 : 1) * (Math.max(dx * dy, dx * dz, dy * dz) / (25 + range)) *",
);
await replace(
  "explore/world/street-world-frame.hot.ts",
  "      inView = streetFrustum(camera);\n    const { gl } = this;",
  `      inView = streetFrustum(camera, 1, Infinity, 0,
        (globalThis as any).referenceReplayIsolateFocus
          ? (globalThis as any).referenceReplayFocus : undefined);
    const { gl } = this;`,
);
await replace(
  "explore/world/street-world-texture-selection.hot.ts",
  '      if (mesh.kind === "water") {\n        if (!onScreen(bounds)) continue;',
  `      if (mesh.kind === "water") {
        if (${replayOmitsWater} || !onScreen(bounds)) continue;`,
);
await replace(
  "explore/world/street-world-frame.hot.ts",
  "    for (const chunk of visible) {\n      if (reviewCoarse?.has(chunk)) continue;",
  `    for (const chunk of visible) {
      if (${replayOmitsWater} && chunk.mesh.kind === "water") continue;
      if (reviewCoarse?.has(chunk)) continue;`,
);
await replace(
  "explore/world/street-world-chunk-pass.hot.ts",
  "        if (span.water) {\n          flush();\n          queueWater",
  `        if (span.water) {
          flush();
          if (${replayOmitsWater}) continue;
          queueWater`,
);
await replace(
  "explore/streaming/street-priority.ts",
  "  distantCanopy?: boolean;\n};",
  "  distantCanopy?: boolean;\n  replayFocus?: readonly number[];\n  replayRoll?: number;\n  replayPadding?: number;\n};",
);
await replace(
  "explore/streaming/street-priority.ts",
  "  return streetFrustum(view, 1, far, near);\n}",
  "  return streetFrustum(view, 1, far, near, view.replayFocus, view.replayRoll, view.replayPadding);\n}",
);
await replace(
  "app.ts",
  '    streamView: (view: StreetStreamView) => send({ kind: "streetStreamView", view }),',
  `    streamView: (view: StreetStreamView) => send({
      kind: "streetStreamView",
      view: (globalThis as any).referenceReplayIsolateFocus
        ? { ...view, replayFocus: (globalThis as any).referenceReplayFocus,
          replayRoll: (globalThis as any).referenceReplayRoll ?? 0,
          replayPadding: (globalThis as any).referenceReplayFocusPadding ?? undefined }
        : view,
    }),`,
);

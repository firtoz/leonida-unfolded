import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const directory = Bun.argv[2];
if (!directory) throw Error("Expected a temporary viewer source directory");

async function replace(file: string, before: string, after: string) {
  const path = join(directory, "src", file);
  const source = await readFile(path, "utf8");
  if (source.split(before).length !== 2) throw Error(`Replay hook changed in ${file}`);
  await writeFile(path, source.replace(before, after));
}

await replace(
  "street-view.ts",
  "    this.resize = this.observeCanvas();\n  }",
  "    this.resize = this.observeCanvas();\n    (globalThis as any).referenceReplayAttach?.(this);\n  }",
);
await replace(
  "street-view.ts",
  "    const [cssWidth, cssHeight] = this.canvasSize;\n    let ratio = Math.min(2, devicePixelRatio || 1);",
  "    const [cssWidth, cssHeight] = [1280, 720];\n    let ratio = 1;",
);
await replace(
  "street-view.ts",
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
  "street-worker.ts",
  "              nativeGrass: nativeGrassPlaced,\n              nativeWoody: nativeWoodyPlaced,",
  `              nativeGrass: nativeGrassPlaced,
              nativeWoody: nativeWoodyPlaced,
              ...(includeDistant ? { referenceReplayVegetationInterim: true } : {}),`,
);
await replace(
  "street-camera-projection.ts",
  "  const { right, up, forward } = streetCameraAxes(view);\n  const { scale: depthScale }",
  `  const axes = streetCameraAxes(view);
  const roll = (globalThis as any).referenceReplayRoll ?? 0;
  const right = axes.right.map((value, i) => value * Math.cos(roll) + axes.up[i] * Math.sin(roll)) as unknown as Point3;
  const up = axes.up.map((value, i) => value * Math.cos(roll) - axes.right[i] * Math.sin(roll)) as unknown as Point3;
  const { forward } = axes;
  const { scale: depthScale }`,
);
await replace(
  "street-contact-shadow-frame.ts",
  "  const sun = [\n    sunDirection[0] * sy - sunDirection[1] * cx,\n    sunDirection[2] * cp - ahead * sp,",
  `  const roll = (globalThis as any).referenceReplayRoll ?? 0;
  const right = sunDirection[0] * sy - sunDirection[1] * cx;
  const up = sunDirection[2] * cp - ahead * sp;
  const sun = [
    right * Math.cos(roll) + up * Math.sin(roll),
    up * Math.cos(roll) - right * Math.sin(roll),`,
);

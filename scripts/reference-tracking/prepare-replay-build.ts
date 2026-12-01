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

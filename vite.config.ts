import { viewerWorkers } from "./scripts/viewer-workers";
import { viewerIsolationHeaders } from "./scripts/viewer-headers";
import { readFile } from "node:fs/promises";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";

const decoderPaths = new Map(
  ["night-decode.wasm", "bcpack-decode.wasm"].map((name) => [
    name,
    resolve(import.meta.dirname, "third-party", name),
  ]),
);
const sourceDir = resolve(import.meta.dirname, "src") + "/";

// Only the WGSL sources owned by the scene shader accept boundary.
// Shared layouts and CPU code still go through the worker restart path.
const sceneShaders = new Set(
  [
    "scene-shader",
    "batch-shader",
    "daylight",
    "terrain",
    "terrain-water",
    "road",
    "surface-layers",
    "foliage-lighting",
    "instance-palette",
  ].map((name) => sourceDir + "explore/webgpu/street-webgpu-" + name + ".ts"),
);

function viewerDevelopment(): Plugin {
  return {
    name: "leonida-unfolded-development",
    apply: "serve",
    enforce: "pre",
    transform(code, id) {
      const filename = id.split("?", 1)[0];
      if (!filename.startsWith(sourceDir) || !filename.endsWith(".ts")) return;
      let transformed = code;
      for (const [published, source] of Object.entries(viewerWorkers)) {
        const publishedUrl = `"./${published}.js"`;
        if (!transformed.includes(publishedUrl)) continue;
        const sourcePath = relative(dirname(filename), resolve(sourceDir, `${source}.ts`))
          .split(sep)
          .join("/");
        const sourceUrl = sourcePath.startsWith(".") ? sourcePath : `./${sourcePath}`;
        transformed = transformed.replaceAll(publishedUrl, JSON.stringify(sourceUrl));
      }
      if (transformed !== code) return transformed;
    },
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return html
          .replace(/src="\.\/(app|demo)\.js"/g, 'src="./src/$1.ts"')
          .replace("connect-src 'self';", "connect-src 'self' ws://127.0.0.1:*;");
      },
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const pathname = (request.url ?? "").split("?")[0];
        const name = pathname.startsWith("/src/") ? basename(pathname) : pathname.slice(1);
        const decoderPath = decoderPaths.get(name);
        if (decoderPath) {
          try {
            const bytes = await readFile(decoderPath);
            response.setHeader("Content-Type", "application/wasm");
            response.setHeader("Cache-Control", "no-store");
            response.end(bytes);
          } catch (error) {
            next(error);
          }
          return;
        }
        next();
      });
    },
    handleHotUpdate({ file, server }) {
      const name = file.startsWith(sourceDir) ? basename(file) : "";
      if (sceneShaders.has(file)) return;
      if (
        /\.(?:hot|disk|idb|worker)\.ts$/.test(name) ||
        [...decoderPaths.values()].includes(file)
      ) {
        server.ws.send({ type: "full-reload" });
        return [];
      }
      if (
        /^street-/.test(name) &&
        !["street-view.ts", "street-world.ts", "street-destination.ts"].includes(name)
      ) {
        server.ws.send({ type: "custom", event: "terrain:street-worker" });
        return [];
      }
    },
  };
}

export default defineConfig({
  plugins: [viewerDevelopment()],
  server: { host: "127.0.0.1", headers: viewerIsolationHeaders },
});

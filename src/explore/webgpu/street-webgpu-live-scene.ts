import * as initialShaders from "./street-webgpu-scene-shader";
import type { StreetShaderUpdates } from "./street-webgpu-live-shaders";

export type SceneShaders = typeof initialShaders;
type Refresh = (next: SceneShaders) => Promise<void>;
const listeners = import.meta.hot ? new Set<Refresh>() : undefined;
let current = initialShaders;

export function currentShaders() {
  return current;
}

if (import.meta.hot) {
  let generation = 0;
  import.meta.hot.accept("./street-webgpu-scene-shader", async (updated) => {
    const next = updated as SceneShaders | undefined;
    if (!next) return;
    const revision = ++generation;
    try {
      await Promise.all(Array.from(listeners!, (refresh) => refresh(next)));
      if (revision === generation) current = next;
    } catch (error) {
      if (revision === generation)
        console.error("[Explore shaders] Keeping the previous scene", error);
    }
  });
}

export function watchSceneShaders<T>(
  device: GPUDevice,
  initial: SceneShaders,
  live: StreetShaderUpdates<T>,
  compose: (s: SceneShaders) => T,
) {
  const refresh: Refresh = async (next) => {
    const start = performance.now();
    const count = await live.update(compose(next));
    if (count !== undefined) {
      const action = count ? "Replaced " + count + " pipelines" : "Updated shader values";
      console.info(
        "[Explore shaders] " + action + " in " + Math.round(performance.now() - start) + " ms",
      );
    }
  };
  live.values?.write(device);
  listeners!.add(refresh);
  void device.lost.then(() => {
    live.dispose();
    listeners!.delete(refresh);
  });
  if (current !== initial)
    void refresh(current).catch((error) =>
      console.error("[Explore shaders] Keeping the previous scene", error),
    );
}

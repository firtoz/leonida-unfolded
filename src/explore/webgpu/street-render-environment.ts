import type { StreetView } from "../view/street-view";
import type { StreetRenderCommand } from "./street-render-worker-protocol";

type AssetCommand =
  | "setCloudNoise"
  | "setTerrainNoise"
  | "setPlantMotion"
  | "setNativeClouds"
  | "setWaterOptics"
  | "setWaterTileRegion"
  | "setWaterMaterials";

// Each immutable asset arrives as a fresh object. Check its identity on
// the sender, before structured clone gives the worker a different object.
export function streetRenderEnvironment(
  invoke: (method: StreetRenderCommand, args: unknown[]) => void,
  signal: AbortSignal,
): Pick<StreetView, AssetCommand | "setLighting"> {
  const sent = new Map<AssetCommand | "setLighting", unknown>();
  signal.addEventListener("abort", () => sent.clear(), { once: true });
  const asset = (method: AssetCommand) => (source: unknown) => {
    if (signal.aborted || (sent.has(method) && sent.get(method) === source)) return;
    invoke(method, [source]);
    sent.set(method, source);
  };
  return {
    setCloudNoise: asset("setCloudNoise"),
    setTerrainNoise: asset("setTerrainNoise"),
    setPlantMotion: asset("setPlantMotion"),
    setNativeClouds: asset("setNativeClouds"),
    setWaterOptics: asset("setWaterOptics"),
    setWaterTileRegion: asset("setWaterTileRegion"),
    setWaterMaterials: asset("setWaterMaterials"),
    setLighting(enabled, minute, cover, environment, conditions) {
      if (signal.aborted) return;
      // StreetView defaults an omitted environment to its last one. Keep
      // sending every weather update, even when the tables are unchanged.
      const next = environment === sent.get("setLighting") ? undefined : environment;
      invoke("setLighting", [enabled, minute, cover, next, conditions]);
      if (next) sent.set("setLighting", next);
    },
  };
}

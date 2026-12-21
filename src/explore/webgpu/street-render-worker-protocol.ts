import type { MemorySample } from "./street-webgpu-memory";
import type { StreetSceneDraws } from "../inspection/street-draw-chart";
import type { StreetPipelineConnection } from "../inspection/street-pipeline-trace";
import type { rendererReview } from "../inspection/street-renderer-review";
import type {
  StreetView,
  StreetViewInput,
  StreetViewSource,
  StreetViewWorkerHud,
} from "../view/street-view";
import type { StreetWebgpuResidency } from "./street-webgpu-constants";
import type { StreetWebgpuQualityOptions } from "./street-webgpu-quality";
import type { StreetWebgpuStartup } from "./street-webgpu-startup";

export const streetRenderCommands = [
  "reset",
  "restorePose",
  "relocate",
  "redraw",
  "toggleFlight",
  "setMovementSpeed",
  "setNearPlane",
  "setMovementSpeedPosition",
  "installRegion",
  "installTexture",
  "installInteriors",
  "installVegetation",
  "installNavigation",
  "installBridgeLods",
  "installPending",
  "installGeometryRead",
  "installTerrainPlan",
  "setTerrainScheduler",
  "setNavigation",
  "setOceanLevel",
  "setLighting",
  "setCloudNoise",
  "setPlantMotion",
  "setTerrainNoise",
  "setNativeClouds",
  "sampleWaterTiles",
  "setWaterOptics",
  "setWaterTileRegion",
  "setWaterMaterials",
  "setLiveGraphicsQuality",
  "setPaused",
  "refreshAssets",
  "refreshTextures",
  "stopPipelineTiming",
] as const;
export type StreetRenderCommand = (typeof streetRenderCommands)[number];
type RenderCommandMessage = {
  [K in StreetRenderCommand]: { kind: "call"; method: K; args: Parameters<StreetView[K]> };
}[StreetRenderCommand];

export const streetRenderRequests = [
  "request",
  "requestTexture",
  "requestNavigation",
  "requestVegetation",
  "streamView",
  "streamDepth",
  "terrainPageOrder",
] as const;
export type StreetRenderRequest = (typeof streetRenderRequests)[number];
type RenderRequestMessage = {
  [K in StreetRenderRequest]: {
    kind: "request";
    method: K;
    args: Parameters<NonNullable<StreetViewSource[K]>>;
  };
}[StreetRenderRequest];

export type StreetRenderInit = {
  kind: "init";
  canvas: OffscreenCanvas;
  minimap: OffscreenCanvas;
  source: Pick<
    StreetViewSource,
    "origin" | "initialDestination" | "pickedSpawn" | "karstYaw" | "ocean"
  >;
  residency: StreetWebgpuResidency;
  quality: StreetWebgpuQualityOptions;
  bindless: boolean;
  pipelineTrace?: StreetPipelineConnection;
  viewport: [number, number, number];
  activity: [boolean, boolean, boolean];
  review: typeof rendererReview;
};
export type StreetRenderWorkerRequest =
  | StreetRenderInit
  | RenderCommandMessage
  | { kind: "viewport"; size: [number, number, number] }
  | { kind: "activity"; state: [boolean, boolean, boolean] }
  | { kind: "input"; input: StreetViewInput; eventTime?: number }
  | { kind: "measureInput"; enabled: boolean }
  | { kind: "memory"; enabled: boolean }
  | { kind: "drawCounts"; enabled: boolean };

export type StreetRenderFrame = {
  submittedAt: number;
  inputAt?: number;
  receivedAt?: number;
};
export type StreetRenderWorkerReply =
  | RenderRequestMessage
  | { kind: "startup"; progress: StreetWebgpuStartup }
  | {
      kind: "ready";
      supportsBindless: boolean;
      usesBindless: boolean;
      supportsDirectFoliageRays: boolean;
      supportsOverheadOcclusion: boolean;
      supportsLocalShadowDetail: boolean;
      preparesSkyFields: boolean;
      pose: ReturnType<StreetView["savePose"]>;
      destination: ReturnType<StreetView["destination"]>;
    }
  | { kind: "error"; message: string }
  | { kind: "hud"; hud: StreetViewWorkerHud }
  | { kind: "frame"; frame: StreetRenderFrame; presenting: boolean }
  | { kind: "lookConsumed" }
  | { kind: "memory"; sample: MemorySample }
  | { kind: "drawCounts"; counts: Readonly<StreetSceneDraws> };

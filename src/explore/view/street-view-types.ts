import type { SendStreetTextureRequest } from "../../viewer/protocol";
import type { StreetDepthTiles } from "../webgpu/street-webgpu-occlusion";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import type { StreetFpsChart } from "../inspection/street-fps-chart";
import { StreetWorld } from "../world/street-world";
import type { StreetDestination, StreetEntry } from "./street-destination";
import type { StreetStreamView } from "../streaming/street-priority";
import type { StreetOceanSource } from "../water/street-ocean.disk.worker";

export type StreetSpawn = { matchHeight: boolean; flying?: false } | { flying: true };

export type StreetPose = {
  position: [number, number, number];
  yaw: number;
  pitch: number;
  flying: boolean;
  airborne: boolean;
  flightSpeed: number;
  walkSpeed?: number;
  verticalSpeed: number;
  hasFloor: boolean;
  entry: ReturnType<StreetWorld["spawn"]>;
  destination?: { position: [number, number, number]; yaw: number; pitch: number };
  fov?: number;
};

export type StreetViewSource = {
  origin: [number, number, number];
  request: (point: readonly [number, number], known: string[]) => void;
  requestTexture: SendStreetTextureRequest;
  requestNavigation?: (point: readonly [number, number], known: string[]) => void;
  requestVegetation?: (point: readonly [number, number], known: string[], lookOnly?: true) => void;
  streamView?: (view: StreetStreamView) => void;
  terrainPageOrder?: (pages: readonly string[]) => void;
  streamDepth?: (
    depth?: { camera: StreetStreamView; tiles: StreetDepthTiles },
    stockOnly?: true,
  ) => void;
  karstYaw?: number;
  pickedSpawn?: StreetSpawn;
  ocean?: StreetOceanSource;
  initialDestination?: StreetEntry;
  webgpuPreview?: StreetWebgpuPreview;
};
export type StreetViewHud = {
  bearing: HTMLElement;
  minimap: HTMLCanvasElement;
  marker: HTMLElement;
  fps: StreetFpsChart;
  flight?: HTMLButtonElement;
  speed?: { slider: HTMLInputElement; output: HTMLOutputElement };
  roadName?: (x: number, y: number, z: number) => void;
};
export type StreetViewWorkerHud = {
  status: string;
  pose: StreetPose;
  destination: Required<StreetDestination>;
  bearing: string;
  speedLabel: string;
  speedPosition: number;
  roller?: { id: string; x: number; y: number; open: boolean };
};
export type StreetViewWorkerHost = {
  onHud: (hud: StreetViewWorkerHud) => void;
  minimap?: OffscreenCanvas;
};
export const streetViewMovementKey = (code: string) =>
  /^(Key[WASD]|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Space)$/.test(code);
export type StreetViewInput =
  | { kind: "look"; movementX: number; movementY: number }
  | { kind: "key"; code: string; down: boolean; repeat?: boolean; timeStamp?: number }
  | { kind: "wheel"; deltaY: number; deltaMode: number }
  | { kind: "clear" }
  | { kind: "roller"; id: string };

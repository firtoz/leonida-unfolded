import type { Bounds } from "../../map/native-spatial";
import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { TerrainDecal } from "../assets/street-mesh-types";
import type { StreetChunk } from "../assets/street-mesh";
import type { Chunk, InstanceRange, Resident } from "./street-world-types";

export type StreetReadyPropMaterial = {
  palette: WebGLTexture;
  layers: StreetTextureHandle[];
  width: number;
  reciprocal: number;
  parallax: readonly [number, number, number, number] | undefined;
};

export type StreetFrameOverlay = {
  gpu: Resident;
  first: number;
  count: number;
  texture: StreetTextureHandle;
  road: boolean;
  groundOnly: boolean;
  frontOnly?: boolean;
  clip?: Float32Array;
  singleSided?: boolean;
  nativeMesh?: StreetChunk;
  exteriorDecal?: boolean;
  staticDecal?: "decal" | "paletteDecal" | "frontDecal" | "frontPaletteDecal";
  layers?: [StreetTextureHandle, StreetTextureHandle?];
  nativeLayerKey?: object;
  terrainDecal?: TerrainDecal;
  retroBlend?: number;
  retroPrimaryUV0?: true;
  tintMasks?: [StreetTextureHandle, StreetTextureHandle];
  ranges?: InstanceRange[];
  tintMask?: StreetTextureHandle;
  fullTint?: true;
  alternateTint?: [number, number, number, number];
  surfaceBlend?: {
    control: StreetTextureHandle;
    dirt: StreetTextureHandle;
    reciprocal: number;
  };
  propMaterial?: StreetReadyPropMaterial | undefined;
};

export type StreetFrameFill = {
  gpu: Resident;
  chunk: Chunk;
  first: number;
  count: number;
  texture: StreetTextureHandle | null;
};

export type StreetFrameWaterDraw = {
  gpu: Resident;
  mesh: StreetChunk;
  first: number;
  count: number;
  ranges?: InstanceRange[];
  ocean: boolean;
  directWaterPreview?: boolean;
  nativeWaterOwners?: readonly StreetChunk[];
  bounds: Bounds;
  clip?: Float32Array;
  coveredByOpaqueDepth: boolean;
};

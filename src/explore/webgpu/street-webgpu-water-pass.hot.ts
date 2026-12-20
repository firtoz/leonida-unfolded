import type { GpuGeometry } from "./street-webgpu-resources";
import type { StreetWebgpuWaterDraw } from "./street-webgpu-water-ownership.hot";
import type { StreetWebgpuReflectionRequest } from "./street-webgpu-water-reflection";
import type { StreetOceanPhase } from "../water/street-ocean-waves";
import type { StreetWebgpuWaterPacket } from "./street-webgpu-water";
import { streetWebgpuProjection } from "../view/street-camera-projection.hot";
import type { StreetWebgpuPreview } from "./street-webgpu-preview";

export interface StreetWebgpuWaterPassHotMethods {
  invalidateWaterReflection(): void;
  drawWater(
    packets: readonly StreetWebgpuWaterPacket[],
    refraction: boolean,
    requireBottom: boolean,
    seaLevel: number,
    oceanPhase?: StreetOceanPhase,
    reflectionRequest?: StreetWebgpuReflectionRequest,
  ): void;
}

export const streetWebgpuWaterPassHot: StreetWebgpuWaterPassHotMethods &
  ThisType<StreetWebgpuPreview> = {
  invalidateWaterReflection() {
    this.waterReflection.invalidate();
  },

  drawWater(
    packets: readonly StreetWebgpuWaterPacket[],
    refraction: boolean,
    requireBottom: boolean,
    seaLevel: number,
    oceanPhase?: StreetOceanPhase,
    reflectionRequest?: StreetWebgpuReflectionRequest,
  ) {
    const frame = this.waterFrame;
    if (!frame || !this.pass || !this.encoder) return;
    const ocean = this.oceanDrawBatch.prepare(packets, this.worldOrigin, performance.now());
    if (ocean?.retired) this.deleteGeometry(ocean.retired);
    const draws: StreetWebgpuWaterDraw<GpuGeometry>[] = [];
    for (let index = 0; index < packets.length; index++) {
      const packet = packets[index];
      if (packet.ranges?.length === 0) continue;
      const packed = ocean?.first === index ? this.mesh(ocean.packet.mesh, true) : undefined;
      if (packed && ocean) {
        index = ocean.end - 1;
        draws.push({ packet: ocean.packet, geometry: packed });
        continue;
      }
      const geometry = this.mesh(packet.mesh, true),
        poses = packet.mesh.instances?.poses;
      if (!geometry || (poses && !this.ensurePropGeometry(geometry, poses, undefined))) continue;
      const portal = this.interiorClips.index(packet.clip);
      const coverage =
        packet.coverage && this.useTextureInput(packet.coverage)
          ? this.textureForDraw(packet.coverage)?.view
          : undefined;
      draws.push({
        packet,
        geometry,
        coverage,
        cameraGroup: portal ? this.cameraBindings(portal) : undefined,
      });
    }
    if (!draws.length) return;
    this.finishScenePass(this.pass);
    const encoder = this.encoder,
      cameraGroup = this.cameraGroup!;
    const reflection =
      reflectionRequest && frame.lighting
        ? this.waterReflection.draw(
            encoder,
            reflectionRequest,
            frame.camera,
            frame.lighting,
            cameraGroup,
            () => streetWebgpuProjection(frame.camera),
            (packet) => {
              const geometry = this.mesh(packet.mesh, true);
              if (!geometry) return;
              const primary =
                packet.texture && this.useTextureInput(packet.texture)
                  ? this.textureForDraw(packet.texture)
                  : undefined;
              const material =
                primary ??
                (packet.texture && packet.mesh.kind === "skyline"
                  ? this.skylineAtlas(packet.texture)
                  : undefined);
              if (packet.cutout && !material) return;
              return {
                first: packet.first,
                count: packet.count,
                cutout: packet.cutout,
                bounds: packet.bounds,
                geometry,
                material: (material ?? this.fallback).group,
              };
            },
            (texture, count) => this.encodeTextureMips(texture, count, 0, encoder),
          )
        : undefined;
    const submitted = this.water.draw(
      encoder,
      {
        ...frame,
        origin: this.worldOrigin,
        time: this.waterTime,
        depth: this.depth!,
        depthView: this.depthView!,
        cameraGroup: this.cameraGroup!,
        sky: this.sky.waterEnvironment,
        refraction,
        requireBottom,
        seaLevel,
        oceanPhase,
        reflection,
      },
      draws,
      (texture, count, layer) => this.encodeTextureMips(texture, count, layer, encoder),
    );
    if (this.retainedScene)
      this.retainedScene.water = {
        draws: submitted.draws,
        commands: new WeakMap(),
        refraction,
        requireBottom,
        seaLevel,
        oceanPhase,
        reflection,
        shadowGroup: frame.shadowGroup,
      };
    this.pass = submitted.pass;
    if (this.sceneDraws)
      for (const { packet } of submitted.draws)
        this.sceneDraws.water += packet.mesh.instances && packet.ranges ? packet.ranges.length : 1;
    this.drewWater = true;
    this.ready = true;
  },
};

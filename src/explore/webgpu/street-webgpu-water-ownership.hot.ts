import type { Bounds } from "../../map/native-spatial";
import type { StreetChunk } from "../assets/street-mesh";
import { packStreetWaterOwnership } from "../water/street-water-ownership";
import type { StreetWebgpuWaterPacket } from "./street-webgpu-water";

type Origin = readonly [number, number, number];
export type StreetWebgpuWaterDraw<G> = {
  packet: StreetWebgpuWaterPacket;
  geometry: G;
  cameraGroup?: GPUBindGroup;
  coverage?: GPUTextureView;
  ownershipGroup?: GPUBindGroup;
};
type CachedOwnership = {
  bounds: Bounds;
  origin: Origin;
  owners: readonly StreetWebgpuWaterPacket[];
  buffer: GPUBuffer;
  group: GPUBindGroup;
};

export class StreetWebgpuWaterOwnership {
  private readonly ownershipGroups = new WeakMap<StreetChunk, CachedOwnership>();

  constructor(
    private readonly device: GPUDevice,
    private readonly bind: (buffer: GPUBuffer) => GPUBindGroup,
  ) {}

  prepare<G>(draws: readonly StreetWebgpuWaterDraw<G>[], origin: Origin) {
    if (!draws.some(({ packet }) => packet.ownership)) return draws;
    const byMesh = new Map<StreetChunk, StreetWebgpuWaterDraw<G>[]>();
    for (const draw of draws) {
      const { mesh } = draw.packet;
      if (draw.packet.ocean || mesh.pauseMapWater || mesh.kind !== "water") continue;
      const prior = byMesh.get(mesh);
      if (prior) prior.push(draw);
      else byMesh.set(mesh, [draw]);
    }
    return draws.filter((draw) => {
      const { ownership, mesh } = draw.packet;
      if (!ownership) return true;
      const owners: StreetWebgpuWaterPacket[] = [];
      for (const owner of ownership.owners) {
        const parts = byMesh.get(owner);
        if (
          !parts?.length ||
          parts.some(
            ({ packet, cameraGroup, coverage }) =>
              cameraGroup || coverage || packet.coverage || packet.clip,
          )
        )
          return false;
        for (const { packet } of parts) owners.push(packet);
      }
      let cached = this.ownershipGroups.get(mesh);
      if (
        !cached ||
        cached.origin.some((value, i) => value !== origin[i]) ||
        cached.bounds.some((value, i) => value !== ownership.bounds[i]) ||
        cached.owners.length !== owners.length ||
        !cached.owners.every(
          ({ mesh, first, count }, i) =>
            mesh === owners[i].mesh && first === owners[i].first && count === owners[i].count,
        )
      ) {
        const words = packStreetWaterOwnership(
          ownership.bounds,
          owners,
          Math.min(
            this.device.limits.maxStorageBufferBindingSize,
            this.device.limits.maxBufferSize,
          ),
        );
        if (!words) return false;
        const buffer = this.device.createBuffer({
          label: "Explore inland water footprint ownership",
          size: words.byteLength,
          usage: GPUBufferUsage.STORAGE,
          mappedAtCreation: true,
        });
        new Uint32Array(buffer.getMappedRange()).set(words);
        buffer.unmap();
        const group = this.bind(buffer);
        const retired = cached?.buffer;
        if (retired) {
          const release = () => retired.destroy();
          void this.device.queue.onSubmittedWorkDone().then(release, release);
        }
        cached = { bounds: ownership.bounds, origin, owners, buffer, group };
        this.ownershipGroups.set(mesh, cached);
      }
      draw.ownershipGroup = cached.group;
      return true;
    });
  }
}

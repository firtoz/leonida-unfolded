import type { StreetTextureHandle } from "../materials/street-texture-handle";
import type { StreetWebgpuWaterPacket as Packet } from "../webgpu/street-webgpu-water";
import type { StreetFrameWaterDraw } from "../world/street-world-frame-types";
import { waterHeightCoverageKey } from "./street-inland-water";

type Source = Omit<StreetFrameWaterDraw, "gpu">;
type Textures = ReadonlyMap<string, StreetTextureHandle>;

function matches(previous: Packet, entry: Source) {
  if (
    previous.mesh !== entry.mesh ||
    previous.first !== entry.first ||
    previous.count !== entry.count ||
    previous.ocean !== entry.ocean ||
    previous.clip !== entry.clip ||
    previous.ranges !== entry.ranges
  )
    return false;
  const owners = entry.nativeWaterOwners;
  if (!owners) return !previous.ownership;
  return (
    previous.ownership?.bounds === entry.bounds &&
    owners.length === previous.ownership.owners.length &&
    owners.every((mesh, i) => mesh === previous.ownership!.owners[i])
  );
}

// Hold only the last logical selection, never a frame's GPU residents. Height
// textures can arrive or retire while the camera stays completely still.
export class StreetWaterPackets {
  private readonly inputs: Packet[] = [];
  private readonly coverage = new Map<string, StreetTextureHandle | undefined>();
  private packets: readonly Packet[] = [];
  private heightCoverage = false;

  private current(water: readonly Source[], useDepth: boolean, textures: Textures) {
    let i = 0;
    for (const entry of water) {
      if (useDepth && entry.coveredByOpaqueDepth) continue;
      if (i >= this.inputs.length || !matches(this.inputs[i++], entry)) return false;
    }
    if (i !== this.inputs.length) return false;
    for (const [key, handle] of this.coverage) if (textures.get(key) !== handle) return false;
    return true;
  }

  prepare(
    water: readonly Source[],
    useDepth: boolean,
    heightCoverage: boolean,
    textures: Textures,
  ): readonly Packet[] {
    if (this.heightCoverage === heightCoverage && this.current(water, useDepth, textures))
      return this.packets;
    this.inputs.length = 0;
    this.coverage.clear();
    this.heightCoverage = heightCoverage;
    const packets: Packet[] = [];
    const offshore: Packet[] = [];
    for (const entry of water) {
      if (useDepth && entry.coveredByOpaqueDepth) continue;
      const { mesh, first, count, ranges, ocean, clip, bounds, nativeWaterOwners } = entry;
      const packet: Packet = {
        mesh,
        first,
        count,
        ranges,
        ocean,
        clip,
        ownership: nativeWaterOwners && { bounds, owners: nativeWaterOwners },
      };
      this.inputs.push(packet);
      if (ocean) {
        offshore.push(packet);
        continue;
      }
      const authored = mesh.inlandWater?.parts;
      if (!authored?.length || first !== 0 || count !== mesh.indices.length) {
        packets.push(packet);
        continue;
      }
      const useCoverage = heightCoverage && mesh.inlandWater?.uv;
      const useMedium = !clip && !mesh.instances;
      // Whole surfaces don't need a temporary array of per-part packets.
      let split = useMedium && authored.some((part) => part.maps?.archiveMedium);
      if (useCoverage)
        for (const part of authored) {
          const key = waterHeightCoverageKey(part);
          if (!key) continue;
          const coverage = textures.get(key);
          this.coverage.set(key, coverage);
          if (coverage) split = true;
        }
      if (!split) {
        packets.push(packet);
        continue;
      }
      for (const part of authored) {
        const key = useCoverage ? waterHeightCoverageKey(part) : undefined;
        const coverage = key ? this.coverage.get(key) : undefined;
        const archiveMedium = useMedium && Boolean(part.maps?.archiveMedium);
        packets.push({ ...packet, first: part.first, count: part.count, archiveMedium, coverage });
      }
    }
    // The previous stable sort placed all ocean surfaces last.
    for (const packet of offshore) packets.push(packet);
    return (this.packets = packets);
  }
}

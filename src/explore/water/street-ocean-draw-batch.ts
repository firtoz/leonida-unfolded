import { emptyBounds } from "../../map/native-spatial";
import type { StreetChunk } from "../assets/street-mesh";
import type { StreetWebgpuWaterPacket } from "../webgpu/street-webgpu-water";
import { streetOceanRenderBatch } from "./street-water-constants";
import { streetWebgpuVertexLayout } from "../webgpu/street-webgpu-constants";

type OceanBatch = {
  first: number;
  end: number;
  packet: StreetWebgpuWaterPacket;
  retired?: StreetChunk;
};

function batchBytes({
  mesh,
  ocean,
  first,
  count,
  ranges,
  clip,
  coverage,
}: StreetWebgpuWaterPacket) {
  const vertexCount = mesh.vertices.length / 4;
  if (
    !ocean ||
    mesh.kind !== "water" ||
    !mesh.id.startsWith("ocean:") ||
    mesh.instances ||
    mesh.inlandWater ||
    mesh.roller ||
    ranges ||
    clip ||
    coverage ||
    first !== 0 ||
    count !== mesh.indices.length ||
    count === 0 ||
    count % 3 !== 0 ||
    vertexCount % 1 !== 0 ||
    mesh.appearance?.uv.length !== vertexCount * 2
  )
    return 0;
  return vertexCount * streetWebgpuVertexLayout.strideBytes + count * Uint32Array.BYTES_PER_ELEMENT;
}

function selectOceanRun(packets: readonly StreetWebgpuWaterPacket[]) {
  const limit = streetOceanRenderBatch.maximumBytes;
  let first = 0,
    end = 0,
    start = 0,
    bytes = 0;
  for (const [index, packet] of packets.entries()) {
    const cost = batchBytes(packet);
    if (!cost || cost > limit) {
      start = index + 1;
      bytes = 0;
      continue;
    }
    if (bytes + cost > limit) {
      start = index;
      bytes = 0;
    }
    bytes += cost;
    if (index + 1 - start > end - first) {
      first = start;
      end = index + 1;
    }
  }
  return { first, end };
}

export class StreetOceanDrawBatch {
  // The packet planner publishes a new immutable list on selection changes.
  private readonly runs = new WeakMap<
    readonly StreetWebgpuWaterPacket[],
    { first: number; end: number }
  >();
  private resident?: { sources: StreetChunk[]; packet: StreetWebgpuWaterPacket };
  private rebuildAt = -Infinity;

  prepare(
    packets: readonly StreetWebgpuWaterPacket[],
    origin: readonly [number, number, number],
    now: number,
  ): OceanBatch | undefined {
    let run = this.runs.get(packets);
    if (!run) {
      run = selectOceanRun(packets);
      this.runs.set(packets, run);
    }
    const { first, end } = run;
    if (end - first < 2) return;

    const previous = this.resident;
    if (
      previous?.sources.length === end - first &&
      previous.packet.mesh.origin.every((value, axis) => value === origin[axis]) &&
      previous.sources.every((mesh, index) => mesh === packets[first + index].mesh)
    )
      return { first, end, packet: previous.packet };
    if (now < this.rebuildAt) return;
    this.rebuildAt = now + streetOceanRenderBatch.rebuildIntervalMilliseconds;

    const sources = packets.slice(first, end).map(({ mesh }) => mesh);
    const vertices = new Float32Array(
      sources.reduce((size, mesh) => size + mesh.vertices.length, 0),
    );
    const uv = new Float32Array(vertices.length / 2);
    const indices = new Uint32Array(sources.reduce((size, mesh) => size + mesh.indices.length, 0));
    const bounds = emptyBounds();
    let vertexOffset = 0,
      indexOffset = 0;
    for (const mesh of sources) {
      const vertexCount = mesh.vertices.length / 4;
      // Ocean tiles have already been placed in the Explore origin by StreetWorld.
      // Copy the position, water selector and both UV components as authored.
      vertices.set(mesh.vertices, vertexOffset * 4);
      uv.set(mesh.appearance!.uv, vertexOffset * 2);
      for (let index = 0; index < mesh.indices.length; index++) {
        const local = mesh.indices[index];
        if (local >= vertexCount) return;
        indices[indexOffset++] = vertexOffset + local;
      }
      for (let axis = 0; axis < 3; axis++) {
        const offset = mesh.origin[axis] - origin[axis];
        bounds[axis] = Math.min(bounds[axis], mesh.bounds[axis] + offset);
        bounds[axis + 3] = Math.max(bounds[axis + 3], mesh.bounds[axis + 3] + offset);
      }
      vertexOffset += vertexCount;
    }
    const mesh: StreetChunk = {
      id: "ocean:batch",
      kind: "water",
      origin: [...origin],
      bounds,
      vertices,
      indices,
      appearance: { uv, spans: [{ first: 0, count: indices.length, texture: null }] },
    };
    const packet = { mesh, first: 0, count: indices.length, ocean: true };
    this.resident = { sources, packet };
    return { first, end, packet, retired: previous?.packet.mesh };
  }
}

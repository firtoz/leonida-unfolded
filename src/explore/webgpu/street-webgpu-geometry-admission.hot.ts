import type { StreetChunk } from "../assets/street-mesh";
import type { GpuGeometry } from "./street-webgpu-resources";
import {
  streetWebgpuFramePacing,
  streetWebgpuGeometryUploadBytesPerFrame,
} from "./street-webgpu-constants";

type Ticket = { frame: number; bytes: number; buffers: GPUBuffer[]; ready: boolean };
type Transfer = {
  buffer: number;
  lanes: readonly (ArrayBufferView<ArrayBuffer> | undefined)[];
};
// Base uploads are keyed by their source mesh. Road lanes belong to a
// specific allocation of that mesh and expire with it on eviction.
type Source = StreetChunk | GpuGeometry;
export type MeshRequest = {
  admission: GeometryAdmission;
  frame: number;
  indices?: GPUBuffer;
  staged?: boolean;
} & ({ mesh: StreetChunk; road?: never } | { mesh?: never; road: GpuGeometry });

// Reserve the full compute job before issuing any writes or binding its output.
// A failed createBuffer can return an invalid object before the scope settles.
export class GeometryAdmission {
  private tickets = new Map<Source, Ticket>();
  private blocked = new Map<Source, number>();
  private lastFrame = 0;
  private transfers = Promise.resolve();
  reservedBytes(mesh: Source) {
    return this.tickets.get(mesh)?.bytes ?? 0;
  }

  get deferredCount() {
    return this.blocked.size;
  }
  pending = 0;
  private closed = false;
  constructor(
    private device: GPUDevice,
    private recover: (bytes: number) => Promise<boolean>,
    private wake: () => void,
    private fail: (error: unknown) => void,
  ) {}

  take(mesh: Source, frame: number, descriptors: GPUBufferDescriptor[], transfers?: Transfer[]) {
    const ticket = this.tickets.get(mesh);
    if (ticket) {
      ticket.frame = frame;
      if (!ticket.ready) return null;
      this.remove(mesh, ticket, false);
      return ticket.buffers;
    }
    if (this.closed) return null;
    if (this.blocked.has(mesh)) {
      this.blocked.set(mesh, frame);
      return null;
    }
    const bytes = descriptors.reduce((sum, d) => sum + d.size, 0);
    if (this.pending && this.pending + bytes > streetWebgpuGeometryUploadBytesPerFrame) return null;
    const next: Ticket = { frame, bytes, buffers: [], ready: false };
    this.tickets.set(mesh, next);
    this.pending += bytes;
    void this.allocate(mesh, next, descriptors, transfers).catch((error) => {
      if (this.tickets.get(mesh) === next) this.remove(mesh, next, true);
      if (!this.closed) this.fail(error);
    });
    return null;
  }

  private async allocate(
    mesh: Source,
    ticket: Ticket,
    descriptors: GPUBufferDescriptor[],
    transfers?: Transfer[],
  ) {
    const { device } = this;
    device.pushErrorScope("out-of-memory");
    let raised: unknown;
    try {
      for (const descriptor of descriptors) ticket.buffers.push(device.createBuffer(descriptor));
    } catch (error) {
      raised = error;
    }
    const error = (await device.popErrorScope()) ?? raised;
    if (this.tickets.get(mesh) !== ticket) return;
    if (error) {
      this.remove(mesh, ticket, true);
      if (!(error instanceof GPUOutOfMemoryError)) throw error;
      this.blocked.set(mesh, ticket.frame);
      if (await this.recover(ticket.bytes)) this.blocked.delete(mesh);
    } else {
      if (transfers && ticket.frame >= this.lastFrame) {
        // Serialise large copies across meshes. Publish nothing until the
        // whole set of lanes and the index buffer have been queue-written.
        const task = this.transfers.then(() => this.transfer(ticket, transfers));
        this.transfers = task.catch(() => {});
        await task;
        if (this.tickets.get(mesh) !== ticket) return;
      }
      if (ticket.frame < this.lastFrame) this.remove(mesh, ticket, true);
      else ticket.ready = true;
    }
    if (!this.closed) this.wake();
  }

  private async transfer(ticket: Ticket, transfers: readonly Transfer[]) {
    const word = Uint32Array.BYTES_PER_ELEMENT;
    let remaining = 0;
    for (const { buffer, lanes } of transfers) {
      const target = ticket.buffers[buffer];
      let offset = 0;
      for (const lane of lanes) {
        if (!lane) continue;
        for (let i = 0; i < lane.byteLength;) {
          if (!remaining) {
            // Give camera input and the next display tick a chance to run.
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            if (this.closed || ticket.frame < this.lastFrame) return;
            remaining = streetWebgpuFramePacing.meshTransferSliceBytes;
          }
          const size = Math.min(lane.byteLength - i, remaining);
          const aligned = size - (size % word);
          const start = lane.byteOffset + i;
          if (aligned) this.device.queue.writeBuffer(target, offset, lane.buffer, start, aligned);
          offset += aligned;
          remaining -= aligned;
          i += aligned;
          if (aligned === size) continue;
          // Packing and odd 16-bit index counts require a zero-padded word.
          const tail = new Uint8Array(word);
          tail.set(new Uint8Array(lane.buffer, start + aligned, size - aligned));
          this.device.queue.writeBuffer(target, offset, tail);
          i += size - aligned;
          offset += word;
          remaining -= word;
        }
      }
    }
  }

  private remove(mesh: Source, ticket: Ticket, destroy: boolean) {
    this.tickets.delete(mesh);
    this.pending -= ticket.bytes;
    if (destroy) for (const buffer of ticket.buffers) buffer.destroy();
  }

  sweep(frame: number) {
    this.lastFrame = frame;
    for (const [mesh, last] of this.blocked) if (last < frame) this.blocked.delete(mesh);
    for (const [mesh, ticket] of this.tickets)
      if ((this.closed || ticket.ready) && ticket.frame < frame) this.remove(mesh, ticket, true);
  }
  dispose() {
    this.closed = true;
    this.sweep(Infinity);
  }
}

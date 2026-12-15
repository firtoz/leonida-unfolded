import type { StreetChunk } from "../assets/street-mesh";
import { streetWebgpuGeometryUploadBytesPerFrame } from "./street-webgpu-constants";

type Ticket = { frame: number; bytes: number; buffers: GPUBuffer[]; ready: boolean };
export type MeshRequest = {
  admission: GeometryAdmission;
  mesh: StreetChunk;
  frame: number;
  indices?: GPUBuffer;
};

// Reserve the full compute job before issuing any writes or binding its output.
// A failed createBuffer can return an invalid object before the scope settles.
export class GeometryAdmission {
  private tickets = new Map<StreetChunk, Ticket>();
  private blocked = new Map<StreetChunk, number>();
  private lastFrame = 0;
  reservedBytes(mesh: StreetChunk) {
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

  take(mesh: StreetChunk, frame: number, descriptors: GPUBufferDescriptor[]) {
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
    void this.allocate(mesh, next, descriptors).catch((error) => {
      if (!this.closed) this.fail(error);
    });
    return null;
  }

  private async allocate(mesh: StreetChunk, ticket: Ticket, descriptors: GPUBufferDescriptor[]) {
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
    } else if (ticket.frame < this.lastFrame) this.remove(mesh, ticket, true);
    else ticket.ready = true;
    if (!this.closed) this.wake();
  }

  private remove(mesh: StreetChunk, ticket: Ticket, destroy: boolean) {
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

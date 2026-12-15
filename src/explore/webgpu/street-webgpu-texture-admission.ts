import {
  streetWebgpuTextureAdmission,
  streetWebgpuTextureUploadBytesPerFrame,
} from "./street-webgpu-constants";

type Ticket<K extends object, R> = {
  key: K;
  bytes: number;
  residentBytes?: number;
  valid?: () => boolean;
  allocate: () => GPUTexture;
  upload: (texture: GPUTexture) => R;
  publish: (resident: R) => void;
};
type Batch<K extends object, R> = {
  tickets: Ticket<K, R>[];
  candidates: Map<Ticket<K, R>, GPUTexture>;
  phase: "allocating" | "ready" | "uploading" | "recovering" | "retry";
  retried: boolean;
};

// No GPU object enters the resident maps before both scoped operations complete.
export class StreetWebgpuTextureAdmission<K extends object, R> {
  private reserved = 0;
  get unallocatedBytes() {
    let bytes = 0;
    for (const ticket of this.waiting) bytes += ticket.residentBytes ?? ticket.bytes;
    for (const batch of this.batches) {
      if (batch.phase !== "recovering" && batch.phase !== "retry") continue;
      for (const ticket of batch.tickets) bytes += ticket.residentBytes ?? ticket.bytes;
    }
    return bytes;
  }

  get reservedBytes() {
    return this.reserved;
  }

  private readonly reservations = new Map<K, Ticket<K, R>>();
  private readonly waiting: Ticket<K, R>[] = [];
  private readonly batches: Batch<K, R>[] = [];
  private recovery?: Promise<void | boolean>;
  private closed = false;

  constructor(
    private readonly device: GPUDevice,
    private readonly reclaim: (bytes: number) => Promise<void | boolean>,
    private readonly wake: () => void,
    private readonly stop: (error: unknown) => void,
    private readonly defer?: (key: K) => void,
  ) {}

  pending(key: K) {
    return this.reservations.has(key);
  }

  enqueue(ticket: Ticket<K, R>) {
    const { texturesPerBatch, concurrentBatches } = streetWebgpuTextureAdmission;
    // Canceling a handle releases its reservation, but an active scope still
    // owns its objects and payloads until that scope settles.
    const outstanding =
      this.waiting.length + this.batches.reduce((sum, batch) => sum + batch.tickets.length, 0);
    if (
      this.closed ||
      this.recovery ||
      this.pending(ticket.key) ||
      outstanding >= texturesPerBatch * concurrentBatches
    )
      return false;
    this.reserved += ticket.residentBytes ?? ticket.bytes;
    this.reservations.set(ticket.key, ticket);
    this.waiting.push(ticket);
    return true;
  }

  cancel(key: K) {
    const ticket = this.reservations.get(key);
    if (!ticket) return;
    this.reservations.delete(key);
    const waiting = this.waiting.indexOf(ticket);
    if (waiting >= 0) {
      this.waiting.splice(waiting, 1);
      this.reserved -= ticket.residentBytes ?? ticket.bytes;
    }
  }

  allocate() {
    if (this.closed || this.recovery) return;
    for (const batch of this.batches) if (batch.phase === "retry") this.allocateBatch(batch);
    const { texturesPerBatch, concurrentBatches } = streetWebgpuTextureAdmission;
    while (this.waiting.length && this.batches.length < concurrentBatches) {
      const tickets: Ticket<K, R>[] = [];
      let bytes = 0;
      while (this.waiting.length && tickets.length < texturesPerBatch) {
        const ticket = this.waiting[0];
        if (bytes && bytes + ticket.bytes > streetWebgpuTextureUploadBytesPerFrame) break;
        tickets.push(this.waiting.shift()!);
        bytes += ticket.bytes;
      }
      const batch: Batch<K, R> = {
        tickets,
        candidates: new Map(),
        phase: "allocating",
        retried: false,
      };
      this.batches.push(batch);
      this.allocateBatch(batch);
    }
  }

  // This runs inside frame upload scheduling. In particular, confirmation of
  // an allocation never writes bytes from an asynchronous scope callback.
  upload(reserveBytes: (bytes: number) => boolean) {
    if (this.closed || this.recovery) return;
    for (const batch of [...this.batches]) {
      if (batch.phase === "uploading") continue;
      if (batch.phase !== "ready") break;
      if (!this.keepCurrent(batch)) continue;
      if (!reserveBytes(this.bytes(batch))) break;
      batch.phase = "uploading";
      const residents = new Map<Ticket<K, R>, R>();
      void this.verify(() => {
        for (const ticket of batch.tickets)
          residents.set(ticket, ticket.upload(batch.candidates.get(ticket)!));
      })
        .then(async (error) => {
          if (this.closed || !this.keepCurrent(batch)) return;
          if (error) {
            await this.retry(batch, error);
            return;
          }
          for (const ticket of batch.tickets) {
            ticket.publish(residents.get(ticket)!);
            batch.candidates.delete(ticket);
          }
          this.finish(batch);
        })
        .catch((error) => this.fail(error));
    }
  }

  dispose() {
    this.closed = true;
    for (const batch of this.batches) this.discard(batch);
    this.batches.length = this.waiting.length = 0;
    this.reservations.clear();
    this.reserved = 0;
  }

  private allocateBatch(batch: Batch<K, R>) {
    if (!this.keepCurrent(batch)) return;
    batch.phase = "allocating";
    void this.verify(() => {
      for (const ticket of batch.tickets) batch.candidates.set(ticket, ticket.allocate());
    })
      .then(async (error) => {
        if (this.closed || !this.keepCurrent(batch)) return;
        if (error) {
          await this.retry(batch, error);
          return;
        }
        batch.phase = "ready";
        this.wake();
      })
      .catch((error) => this.fail(error));
  }

  private async retry(batch: Batch<K, R>, error: GPUError) {
    this.discard(batch);
    if (error instanceof GPUOutOfMemoryError && batch.retried && this.defer) {
      for (const ticket of batch.tickets) this.defer(ticket.key);
      this.finish(batch);
      return;
    }
    if (!(error instanceof GPUOutOfMemoryError) || batch.retried) {
      this.fail(error);
      return;
    }
    batch.retried = true;
    batch.phase = "recovering";
    while (this.recovery) await this.recovery;
    if (this.closed || !this.keepCurrent(batch)) return;
    const recovery = this.reclaim(this.bytes(batch));
    this.recovery = recovery;
    try {
      const released = await recovery;
      if (this.closed) return;
      if (released === false && this.defer) {
        for (const ticket of batch.tickets) this.defer(ticket.key);
        this.finish(batch);
        return;
      }
    } finally {
      if (this.recovery === recovery) this.recovery = undefined;
    }
    if (this.closed || !this.keepCurrent(batch)) return;
    batch.phase = "retry";
    this.wake();
  }

  private async verify(operation: () => void) {
    const { device } = this;
    device.pushErrorScope("validation");
    device.pushErrorScope("out-of-memory");
    let raised = false,
      cause: unknown;
    try {
      operation();
    } catch (error) {
      raised = true;
      cause = error;
    }
    const memory = device.popErrorScope();
    const validation = device.popErrorScope();
    const [outOfMemory, invalid] = await Promise.all([memory, validation]);
    if (raised) throw cause;
    return invalid ?? outOfMemory;
  }

  private keepCurrent(batch: Batch<K, R>) {
    batch.tickets = batch.tickets.filter((ticket) => {
      if (this.reservations.get(ticket.key) === ticket) {
        if (!ticket.valid || ticket.valid()) return true;
        this.reservations.delete(ticket.key);
      }
      this.reserved -= ticket.residentBytes ?? ticket.bytes;
      batch.candidates.get(ticket)?.destroy();
      batch.candidates.delete(ticket);
      return false;
    });
    if (batch.tickets.length) return true;
    this.finish(batch);
    return false;
  }

  private bytes(batch: Batch<K, R>) {
    return batch.tickets.reduce((sum, ticket) => sum + ticket.bytes, 0);
  }

  private discard(batch: Batch<K, R>) {
    for (const texture of batch.candidates.values()) texture.destroy();
    batch.candidates.clear();
  }

  private finish(batch: Batch<K, R>) {
    for (const ticket of batch.tickets) {
      this.reserved -= ticket.residentBytes ?? ticket.bytes;
      this.reservations.delete(ticket.key);
    }
    this.batches.splice(this.batches.indexOf(batch), 1);
    this.wake();
  }

  private fail(error: unknown) {
    if (this.closed) return;
    this.dispose();
    this.stop(error);
  }
}

// Only a recipe-backed victim of a failed admission may retain a reload
// through staging pressure. Its original byte count bounds the lease.
export class StreetWebgpuTextureRecoveryLeases<K extends object, S extends object> {
  private victims = new WeakMap<K, { recipe: object; bytes: number }>();
  private readonly payloads = new Map<K, { source: S; reloaded?: true }>();

  get available() {
    return streetWebgpuTextureAdmission.texturesPerBatch - this.payloads.size;
  }

  reserve(key: K, recipe: object, bytes: number, source?: S) {
    if (this.victims.has(key)) return false;
    this.victims.set(key, { recipe, bytes });
    if (source && this.available) this.payloads.set(key, { source });
    return true;
  }

  stage(key: K, recipe: object | undefined, source: S, bytes: number) {
    const victim = this.victims.get(key);
    if (
      victim &&
      victim.recipe === recipe &&
      victim.bytes === bytes &&
      (this.available || this.payloads.has(key))
    )
      this.payloads.set(key, { source, reloaded: true });
  }

  get(key: K, recipe: (key: K) => object | undefined) {
    const victim = this.victims.get(key);
    if (!victim) return;
    if (victim.recipe !== recipe(key)) {
      this.cancel(key);
      return;
    }
    return this.payloads.get(key)?.source;
  }

  *staged() {
    for (const [key, payload] of this.payloads) if (payload.reloaded) yield key;
  }

  replaceSource(key: K) {
    this.payloads.delete(key);
  }

  release(key: K, source: S) {
    const payload = this.payloads.get(key);
    if (!payload || payload.source === source) this.cancel(key);
  }

  cancel(key: K) {
    this.victims.delete(key);
    this.payloads.delete(key);
  }
  clear() {
    this.victims = new WeakMap();
    this.payloads.clear();
  }
}

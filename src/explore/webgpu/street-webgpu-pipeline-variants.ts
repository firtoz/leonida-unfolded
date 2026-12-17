import { streetWebgpuFramePacing } from "./street-webgpu-constants";

export type StreetPipelineResolver = () => GPURenderPipeline | undefined;

// A synchronous pipeline creation can block all following queue submissions
// on the GPU process. Resolve streamed variants off the presentation path.
// The interactive worker can keep drawing resident surfaces in the meantime.
export class StreetPipelineVariants {
  private readonly pending: (() => void)[] = [];
  private running = 0;
  private disposed = false;
  onReady?: () => void;

  constructor(
    private readonly device: GPUDevice,
    private readonly descriptors: WeakMap<GPURenderPipeline, GPURenderPipelineDescriptor>,
    private readonly onError: (message: string) => void,
  ) {}

  create(descriptor: GPURenderPipelineDescriptor): StreetPipelineResolver {
    let resident: GPURenderPipeline | undefined;
    let requested = false;
    return () => {
      if (resident || requested || this.disposed) return resident;
      requested = true;
      if (!this.onReady) {
        resident = this.device.createRenderPipeline(descriptor);
        this.descriptors.set(resident, descriptor);
        return resident;
      }
      this.pending.push(async () => {
        try {
          const result = await this.device.createRenderPipelineAsync(descriptor);
          if (this.disposed) return;
          this.descriptors.set(result, descriptor);
          resident = result;
          this.onReady?.();
        } catch (error) {
          if (!this.disposed) this.onError(String(error));
        } finally {
          this.running--;
          this.pump();
        }
      });
      this.pump();
      return undefined;
    };
  }

  private pump() {
    while (
      this.running < streetWebgpuFramePacing.concurrentPipelineCompilations &&
      this.pending.length
    ) {
      this.running++;
      this.pending.shift()!();
    }
  }

  dispose() {
    this.disposed = true;
    this.onReady = undefined;
    this.pending.length = 0;
  }
}

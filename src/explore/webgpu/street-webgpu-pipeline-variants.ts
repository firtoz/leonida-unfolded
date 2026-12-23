import { currentDescriptor, currentVariant } from "./street-webgpu-live-shaders";
import { streetWebgpuFramePacing } from "./street-webgpu-constants";
import type { SkylinePipeline } from "./street-webgpu-pipeline-types";
import {
  aggregateReceiver,
  objectReceiver,
  skylineCoverageBits,
  streetSkylineStencil,
  type StreetSkylineStencil,
} from "../world/street-stencil-constants";

export type StreetPipelineResolver = () => GPURenderPipeline | undefined;

const branchMask = skylineCoverageBits.reduce<number>((bits, bit) => bits | bit, 0);

function skylineKey(
  state: StreetSkylineStencil,
  singleSided: boolean,
  cutout: boolean,
  omitBranches = false,
) {
  const mask = omitBranches ? ~branchMask : ~0;
  return `${state.compare}:${state.readMask & mask}:${state.writeMask & mask}:${state.offset}:${singleSided}:${cutout}`;
}

// A change of visible siblings can renumber the branch bits for a whole
// district. A missing pipeline then drops even resident roofs and windows
// for the lifetime of the retained scene. Keep the unlinked building
// passes available while compiling the new assignments.
export async function prepareSkylineVariants(
  streamed: StreetPipelineVariants,
  describe: (...args: Parameters<SkylinePipeline>) => GPURenderPipelineDescriptor,
  compile?: (descriptor: GPURenderPipelineDescriptor) => Promise<GPURenderPipeline>,
): Promise<SkylinePipeline> {
  const variants = new Map<string, StreetPipelineResolver>();
  if (compile) {
    const work: Promise<void>[] = [];
    for (const state of [
      streetSkylineStencil(objectReceiver, false, false, 0, 0, true),
      streetSkylineStencil(objectReceiver, true, false, 0, 0, true),
      streetSkylineStencil(aggregateReceiver, false, false, 0, 0, true),
      streetSkylineStencil(aggregateReceiver, false, false, 0, 0, true, true),
    ]) {
      for (const singleSided of [false, true])
        for (const cutout of [false, true]) {
          const key = skylineKey(state, singleSided, cutout);
          work.push(
            compile(describe(state, singleSided, cutout)).then((pipeline) => {
              variants.set(key, () => pipeline);
            }),
          );
        }
    }
    await Promise.all(work);
  }
  return (state, singleSided, cutout) => {
    const key = skylineKey(state, singleSided, cutout);
    let variant = variants.get(key);
    if (!variant) {
      const exact = streamed.create(describe(state, singleSided, cutout));
      // Keep depth, sidedness, alpha and the ordinary surface tests.
      // Never borrow a different branch's read or write bits.
      const base = variants.get(skylineKey(state, singleSided, cutout, true));
      variant = base ? () => exact() ?? base() : exact;
      variants.set(key, variant);
    }
    return variant();
  };
}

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
        resident = this.device.createRenderPipeline(
          import.meta.hot ? currentDescriptor(descriptor) : descriptor,
        );
        this.descriptors.set(resident, descriptor);
        return resident;
      }
      this.pending.push(async () => {
        try {
          // A shader may change while this variant is compiling. Register
          // only a pipeline for the revision still in use.
          let result: GPURenderPipeline;
          let source: GPURenderPipelineDescriptor;
          do {
            source = import.meta.hot ? currentDescriptor(descriptor) : descriptor;
            result = await this.device.createRenderPipelineAsync(source);
          } while (import.meta.hot && !this.disposed && !currentVariant(descriptor, source));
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

import type { StreetOceanSeed } from "../water/street-ocean-fft";
import { streetOceanSpectrum } from "../water/street-water-constants";
import type { OceanResources } from "./street-webgpu-ocean";

const { side, bands, phaseWords, bytesPerSlope, slopeChannels } = streetOceanSpectrum;

export class StreetWebgpuOcean {
  private seed?: StreetOceanSeed;
  private readonly steps: number[] = [];
  private readonly parameters = new Uint32Array(phaseWords);
  private readonly gradients = new Float32Array(this.parameters.buffer, 0, bands);

  constructor(
    private readonly device: GPUDevice,
    private readonly resources: OceanResources,
  ) {}

  generate(
    encoder: GPUCommandEncoder,
    seed: StreetOceanSeed,
    step: number,
    slot: 0 | 1,
    texture: GPUTexture,
  ) {
    const { device, resources } = this;
    if (this.seed !== seed) {
      device.queue.writeBuffer(resources.coefficients, 0, seed.coefficients);
      this.gradients.set(seed.gradients);
      this.seed = seed;
      this.steps.length = 0;
    }
    if (this.steps[slot] === step) return false;
    const target = resources.slots[slot];
    this.parameters[bands] = step;
    this.parameters[bands + 1] = Math.floor(step / 2 ** 32);
    device.queue.writeBuffer(target.parameters, 0, this.parameters);
    const pass = encoder.beginComputePass({ label: "Ocean displacement and slopes" });
    pass.setBindGroup(0, target.group);
    for (const pipeline of resources.pipelines) {
      pass.setPipeline(pipeline);
      pass.dispatchWorkgroups(side, bands);
    }
    pass.end();
    encoder.copyBufferToTexture(
      {
        buffer: resources.slopes,
        bytesPerRow: side * slopeChannels * bytesPerSlope,
        rowsPerImage: side,
      },
      { texture },
      [side, side, bands],
    );
    this.steps[slot] = step;
    return true;
  }

  dispose() {
    this.seed = undefined;
    this.resources.dispose();
  }
}

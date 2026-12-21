import { streetNearPlane } from "../world/street-grid";
import { streetWebgpuTemporal as settings } from "./street-webgpu-constants";
import { TemporalResources, temporalUniformFloats } from "./street-webgpu-temporal";

export class TemporalCamera {
  readonly data = new Float32Array(temporalUniformFloats);
  private readonly eye = new Float64Array(3);
  private samples = 0;

  reset() {
    this.samples = 0;
  }

  prepare(
    frame: Float32Array,
    origin: readonly number[],
    scale: number,
    width: number,
    height: number,
    nearPlane = streetNearPlane,
  ) {
    const data = this.data;
    data.copyWithin(16, 0, 16);
    data.set(frame.subarray(0, 16));
    let alignment = 0;
    for (let i = 0; i < 3; i++) {
      const position = origin[i] + frame[16 + i];
      data[32 + i] = position - this.eye[i];
      this.eye[i] = position;
      alignment += data[4 * i + 3] * data[4 * i + 19];
    }
    if (
      data[37] !== Math.fround(nearPlane) ||
      alignment < settings.cutForwardDot ||
      Math.hypot(data[32], data[33], data[34]) > settings.cutMeters
    )
      this.reset();
    // Subtract in double precision. At the far plane the remaining
    // offset is small enough to lose significant bits in a float near 1.
    data[35] = scale - 1;
    data[36] = Math.min(settings.historyWeight, this.samples / (1 + this.samples));
    data[37] = nearPlane;
    const [x, y] = settings.offsets[this.samples++ % settings.offsets.length];
    data[38] = x / settings.unitsPerPixel;
    data[39] = y / settings.unitsPerPixel;
    for (let i = 0; i < 16; i += 4) {
      frame[i] += (2 * data[38] * frame[i + 3]) / width;
      frame[i + 1] -= (2 * data[39] * frame[i + 3]) / height;
    }
  }
}

export class TemporalResolve extends TemporalResources {
  readonly camera = new TemporalCamera();
  private index = 0;

  paint(encoder: GPUCommandEncoder, destination: GPUTexture) {
    this.device.queue.writeBuffer(this.buffer, 0, this.camera.data);
    const group = this.groups[this.index];
    this.index = 1 - this.index;
    const pass = encoder.beginRenderPass({
      label: "Temporal resolve",
      colorAttachments: [destination, this.histories[this.index]].map((texture) => ({
        view: texture.createView(),
        loadOp: "clear" as const,
        storeOp: "store" as const,
      })),
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
  }
}

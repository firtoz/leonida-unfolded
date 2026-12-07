import { streetGpuTrace, type StreetPipelineTrace } from "../inspection/street-pipeline-trace";
import { streetPipelineCapture } from "../streaming/street-streaming-constants";

const timestampBytes = 2 * BigUint64Array.BYTES_PER_ELEMENT;

export class StreetWebgpuPipelineTimer {
  private readonly timestamps: GPUQuerySet;
  private readonly resolved: GPUBuffer;
  private readonly readback: GPUBuffer;
  private mapping = false;
  private disposed = false;
  private lastSample = -Infinity;

  constructor(private readonly device: GPUDevice) {
    this.timestamps = device.createQuerySet({ type: "timestamp", count: 2 });
    this.resolved = device.createBuffer({
      size: timestampBytes,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    this.readback = device.createBuffer({
      size: timestampBytes,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
  }

  sample(encoder: GPUCommandEncoder, frame: number, trace: StreetPipelineTrace) {
    const now = performance.now();
    if (this.mapping || now - this.lastSample < streetPipelineCapture.gpuSampleIntervalMilliseconds)
      return;
    this.lastSample = now;
    this.mapping = true;
    // Bracket both submitted command buffers. Earlier queue writes and other
    // submissions retain their own timing and are outside these markers.
    const marker = this.device.createCommandEncoder({ label: "Explore timing start" });
    marker
      .beginComputePass({
        timestampWrites: { querySet: this.timestamps, beginningOfPassWriteIndex: 0 },
      })
      .end();
    encoder
      .beginComputePass({
        timestampWrites: { querySet: this.timestamps, endOfPassWriteIndex: 1 },
      })
      .end();
    encoder.resolveQuerySet(this.timestamps, 0, 2, this.resolved, 0);
    encoder.copyBufferToBuffer(this.resolved, 0, this.readback, 0, timestampBytes);
    return {
      start: marker.finish(),
      collect: () => {
        void this.readback
          .mapAsync(GPUMapMode.READ)
          .then(() => {
            if (this.disposed) return;
            const [start, end] = new BigUint64Array(this.readback.getMappedRange());
            this.readback.unmap();
            if (trace === streetGpuTrace && end >= start)
              trace(
                "GPU duration at readback",
                `Frame ${frame} · ${(Number(end - start) / 1e6).toFixed(3)} ms GPU`,
              )();
          })
          .catch(() => {})
          .finally(() => {
            this.mapping = false;
          });
      },
    };
  }

  dispose() {
    this.disposed = true;
    this.timestamps.destroy();
    this.resolved.destroy();
    this.readback.destroy();
  }
}

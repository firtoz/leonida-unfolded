import {
  streetSkyScatteringAltitudes as levels,
  streetSkyScatteringGrid as grid,
  streetSkySolarBracket,
  type StreetSkyProfiles,
} from "../environment/street-sky-scattering";
import { streetCloudNoiseGrid as noiseGrid } from "../environment/street-sky-constants";
import {
  bakeCloudNoise,
  cloudNoiseStagingBytes,
  compileCloudNoise,
} from "./street-webgpu-cloud-noise";
import {
  scatteringLayout as layout,
  skyScatteringShader,
} from "./street-webgpu-sky-scattering-shader";

const floatBytes = Float32Array.BYTES_PER_ELEMENT;
const rowBytes = layout.rowFloats * floatBytes;
const profileFloats = layout.profileFloats * layout.profiles;
const dynamicFloats = profileFloats + layout.mixFloats;
const staticFloats = grid.directions.length * 2 + grid.solarSamples.length;
const parameterBytes = Math.ceil((dynamicFloats + staticFloats) / layout.rowFloats) * rowBytes;
const tableBytes = (layout.outputStart + levels) * rowBytes;
const maximumBytes = Math.max(cloudNoiseStagingBytes, tableBytes, parameterBytes);

export class StreetWebgpuSkyFields {
  private readonly parameters: GPUBuffer;
  private readonly table: GPUBuffer;
  private readonly scatterGroup: GPUBindGroup;
  private readonly interpolationGroup: GPUBindGroup;
  private readonly values = new Float32Array(dynamicFloats);
  private readonly previous = new Float32Array(dynamicFloats);
  private active?: StreetSkyProfiles;

  private constructor(
    private readonly device: GPUDevice,
    private readonly noise: GPUComputePipeline,
    private readonly scatter: GPUComputePipeline,
    private readonly interpolate: GPUComputePipeline,
  ) {
    this.parameters = device.createBuffer({
      label: "Explore atmosphere and solar angles",
      size: parameterBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true,
    });
    const data = new Float32Array(this.parameters.getMappedRange());
    let at = dynamicFloats;
    for (const [x, z] of grid.directions) {
      data[at++] = x;
      data[at++] = z;
    }
    data.set(grid.solarSamples, at);
    this.parameters.unmap();
    this.table = device.createBuffer({
      label: "Explore atmosphere profile tables",
      size: tableBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    const bind = (pipeline: GPUComputePipeline) =>
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.parameters } },
          { binding: 1, resource: { buffer: this.table } },
        ],
      });
    this.scatterGroup = bind(scatter);
    this.interpolationGroup = bind(interpolate);
  }

  static async create(device: GPUDevice) {
    const limits = device.limits;
    if (
      !limits ||
      limits.maxComputeInvocationsPerWorkgroup <
        Math.max(layout.workgroupSize, noiseGrid.workgroupSide ** 3) ||
      limits.maxComputeWorkgroupSizeX < layout.workgroupSize ||
      limits.maxComputeWorkgroupStorageSize < layout.scratchBytes ||
      limits.maxStorageBuffersPerShaderStage < 2 ||
      limits.maxBufferSize < maximumBytes ||
      limits.maxStorageBufferBindingSize < maximumBytes ||
      limits.maxTextureDimension3D < noiseGrid.side ||
      limits.maxComputeWorkgroupSizeY < noiseGrid.workgroupSide ||
      limits.maxComputeWorkgroupSizeZ < noiseGrid.workgroupSide ||
      limits.maxComputeWorkgroupsPerDimension <
        Math.max(grid.solarSamples.length, levels, noiseGrid.side / noiseGrid.workgroupSide)
    )
      return;
    const module = device.createShaderModule({
      label: "Explore atmospheric scattering",
      code: skyScatteringShader,
    });
    const compile = (entryPoint: string) =>
      device.createComputePipelineAsync({
        label: "Explore sky " + entryPoint,
        layout: "auto",
        compute: { module, entryPoint },
      });
    const pipelines = await Promise.all([
      compileCloudNoise(device),
      compile("scatter"),
      compile("interpolate"),
    ]).catch(() => undefined);
    if (pipelines) return new StreetWebgpuSkyFields(device, ...pipelines);
  }

  bakeNoise() {
    return bakeCloudNoise(this.device, this.noise);
  }

  write(
    encoder: GPUCommandEncoder,
    profiles: StreetSkyProfiles,
    destination: GPUBuffer,
    offsetBytes: number,
  ) {
    if (this.active !== profiles) {
      const { values, previous } = this;
      const writeProfile = (
        { atmosphere, planetRadius }: StreetSkyProfiles["lower"],
        at: number,
      ) => {
        values.set(atmosphere.rayleigh, at);
        values.set(atmosphere.mie, at + 4);
        values.set(atmosphere.absorption, at + 8);
        values[at + 12] = planetRadius;
        values[at + 13] = atmosphere.height;
      };
      writeProfile(profiles.lower, 0);
      writeProfile(profiles.upper, layout.profileFloats);
      let equal = true,
        changed = !this.active;
      for (let i = 0; i < layout.profileFloats; i++)
        equal &&= values[i] === values[i + layout.profileFloats];
      for (let i = 0; i < profileFloats; i++) changed ||= previous[i] !== values[i];
      const { lowerIndex, upperIndex, solarMix } = streetSkySolarBracket(profiles.sunZ);
      values.set(
        [lowerIndex, upperIndex, solarMix, equal ? 0 : profiles.weatherMix],
        profileFloats,
      );
      let resample = changed;
      for (let i = profileFloats; i < dynamicFloats; i++) resample ||= values[i] !== previous[i];
      if (resample) {
        this.device.queue.writeBuffer(this.parameters, 0, values);
        const pass = encoder.beginComputePass({ label: "Setup · Atmosphere profiles" });
        if (changed) {
          pass.setPipeline(this.scatter);
          pass.setBindGroup(0, this.scatterGroup);
          pass.dispatchWorkgroups(levels, grid.solarSamples.length, equal ? 1 : layout.profiles);
        }
        pass.setPipeline(this.interpolate);
        pass.setBindGroup(0, this.interpolationGroup);
        pass.dispatchWorkgroups(1);
        pass.end();
        previous.set(values);
      }
      this.active = profiles;
    }
    // The observer and cloud constants share the sky uniform buffer. Restore
    // its scattering rows after every host write, even when the tables persist.
    encoder.copyBufferToBuffer(
      this.table,
      layout.outputStart * rowBytes,
      destination,
      offsetBytes,
      levels * rowBytes,
    );
  }

  dispose() {
    this.parameters.destroy();
    this.table.destroy();
    this.active = undefined;
  }
}

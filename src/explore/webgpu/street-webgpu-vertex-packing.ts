import type { MeshRequest } from "./street-webgpu-geometry-admission.hot";
import type { StreetChunk } from "../assets/street-mesh";
import {
  streetWebgpuVertexPacking as config,
  streetWebgpuRoadVertexLayout as layout,
  streetWebgpuVertexLayout as baseLayout,
  streetWebgpuOpacityByteScale,
} from "./street-webgpu-constants";

const wordBytes = Uint32Array.BYTES_PER_ELEMENT;
const growCapacity = (required: number, ceiling = config.batchedBaseLimitBytes) =>
  Math.min(ceiling, 2 ** Math.ceil(Math.log2(required)));
const roadShader = `
struct Params {
  count:u32, secondUv:u32, thirdUv:u32, weights:u32,
  tangent:u32, secondTangent:u32, blend:u32, terrainControls:u32,
}
@group(0) @binding(0) var<uniform> params:Params;
@group(0) @binding(1) var<storage,read> source:array<u32>;
@group(0) @binding(2) var<storage,read_write> output:array<u32>;

fn lane(offset:u32,index:u32,fallback:u32)->u32{
  if(offset==${config.missingLane}u){return fallback;}
  return source[offset+index];
}

@compute @workgroup_size(${config.workgroupSize})
fn packRoad(@builtin(global_invocation_id) invocation:vec3<u32>){
  let i=invocation.x;
  if(i>=params.count){return;}
  let destination=i*${layout.strideBytes / wordBytes}u;
  let pair=i*2u;
  output[destination]=lane(params.secondUv,pair,0u);
  output[destination+1u]=lane(params.secondUv,pair+1u,0u);
  output[destination+${layout.thirdUvOffsetBytes / wordBytes}u]=lane(params.thirdUv,pair,0u);
  output[destination+${layout.thirdUvOffsetBytes / wordBytes + 1}u]=lane(params.thirdUv,pair+1u,0u);
  output[destination+${layout.weightsOffsetBytes / wordBytes}u]=lane(params.weights,i,${config.defaultWeights}u);
  output[destination+${layout.tangentOffsetBytes / wordBytes}u]=lane(params.tangent,pair,0u);
  output[destination+${layout.tangentOffsetBytes / wordBytes + 1}u]=lane(params.tangent,pair+1u,0u);
  output[destination+${layout.secondaryTangentOffsetBytes / wordBytes}u]=lane(params.secondTangent,pair,0u);
  output[destination+${layout.secondaryTangentOffsetBytes / wordBytes + 1}u]=lane(params.secondTangent,pair+1u,0u);
  let shift=(i%4u)*8u;
  let blend=(lane(params.blend,i/4u,0u)>>shift)&255u;
  let controls=(lane(params.terrainControls,i/2u,0u)>>((i%2u)*16u))&65535u;
  output[destination+${layout.decalBlendOffsetBytes / wordBytes}u]=
    blend | (controls << ${(layout.terrainWetnessOffsetBytes - layout.decalBlendOffsetBytes) * 8}u);
}
`;

const baseParameters = `
struct Params {
  count:u32, position:u32, uv:u32, normal:u32, tint:u32, opacity:u32,
}
`;
const baseOutputs = `@group(0) @binding(1) var<storage,read> source:array<u32>;
@group(0) @binding(2) var<storage,read_write> output:array<u32>;

fn lane(offset:u32,index:u32,fallback:u32)->u32{
  if(offset==${config.missingLane}u){return fallback;}
  return source[offset+index];
}

fn normalHalf(offset:u32,index:u32)->u32{
  return (lane(offset,index/2u,0u)>>((index%2u)*16u))&65535u;
}

fn packBaseVertex(params:Params,i:u32,destination:u32){
  let point=params.position+i*4u;
  let normal=i*3u;
  let opacity=(lane(params.opacity,i/4u,0xffffffffu)>>((i%4u)*8u))&255u;
  for(var k=0u;k<4u;k++){output[destination+k]=source[point+k];}
  output[destination+${baseLayout.uvOffsetBytes / wordBytes}u]=lane(params.uv,i*2u,0u);
  output[destination+${baseLayout.uvOffsetBytes / wordBytes + 1}u]=lane(params.uv,i*2u+1u,0u);
  output[destination+${baseLayout.normalOffsetBytes / wordBytes}u]=normalHalf(params.normal,normal)|(normalHalf(params.normal,normal+1u)<<16u);
  output[destination+${baseLayout.normalOffsetBytes / wordBytes + 1}u]=normalHalf(params.normal,normal+2u)|((opacity*${streetWebgpuOpacityByteScale}u)<<16u);
  output[destination+${baseLayout.tintOffsetBytes / wordBytes}u]=lane(params.tint,i,${config.defaultTint}u);
}
`;

const baseShader = `
${baseParameters}
@group(0) @binding(0) var<uniform> params:Params;
${baseOutputs}

@compute @workgroup_size(${config.workgroupSize})
fn packBase(@builtin(global_invocation_id) invocation:vec3<u32>){
  let i=invocation.x;
  if(i<params.count){packBaseVertex(params,i,i*${baseLayout.strideBytes / wordBytes}u);}
}
`;

const baseBatchShader = `
${baseParameters}
@group(0) @binding(0) var<storage,read> jobs:array<u32>;
${baseOutputs}

@compute @workgroup_size(${config.workgroupSize})
fn packBaseBatch(@builtin(workgroup_id) group:vec3<u32>,@builtin(local_invocation_index) laneIndex:u32){
  let job=jobs[jobs[0]+group.x];
  let params=Params(jobs[job],jobs[job+1u],jobs[job+2u],jobs[job+3u],jobs[job+4u],jobs[job+5u]);
  let i=(group.x-jobs[job+${config.baseBatchFirstWorkgroupWord}u])*${config.workgroupSize}u+laneIndex;
  if(i<params.count){
    packBaseVertex(params,i,jobs[job+${config.baseBatchOutputWord}u]+i*${baseLayout.strideBytes / wordBytes}u);
  }
}
`;

type PackingKernel = { pipeline: GPUComputePipeline; layout: GPUBindGroupLayout; label: string };
type VertexLane = ArrayBufferView<ArrayBuffer> | undefined;
type BaseBatchScratch = {
  metadata: GPUBuffer;
  source: GPUBuffer;
  output: GPUBuffer;
  group: GPUBindGroup;
};
type BaseBatchJob = {
  count: number;
  inputBytes: number;
  outputBytes: number;
  workgroups: number;
  sources: readonly VertexLane[];
};

export class StreetWebgpuVertexPacker {
  private readonly transient: GPUBuffer[] = [];
  private readonly baseBatch = new Map<GPUBuffer, BaseBatchJob>();
  private baseBatchInputBytes = 0;
  private baseBatchOutputBytes = 0;
  private baseBatchWorkgroups = 0;
  private baseBatchScratch?: BaseBatchScratch;
  private baseBatchScratchInUse = false;
  private baseBatchInput?: Uint8Array<ArrayBuffer>;
  private baseBatchJobs?: Uint32Array<ArrayBuffer>;

  private constructor(
    private readonly device: GPUDevice,
    private readonly road: PackingKernel,
    private readonly base: PackingKernel,
    private readonly batchedBase: PackingKernel,
  ) {}

  static async create(device: GPUDevice) {
    const compile = async (
      label: string,
      code: string,
      entryPoint: string,
    ): Promise<PackingKernel> => {
      const module = device.createShaderModule({ label, code });
      const pipeline = await device.createComputePipelineAsync({
        label,
        layout: "auto",
        compute: { module, entryPoint },
      });
      return { pipeline, layout: pipeline.getBindGroupLayout(0), label };
    };
    const [road, base, batchedBase] = await Promise.all([
      compile("Explore road attribute packing", roadShader, "packRoad"),
      compile("Explore base vertex packing", baseShader, "packBase"),
      compile("Explore batched base vertex packing", baseBatchShader, "packBaseBatch"),
    ]);
    return new StreetWebgpuVertexPacker(device, road, base, batchedBase);
  }

  encodeRoad(encoder: () => GPUCommandEncoder, mesh: StreetChunk, count: number) {
    if (count < config.minimumRoadVertices) return;
    return this.encode(this.road, encoder, count, layout.strideBytes, config.roadLaneBytes, [
      mesh.road?.uv,
      mesh.terrainTintUV,
      mesh.road?.weights,
      mesh.terrainTangents,
      mesh.terrainSecondaryTangents,
      mesh.decalBlend,
      mesh.terrainControls,
    ]);
  }

  encodeBase(
    encoder: () => GPUCommandEncoder,
    mesh: StreetChunk,
    count: number,
    uv: Float32Array<ArrayBuffer> | undefined,
    request?: MeshRequest,
  ) {
    if (mesh.roller) return;
    const sources = [mesh.vertices, uv, mesh.normals, mesh.terrainColors, mesh.decalOpacity];
    return count < config.minimumBaseVertices
      ? this.queueBaseBatch(count, sources)
      : this.encode(
          this.base,
          encoder,
          count,
          baseLayout.strideBytes,
          config.baseLaneBytes,
          sources,
          request,
        );
  }

  private queueBaseBatch(count: number, sources: readonly VertexLane[]) {
    if (count < config.minimumBatchedBaseVertices) return;
    let inputBytes = 0;
    for (const [lane, data] of sources.entries()) {
      if (!data) continue;
      if (data.byteLength !== count * config.baseLaneBytes[lane]) return;
      inputBytes += Math.ceil(data.byteLength / wordBytes) * wordBytes;
    }
    const device = this.device;
    const outputBytes = count * baseLayout.strideBytes;
    const workgroups = Math.ceil(count / config.workgroupSize);
    const limit = Math.min(config.batchedBaseLimitBytes, device.limits.maxStorageBufferBindingSize);
    if (
      this.baseBatchInputBytes + inputBytes > limit ||
      this.baseBatchOutputBytes + outputBytes > limit ||
      this.baseBatchWorkgroups + workgroups > device.limits.maxComputeWorkgroupsPerDimension
    )
      return;
    const buffer = device.createBuffer({
      size: outputBytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.baseBatch.set(buffer, { count, inputBytes, outputBytes, workgroups, sources });
    this.baseBatchInputBytes += inputBytes;
    this.baseBatchOutputBytes += outputBytes;
    this.baseBatchWorkgroups += workgroups;
    return buffer;
  }

  cancelBaseBatch(buffer: GPUBuffer) {
    const job = this.baseBatch.get(buffer);
    if (!job) return;
    this.baseBatch.delete(buffer);
    this.baseBatchInputBytes -= job.inputBytes;
    this.baseBatchOutputBytes -= job.outputBytes;
    this.baseBatchWorkgroups -= job.workgroups;
  }

  flushBaseBatch(encoder: () => GPUCommandEncoder) {
    if (!this.baseBatch.size) return;
    const header = config.baseBatchHeaderWords;
    const jobWords = config.baseBatchJobWords;
    const groupStart = header + this.baseBatch.size * jobWords;

    if (!this.baseBatchInput || this.baseBatchInput.byteLength < this.baseBatchInputBytes)
      this.baseBatchInput = new Uint8Array(growCapacity(this.baseBatchInputBytes));
    const jobCount = groupStart + this.baseBatchWorkgroups;
    if (!this.baseBatchJobs || this.baseBatchJobs.length < jobCount)
      this.baseBatchJobs = new Uint32Array(growCapacity(jobCount));
    const input = this.baseBatchInput.subarray(0, this.baseBatchInputBytes);
    const jobs = this.baseBatchJobs.subarray(0, jobCount);
    jobs[0] = groupStart;
    let sourceOffset = 0,
      outputOffset = 0,
      groupOffset = 0,
      jobIndex = 0;
    for (const job of this.baseBatch.values()) {
      const index = header + jobIndex * jobWords;
      jobs[index] = job.count;
      for (const [lane, data] of job.sources.entries()) {
        jobs[index + lane + 1] = data ? sourceOffset / wordBytes : config.missingLane;
        if (!data) continue;
        input.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), sourceOffset);
        sourceOffset += Math.ceil(data.byteLength / wordBytes) * wordBytes;
      }
      jobs[index + config.baseBatchOutputWord] = outputOffset / wordBytes;
      jobs[index + config.baseBatchFirstWorkgroupWord] = groupOffset;
      jobs.fill(index, groupStart + groupOffset, groupStart + groupOffset + job.workgroups);
      groupOffset += job.workgroups;
      outputOffset += job.outputBytes;
      jobIndex++;
    }
    const { device, batchedBase: kernel } = this;
    const { metadata, source, output, group } = this.reserveBaseBatchScratch(
      jobs.byteLength,
      input.byteLength,
      this.baseBatchOutputBytes,
    );
    // Each dispatch reads its inputs when the encoder is submitted. A later
    // flush in the same submission must write to different scratch buffers.
    device.queue.writeBuffer(metadata, 0, jobs);
    device.queue.writeBuffer(source, 0, input);
    const command = encoder();
    const pass = command.beginComputePass({ label: kernel.label });
    pass.setPipeline(kernel.pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(this.baseBatchWorkgroups);
    pass.end();
    outputOffset = 0;
    for (const [buffer, job] of this.baseBatch) {
      command.copyBufferToBuffer(output, outputOffset, buffer, 0, job.outputBytes);
      outputOffset += job.outputBytes;
    }
    this.clearBaseBatch();
  }

  private reserveBaseBatchScratch(metadataBytes: number, sourceBytes: number, outputBytes: number) {
    if (this.baseBatchScratchInUse) {
      const scratch = this.createBaseBatchScratch(metadataBytes, sourceBytes, outputBytes);
      this.transient.push(scratch.metadata, scratch.source, scratch.output);
      return scratch;
    }
    this.baseBatchScratchInUse = true;
    const prior = this.baseBatchScratch;
    if (
      prior &&
      prior.metadata.size >= metadataBytes &&
      prior.source.size >= sourceBytes &&
      prior.output.size >= outputBytes
    )
      return prior;
    return (this.baseBatchScratch = this.createBaseBatchScratch(
      metadataBytes,
      sourceBytes,
      outputBytes,
      prior,
    ));
  }

  private createBaseBatchScratch(
    metadataBytes: number,
    sourceBytes: number,
    outputBytes: number,
    prior?: BaseBatchScratch,
  ): BaseBatchScratch {
    const { device } = this;
    const limit = Math.min(device.limits.maxStorageBufferBindingSize, config.batchedBaseLimitBytes);
    const reserve = (buffer: GPUBuffer | undefined, size: number, usage: GPUBufferUsageFlags) => {
      if (buffer && buffer.size >= size) return buffer;
      buffer?.destroy();
      return device.createBuffer({
        size: growCapacity(size, limit),
        usage: GPUBufferUsage.STORAGE | usage,
      });
    };
    const metadata = reserve(prior?.metadata, metadataBytes, GPUBufferUsage.COPY_DST);
    const source = reserve(prior?.source, sourceBytes, GPUBufferUsage.COPY_DST);
    const output = reserve(prior?.output, outputBytes, GPUBufferUsage.COPY_SRC);
    const group = device.createBindGroup({
      layout: this.batchedBase.layout,
      entries: [
        { binding: 0, resource: { buffer: metadata } },
        { binding: 1, resource: { buffer: source } },
        { binding: 2, resource: { buffer: output } },
      ],
    });
    return { metadata, source, output, group };
  }

  private clearBaseBatch() {
    this.baseBatch.clear();
    this.baseBatchInputBytes = 0;
    this.baseBatchOutputBytes = 0;
    this.baseBatchWorkgroups = 0;
  }

  private encode(
    kernel: PackingKernel,
    encoder: () => GPUCommandEncoder,
    count: number,
    stride: number,
    laneBytesPerVertex: readonly number[],
    sources: readonly VertexLane[],
    request?: MeshRequest,
  ) {
    const words = new Uint32Array(config.parameterWords);
    words[0] = count;
    let inputBytes = 0;
    for (const [i, data] of sources.entries()) {
      if (data && data.byteLength !== count * laneBytesPerVertex[i]) return;
      words[i + 1] = data ? inputBytes / wordBytes : config.missingLane;
      if (data) inputBytes += Math.ceil(data.byteLength / wordBytes) * wordBytes;
    }
    const { device } = this;
    const outputBytes = count * stride;
    const workgroups = Math.ceil(count / config.workgroupSize);
    if (
      Math.max(inputBytes, outputBytes) > device.limits.maxStorageBufferBindingSize ||
      workgroups > device.limits.maxComputeWorkgroupsPerDimension
    )
      return;
    const inputDescriptor: GPUBufferDescriptor = {
      label: kernel.label + " input",
      size: Math.max(wordBytes, inputBytes),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    };
    const paramsDescriptor: GPUBufferDescriptor = {
      size: words.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    };
    const outputDescriptor: GPUBufferDescriptor = {
      label: kernel.label + " output",
      size: outputBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_SRC,
    };

    let input: GPUBuffer, params: GPUBuffer, output: GPUBuffer;
    if (request) {
      const buffers = request.admission.take(request.mesh, request.frame, [
        inputDescriptor,
        paramsDescriptor,
        outputDescriptor,
        {
          label: "Explore base indices",
          size: Math.ceil(request.mesh.indices.byteLength / wordBytes) * wordBytes,
          usage:
            GPUBufferUsage.INDEX |
            GPUBufferUsage.COPY_DST |
            (request.mesh.kind === "terrain" ? GPUBufferUsage.COPY_SRC : 0),
        },
      ]);
      if (!buffers) return null;
      [input, params, output, request.indices] = buffers;
    } else {
      input = device.createBuffer(inputDescriptor);
      params = device.createBuffer(paramsDescriptor);
      output = device.createBuffer(outputDescriptor);
    }
    for (const [i, data] of sources.entries()) {
      if (!data) continue;
      const offset = words[i + 1] * wordBytes;
      const aligned = data.byteLength - (data.byteLength % wordBytes);
      if (aligned) device.queue.writeBuffer(input, offset, data.buffer, data.byteOffset, aligned);
      if (aligned < data.byteLength) {
        const tail = new Uint8Array(wordBytes);
        tail.set(new Uint8Array(data.buffer, data.byteOffset + aligned, data.byteLength - aligned));
        device.queue.writeBuffer(input, offset + aligned, tail);
      }
    }
    device.queue.writeBuffer(params, 0, words);
    const group = device.createBindGroup({
      layout: kernel.layout,
      entries: [
        { binding: 0, resource: { buffer: params } },
        { binding: 1, resource: { buffer: input } },
        { binding: 2, resource: { buffer: output } },
      ],
    });
    const pass = encoder().beginComputePass({ label: kernel.label });
    pass.setPipeline(kernel.pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(workgroups);
    pass.end();
    this.transient.push(input, params);
    return output;
  }

  dispose() {
    this.releaseSubmitted();
    this.baseBatchScratch?.metadata.destroy();
    this.baseBatchScratch?.source.destroy();
    this.baseBatchScratch?.output.destroy();
    this.baseBatchScratch = undefined;
    this.baseBatchInput = undefined;
    this.baseBatchJobs = undefined;
  }

  releaseSubmitted() {
    this.clearBaseBatch();
    this.baseBatchScratchInUse = false;
    for (const buffer of this.transient) buffer.destroy();
    this.transient.length = 0;
  }
}

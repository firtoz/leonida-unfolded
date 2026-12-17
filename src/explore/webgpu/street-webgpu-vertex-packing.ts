import { placedNormalShader } from "./street-webgpu-packed-normal";
import type { MeshRequest } from "./street-webgpu-geometry-admission.hot";
import type { StreetChunk } from "../assets/street-mesh";
import {
  streetWebgpuVertexPacking as config,
  streetWebgpuRoadVertexLayout as layout,
  streetWebgpuDecalVertexLayout as decalLayout,
  streetWebgpuVertexLayout as baseLayout,
  streetWebgpuOpacityByteScale,
} from "./street-webgpu-constants";
import { terrainIndexStorageUsage } from "./street-webgpu-terrain-scatter";

const wordBytes = Uint32Array.BYTES_PER_ELEMENT;
const growCapacity = (required: number, ceiling = config.batchLimitBytes) =>
  Math.min(ceiling, 2 ** Math.ceil(Math.log2(required)));
const roadParameters = `
struct RoadParams {
  count:u32, secondUv:u32, thirdUv:u32, weights:u32,
  tangent:u32, secondTangent:u32, blend:u32, terrainControls:u32,
}
`;
const packingBuffers = `@group(0) @binding(1) var<storage,read> source:array<u32>;
@group(0) @binding(2) var<storage,read_write> output:array<u32>;

fn lane(offset:u32,index:u32,fallback:u32)->u32{
  if(offset==${config.missingLane}u){return fallback;}
  return source[offset+index];
}

`;
const roadOutputs = `
fn blendByte(offset:u32,i:u32)->u32{
  return (lane(offset,i/4u,0u)>>((i%4u)*8u))&255u;
}

fn packRoadVertex(params:RoadParams,i:u32,destination:u32){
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
  let blend=blendByte(params.blend,i);
  let controls=(lane(params.terrainControls,i/2u,0u)>>((i%2u)*16u))&65535u;
  output[destination+${layout.decalBlendOffsetBytes / wordBytes}u]=
    blend | (controls << ${(layout.terrainWetnessOffsetBytes - layout.decalBlendOffsetBytes) * 8}u);
}
`;

const roadShader = `
${roadParameters}
@group(0) @binding(0) var<uniform> params:RoadParams;
${packingBuffers}
${roadOutputs}
@compute @workgroup_size(${config.workgroupSize})
fn packRoad(@builtin(global_invocation_id) invocation:vec3<u32>){
  let i=invocation.x;
  if(i<params.count){packRoadVertex(params,i,i*${layout.strideBytes / wordBytes}u);}
}
`;

const baseParameters = `
struct Params {
  count:u32, position:u32, uv:u32, normal:u32, tint:u32, opacity:u32, packed:u32,
}
`;
const baseOutputs = `${packingBuffers}
${placedNormalShader}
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
  var n:vec3u;
  if(params.packed!=${config.missingLane}u){
    n=placedNormal(source[params.packed+i]);
  }else{
    n=vec3u(normalHalf(params.normal,normal),normalHalf(params.normal,normal+1u),normalHalf(params.normal,normal+2u));
  }
  output[destination+${baseLayout.normalOffsetBytes / wordBytes}u]=n.x|(n.y<<16u);
  output[destination+${baseLayout.normalOffsetBytes / wordBytes + 1}u]=n.z|((opacity*${streetWebgpuOpacityByteScale}u)<<16u);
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

// One job per output stream. A workgroup always sees the same layout, even
// when several streams share the submission and scratch buffers.
const batchShader = `
${baseParameters}
${roadParameters}
@group(0) @binding(0) var<storage,read> jobs:array<u32>;
${baseOutputs}
${roadOutputs}

@compute @workgroup_size(${config.workgroupSize})
fn packBatch(@builtin(workgroup_id) group:vec3<u32>,@builtin(local_invocation_index) laneIndex:u32){
  let job=jobs[jobs[0]+group.x];
  let i=(group.x-jobs[job+${config.batchFirstWorkgroupWord}u])*${config.workgroupSize}u+laneIndex;
  let count=jobs[job];
  if(i>=count){return;}
  let start=jobs[job+${config.batchOutputWord}u];
  let kind=jobs[job+${config.batchKindWord}u];
  if(kind==${config.batchKind.road}u){
    let params=RoadParams(count,jobs[job+1u],jobs[job+2u],jobs[job+3u],jobs[job+4u],jobs[job+5u],jobs[job+6u],jobs[job+7u]);
    packRoadVertex(params,i,start+i*${layout.strideBytes / wordBytes}u);
  }else if(kind==${config.batchKind.decal}u){
    let destination=start+i*${decalLayout.strideBytes / wordBytes}u;
    let uv=jobs[job+1u];
    output[destination+${decalLayout.uvOffsetBytes / wordBytes}u]=lane(uv,i*2u,0u);
    output[destination+${decalLayout.uvOffsetBytes / wordBytes + 1}u]=lane(uv,i*2u+1u,0u);
    output[destination+${decalLayout.blendOffsetBytes / wordBytes}u]=blendByte(jobs[job+2u],i);
  }else{
    let params=Params(count,jobs[job+1u],jobs[job+2u],jobs[job+3u],jobs[job+4u],jobs[job+5u],jobs[job+6u]);
    packBaseVertex(params,i,start+i*${baseLayout.strideBytes / wordBytes}u);
  }
}
`;

type PackingKernel = { pipeline: GPUComputePipeline; layout: GPUBindGroupLayout; label: string };
type VertexLane = ArrayBufferView<ArrayBuffer> | undefined;
type BatchScratch = {
  metadata: GPUBuffer;
  source: GPUBuffer;
  output: GPUBuffer;
  group: GPUBindGroup;
};
type BatchKind = (typeof config.batchKind)[keyof typeof config.batchKind];
type VertexBatchJob = {
  kind: BatchKind;
  count: number;
  inputBytes: number;
  outputBytes: number;
  workgroups: number;
  sources: readonly VertexLane[];
};

export class StreetWebgpuVertexPacker {
  private readonly transient: GPUBuffer[] = [];
  private readonly batch = new Map<GPUBuffer, VertexBatchJob>();
  private batchInputBytes = 0;
  private batchOutputBytes = 0;
  private batchWorkgroups = 0;
  private batchScratch?: BatchScratch;
  private batchScratchInUse = false;
  private batchInput?: Uint8Array<ArrayBuffer>;
  private batchJobs?: Uint32Array<ArrayBuffer>;

  private constructor(
    private readonly device: GPUDevice,
    private readonly road: PackingKernel,
    private readonly base: PackingKernel,
    private readonly batched: PackingKernel,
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
    const [road, base, batched] = await Promise.all([
      compile("Explore road attribute packing", roadShader, "packRoad"),
      compile("Explore base vertex packing", baseShader, "packBase"),
      compile("Explore batched vertex packing", batchShader, "packBatch"),
    ]);
    return new StreetWebgpuVertexPacker(device, road, base, batched);
  }

  encodeRoad(
    encoder: () => GPUCommandEncoder,
    mesh: StreetChunk,
    count: number,
    request?: MeshRequest,
  ) {
    if (count < config.minimumBatchedRoadVertices) return;
    const sources = [
      mesh.road?.uv,
      mesh.terrainTintUV,
      mesh.road?.weights,
      mesh.terrainTangents,
      mesh.terrainSecondaryTangents,
      mesh.decalBlend,
      mesh.terrainControls,
    ];
    if (count < config.minimumRoadVertices)
      return this.queueBatch(
        config.batchKind.road,
        count,
        layout.strideBytes,
        config.roadLaneBytes,
        sources,
      );
    return this.encode(
      this.road,
      encoder,
      count,
      layout.strideBytes,
      config.roadLaneBytes,
      sources,
      request,
    );
  }

  encodeDecal(mesh: StreetChunk, count: number) {
    if (count < config.minimumBatchedDecalVertices) return;
    return this.queueBatch(
      config.batchKind.decal,
      count,
      decalLayout.strideBytes,
      config.decalLaneBytes,
      [mesh.road?.uv, mesh.decalBlend],
    );
  }

  encodeBase(
    encoder: () => GPUCommandEncoder,
    mesh: StreetChunk,
    count: number,
    uv: Float32Array<ArrayBuffer> | undefined,
    request?: MeshRequest,
  ) {
    if (mesh.roller || count < config.minimumBatchedBaseVertices) return;
    const sources = [
      mesh.vertices,
      uv,
      mesh.normals,
      mesh.terrainColors,
      mesh.decalOpacity,
      mesh.packedNormals,
    ];
    return count < config.minimumBaseVertices
      ? this.queueBatch(
          config.batchKind.base,
          count,
          baseLayout.strideBytes,
          config.baseLaneBytes,
          sources,
        )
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

  private queueBatch(
    kind: BatchKind,
    count: number,
    stride: number,
    laneBytes: readonly number[],
    sources: readonly VertexLane[],
  ) {
    let inputBytes = 0;
    for (let lane = 0; lane < sources.length; lane++) {
      const data = sources[lane];
      if (!data) continue;
      if (data.byteLength !== count * laneBytes[lane]) return;
      inputBytes += Math.ceil(data.byteLength / wordBytes) * wordBytes;
    }
    const device = this.device;
    const outputBytes = count * stride;
    const workgroups = Math.ceil(count / config.workgroupSize);
    const limit = this.batchLimit();
    if (
      this.batchInputBytes + inputBytes > limit ||
      this.batchOutputBytes + outputBytes > limit ||
      this.batchWorkgroups + workgroups > device.limits.maxComputeWorkgroupsPerDimension
    )
      return;
    const buffer = device.createBuffer({
      size: outputBytes,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    });
    this.batch.set(buffer, { kind, count, inputBytes, outputBytes, workgroups, sources });
    this.batchInputBytes += inputBytes;
    this.batchOutputBytes += outputBytes;
    this.batchWorkgroups += workgroups;
    return buffer;
  }

  cancelBaseBatch(buffer: GPUBuffer) {
    const job = this.batch.get(buffer);
    if (!job) return;
    this.batch.delete(buffer);
    this.batchInputBytes -= job.inputBytes;
    this.batchOutputBytes -= job.outputBytes;
    this.batchWorkgroups -= job.workgroups;
  }

  // Keep base and auxiliary streams together. Terrain copies read both in
  // the upload encoder, before the main frame is submitted.
  flushBaseBatch(encoder: () => GPUCommandEncoder) {
    if (!this.batch.size) return;
    const header = config.batchHeaderWords;
    const jobWords = config.batchJobWords;
    const groupStart = header + this.batch.size * jobWords;

    // A whole batch may use only default attribute values. The shader still
    // requires a non-empty storage binding in that case.
    const inputCapacity = Math.max(wordBytes, this.batchInputBytes);
    if (!this.batchInput || this.batchInput.byteLength < inputCapacity)
      this.batchInput = new Uint8Array(growCapacity(inputCapacity));
    const jobCount = groupStart + this.batchWorkgroups;
    if (!this.batchJobs || this.batchJobs.length < jobCount)
      this.batchJobs = new Uint32Array(growCapacity(jobCount));
    const input = this.batchInput.subarray(0, this.batchInputBytes);
    const jobs = this.batchJobs.subarray(0, jobCount);
    jobs[0] = groupStart;
    let sourceOffset = 0,
      outputOffset = 0,
      groupOffset = 0,
      jobIndex = 0;
    for (const job of this.batch.values()) {
      const index = header + jobIndex * jobWords;
      jobs[index] = job.count;
      jobs[index + config.batchKindWord] = job.kind;
      for (let lane = 0; lane < job.sources.length; lane++) {
        const data = job.sources[lane];
        jobs[index + lane + 1] = data ? sourceOffset / wordBytes : config.missingLane;
        if (!data) continue;
        input.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), sourceOffset);
        sourceOffset += Math.ceil(data.byteLength / wordBytes) * wordBytes;
      }
      jobs[index + config.batchOutputWord] = outputOffset / wordBytes;
      jobs[index + config.batchFirstWorkgroupWord] = groupOffset;
      jobs.fill(index, groupStart + groupOffset, groupStart + groupOffset + job.workgroups);
      groupOffset += job.workgroups;
      outputOffset += job.outputBytes;
      jobIndex++;
    }
    const { device, batched: kernel } = this;
    const { metadata, source, output, group } = this.reserveBatchScratch(
      jobs.byteLength,
      inputCapacity,
      this.batchOutputBytes,
    );
    // Each dispatch reads its inputs when the encoder is submitted. A later
    // flush in the same submission must write to different scratch buffers.
    device.queue.writeBuffer(metadata, 0, jobs);
    if (input.byteLength) device.queue.writeBuffer(source, 0, input);
    const command = encoder();
    const pass = command.beginComputePass({ label: kernel.label });
    pass.setPipeline(kernel.pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(this.batchWorkgroups);
    pass.end();
    outputOffset = 0;
    for (const [buffer, job] of this.batch) {
      command.copyBufferToBuffer(output, outputOffset, buffer, 0, job.outputBytes);
      outputOffset += job.outputBytes;
    }
    this.clearBatch();
  }

  private batchLimit() {
    const limits = this.device.limits;
    return Math.min(
      config.batchLimitBytes,
      limits.maxStorageBufferBindingSize,
      limits.maxBufferSize ?? Infinity,
    );
  }

  private reserveBatchScratch(metadataBytes: number, sourceBytes: number, outputBytes: number) {
    if (this.batchScratchInUse) {
      const scratch = this.createBatchScratch(metadataBytes, sourceBytes, outputBytes);
      this.transient.push(scratch.metadata, scratch.source, scratch.output);
      return scratch;
    }
    this.batchScratchInUse = true;
    const prior = this.batchScratch;
    if (
      prior &&
      prior.metadata.size >= metadataBytes &&
      prior.source.size >= sourceBytes &&
      prior.output.size >= outputBytes
    )
      return prior;
    return (this.batchScratch = this.createBatchScratch(
      metadataBytes,
      sourceBytes,
      outputBytes,
      prior,
    ));
  }

  private createBatchScratch(
    metadataBytes: number,
    sourceBytes: number,
    outputBytes: number,
    prior?: BatchScratch,
  ): BatchScratch {
    const { device } = this;
    const limit = this.batchLimit();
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
      layout: this.batched.layout,
      entries: [
        { binding: 0, resource: { buffer: metadata } },
        { binding: 1, resource: { buffer: source } },
        { binding: 2, resource: { buffer: output } },
      ],
    });
    return { metadata, source, output, group };
  }

  private clearBatch() {
    this.batch.clear();
    this.batchInputBytes = 0;
    this.batchOutputBytes = 0;
    this.batchWorkgroups = 0;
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
      const descriptors = [inputDescriptor, paramsDescriptor, outputDescriptor];
      const transfers = request.staged ? [{ buffer: 0, lanes: sources }] : undefined;
      if (request.mesh) {
        descriptors.push({
          label: "Explore base indices",
          size: Math.ceil(request.mesh.indices.byteLength / wordBytes) * wordBytes,
          usage:
            GPUBufferUsage.INDEX |
            GPUBufferUsage.COPY_DST |
            (request.mesh.kind === "terrain"
              ? GPUBufferUsage.COPY_SRC | terrainIndexStorageUsage()
              : 0),
        });
        transfers?.push({ buffer: 3, lanes: [request.mesh.indices] });
      }
      const buffers = request.admission.take(
        request.mesh ?? request.road,
        request.frame,
        descriptors,
        transfers,
      );
      if (!buffers) return null;
      [input, params, output, request.indices] = buffers;
    } else {
      input = device.createBuffer(inputDescriptor);
      params = device.createBuffer(paramsDescriptor);
      output = device.createBuffer(outputDescriptor);
    }
    if (!request?.staged)
      for (const [i, data] of sources.entries()) {
        if (!data) continue;
        const offset = words[i + 1] * wordBytes;
        const aligned = data.byteLength - (data.byteLength % wordBytes);
        if (aligned) device.queue.writeBuffer(input, offset, data.buffer, data.byteOffset, aligned);
        if (aligned < data.byteLength) {
          const tail = new Uint8Array(wordBytes);
          tail.set(
            new Uint8Array(data.buffer, data.byteOffset + aligned, data.byteLength - aligned),
          );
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
    this.batchScratch?.metadata.destroy();
    this.batchScratch?.source.destroy();
    this.batchScratch?.output.destroy();
    this.batchScratch = undefined;
    this.batchInput = undefined;
    this.batchJobs = undefined;
  }

  releaseSubmitted() {
    this.clearBatch();
    this.batchScratchInUse = false;
    for (const buffer of this.transient) buffer.destroy();
    this.transient.length = 0;
  }
}

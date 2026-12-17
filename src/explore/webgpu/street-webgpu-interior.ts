import { interiorClipEdgeCapacity, interiorClipEdgeTolerance } from "../world/street-interior";

const vectorFloats = 4;
const parameterFloats = vectorFloats * (1 + interiorClipEdgeCapacity);
const parameterBytes = parameterFloats * Float32Array.BYTES_PER_ELEMENT;
export const streetWebgpuInteriorBinding = 3;

export const streetWebgpuInteriorShader = `
struct PortalClip {
  header: vec4<f32>,
  edges: array<vec4<f32>, ${interiorClipEdgeCapacity}>,
}
@group(0) @binding(${streetWebgpuInteriorBinding}) var<uniform> interiorPortal: PortalClip;
override interiorPortalEnabled: bool = false;
fn insideInteriorPortal(pixel: vec2<f32>, viewport: vec2<f32>) -> bool {
  if(interiorPortal.header.x==0.0){return true;}
  let point=vec3(2.0*pixel.x/viewport.x-1.0,1.0-2.0*pixel.y/viewport.y,1.0);
  var inside=true;
  for(var i=0u;i<u32(interiorPortal.header.x);i++){
    let edge=interiorPortal.edges[i];
    inside=inside&&dot(edge.xyz,point)>=-${interiorClipEdgeTolerance};
    if(edge.w>0.0){
      if(inside){return true;}
      inside=true;
    }
  }
  return false;
}
`;

export class StreetWebgpuInteriorClips {
  private readonly indices = new Map<Float32Array, number>();
  private readonly strideBytes: number;
  private data = new Float32Array(0);
  private uniform?: GPUBuffer;

  constructor(private readonly device: GPUDevice) {
    const alignment = device.limits.minUniformBufferOffsetAlignment;
    this.strideBytes = Math.ceil(parameterBytes / alignment) * alignment;
  }

  prepare(clips: Iterable<Float32Array> | undefined) {
    if (this.indices.size) this.indices.clear();
    if (clips)
      for (const edges of clips)
        if (!this.indices.has(edges)) this.indices.set(edges, this.indices.size + 1);
    const size = (1 + this.indices.size) * this.strideBytes;
    const resized = !this.uniform || this.uniform.size < size;
    if (resized) {
      this.uniform?.destroy();
      const capacity = 2 ** Math.ceil(Math.log2(1 + this.indices.size)) * this.strideBytes;
      this.uniform = this.device.createBuffer({
        label: "Explore interior portal clips",
        size: capacity,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.data = new Float32Array(capacity / Float32Array.BYTES_PER_ELEMENT);
    }
    if (this.indices.size) this.upload();
    return resized;
  }

  reproject(clips: ReadonlyMap<Float32Array, Float32Array>) {
    for (const edges of this.indices.keys()) if (!clips.has(edges)) return false;
    this.upload(clips);
    return true;
  }

  private upload(clips?: ReadonlyMap<Float32Array, Float32Array>) {
    const stride = this.strideBytes / Float32Array.BYTES_PER_ELEMENT;
    let first = this.data.length,
      end = 0;
    for (const [original, index] of this.indices) {
      const edges = clips?.get(original) ?? original;
      const offset = index * stride;
      const count = edges.length / vectorFloats;
      const start = offset + vectorFloats;
      // A new visibility plan can assign the same planes to an existing slot.
      // Compare the active prefix even when the caller reuses a typed array.
      let unchanged = this.data[offset] === count;
      for (let i = 0; unchanged && i < edges.length; i++)
        unchanged = Object.is(this.data[start + i], edges[i]);
      if (unchanged) continue;
      this.data[offset] = count;
      this.data.set(edges, start);
      first = Math.min(first, offset);
      end = start + edges.length;
    }
    // Slots follow insertion order. The shader reads only header.x edges so
    // the final slot's alignment padding and inactive tail can stay resident.
    if (end > first)
      this.device.queue.writeBuffer(
        this.uniform!,
        first * Float32Array.BYTES_PER_ELEMENT,
        this.data,
        first,
        end - first,
      );
  }

  index(edges: Float32Array | undefined) {
    return edges ? (this.indices.get(edges) ?? 0) : 0;
  }

  binding(index: number): GPUBindGroupEntry {
    return {
      binding: streetWebgpuInteriorBinding,
      resource: { buffer: this.uniform!, offset: index * this.strideBytes, size: parameterBytes },
    };
  }
}

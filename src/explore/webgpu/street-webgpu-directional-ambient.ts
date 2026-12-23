import { rendererReview } from "../inspection/street-renderer-review";
import {
  reflectionDepthShader,
  groundReflectionConeShader,
} from "./street-webgpu-reflection-cones";
import { streetProjection } from "../view/street-destination";
import { streetFarPlane, streetNearPlane } from "../world/street-grid";
import type { StreetStreamView } from "../streaming/street-priority";
import {
  streetDirectionalAmbient as ao,
  streetReflectionCones,
} from "../lighting/street-shadow-constants";

const controls = `
struct DirectionalAmbientControl {
  viewport: vec2f,
  size: vec2u,
  projection: vec2f,
  inverseFar: f32,
  source: u32,
  nearPlane: f32,
  upY: f32,
  upZ: f32,
  occludeGround: f32,
}
fn directionalAmbientDepth(reversed: f32, d: DirectionalAmbientControl) -> f32 {
  return d.nearPlane/(reversed+d.nearPlane*d.inverseFar);
}
`;

export const streetDirectionalAmbientShader = () => `
${controls}
@group(0) @binding(${ao.fieldBinding}) var<storage,read> directionalAmbientField: array<vec2u>;
@group(0) @binding(${ao.controlBinding}) var<uniform> directionalAmbient: DirectionalAmbientControl;
fn directionalAmbientWeights(pixel: vec4f, skyWeight: f32) -> vec2f {
  let hemisphere = vec2f(skyWeight,1.0-skyWeight);
  if (directionalAmbient.source != ${ao.source.hemisphere}u) { return hemisphere; }
  let d = directionalAmbient;
  let depth = directionalAmbientDepth(pixel.z, d);
  if (depth >= ${ao.fadeEndMeters}.0) { return hemisphere; }
  let at = pixel.xy/d.viewport*vec2f(d.size)-.5;
  let fraction = fract(at);
  let first = vec2i(floor(at));
  let tolerance = ${ao.receiverDepthToleranceMeters} + depth * ${ao.receiverDepthToleranceScale};
  var sum = vec2f(0.0);
  var weight = 0.0;
  for (var i=0; i<4; i++) {
    let offset = vec2i(i&1,i>>1);
    let p = vec2u(clamp(first+offset,vec2i(0),vec2i(d.size)-1));
    let stored = directionalAmbientField[p.y*d.size.x+p.x];
    let sampleDepth = bitcast<f32>(stored.y);
    let linearWeight = mix(1.0-fraction,fraction,vec2f(offset));
    let w = linearWeight.x*linearWeight.y*(1.0-smoothstep(tolerance,2.0*tolerance,abs(sampleDepth-depth)));
    let cone = unpack4x8snorm(stored.x);
    let sky = clamp(.5+.5*dot(cone.yz,vec2f(d.upY,d.upZ)),0.0,1.0);
    let visibility = clamp(cone.w,0.0,1.0);
    let bent = vec2f(sky,1.0-sky);
    sum += w * min(hemisphere,mix(bent,hemisphere,visibility)) * visibility;
    weight += w;
  }
  // If depth is incompatible, keep the original hemisphere weights.
  let occluded = mix(hemisphere,sum/max(weight,.001),clamp(weight,0.0,1.0));
  return vec2f(occluded.x,mix(hemisphere.y,occluded.y,d.occludeGround));
}
${rendererReview.groundCones ? groundReflectionConeShader : ""}
`;

const computeShader = `
${controls}
@group(0) @binding(0) var<uniform> control: DirectionalAmbientControl;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var<storage,read_write> field: array<vec2u>;

fn clipPixel(xy: vec2i) -> vec2i {
  return clamp(xy,vec2i(0),vec2i(control.viewport)-1);
}
fn position(at: vec2i) -> vec3f {
  let pixel = clipPixel(at);
  let d = directionalAmbientDepth(textureLoad(depth,pixel,0),control);
  let xy = ((vec2f(pixel)+.5)/control.viewport*2.0-1.0)*vec2f(1.0,-1.0);
  return vec3f(xy*d/control.projection,d);
}
fn unit(v: vec3f) -> vec3f { return v * inverseSqrt(max(dot(v,v),1e-16)); }
fn normal(at: vec2i, p: vec3f) -> vec3f {
  let l = p-position(at-vec2i(1,0));
  let r = position(at+vec2i(1,0))-p;
  let t = p-position(at-vec2i(0,1));
  let b = position(at+vec2i(0,1))-p;
  let x = select(r,l,dot(l,l)>0.0 && (dot(r,r)==0.0 || abs(l.z)<abs(r.z)));
  let y = select(b,t,dot(t,t)>0.0 && (dot(b,b)==0.0 || abs(t.z)<abs(b.z)));
  return unit(cross(x,y));
}
@compute @workgroup_size(${ao.workgroupSide},${ao.workgroupSide})
fn gather(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy>=control.size)) { return; }
  let pixel = vec2i((vec2f(id.xy)+.5)*control.viewport/vec2f(control.size));
  let p = position(pixel);
  var cone = vec4f(0.0,0.0,-1.0,1.0);
  if (p.z<${ao.fadeEndMeters}.0) {
    let n = normal(pixel,p);
    let footprint = 2.0*p.z/max(control.projection.y*control.viewport.y,1.0);
    let radius = min(${ao.maximumRadiusPixels}.0,${ao.reachMeters}.0/max(footprint,.001));
    var obscurance = 0.0;
    var bend = vec3f(0.0);
    var axis = vec2f(.92387953,.38268343);
    let rotate = mat2x2f(vec2f(.70710678,.70710678),vec2f(-.70710678,.70710678));
    for (var direction=0; direction<${ao.directionCount}; direction++) {
      var horizon = 0.0;
      var blocker = vec3f(0.0);
      for (var ring=1; ring<=${ao.ringCount}; ring++) {
        let each = f32(ring)/${ao.ringCount}.0;
        let offset = vec2i(round(axis*(each*each*radius)));
        let tap = pixel+offset;
        if (all(offset==vec2i(0)) || any(tap!=clipPixel(tap))) { continue; }
        let delta = position(tap)-p;
        let d = length(delta);
        let height = dot(delta,n)-max(.012,footprint);
        let w = clamp(height/max(d,.02),0.0,1.0)*(1.0-smoothstep(.15,${ao.reachMeters}.0,d));
        if (w>horizon) {
          horizon = w;
          blocker = unit(delta);
        }
      }
      obscurance += horizon;
      bend += horizon*blocker;
      axis = rotate*axis;
    }
    let fade = 1.0-smoothstep(${ao.fadeStartMeters}.0,${ao.fadeEndMeters}.0,p.z);
    let unblocked = 1.0-clamp(${ao.strength}*obscurance/${ao.directionCount}.0,0.0,1.0)*fade;
    cone = vec4f(unit(n-bend/${ao.directionCount}.0),unblocked);
  }
  field[id.y*control.size.x+id.x] = vec2u(pack4x8snorm(cone),bitcast<u32>(p.z));
}
`;

// Both modes reuse one storage binding. Stationary reflection tracing needs
// the previous depth at each pixel. The sky pass stores a coarser field.
export class StreetWebgpuDirectionalAmbient {
  readonly field: GPUBuffer;
  readonly control: GPUBuffer;
  private readonly pipeline: GPUComputePipeline;
  private readonly reflectionPipeline?: GPUComputePipeline;
  private useDepth = false;
  private readonly values = new ArrayBuffer(12 * Float32Array.BYTES_PER_ELEMENT);
  private readonly floats = new Float32Array(this.values);
  private readonly words = new Uint32Array(this.values);
  private inputs?: { depth: GPUTexture; group: GPUBindGroup };
  private snapshot?: { key: string; revision: number };
  private key?: string;
  private preparedWithSample = false;
  needsFrame = false;

  get applied() {
    return this.preparedWithSample;
  }

  constructor(
    private readonly device: GPUDevice,
    private occludeGround: boolean,
  ) {
    this.control = device.createBuffer({
      label: "Explore directional ambient controls",
      size: this.values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.field = device.createBuffer({
      label: "Explore directional ambient field",
      size: rendererReview.groundCones
        ? streetReflectionCones.maximumSamples * Float32Array.BYTES_PER_ELEMENT
        : ao.maxWidth * ao.maxHeight * 2 * Uint32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.STORAGE,
    });
    this.pipeline = device.createComputePipeline({
      label: "Explore gather directional ambient",
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: computeShader }),
        entryPoint: "gather",
      },
    });
    if (rendererReview.groundCones) {
      this.reflectionPipeline = device.createComputePipeline({
        label: "Explore ground reflection depth",
        layout: "auto",
        compute: {
          module: device.createShaderModule({ code: controls + reflectionDepthShader }),
          entryPoint: "gather",
        },
      });
    }
  }

  setOcclusion(hemisphere: boolean, ground: boolean) {
    this.occludeGround = ground;
    // An explicit directional sky mode owns the field. A live switch must
    // not reinterpret its packed cones as pairs of depths, or vice versa.
    const useDepth = !!this.reflectionPipeline && !hemisphere;
    if (useDepth === this.useDepth) return;
    this.useDepth = useDepth;
    this.inputs = undefined;
    this.snapshot = undefined;
    this.needsFrame = false;
    this.preparedWithSample = false;
  }

  prepare(depth: GPUTexture, camera: StreetStreamView, eligible: boolean) {
    // Do not truncate a large image and then address the wrong rows.
    if (this.useDepth && depth.width * depth.height > streetReflectionCones.maximumSamples)
      eligible = false;
    if (!eligible && this.key === undefined) return;
    const { pitch, yaw, aspect, fov, eye } = camera;
    const { width, height } = depth;
    const far = camera.farPlane ?? streetFarPlane;
    const near = camera.nearPlane ?? streetNearPlane;
    const key = eligible
      ? [width, height, pitch, yaw, camera.roll ?? 0, aspect, fov, near, far, ...eye].join(",")
      : undefined;
    this.key = key;
    this.needsFrame = false;
    if (!key) this.snapshot = undefined;
    const valid = key !== undefined && this.snapshot?.key === key;
    this.preparedWithSample = valid;
    const sx = this.useDepth
      ? width
      : Math.min(ao.maxWidth, Math.max(1, Math.floor(width / ao.maskDivisor)));
    const sy = this.useDepth
      ? height
      : Math.min(ao.maxHeight, Math.max(1, Math.floor(height / ao.maskDivisor)));
    const projection = streetProjection(fov);
    this.floats.set([width, height], 0);
    this.words.set([sx, sy], 2);
    this.floats.set(
      [
        projection / aspect,
        projection,
        1 / far,
        0, // source is an integer word, written below
        near,
        Math.cos(pitch),
        Math.sin(pitch),
        Number(this.occludeGround),
      ],
      4,
    );
    this.words[7] = valid
      ? this.useDepth
        ? ao.source.reflections
        : ao.source.hemisphere
      : ao.source.unavailable;
    this.device.queue.writeBuffer(this.control, 0, this.values);
  }

  shouldGather(revision: number, changed: boolean) {
    if (!this.key) return false;
    // A draw can discover depth changes after it has already bound the field.
    // Refresh from that draw's depth so the next frame has a sample ready.
    return changed || this.snapshot?.key !== this.key || this.snapshot.revision !== revision;
  }

  gather(encoder: GPUCommandEncoder, depth: GPUTexture, revision: number) {
    const key = this.key;
    if (!key) return;
    const pipeline = this.useDepth ? this.reflectionPipeline! : this.pipeline;
    if (this.inputs?.depth !== depth) {
      this.inputs = {
        depth,
        group: this.device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: { buffer: this.control } },
            { binding: 1, resource: depth.createView({ aspect: "depth-only" }) },
            { binding: 2, resource: { buffer: this.field } },
          ],
        }),
      };
    }
    const pass = encoder.beginComputePass({ label: "Explore gather directional ambient" });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.inputs.group);
    pass.dispatchWorkgroups(
      Math.ceil(this.words[2] / ao.workgroupSide),
      Math.ceil(this.words[3] / ao.workgroupSide),
    );
    pass.end();
    this.snapshot = { key, revision };
    this.needsFrame = true;
  }
}

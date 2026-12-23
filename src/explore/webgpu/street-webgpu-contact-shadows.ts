import type { StreetGroundContacts } from "./street-webgpu-scene-attachments.hot";
import { createStreetGroundContacts } from "./street-webgpu-ground-contacts";
import { streetContactShadowFrame } from "../lighting/street-contact-shadow-frame";
import { streetNearPlane } from "../world/street-grid";
import { rendererReview } from "../inspection/street-renderer-review";
import type { StreetWebgpuAmbientOcclusionMode } from "./street-webgpu-quality";
import type { StreetLighting } from "../lighting/street-lighting";
import type { StreetStreamView } from "../streaming/street-priority";
import {
  streetAmbientOcclusion as ao,
  streetContactShadow as contact,
  streetWebgpuAmbientShelter as shelter,
  streetWebgpuAmbientQuality as quality,
} from "../lighting/street-shadow-constants";
import { streetWebgpuContactMask as mask } from "./street-webgpu-constants";

const shader = `
struct Parameters {
  screen: vec2<f32>,
  maskSize: vec2<f32>,
  projection: vec2<f32>,
  inverseFar: f32,
  ambientStrength: f32,
  sun: vec3<f32>,
  strength: f32,
  contact: vec2<f32>,
  lowHeight: f32,
  nearPlane: f32,
  surfaceUp: vec4f,
}
@group(0) @binding(0) var<uniform> params: Parameters;
@group(0) @binding(1) var sceneDepth: texture_depth_2d;
@group(0) @binding(2) var outputMask: texture_storage_2d<${mask.format},write>;
@group(0) @binding(3) var inputMask: texture_2d<f32>;
@group(0) @binding(4) var maskSampler: sampler;

// Use the existing view-space convention of +Y up. The depth texture's
// physical rows run downwards, while the intermediate mask stores +Y up.
fn depthPixel(p: vec2<f32>) -> vec2<i32> {
  return vec2<i32>(clamp(p*params.screen,vec2(0.0),params.screen-1.0));
}
fn depthAtPixel(pixel: vec2<i32>) -> f32 {
  let reversed=textureLoad(sceneDepth,vec2(pixel.x,i32(params.screen.y)-1-pixel.y),0);
  return params.nearPlane/(reversed+params.nearPlane*params.inverseFar);
}
fn position(p:vec2<f32>,z:f32) -> vec3<f32> {
  return vec3((p*2.0-1.0)*z/params.projection,z);
}
fn pixelCenter(pixel:vec2<i32>) -> vec2<f32> {
  return (vec2<f32>(pixel)+.5)/params.screen;
}
fn positionAtPixel(pixel:vec2<i32>) -> vec3<f32> {
  return position(pixelCenter(pixel),depthAtPixel(pixel));
}
fn surfaceNormal(pixel:vec2<i32>,surface:vec3<f32>) -> vec3<f32> {
  let last=vec2<i32>(params.screen)-1;
  let dx=vec2(1,0);
  let dy=vec2(0,1);
  let left=positionAtPixel(max(pixel-dx,vec2(0)));
  let right=positionAtPixel(min(pixel+dx,last));
  let down=positionAtPixel(max(pixel-dy,vec2(0)));
  let up=positionAtPixel(min(pixel+dy,last));
  let tangent=select(right-surface,surface-left,(pixel.x>0&&abs(left.z-surface.z)<abs(right.z-surface.z))||pixel.x==last.x);
  let bitangent=select(up-surface,surface-down,(pixel.y>0&&abs(down.z-surface.z)<abs(up.z-surface.z))||pixel.y==last.y);
  let perpendicular=cross(bitangent,tangent);
  return perpendicular*inverseSqrt(max(dot(perpendicular,perpendicular),1e-16));
}
fn ambientObscurance(p:vec2<f32>,surface:vec3<f32>,normal:vec3<f32>,footprint:f32) -> f32 {
  var circle=vec2(.92387953,.38268343);
  let radius=min(params.projection*(.5*${ao.reachMeters}/surface.z),${ao.maxRadiusPixels}.0/params.screen);
  let shelterRadius=min(params.projection*(.5*${shelter.reachMeters}.0/surface.z),${shelter.maxRadiusPixels}.0/params.screen);
  let shelterRings=array<f32,${shelter.ringFractions.length}>(${shelter.ringFractions.join(",")});
  let lowContact=params.lowHeight>0.0&&dot(normal,params.surfaceUp.xyz)>${quality.minimumGroundNormal};
  let minimumHeight=select(
    max(${ao.minimumHeightMeters},footprint*${ao.footprintHeightScale}),
    max(${quality.minimumObstacleHeightMeters},footprint*${quality.minimumObstacleFootprint}),
    lowContact
  );
  var amount=0.0;
  for(var direction=0;direction<${ao.directionCount};direction++){
    var horizon=0.0;
    for(var ring=1;ring<=${ao.ringCount};ring++){
      let spacing=select(${ao.ringSpacing},${quality.lowRingSpacing},lowContact);
      let tap=p+circle*radius*(f32(ring)*spacing);
      if(any(tap<vec2(0.0))||any(tap>vec2(1.0))){continue;}
      let delta=positionAtPixel(depthPixel(tap))-surface;
      let range=length(delta);
      let height=dot(delta,normal)-minimumHeight;
      let groundGain=select(1.0,${quality.lowOcclusionGain},lowContact&&height<${quality.lowGainMaxHeightMeters});
      horizon=max(horizon,clamp(groundGain*height/max(range,.05),0.0,1.0)*(1.0-smoothstep(.20,${ao.reachMeters},range)));
    }
    for(var ring=0;ring<${shelter.ringFractions.length};ring++){
      let tap=p+circle*shelterRadius*shelterRings[ring];
      if(any(tap<vec2(0.0))||any(tap>vec2(1.0))){continue;}
      let delta=positionAtPixel(depthPixel(tap))-surface;
      let range=length(delta);
      let height=dot(delta,normal)-minimumHeight;
      let coverage=clamp(height/max(range,.05),0.0,1.0);
      horizon=max(horizon,coverage*(1.0-smoothstep(${shelter.fullWeightMeters},${shelter.reachMeters}.0,range)));
    }
    amount+=horizon;
    circle=mat2x2(vec2(.70710678,.70710678),vec2(-.70710678,.70710678))*circle;
  }
  return clamp(amount*${ao.strength},0.0,1.0)*(1.0-smoothstep(${ao.fadeStartMeters}.0,${ao.fadeEndMeters}.0,surface.z));
}
fn sunlightOcclusion(uv:vec2<f32>,surface:vec3<f32>,normal:vec3<f32>,footprint:f32) -> f32 {
  let facing=dot(normal,params.sun);
  if(facing<.08||params.contact.x<=0.0){return 0.0;}
  let start=surface+normal*(params.contact.y+min(.05,footprint*.65));
  let thickness=min(.23,max(.08,3.0*footprint+.04));
  var occlusion=0.0;
  for(var step=1;step<=${contact.rayStepCount};step++){
    let fraction=f32(step)/${contact.rayStepCount}.0;
    let probe=start+params.sun*(fraction*params.contact.x);
    if(probe.z<=params.nearPlane){break;}
    let p=probe.xy/probe.z*params.projection*.5+.5;
    if(any(p<=vec2(0.0))||any(p>=vec2(1.0))){break;}
    let separation=probe.z-depthAtPixel(depthPixel(p));
    let hit=smoothstep(params.contact.y+footprint*.5,params.contact.y+footprint+.009,separation)*
      (1.0-smoothstep(thickness*.65,thickness,separation));
    occlusion=max(occlusion,hit*(1.0-.6*fraction));
  }
  let edge=min(min(uv.x,1.0-uv.x),min(uv.y,1.0-uv.y));
  return occlusion*smoothstep(.08,.45,facing)*
    (1.0-smoothstep(${contact.fadeStartMeters}.0,${contact.fadeEndMeters}.0,surface.z))*smoothstep(0.0,.03,edge);
}
@compute @workgroup_size(${mask.workgroupSide},${mask.workgroupSide})
fn trace(@builtin(global_invocation_id) id:vec3<u32>){
  if(any(id.xy>=vec2<u32>(params.maskSize))){return;}
  let uv=(vec2<f32>(id.xy)+.5)/params.maskSize;
  let pixel=depthPixel(uv);
  let depth=depthAtPixel(pixel);
  var result=vec2(0.0);
  if(depth<=${contact.fadeEndMeters}.0){
    let center=pixelCenter(pixel);
    let surface=position(center,depth);
    let normal=surfaceNormal(pixel,surface);
    let footprint=2.0*depth/max(params.projection.y*params.screen.y,1.0);
    if(params.ambientStrength>0.0&&depth<${ao.fadeEndMeters}.0){
      result.y=ambientObscurance(center,surface,normal,footprint);
    }
    result.x=sunlightOcclusion(uv,surface,normal,footprint);
  }
  textureStore(outputMask,vec2<i32>(id.xy),vec4(result,0.0,0.0));
}
fn ambientAtSurface(uv:vec2<f32>) -> f32 {
  let depth=depthAtPixel(depthPixel(uv));
  if(depth>${ao.fadeEndMeters}.0){return 0.0;}
  let pixel=uv*params.maskSize-.5;
  let fraction=fract(pixel);
  let first=vec2<i32>(floor(pixel));
  var sum=0.0;
  var weight=0.0;
  for(var i=0;i<4;i++){
    let offset=vec2(i&1,i>>1);
    let texel=clamp(first+offset,vec2(0),vec2<i32>(params.maskSize)-1);
    let linearWeight=mix(1.0-fraction,fraction,vec2<f32>(offset));
    let difference=abs(depthAtPixel(depthPixel((vec2<f32>(texel)+.5)/params.maskSize))-depth);
    let w=linearWeight.x*linearWeight.y*(1.0-smoothstep(.025+depth*.003,.07+depth*.009,difference));
    sum+=w*textureLoad(inputMask,texel,0).g;
    weight+=w;
  }
  return sum/max(weight,.01);
}
@vertex fn fullscreen(@builtin(vertex_index) i:u32) -> @builtin(position) vec4<f32> {
  let xy=vec2(f32((i<<1u)&2u),f32(i&2u));
  return vec4(xy*2.0-1.0,0.0,1.0);
}
@fragment fn composite(@builtin(position) pixel:vec4<f32>) -> @location(0) vec4<f32> {
  let screenUv=pixel.xy/params.screen;
  let uv=vec2(screenUv.x,1.0-screenUv.y);
  let direct=textureSampleLevel(inputMask,maskSampler,uv,0).r*params.strength;
  var ambient=0.0;
  if(params.ambientStrength>0.0){ambient=ambientAtSurface(uv)*params.ambientStrength;}
  return vec4(0.0,0.0,0.0,1.0-(1.0-direct)*(1.0-ambient));
}
`;

export class StreetWebgpuContactShadows {
  private maskTexture?: GPUTexture;
  private bindings?: { depth: GPUTexture; trace: GPUBindGroup; composite: GPUBindGroup };
  private lastTrace?: string;

  private constructor(
    private readonly device: GPUDevice,
    private readonly trace: GPUComputePipeline,
    private readonly composite: GPURenderPipeline,
    private readonly uniform: GPUBuffer,
    private readonly sampler: GPUSampler,
    readonly ground?: StreetGroundContacts,
  ) {}

  static async create(device: GPUDevice, format: GPUTextureFormat) {
    const module = device.createShaderModule({ label: "Explore contact shadows", code: shader });
    const [trace, composite, ground] = await Promise.all([
      device.createComputePipelineAsync({
        label: "Explore contact shadow trace",
        layout: "auto",
        compute: { module, entryPoint: "trace" },
      }),
      device.createRenderPipelineAsync({
        label: "Explore contact shadow composite",
        layout: "auto",
        vertex: { module, entryPoint: "fullscreen" },
        fragment: {
          module,
          entryPoint: "composite",
          targets: [
            {
              format,
              blend: {
                color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
                alpha: { srcFactor: "zero", dstFactor: "one" },
              },
            },
          ],
        },
      }),
      createStreetGroundContacts(device, format),
    ]);
    const uniform = device.createBuffer({
      label: "Explore contact shadow parameters",
      size: mask.uniformFloats * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    return new StreetWebgpuContactShadows(
      device,
      trace,
      composite,
      uniform,
      device.createSampler({ minFilter: "linear", magFilter: "linear" }),
      ground,
    );
  }

  invalidate() {
    this.lastTrace = undefined;
  }

  prepare(
    depth: GPUTexture,
    camera: StreetStreamView,
    lighting: StreetLighting,
    revision: number,
    moving: boolean,
    depthChanged: boolean,
    ambientMode: StreetWebgpuAmbientOcclusionMode = "off",
  ) {
    const { width, height } = depth;
    const settings = streetContactShadowFrame(
      camera,
      lighting,
      width,
      height,
      moving,
      rendererReview.ambientOcclusion || ambientMode !== "off",
    );
    if (!settings) return;
    const {
      maskWidth,
      maskHeight,
      projection,
      inverseFar,
      ambientStrength,
      sun,
      strength,
      contact: ray,
    } = settings;
    const nearPlane = camera.nearPlane ?? streetNearPlane;
    const lowHeight = Number(ambientMode === "low-height" && !moving);
    const bindings = this.prepareBindings(depth, maskWidth, maskHeight);
    const key = [
      ...camera.eye,
      camera.yaw,
      camera.pitch,
      ...projection,
      inverseFar,
      ...sun,
      ...ray,
      ambientStrength,
      lowHeight,
      nearPlane,
      revision,
    ].join(",");
    const redraw = depthChanged || key !== this.lastTrace;
    this.lastTrace = key;
    this.device.queue.writeBuffer(
      this.uniform,
      0,
      new Float32Array([
        width,
        height,
        maskWidth,
        maskHeight,
        ...projection,
        inverseFar,
        ambientStrength,
        ...sun,
        strength,
        ...ray,
        lowHeight,
        nearPlane,
        0,
        Math.cos(camera.pitch),
        Math.sin(camera.pitch),
        0,
      ]),
    );
    return { bindings, maskWidth, maskHeight, redraw };
  }

  paint(
    encoder: GPUCommandEncoder,
    color: GPUTexture,
    frame: ReturnType<StreetWebgpuContactShadows["prepare"]>,
    includeGround: boolean,
  ) {
    if (frame?.redraw) {
      const { bindings, maskWidth, maskHeight } = frame;
      const trace = encoder.beginComputePass({ label: "Explore contact shadow trace" });
      trace.setPipeline(this.trace);
      trace.setBindGroup(0, bindings.trace);
      trace.dispatchWorkgroups(
        Math.ceil(maskWidth / mask.workgroupSide),
        Math.ceil(maskHeight / mask.workgroupSide),
      );
      trace.end();
    }
    const composite = encoder.beginRenderPass({
      label: "Setup · Contact shadow composite",
      colorAttachments: [{ view: color.createView(), loadOp: "load", storeOp: "store" }],
    });
    if (includeGround) this.ground?.resolve(composite);
    if (frame) {
      composite.setPipeline(this.composite);
      composite.setBindGroup(0, frame.bindings.composite);
      composite.draw(3);
    }
    return composite;
  }

  private prepareBindings(depth: GPUTexture, width: number, height: number) {
    const { device } = this;
    if (this.maskTexture?.width !== width || this.maskTexture.height !== height) {
      this.maskTexture?.destroy();
      this.maskTexture = device.createTexture({
        label: "Explore contact shadow mask",
        size: [width, height],
        format: mask.format,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      });
      this.bindings = undefined;
    }
    if (this.bindings?.depth === depth) return this.bindings;
    this.lastTrace = undefined;
    const maskView = this.maskTexture.createView(),
      sceneDepth = depth.createView({ aspect: "depth-only" });
    const common = [
      { binding: 0, resource: { buffer: this.uniform } },
      { binding: 1, resource: sceneDepth },
    ];
    return (this.bindings = {
      depth,
      trace: device.createBindGroup({
        layout: this.trace.getBindGroupLayout(0),
        entries: [...common, { binding: 2, resource: maskView }],
      }),
      composite: device.createBindGroup({
        layout: this.composite.getBindGroupLayout(0),
        entries: [
          ...common,
          { binding: 3, resource: maskView },
          { binding: 4, resource: this.sampler },
        ],
      }),
    });
  }
}

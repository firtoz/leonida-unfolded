import type { StreetChunk } from "../assets/street-mesh";
import {
  streetAffineInstanceLayout,
  streetRigidInstanceLayout,
} from "../world/street-instance-layout";
import type { StreetMeshDebugDraw } from "./street-webgpu-resources";
import {
  streetWebgpuAffineVertexBuffer,
  streetWebgpuInstanceTransformShader,
  streetWebgpuRigidVertexBuffer,
} from "./street-webgpu-shadows";
import { streetWebgpuVertexLayout } from "./street-webgpu-constants";
import {
  streetMeshMapDepthFormat,
  streetMeshMapDepthBias,
  streetMeshMapDepthToleranceMeters,
  streetMeshMapContextOpacity,
} from "../inspection/street-culling-debug-constants";
import { streetNearPlane } from "../world/street-grid";
import { streetDiffuseCutoutAlpha } from "../materials/street-material-constants";

const shader = /* wgsl */ `
struct MapView {
  center: vec2f,
  inverseRange: f32,
  top: f32,
  inverseDepth: f32,
  context: f32,
  nearPlane: f32,
}
@group(0) @binding(0) var<uniform> camera: MapView;
@group(0) @binding(1) var<uniform> eyeProjection: mat4x4f;
@group(0) @binding(2) var eyeDepth: texture_depth_2d;
@group(1) @binding(0) var diffuse: texture_2d<f32>;
@group(1) @binding(1) var diffuseSampler: sampler;
override alphaCutout: bool = false;

${streetWebgpuInstanceTransformShader}

struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) point: vec3f,
  @location(1) uv: vec2f,
}
fn project(point: vec3f, uv: vec2f) -> Vertex {
  let xy = (point.xy - camera.center) * camera.inverseRange;
  return Vertex(vec4f(xy, (camera.top - point.z) * camera.inverseDepth, 1), point, uv);
}
@vertex fn staticMesh(@location(0) point: vec4f, @location(1) uv: vec2f) -> Vertex {
  return project(point.xyz, uv);
}
@vertex fn rigidMesh(@location(0) point: vec4f, @location(1) uv: vec2f, @location(4) position: vec3f,
    @location(5) rotation: vec4f, @location(6) scale: vec2f) -> Vertex {
  return project(rotateRigid(point.xyz * scale.xxy, rotation) + position, uv);
}
@vertex fn affineMesh(@location(0) point: vec4f, @location(1) uv: vec2f, @location(4) position: vec3f,
    @location(5) row0: vec3f, @location(6) row1: vec3f, @location(7) row2: vec3f) -> Vertex {
  return project(vec3f(dot(row0, point.xyz), dot(row1, point.xyz), dot(row2, point.xyz)) + position, uv);
}
@fragment fn shade(input: Vertex) -> @location(0) vec4f {
  let texel = textureSample(diffuse, diffuseSampler, input.uv);
  let normal = normalize(cross(dpdx(input.point), dpdy(input.point)));
  let light = 0.72 + 0.28 * abs(dot(normal, normalize(vec3f(0.4, 0.3, 0.8))));
  let color = mix(texel.rgb, vec3f(0.57, 0.65, 0.70), 0.12) * light;
  if (alphaCutout && texel.a < ${streetDiffuseCutoutAlpha}) { discard; }
  if (camera.context != 0) {
    return vec4f(mix(vec3f(21, 28, 41) / 255, color, ${streetMeshMapContextOpacity}), 1);
  }
  let projected = eyeProjection * vec4f(input.point, 1);
  if (projected.w <= 0) { discard; }
  let clip = projected.xyz / projected.w;
  if (any(abs(clip.xy) > vec2f(1)) || clip.z < 0 || clip.z > 1) { discard; }
  let size = vec2f(textureDimensions(eyeDepth));
  let pixel = vec2i(clamp((clip.xy * vec2f(0.5, -0.5) + 0.5) * size, vec2f(0), size - 1));
  let visibleDepth = 1.0 - textureLoad(eyeDepth, pixel, 0);
  let bias = ${streetMeshMapDepthBias} +
    camera.nearPlane * ${streetMeshMapDepthToleranceMeters} / (projected.w * projected.w);
  // The eye pass stores reversed depth, so put both sides in the standard range.
  if (1.0 - clip.z > visibleDepth + bias) { discard; }
  return vec4f(color, 1);
}
`;

type MeshBuffers = {
  vertices: GPUBuffer;
  indices: GPUBuffer;
  indexFormat: GPUIndexFormat;
  poses?: GPUBuffer;
};

export type StreetMeshMapItem = { mesh: StreetChunk; draws: readonly StreetMeshDebugDraw[] };

export class StreetWebgpuMeshMap {
  private readonly context: GPUCanvasContext;
  private readonly cameras: readonly [GPUBuffer, GPUBuffer];
  private readonly cameraLayout: GPUBindGroupLayout;
  private readonly materialLayout: GPUBindGroupLayout;
  private readonly materials = new WeakMap<GPUTextureView, GPUBindGroup>();
  private readonly pipelines: Record<
    "static" | "rigid" | "affine",
    [GPURenderPipeline, GPURenderPipeline]
  >;
  private viewerDepth?: GPUTexture;
  private scenes: GPUBindGroup[] = [];
  private depth?: GPUTexture;

  constructor(
    private readonly device: GPUDevice,
    readonly canvas: HTMLCanvasElement,
    private readonly eyeProjection: GPUBuffer,
    private readonly sampler: GPUSampler,
  ) {
    const context = canvas.getContext("webgpu");
    if (!context) throw Error("The mesh map canvas could not start WebGPU.");
    this.context = context;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format });

    this.cameraLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: "uniform" },
        },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
      ],
    });
    this.materialLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
      ],
    });
    const makeCamera = () =>
      device.createBuffer({
        size: 8 * Float32Array.BYTES_PER_ELEMENT,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
    this.cameras = [makeCamera(), makeCamera()];
    const module = device.createShaderModule({ label: "Explore top-down meshes", code: shader });
    const layout = device.createPipelineLayout({
      bindGroupLayouts: [this.cameraLayout, this.materialLayout],
    });
    const vertices: GPUVertexBufferLayout = {
      arrayStride: streetWebgpuVertexLayout.strideBytes,
      attributes: [
        {
          shaderLocation: 0,
          format: "float32x4",
          offset: streetWebgpuVertexLayout.pointOffsetBytes,
        },
        { shaderLocation: 1, format: "float32x2", offset: streetWebgpuVertexLayout.uvOffsetBytes },
      ],
    };
    const pipeline = (
      entryPoint: string,
      poses?: GPUVertexBufferLayout,
    ): [GPURenderPipeline, GPURenderPipeline] =>
      [0, 1].map((alphaCutout) =>
        device.createRenderPipeline({
          label: "Explore top-down mesh map",
          layout,
          vertex: { module, entryPoint, buffers: poses ? [vertices, poses] : [vertices] },
          fragment: {
            module,
            entryPoint: "shade",
            targets: [{ format }],
            constants: { alphaCutout },
          },
          depthStencil: {
            format: streetMeshMapDepthFormat,
            depthWriteEnabled: true,
            depthCompare: "less",
          },
        }),
      ) as [GPURenderPipeline, GPURenderPipeline];
    this.pipelines = {
      static: pipeline("staticMesh"),
      rigid: pipeline("rigidMesh", streetWebgpuRigidVertexBuffer),
      affine: pipeline("affineMesh", streetWebgpuAffineVertexBuffer),
    };
  }

  paint(
    [east, north]: readonly [number, number, number],
    range: number,
    [bottom, top]: readonly [number, number],
    viewerDepth: GPUTexture,
    meshes: readonly StreetMeshMapItem[],
    geometry: (mesh: StreetChunk) => MeshBuffers | undefined,
    nearPlane = streetNearPlane,
  ) {
    const { device, canvas } = this;
    const { width, height } = canvas;
    if (this.depth?.width !== width || this.depth.height !== height) {
      this.depth?.destroy();
      this.depth = device.createTexture({
        size: [width, height],
        format: streetMeshMapDepthFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
    if (this.viewerDepth !== viewerDepth) {
      this.viewerDepth = viewerDepth;
      const depth = viewerDepth.createView({ aspect: "depth-only" });
      this.scenes = this.cameras.map((camera) =>
        device.createBindGroup({
          layout: this.cameraLayout,
          entries: [
            { binding: 0, resource: { buffer: camera } },
            { binding: 1, resource: { buffer: this.eyeProjection } },
            { binding: 2, resource: depth },
          ],
        }),
      );
    }
    const uniforms = new Float32Array([
      east,
      north,
      1 / range,
      top,
      1 / (top - bottom),
      1,
      nearPlane,
      0,
    ]);
    device.queue.writeBuffer(this.cameras[0], 0, uniforms);
    uniforms[5] = 0;
    device.queue.writeBuffer(this.cameras[1], 0, uniforms);
    const encoder = device.createCommandEncoder({ label: "Explore top-down mesh map" });
    const canvasTarget = this.context.getCurrentTexture().createView();
    const mapDepth = this.depth.createView();
    // Clear the map depth between layers so the dim roof cannot cover a visible room.
    for (const [index, scene] of this.scenes.entries()) {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: canvasTarget,
            loadOp: index === 0 ? "clear" : "load",
            storeOp: "store",
            clearValue: { r: 21 / 255, g: 28 / 255, b: 41 / 255, a: 1 },
          },
        ],
        depthStencilAttachment: {
          view: mapDepth,
          depthLoadOp: "clear",
          depthStoreOp: "discard",
          depthClearValue: 1,
        },
      });
      pass.setBindGroup(0, scene);
      let current: GPURenderPipeline | undefined;
      let material: GPUBindGroup | undefined;
      for (const { mesh, draws } of meshes) {
        const buffers = geometry(mesh);
        if (!buffers) continue;
        pass.setVertexBuffer(0, buffers.vertices);
        pass.setIndexBuffer(buffers.indices, buffers.indexFormat);
        const instances = mesh.instances;
        for (const draw of draws) {
          const count = Math.min(draw.count, mesh.indices.length - draw.first);
          if (count <= 0) continue;
          const poses = draw.instanced && instances && buffers.poses;
          const mode = poses ? (instances.affine ? "affine" : "rigid") : "static";
          const pipeline = this.pipelines[mode][draw.cutout ? 1 : 0];
          if (pipeline !== current) {
            pass.setPipeline(pipeline);
            current = pipeline;
          }
          let group = this.materials.get(draw.color);
          if (!group) {
            group = device.createBindGroup({
              layout: this.materialLayout,
              entries: [
                { binding: 0, resource: draw.color },
                { binding: 1, resource: this.sampler },
              ],
            });
            this.materials.set(draw.color, group);
          }
          if (group !== material) {
            pass.setBindGroup(1, group);
            material = group;
          }
          if (poses) {
            pass.setVertexBuffer(1, poses);
            const layout = instances.affine
              ? streetAffineInstanceLayout
              : streetRigidInstanceLayout;
            if (draw.ranges)
              for (const range of draw.ranges)
                pass.drawIndexed(count, range.count, draw.first, 0, range.first);
            else pass.drawIndexed(count, instances.poses.length / layout.strideFloats, draw.first);
          } else pass.drawIndexed(count, 1, draw.first);
        }
      }
      pass.end();
    }
    device.queue.submit([encoder.finish()]);
  }

  dispose() {
    this.depth?.destroy();
    for (const camera of this.cameras) camera.destroy();
    this.context.unconfigure();
  }
}

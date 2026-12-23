import { rendererReview } from "../inspection/street-renderer-review";
import { streetGroundContact } from "./street-webgpu-constants";

export function streetSceneFormats(format: GPUTextureFormat) {
  return rendererReview.groundContacts ? [format, streetGroundContact.format] : [format];
}

export function streetSceneAttachments(
  color: GPUTextureView,
  loadOp: GPULoadOp,
  contacts?: GPUTextureView,
): GPURenderPassColorAttachment[] {
  const result: GPURenderPassColorAttachment[] = [
    { view: color, clearValue: [0.11, 0.13, 0.17, 1], loadOp, storeOp: "store" },
  ];
  if (contacts) result.push({ view: contacts, clearValue: [0, 0, 0, 0], loadOp, storeOp: "store" });
  return result;
}

export class StreetGroundContacts {
  private target?: GPUTexture;
  private group?: GPUBindGroup;
  // Bundle replays keep the selection frame number, even when the camera moves.
  receiverFrame = -1;
  view?: GPUTextureView;

  constructor(
    private readonly device: GPUDevice,
    private readonly pipeline: GPURenderPipeline,
  ) {}

  resize(depth: GPUTexture, camera: GPUBuffer) {
    this.target?.destroy();
    this.target = this.device.createTexture({
      label: "Explore terrain height and direct light",
      format: streetGroundContact.format,
      size: [depth.width, depth.height],
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.view = this.target.createView();
    this.group = this.device.createBindGroup({
      layout: this.pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: camera } },
        { binding: 1, resource: depth.createView({ aspect: "depth-only" }) },
        { binding: 2, resource: this.view },
      ],
    });
  }

  resolve(pass: GPURenderPassEncoder) {
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.group!);
    pass.draw(3);
  }

  dispose() {
    this.target?.destroy();
    this.target = undefined;
    this.view = undefined;
    this.group = undefined;
    this.receiverFrame = -1;
  }
}

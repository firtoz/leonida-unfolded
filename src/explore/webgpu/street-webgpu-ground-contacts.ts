import { rendererReview } from "../inspection/street-renderer-review";
import { streetGroundContact } from "./street-webgpu-constants";
import { StreetGroundContacts } from "./street-webgpu-scene-attachments.hot";
import { groundContactShader } from "./street-webgpu-ground-contact-shader";

// A decal or fractional leaf covers the direct-light correction by the
// same amount it covers the scene. Keep the opaque surface's height tag.
const coverContact: GPUBlendState = {
  color: { srcFactor: "zero", dstFactor: "one-minus-src-alpha" },
  alpha: { srcFactor: "zero", dstFactor: "one" },
};

export function streetSceneTargets(color: GPUColorTargetState): GPUColorTargetState[] {
  return rendererReview.groundContacts
    ? [color, { format: streetGroundContact.format, blend: color.blend ? coverContact : undefined }]
    : [color];
}

export async function createStreetGroundContacts(device: GPUDevice, format: GPUTextureFormat) {
  if (!rendererReview.groundContacts) return;
  const module = device.createShaderModule({
    label: "Explore terrain contacts",
    code: groundContactShader,
  });
  const pipeline = await device.createRenderPipelineAsync({
    label: "Explore terrain contacts",
    layout: "auto",
    vertex: { module, entryPoint: "fullscreen" },
    fragment: {
      module,
      entryPoint: "resolveContacts",
      targets: [
        {
          format,
          blend: {
            color: { operation: "reverse-subtract", srcFactor: "one", dstFactor: "one" },
            alpha: { srcFactor: "zero", dstFactor: "one" },
          },
        },
      ],
    },
  });
  return new StreetGroundContacts(device, pipeline);
}

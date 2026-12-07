export function encodeStreetTextureMips(
  device: GPUDevice,
  encoder: GPUCommandEncoder,
  mipPipeline: GPURenderPipeline,
  mipSampler: GPUSampler,
  texture: GPUTexture,
  count: number,
  layer: number,
) {
  const layout = mipPipeline.getBindGroupLayout(0);
  const slice = {
    dimension: "2d",
    baseArrayLayer: layer,
    arrayLayerCount: 1,
    mipLevelCount: 1,
  } as const;
  let previous = texture.createView(slice);
  for (let level = 1; level < count; level++) {
    const view = texture.createView({ ...slice, baseMipLevel: level });
    const group = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: previous },
        { binding: 1, resource: mipSampler },
      ],
    });
    const pass = encoder.beginRenderPass({
      colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }],
    });
    pass.setPipeline(mipPipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
    previous = view;
  }
}

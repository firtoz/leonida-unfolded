import { streetCloudNoisePoints } from "../environment/street-cloud-noise";
import { streetCloudNoiseGrid as grid } from "../environment/street-sky-constants";

const { workgroupSide: groupSide, side } = grid;
const texelsPerWord = Uint32Array.BYTES_PER_ELEMENT / grid.channels;
const rowAlignment = 256;
const rowBytes = Math.ceil((side * grid.channels) / rowAlignment) * rowAlignment;
const label = "Explore periodic cloud noise";
export const cloudNoiseStagingBytes = rowBytes * side * side;

const noiseShader = `
@group(0) @binding(0) var<storage,read> points:array<f32>;
@group(0) @binding(1) var<storage,read_write> volume:array<u32>;

fn noise(p:vec3u)->u32 {
  const cells=${grid.cells};
  let samplePoint=(vec3f(p)+.5)/${side / grid.cells}.0;
  let cell=vec3i(samplePoint);
  let local=fract(samplePoint);
  var first=1e6;
  var second=1e6;
  for(var z=-1;z<=1;z++){
    for(var y=-1;y<=1;y++){
      for(var x=-1;x<=1;x++){
        let offset=vec3i(x,y,z);
        let slot=(cell+offset+cells)%cells;
        let i=((slot.z*cells+slot.y)*cells+slot.x)*3;
        let r=vec3f(offset)-local+vec3f(points[i],points[i+1],points[i+2]);
        let distance=dot(r,r);
        second=min(second,max(first,distance));
        first=min(first,distance);
      }
    }
  }
  let nearest=sqrt(first);
  let gap=sqrt(second)-nearest;
  let q=saturate(vec2f(nearest*${grid.nearScale},gap*${grid.gapScale}));
  let eased=q*q*(3.0-2.0*q);
  let rg=vec2u(vec2f(1.0-eased.x,eased.y)*255.0+.5);
  return rg.x|(rg.y<<8u);
}

@compute @workgroup_size(${groupSide},${groupSide},${groupSide})
fn bake(@builtin(global_invocation_id) p:vec3u) {
  let first=vec3u(p.x*${texelsPerWord}u,p.yz);
  let at=(p.z*${side}u+p.y)*${rowBytes / Uint32Array.BYTES_PER_ELEMENT}u+p.x;
  volume[at]=noise(first)|(noise(first+vec3u(1,0,0))<<16u);
}
`;

export function compileCloudNoise(device: GPUDevice) {
  return device.createComputePipelineAsync({
    label,
    layout: "auto",
    compute: {
      module: device.createShaderModule({ label, code: noiseShader }),
      entryPoint: "bake",
    },
  });
}

// Each invocation packs two adjacent texels. A device copy removes the
// row padding and keeps the filterable RG8 format on all WebGPU devices.
export function bakeCloudNoise(device: GPUDevice, pipeline: GPUComputePipeline) {
  const seeds = streetCloudNoisePoints();
  const points = device.createBuffer({
    label,
    size: seeds.byteLength,
    usage: GPUBufferUsage.STORAGE,
    mappedAtCreation: true,
  });
  let volume: GPUBuffer | undefined, texture: GPUTexture | undefined;
  try {
    volume = device.createBuffer({
      label,
      size: cloudNoiseStagingBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    texture = device.createTexture({
      label,
      size: [side, side, side],
      dimension: "3d",
      format: "rg8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    new Float32Array(points.getMappedRange()).set(seeds);
    points.unmap();
    const encoder = device.createCommandEncoder({ label });
    const pass = encoder.beginComputePass({ label });
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: points } },
          { binding: 1, resource: { buffer: volume } },
        ],
      }),
    );
    pass.dispatchWorkgroups(side / (groupSide * texelsPerWord), side / groupSide, side / groupSide);
    pass.end();
    encoder.copyBufferToTexture(
      { buffer: volume, bytesPerRow: rowBytes, rowsPerImage: side },
      { texture },
      [side, side, side],
    );
    device.queue.submit([encoder.finish()]);
    return { texture, view: texture.createView() };
  } catch (error) {
    texture?.destroy();
    throw error;
  } finally {
    volume?.destroy();
    points.destroy();
  }
}

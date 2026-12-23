import { streetWebgpuLiveValueBinding as liveValueBinding } from "./street-webgpu-constants";
import { editingShaders } from "../inspection/street-renderer-review";
export { liveValueBinding, editingShaders };

// Only the shader editing mode reserves a camera uniform. Prefix a WGSL
// float literal with /* @live.x */ to try different values without
// recompiling. Ordinary builds keep the literal and ignore the comment.
const channels = "xyzw";
const buffers = editingShaders ? new WeakMap<GPUDevice, GPUBuffer>() : undefined;

export function liveValueBuffer(device: GPUDevice) {
  let buffer = buffers!.get(device);
  if (!buffer) {
    buffer = device.createBuffer({
      label: "Explore shader editing",
      size: channels.length * Float32Array.BYTES_PER_ELEMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    buffers!.set(device, buffer);
  }
  return buffer;
}

export class ShaderValues {
  readonly data = new Float32Array(channels.length);
  private used = new Set<string>();
  apply(code: string) {
    const result = code.replace(
      /\/\*\s*@live\.([xyzw])\s*\*\/\s*(-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)f?(?![\w.])/g,
      (_, name: string, value: string) => {
        const n = Math.fround(Number(value)),
          i = channels.indexOf(name);
        if (!Number.isFinite(n) || (this.used.has(name) && !Object.is(this.data[i], n)))
          throw Error("Expected a single finite value for @live." + name);
        this.data[i] = n;
        this.used.add(name);
        return "luLiveValues." + name;
      },
    );
    return (
      result + "\n@group(0) @binding(" + liveValueBinding + ") var<uniform> luLiveValues: vec4f;\n"
    );
  }
  changed(previous: ShaderValues) {
    return this.data.some((v, i) => !Object.is(v, previous.data[i]));
  }
  write(device: GPUDevice) {
    device.queue.writeBuffer(liveValueBuffer(device), 0, this.data);
  }
}

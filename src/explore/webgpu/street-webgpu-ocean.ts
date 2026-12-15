import {
  streetOceanCompute as layout,
  streetOceanSpectrum as spectrum,
} from "../water/street-water-constants";

const { side, bands, coefficientWords, phaseWords, phaseFractionBits, complexChannels } = spectrum;
const lanes = side / 2;
const word = Uint32Array.BYTES_PER_ELEMENT;
const cells = side * side * bands;
const spectrumBytes = cells * coefficientWords * word;
const { bindings } = layout;

// A workgroup owns a whole row or column. Two samples per invocation
// keep every butterfly local until all stages of that transform are done.
const oceanShader = `
const side = ${side}u;
const lanes = ${lanes}u;
const bandSize = side * side;
const fractionBits = ${phaseFractionBits}u;
const fractionMask = (1u << fractionBits) - 1u;

struct Mode {
  initial: vec2f,
  rate: vec2u,
}
struct Phase {
  gradients: vec3f,
  low: u32,
  high: u32,
}
@group(0) @binding(${bindings.spectrum}) var<storage,read> modes: array<Mode>;
@group(0) @binding(${bindings.twiddles}) var<storage,read> factors: array<vec2f>;
@group(0) @binding(${bindings.rows}) var<storage,read_write> rows: array<vec2f>;
@group(0) @binding(${bindings.displacement}) var<storage,read_write> displacement: array<f32>;
@group(0) @binding(${bindings.slopes}) var<storage,read_write> slopes: array<u32>;
@group(0) @binding(${bindings.phase}) var<uniform> phase: Phase;
var<workgroup> line: array<vec2f,${side}>;

fn evolve(offset:u32, x:u32, y:u32) -> vec2f {
  let m = modes[offset + y * side + x];
  var mirror = vec2f(0);
  if (x != 0u && y != 0u) {
    mirror = modes[offset + (side - y) * side + side - x].initial;
  }
  if (all(m.initial == vec2f(0)) && all(mirror == vec2f(0))) { return vec2f(0); }

  // Multiply fractional turns by the absolute integer step modulo one
  // turn, retaining the carry from the low fractional bits. Only the
  // reduced angle in [-pi, pi) needs a floating-point representation.
  let carry = ((m.rate.y * (phase.low & fractionMask)) >> fractionBits)
    + m.rate.y * (phase.low >> fractionBits)
    + ((m.rate.y * phase.high) << fractionBits);
  let turn = m.rate.x * phase.low + carry;
  let angle = f32(bitcast<i32>(turn)) * ${(2 * Math.PI) / 2 ** 32};
  let c = cos(angle);
  let s = sin(angle);
  let sum = m.initial + mirror;
  let difference = m.initial - mirror;
  return vec2f(sum.x * c - sum.y * s, difference.x * s + difference.y * c);
}

fn reverseIndex(i:u32) -> u32 {
  return reverseBits(i) >> ${32 - Math.log2(side)}u;
}

fn inverse(lane:u32) {
  workgroupBarrier();
  for (var width = 1u; width < side; width *= 2u) {
    let inner = lane & (width - 1u);
    let i = (lane - inner) * 2u + inner;
    let a = line[i];
    let b = line[i + width];
    let w = factors[inner * (lanes / width)];
    let t = vec2f(b.x * w.x - b.y * w.y, b.x * w.y + b.y * w.x);
    line[i] = a + t;
    line[i + width] = a - t;
    workgroupBarrier();
  }
}

@compute @workgroup_size(${lanes})
fn transformRows(@builtin(workgroup_id) group:vec3u, @builtin(local_invocation_index) lane:u32) {
  let offset = group.y * bandSize;
  let y = group.x;
  line[reverseIndex(lane)] = evolve(offset, lane, y);
  line[reverseIndex(lane + lanes)] = evolve(offset, lane + lanes, y);
  inverse(lane);
  let start = offset + y * side;
  rows[start + lane] = line[lane];
  rows[start + lane + lanes] = line[lane + lanes];
}

@compute @workgroup_size(${lanes})
fn transformColumns(@builtin(workgroup_id) group:vec3u, @builtin(local_invocation_index) lane:u32) {
  let x = group.x;
  let start = group.y * bandSize + x;
  line[reverseIndex(lane)] = rows[start + lane * side];
  line[reverseIndex(lane + lanes)] = rows[start + (lane + lanes) * side];
  inverse(lane);
  // The spectrum is centered. Both halves have the same parity.
  let sign = select(1.0, -1.0, ((x + lane) & 1u) != 0u);
  displacement[start + lane * side] = sign * line[lane].x;
  displacement[start + (lane + lanes) * side] = sign * line[lane + lanes].x;
}

@compute @workgroup_size(${lanes})
fn gradients(@builtin(workgroup_id) group:vec3u, @builtin(local_invocation_index) lane:u32) {
  let mask = side - 1u;
  let offset = group.y * bandSize;
  let y = group.x;
  let row = offset + y * side;
  for (var x = lane; x < side; x += lanes) {
    let dx = displacement[row + ((x + 1u) & mask)] - displacement[row + ((x - 1u) & mask)];
    let dy = displacement[offset + ((y + 1u) & mask) * side + x]
           - displacement[offset + ((y - 1u) & mask) * side + x];
    slopes[row + x] = pack2x16float(vec2f(dx,dy) * (0.5 * phase.gradients[group.y]));
  }
}`;

export async function createOceanPipelines(device: GPUDevice) {
  const module = device.createShaderModule({
    label: "Ocean displacement and slopes",
    code: oceanShader,
  });
  const entries = (
    [
      [bindings.spectrum, "read-only-storage"],
      [bindings.twiddles, "read-only-storage"],
      [bindings.rows, "storage"],
      [bindings.displacement, "storage"],
      [bindings.slopes, "storage"],
      [bindings.phase, "uniform"],
    ] as const
  ).map(([binding, type]) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } }));
  const groupLayout = device.createBindGroupLayout({ entries });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [groupLayout] });
  const pipelines = await Promise.all(
    ["transformRows", "transformColumns", "gradients"].map((entryPoint) =>
      device.createComputePipelineAsync({
        label: "Ocean " + entryPoint,
        layout,
        compute: { module, entryPoint },
      }),
    ),
  );
  return { groupLayout, pipelines };
}

export async function prepareOceanResources(device: GPUDevice, active: () => boolean) {
  const limits = device.limits;
  if (
    !limits ||
    limits.maxComputeInvocationsPerWorkgroup < lanes ||
    limits.maxComputeWorkgroupSizeX < lanes ||
    limits.maxComputeWorkgroupsPerDimension < side ||
    limits.maxComputeWorkgroupStorageSize < side * complexChannels * word ||
    limits.maxStorageBufferBindingSize < spectrumBytes ||
    limits.maxBufferSize < spectrumBytes ||
    limits.maxStorageBuffersPerShaderStage < Object.keys(bindings).length - 1
  )
    return;
  const { pipelines, groupLayout } = await createOceanPipelines(device);
  if (!active()) return;
  const owned: GPUBuffer[] = [];
  function buffer(label: string, size: number, usage: GPUBufferUsageFlags) {
    const resource = device.createBuffer({ label: "Ocean " + label, size, usage });
    owned.push(resource);
    return resource;
  }
  function dispose() {
    for (const resource of owned) resource.destroy();
  }
  function allocate() {
    const { STORAGE, COPY_SRC, COPY_DST, UNIFORM } = GPUBufferUsage;
    const coefficients = buffer("spectrum", spectrumBytes, STORAGE | COPY_DST);
    const rows = buffer("row transform", cells * complexChannels * word, STORAGE);
    const displacement = buffer("displacement", cells * word, STORAGE);
    // RG16F is sampled throughout the existing water pipeline. Pack to
    // storage and copy directly without requiring writable RG16F textures.
    const slopes = buffer("slopes", cells * word, STORAGE | COPY_SRC);
    const factors = new Float32Array(lanes * complexChannels);
    for (let i = 0; i < lanes; i++) {
      const angle = (i * 2 * Math.PI) / side;
      factors[2 * i] = Math.cos(angle);
      factors[2 * i + 1] = Math.sin(angle);
    }
    const twiddles = buffer("twiddles", factors.byteLength, STORAGE | COPY_DST);
    device.queue.writeBuffer(twiddles, 0, factors);
    const slot = () => {
      // Queue writes happen before either transform executes. Give each
      // slot its own phase parameters when both need updating together.
      const parameters = buffer("phase", phaseWords * word, UNIFORM | COPY_DST);
      const entries = (
        [
          [bindings.spectrum, coefficients],
          [bindings.twiddles, twiddles],
          [bindings.rows, rows],
          [bindings.displacement, displacement],
          [bindings.slopes, slopes],
          [bindings.phase, parameters],
        ] as const
      ).map(([binding, buffer]) => ({ binding, resource: { buffer } }));
      return { parameters, group: device.createBindGroup({ layout: groupLayout, entries }) };
    };
    return { coefficients, slopes, pipelines, slots: [slot(), slot()], dispose };
  }
  // Keep error scopes synchronous with these allocations so other frame
  // work cannot be mistaken for a failed ocean allocation.
  device.pushErrorScope("out-of-memory");
  device.pushErrorScope("validation");
  let resources;
  try {
    resources = allocate();
  } finally {
    const errors = await Promise.allSettled([device.popErrorScope(), device.popErrorScope()]);
    if (
      !resources ||
      !active() ||
      errors.some((error) => error.status === "rejected" || error.value)
    ) {
      dispose();
      resources = undefined;
    }
  }
  return resources;
}

export type OceanResources = NonNullable<Awaited<ReturnType<typeof prepareOceanResources>>>;

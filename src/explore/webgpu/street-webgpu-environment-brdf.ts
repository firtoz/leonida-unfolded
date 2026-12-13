import {
  streetEnvironmentBrdf as lut,
  streetGroundSunReflection as dielectric,
} from "./street-webgpu-constants";

// Keep the GGX bias, total and diffuse integrals separate. Grass and
// rock can share this table even though their reflectance differs.
const bakeShader = `
const side = ${lut.side}u;
const count = ${lut.samples}u;
@group(0) @binding(0) var<storage,read_write> weights: array<vec2u>;

// Cosine-weighted average over the hemisphere. In the diffuse grazing
// factors 2(V.H)^2 = 1 + V.L. Integrating the constant, linear and quadratic
// terms in V.L leaves the moments of (1 - N.L)^5 shown below.
fn diffuseIntegral(mu: f32, a: f32) -> f32 {
  let k = 1.5 * a - 1.;
  let b = a * mu;
  let light = k / 21. + b / 84.;
  let view = k + b * (2. / 3.);
  let joint = k*k / 21. + k*b / 42. + b*b / 252. + (a*a-b*b) * (11. / 504.);
  let grazing = pow(1. - mu, 5.);
  return (1. - ${lut.diffuseRoughnessLoss} * a) * (1. + light + grazing * (view + joint));
}

@compute @workgroup_size(${lut.groupSide},${lut.groupSide})
fn integrate(@builtin(global_invocation_id) cell: vec3u) {
  if (any(cell.xy >= vec2u(side))) { return; }
  let view = (vec2f(cell.xy) + .5) / f32(side);
  let mu = view.x;
  let sinV = sqrt(1. - mu*mu);
  let rough = view.y * view.y;
  let alpha = max(${dielectric.minimumAlpha}, rough);
  let a2 = alpha * alpha;
  let smithV = sqrt(mix(a2, 1., mu*mu));
  // Sample GGX half vectors on a Hammersley sequence. Both sums use
  // the same height-correlated Smith visibility as the directional lobe.
  var total = 0.;
  var bias = 0.;
  for (var i=0u; i<count; i++) {
    let u = max(1.e-6, f32(i) / f32(count));
    let turn = f32(reverseBits(i)) * (1. / 4294967296.);
    let tan2 = a2 * u / (1. - u);
    let nh = inverseSqrt(1. + tan2);
    let vh = nh * (mu + sinV * sin(turn * 6.2831853) * sqrt(tan2));
    let nl = saturate(2. * vh * nh - mu);
    let smithL = sqrt(mix(a2, 1., nl*nl));
    let weight = (2. * nl * saturate(vh)) / (nh * (smithV * nl + smithL * mu));
    total += weight;
    bias += weight * pow(1. - saturate(vh), 5.);
  }
  let specular = vec2f(bias, total) / f32(count);
  let diffuse = diffuseIntegral(mu, rough);
  weights[cell.x + side * cell.y] = vec2u(
    pack2x16float(specular), pack2x16float(vec2f(diffuse, 0.)));
}
`;

export async function bakeEnvironmentBrdf(device: GPUDevice) {
  const label = "Explore sky reflectance";
  const pipeline = await device.createComputePipelineAsync({
    label,
    layout: "auto",
    compute: {
      module: device.createShaderModule({ label, code: bakeShader }),
      entryPoint: "integrate",
    },
  });
  const buffer = device.createBuffer({
    label,
    size: lut.side ** 2 * lut.wordsPerSample * Uint32Array.BYTES_PER_ELEMENT,
    usage: GPUBufferUsage.STORAGE,
  });
  const group = device.createBindGroup({
    label,
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer } }],
  });
  const encoder = device.createCommandEncoder({ label });
  const pass = encoder.beginComputePass({ label });
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, group);
  const groups = Math.ceil(lut.side / lut.groupSide);
  pass.dispatchWorkgroups(groups, groups);
  pass.end();
  device.queue.submit([encoder.finish()]);
  return buffer;
}

export const environmentBrdfShader = `
@group(0) @binding(${lut.frameBinding}) var<storage,read> skyResponse: array<vec2u>;

fn reflectanceAtGrazing(f0: f32) -> f32 {
  return saturate(3. * ${lut.grazingGain} * f0);
}
fn brdfIntegrals(index: u32) -> vec3f {
  let packed = skyResponse[index];
  return vec3f(unpack2x16float(packed.x), unpack2x16float(packed.y).x);
}
fn environmentBrdf(nv: f32, roughness: f32, f0: f32) -> vec2f {
  const side = ${lut.side}u;
  let uv = clamp(vec2f(abs(nv), roughness) * f32(side) - .5, vec2f(0.), vec2f(f32(side-1u)));
  let lo = vec2u(uv);
  let hi = min(lo+1u, vec2u(side-1u));
  let t = fract(uv);
  let a = brdfIntegrals(lo.x + lo.y*side);
  let b = brdfIntegrals(hi.x + lo.y*side);
  let c = brdfIntegrals(lo.x + hi.y*side);
  let d = brdfIntegrals(hi.x + hi.y*side);
  let terms = mix(mix(a,b,t.x),mix(c,d,t.x),t.y);
  let f = terms.x * reflectanceAtGrazing(f0) + f0 * (terms.y - terms.x);
  let diffuse = (1. - f) * terms.z;
  let reflection = f * mix(1., 1. / max(terms.y, 1.e-6), f0);
  return vec2f(diffuse, reflection);
}
`;

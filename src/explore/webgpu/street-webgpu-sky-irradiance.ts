import {
  streetSkyIrradiance,
  streetSkyIrradianceProjectionBasis,
  streetSkyIrradianceSurfaceBasis,
} from "../environment/street-sky-constants";

const { directions, coefficients } = streetSkyIrradiance;

export const streetWebgpuSkyIrradianceBytes = coefficients * 4 * Float32Array.BYTES_PER_ELEMENT;

// Upper hemisphere radiance projected into the first three bands of the
// diffuse cosine convolution. Restrict the result by geometric visibility
// separately when evaluating it on a surface.
export const streetWebgpuSkyIrradianceProjection = `
@group(0) @binding(0) var radiance: texture_2d<f32>;
@group(0) @binding(1) var radianceSampler: sampler;
@group(0) @binding(2) var<storage,read_write> result: array<vec4f>;
var<workgroup> samples: array<vec3f,${directions}>;
var<workgroup> directions: array<vec3f,${directions}>;

fn evaluateBasis(index: u32, d: vec3f) -> f32 {
  switch index {
    ${streetSkyIrradianceProjectionBasis
      .map((term, i) => `${i === coefficients - 1 ? "default" : `case ${i}u`}: { return ${term}; }`)
      .join("\n    ")}
  }
}

@compute @workgroup_size(${directions})
fn project(@builtin(local_invocation_index) index: u32) {
  let z=1.0-(f32(index)+.5)/${directions}.0;
  let turn=f32(reverseBits(index))/4294967296.0;
  let radius=sqrt(1.0-z*z);
  let angle=turn*${2 * Math.PI};
  directions[index]=vec3f(radius*cos(angle),radius*sin(angle),z);
  samples[index]=textureSampleLevel(radiance,radianceSampler,vec2f(fract(turn+.5),sqrt(z)),0.0).rgb;
  workgroupBarrier();
  if (index>=${coefficients}u) { return; }
  var sum=vec3f(0.0);
  for (var i=0u; i<${directions}u; i++) {
    sum+=samples[i]*evaluateBasis(index,directions[i]);
  }
  result[index]=vec4f(sum/${2 * directions}.0,0.0);
}
`;

export const streetWebgpuSkyIrradianceSampling = `
fn diffuseSkyProbe(p:array<vec4f,${coefficients}>,n:vec3f) -> vec3f {
  return ${streetSkyIrradianceSurfaceBasis.map((term, i) => `p[${i}].rgb*${term}`).join("+\n    ")};
}
fn bakedDiffuseSky(n:vec3f) -> vec3f {
  let current=diffuseSkyProbe(frame.ambientSkyCurrent,n);
  let previousAmount=frame.ambientSkyControl.w;
  if (previousAmount>0.0) {
    let previous=diffuseSkyProbe(frame.ambientSkyPrevious,n);
    return max(vec3f(0.0),mix(current,previous,previousAmount));
  }
  return max(vec3f(0.0),current);
}
fn ambientIrradiance(n:vec3f,hemisphere:vec2f,skyTransmission:f32) -> vec3f {
  var sky=frame.skyLight.xyz*hemisphere.x;
  if (frame.ambientSkyControl.w>=0.0) {
    let skyWeight=n.z*.5+.5;
    let skyVisibility=select(1.0,hemisphere.x/max(skyWeight,1e-6),skyWeight>1e-6);
    sky=bakedDiffuseSky(n)*frame.ambientSkyControl.xyz*skyVisibility;
  }
  return sky*skyTransmission+frame.groundLight.xyz*hemisphere.y;
}
fn unoccludedAmbientIrradiance(n:vec3f) -> vec3f {
  let skyWeight=n.z*.5+.5;
  return ambientIrradiance(n,vec2f(skyWeight,1.0-skyWeight),1.0);
}
`;

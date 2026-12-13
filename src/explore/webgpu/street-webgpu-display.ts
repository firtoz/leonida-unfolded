import { streetDisplay as film } from "./street-webgpu-constants";

// Scene targets and temporal history both carry sRGB display values.
export const displayTransferShader = `
fn linearColor(c: vec3<f32>) -> vec3<f32> {
  return select(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), c >= vec3(.04045));
}
fn srgbColor(c: vec3<f32>) -> vec3<f32> {
  return select(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - .055, c >= vec3(.0031308));
}
`;

// Apply exposure once, to linear radiance. Keep the sky bake and its
// irradiance probes independent of the camera's display settings.
export const filmicShader = `
fn filmicLight(radiance: vec3f, gain: f32) -> vec3f {
  const A = ${film.shoulderStrength};
  const B = ${film.linearStrength};
  const BC = ${film.linearStrength * film.linearAngle};
  const DF = ${film.toeStrength * film.toeDenominator};
  const W = ${film.whitePoint};
  const white = W*(A*W+BC)/(W*(A*W+B)+DF);
  let x = max(vec3f(0.), radiance*gain);
  return saturate(x*(A*x+BC)/((x*(A*x+B)+DF)*white));
}
`;

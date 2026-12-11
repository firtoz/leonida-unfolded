import { streetWaterRoughness } from "../water/street-water-constants";

const { anisotropy, bindings, lutSide } = streetWaterRoughness;

export const streetWebgpuWaterRoughnessShader = `
@group(2) @binding(${bindings.moments}) var slopeMomentTexture: texture_2d_array<f32>;
@group(2) @binding(${bindings.momentSampler}) var slopeMomentSampler: sampler;
@group(2) @binding(${bindings.reflectance}) var waterReflectance: texture_2d<f32>;

fn bandMoments(uv: vec2f, dx: vec2f, dy: vec2f, direction: vec2f) -> vec2f {
  let mean = textureSampleGrad(slopeMomentTexture, slopeMomentSampler, uv, 0, dx, dy).xy;
  let moment = textureSampleGrad(slopeMomentTexture, slopeMomentSampler, uv, 1, dx, dy).xyz;
  let projectedMean = dot(direction, mean);
  let q = vec3f(direction.x * direction.x, 2.0 * direction.x * direction.y, direction.y * direction.y);
  let width = f32(textureDimensions(slopeMomentTexture).x) * max(length(dx), length(dy));
  let subtexel = min(1.0, width);
  return vec2f(projectedMean, max(0.0, dot(q, moment) - projectedMean * projectedMean) * subtexel * subtexel);
}

fn pairedStripMoments(
  uv: vec2f, dx: vec2f, dy: vec2f, direction: vec2f, splitX: bool,
) -> vec4f {
  let offset = .25 * select(dy, dx, splitX);
  let halfDx = dx * select(1.0, .5, splitX);
  let halfDy = dy * select(.5, 1.0, splitX);
  return vec4f(
    bandMoments(uv - offset, halfDx, halfDy, direction),
    bandMoments(uv + offset, halfDx, halfDy, direction),
  );
}

fn inlandStripVariance(
  incidence: vec2f, rotation: vec2f, detail: f32, wavePatch: f32, splitX: bool,
  offshore: vec2f, offshoreDx: vec2f, offshoreDy: vec2f,
  wide: vec2f, wideDx: vec2f, wideDy: vec2f,
  fine: vec2f, fineDx: vec2f, fineDy: vec2f,
) -> f32 {
  let offshoreDirection = mix(.34, .18, detail) * vec2f(
    rotation.x * (incidence.x + incidence.y), rotation.y * (incidence.y - incidence.x),
  );
  // Use the amplitudes before their visible-normal footprint fade.
  var strips = pairedStripMoments(offshore, offshoreDx, offshoreDy, offshoreDirection, splitX)
    + pairedStripMoments(wide, wideDx, wideDy, mix(.19, .63, detail) * incidence, splitX);
  if (detail > 0.0) {
    let fineDirection = vec2f(
      .65 * incidence.x + .76 * incidence.y, .65 * incidence.y - .76 * incidence.x,
    );
    strips += pairedStripMoments(
      fine, fineDx, fineDy, detail * mix(.28, .49, wavePatch) * fineDirection, splitX,
    );
  }
  let shift = .5 * (strips.z - strips.x);
  return .5 * (strips.y + strips.w) + shift * shift;
}

fn inlandWaterReflectance(
  smoothReflection: f32, cosine: f32, view: vec2f, rotation: vec2f, detail: f32, wavePatch: f32,
  pointDx: vec2f, pointDy: vec2f,
  offshore: vec2f, offshoreDx: vec2f, offshoreDy: vec2f,
  wide: vec2f, wideDx: vec2f, wideDy: vec2f,
  fine: vec2f, fineDx: vec2f, fineDy: vec2f,
) -> f32 {
  let incidence = view / max(length(view), .000001);
  let xx = dot(pointDx, pointDx);
  let yy = dot(pointDy, pointDy);
  let aspect = (xx - yy) / max(.00000001, xx + yy);
  // When projected axis sizes are close, blend the two quadratures instead of swapping at equality.
  let splitWeight = smoothstep(-1.0 / ${anisotropy}.0, 1.0 / ${anisotropy}.0, aspect);
  var varianceX = 0.0;
  var varianceY = 0.0;
  if (splitWeight > 0.0) {
    varianceX = inlandStripVariance(
      incidence, rotation, detail, wavePatch, true,
      offshore, offshoreDx, offshoreDy, wide, wideDx, wideDy, fine, fineDx, fineDy,
    );
  }
  if (splitWeight < 1.0) {
    varianceY = inlandStripVariance(
      incidence, rotation, detail, wavePatch, false,
      offshore, offshoreDx, offshoreDy, wide, wideDx, wideDy, fine, fineDx, fineDy,
    );
  }
  let strength = water.originTime.w;
  let variance = mix(varianceY, varianceX, splitWeight) * strength * strength;
  let roughness = clamp(sqrt(.75 * sqrt(2.0 * variance)), 0.0, 1.0);
  let uv = (vec2f(cosine, roughness) * ${lutSide - 1}.0 + .5) / ${lutSide}.0;
  let rough = textureSampleLevel(waterReflectance, waterClamp, uv, 0.0).r;
  // The sample formula uses .02 F0 while smooth water uses .0204.
  return mix(smoothReflection, rough, smoothstep(0.0, 1.0 / ${lutSide - 1}.0, roughness));
}
`;

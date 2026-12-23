import { rendererReview } from "../inspection/street-renderer-review";
import {
  streetGroundContact as relief,
  streetWebgpuFoliageEdgePass,
  streetWetGround,
} from "./street-webgpu-constants";
import { frameUniformShader } from "./street-webgpu-shared-shader";

// No overlapping storage writes. Every opaque fragment replaces both targets
// in the same hardware depth test. A transparent layer attenuates the RGB
// correction by its uncovered fraction and leaves the underlying depth alone.
export const groundContactOutput = (canopy = false) =>
  rendererReview.groundContacts
    ? `
struct SceneFragment {
  @location(0) color: vec4f,
  @location(1) contact: vec4f,
}
var<private> groundContact: vec4f;
fn sceneFragment(color: vec4f) -> SceneFragment {
  let translucent = ${canopy ? "false" : `alphaBlend || foliageEdgePass == ${streetWebgpuFoliageEdgePass.edge}u`};
  return SceneFragment(color,select(groundContact,vec4f(0.,0.,0.,color.a),translucent));
}
`
    : `
struct SceneFragment { @location(0) color: vec4f, }
fn sceneFragment(color: vec4f) -> SceneFragment { return SceneFragment(color); }
`;

export const groundContactSurface = `
fn reliefWeight(depth: f32) -> f32 {
  return 1. - smoothstep(${relief.fullRangeMeters}.,${relief.fadeEndMeters}.,depth);
}
fn reliefOffset(height: f32, cosine: f32, depth: f32) -> f32 {
  let shift = height * ${streetWetGround.nearRelief} / max(cosine,${streetWetGround.minimumIncidence});
  let limit = min(depth * ${relief.rayLengthPerMeter}, ${relief.depthLimitMeters});
  return clamp(shift, -limit, limit) * reliefWeight(depth);
}
fn reliefCode(shift: f32, receiver: bool) -> f32 {
  let center = select(${relief.terrainCenter}., ${relief.receiverCenter}., receiver);
  let limit = select(${relief.depthLimitMeters}, ${relief.receiverLimitMeters}, receiver);
  let x = sign(shift)*sqrt(saturate(abs(shift)/limit));
  return (center + round(x * ${relief.signedSteps}.)) / 255.;
}
`;

// The camera includes any subpixel jitter. Project a short segment in
// homogeneous coordinates, then interpolate reciprocal Z along the image.
// Only neighboring visible terrain can block a batch. A layer behind a
// foreground surface has already lost the depth test.
export const groundContactShader = `
${frameUniformShader}
@group(0) @binding(1) var sceneDepth: texture_depth_2d;
@group(0) @binding(2) var contacts: texture_2d<f32>;
@vertex fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i<<1u)&2u), f32(i&2u))*2.-1., 0., 1.);
}
fn contactOffset(code: f32, center: f32, limit: f32) -> f32 {
  let x = (code-center) / ${relief.signedSteps}.;
  return x * abs(x) * limit;
}
fn viewDepth(pixel: vec2i, clip: vec2f) -> f32 {
  return clip.y / max(textureLoad(sceneDepth,pixel,0)-clip.x,1.e-9);
}
@fragment fn resolveContacts(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pos = vec2i(at.xy);
  let sample = textureLoad(contacts,pos,0);
  let code = round(sample.a * 255.);
  if (code < ${relief.receiverCenter - relief.signedSteps}. || all(sample.rgb == vec3f(0.))) { discard; }

  // Recover z_buffer = A + B / viewZ from the same reverse-Z camera used
  // for the depth test. This also handles custom near and far distances.
  let camera = transpose(frame.camera);
  let a = dot(camera[2].xyz,camera[3].xyz);
  let clip = vec2f(a,camera[2].w-a*camera[3].w);
  let startZ = viewDepth(pos,clip) - contactOffset(code,${relief.receiverCenter}.,${relief.receiverLimitMeters});
  let projected = frame.camera * vec4f(frame.sunDirection.xyz,0.);
  let ndc = (at.xy/frame.viewport.xy-.5)*vec2f(2.,-2.);
  let endRatio = 1. + projected.w * ${relief.rayLengthPerMeter};
  let delta = (projected.xy - ndc*projected.w) * (${relief.rayLengthPerMeter}/endRatio)
    * frame.viewport.xy * vec2f(.5,-.5);
  let pixels = length(delta);
  if (pixels <= ${relief.firstPixel}. || startZ <= 0.) { discard; }
  let direction = delta / pixels;
  let slope = (1./endRatio - 1.) / pixels;
  var total = 0.;
  let extent = min(${relief.maxPixels}.,pixels);
  for (var phase=0;phase<${relief.phaseCount};phase++) {
    let origin = (f32(phase)+.5) / ${relief.phaseCount}.;
    var travel = ${relief.firstPixel}.;
    var stride = pixels / ${relief.initialDivisor}.;
    var transmission = 1.;
    for (var j=0;j<${relief.tapLimit};j++) {
      let t = travel + stride*origin;
      let xy = at.xy + direction*t;
      if (t>extent || any(xy<vec2f(0.)) || any(xy>=frame.viewport.xy)) { break; }
      let pixel = vec2i(xy);
      let terrain = round(textureLoad(contacts,pixel,0).a * 255.);
      if (terrain > 0. && terrain <= ${relief.terrainCenter + relief.signedSteps}.) {
        let z = viewDepth(pixel,clip) - contactOffset(terrain,${relief.terrainCenter}.,${relief.depthLimitMeters});
        let ray = startZ / (1.+t*slope);
        if (z<=ray && z>ray*(1.-${relief.depthWindowPerMeter})) {
          transmission *= ${relief.hitTransmission};
        }
      }
      travel += stride;
      stride *= ${relief.stepGrowth};
    }
    total += transmission;
  }
  if (total == ${relief.phaseCount}.) { discard; }
  // RGB holds the display-space difference between the two endpoints.
  // Subtract only the covered fraction. Preserve alpha and indirect light.
  return vec4f(sample.rgb * (1. - total/${relief.phaseCount}.),0.);
}
`;

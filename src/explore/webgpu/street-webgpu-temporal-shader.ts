import { streetWebgpuTemporal as settings } from "./street-webgpu-constants";
import { streetNearPlane } from "../world/street-grid";
import { waterStencil } from "../world/street-stencil-constants";

const filter = settings.reconstruction;
const water = settings.waterHistory;

export const temporalShader = /* wgsl */ `
struct Camera {
  current: mat4x4f,
  previous: mat4x4f,
  displacement: vec3f,
  depthOffset: f32,
  weight: f32,
  jitter: vec2f,
}
@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var depth: texture_depth_2d;
@group(0) @binding(2) var history: texture_2d<f32>;
@group(0) @binding(3) var linearSampler: sampler;
@group(0) @binding(4) var<uniform> camera: Camera;
@group(0) @binding(5) var stencil: texture_2d<u32>;

@vertex fn fullscreen(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
}

// A bilinear resample every frame quickly blurs fine leaves. Collapse the
// middle cubic weights into one linear tap per axis and omit the four
// small corner terms. Renormalize so a constant surface stays constant.
fn historyColor(uv: vec2f, size: vec2f) -> vec3f {
  let center = floor(uv*size - 0.5) + 0.5;
  let f = uv*size - center;
  let k = ${filter.historyCubicWeight};
  let left = -k*f*(vec2f(1)-f)*(vec2f(1)-f);
  let right = -k*f*f*(vec2f(1)-f);
  let middle = vec2f(1)-left-right;
  let offset = f*(vec2f(k)+f*(vec2f(3.-2.*k)-(2.-k)*f))/middle;
  let mid = (center+offset)/size;
  let lo = (center-vec2f(1))/size;
  let hi = (center+vec2f(2))/size;
  let base = textureSampleLevel(history,linearSampler,mid,0).rgb * middle.x*middle.y;
  let horizontal = textureSampleLevel(history,linearSampler,vec2f(lo.x,mid.y),0).rgb * left.x
    + textureSampleLevel(history,linearSampler,vec2f(hi.x,mid.y),0).rgb * right.x;
  let vertical = textureSampleLevel(history,linearSampler,vec2f(mid.x,lo.y),0).rgb * left.y
    + textureSampleLevel(history,linearSampler,vec2f(mid.x,hi.y),0).rgb * right.y;
  return (base+horizontal*middle.y+vertical*middle.x)/(1-(left.x+right.x)*(left.y+right.y));
}

// Use a wider filter for color than brightness. A filament thinner than a
// pixel can otherwise turn into a saturated dot against dark vegetation.
const luma = vec3f(0.2126, 0.7152, 0.0722);

fn surroundColor(uv: vec2f, size: vec2f) -> vec3f {
  let a = vec2f(${filter.surroundPixels}) / size;
  let b = vec2f(a.x, -a.y);
  return .25 * (
    textureSampleLevel(history,linearSampler,uv+a,0).rgb +
    textureSampleLevel(history,linearSampler,uv-a,0).rgb +
    textureSampleLevel(history,linearSampler,uv+b,0).rgb +
    textureSampleLevel(history,linearSampler,uv-b,0).rgb);
}

// Reproject thin silhouettes with the foreground surface. Limit the search
// to the four jittered samples straddling this output pixel.
fn foregroundDepth(p: vec2i, upper: vec2i) -> f32 {
  let step = vec2i(sign(camera.jitter));
  let q = clamp(p + step, vec2i(0), upper);
  let a = textureLoad(depth,p,0);
  let b = textureLoad(depth,vec2i(q.x,p.y),0);
  let c = textureLoad(depth,vec2i(p.x,q.y),0);
  let d = textureLoad(depth,q,0);
  return max(max(a,b),max(c,d));
}

fn historyConfidence(old: vec4f, uv: vec2f, size: vec2f) -> f32 {
  if (camera.weight <= 0. || old.w <= 0. || any(uv < vec2f(0)) || any(uv >= vec2f(1))) {
    return 0.;
  }
  let prior = textureLoad(history, vec2i(uv*size), 0).a;
  let tolerance = max(${settings.minimumDepthToleranceMeters}, old.w * ${settings.relativeDepthTolerance});
  if (abs(prior-old.w) <= tolerance) { return 1.; }

  // A rotating camera can change which side of a wire we sample without
  // uncovering the background. Translation separates those surfaces.
  let delta = camera.previous * vec4f(camera.displacement,0);
  let separation = (delta.xy - old.xy/old.w * delta.w) * size * .5;
  let parallax = length(separation) * abs(1./max(prior,.0001) - 1./old.w);
  let confidence = 1. - smoothstep(${settings.parallaxStartPixels}, ${settings.parallaxEndPixels}, parallax);
  if (confidence == 1.) { return 1.; }

  // Gather orders the two rows as (w,z) and (x,y). Recover the bilinear
  // weight of taps at this surface's depth when the nearest tap missed it.
  let taps = textureGather(3, history, linearSampler, uv);
  let valid = select(vec4f(0), vec4f(1), abs(taps-old.w) <= vec4f(tolerance));
  let f = fract(uv*size-.5);
  let coverage = mix(mix(valid.w,valid.z,f.x), mix(valid.x,valid.y,f.x), f.y);
  return max(confidence, ${settings.neighborDepthWeight} * coverage);
}

struct Result {
  @location(0) display: vec4f,
  @location(1) next: vec4f,
}
@fragment fn resolve(@builtin(position) position: vec4f) -> Result {
  let p = vec2i(position.xy);
  let size = vec2f(textureDimensions(scene));
  let rgb = textureLoad(scene,p,0).rgb;
  let upper = vec2i(size)-1;
  let z = foregroundDepth(p,upper);
  let meters = min(${settings.maxHistoryMeters}.0, ${streetNearPlane} / (camera.depthOffset + z));

  // Output pixels are centered. Only the incoming raster sample is jittered.
  // Reproject relative to the previous eye to avoid large world coordinates.
  let ndc = (position.xy / size - 0.5) * vec2f(2,-2);
  let rows = transpose(camera.current);
  let x = rows[0].xyz;
  let vertical = rows[1].xyz;
  let ray = rows[3].xyz + x * (ndc.x/dot(x,x)) + vertical * (ndc.y/dot(vertical,vertical));
  let old = camera.previous * vec4f(ray * meters + camera.displacement,0);
  let uv = old.xy / max(old.w,.0001) * vec2f(0.5,-0.5) + 0.5;
  let confidence = historyConfidence(old,uv,size);

  let speed = length(uv * size - position.xy);
  let motion = smoothstep(${filter.motionStartPixels}, ${filter.motionEndPixels}.0, speed);
  // Camera motion reprojects the surface, but the waves and reflected
  // highlights also move across it. Reuse the shading pass's coverage bit.
  var maxHistory = mix(camera.weight, min(camera.weight, ${filter.movingHistoryWeight}), motion);
  if ((textureLoad(stencil,p,0).x & ${waterStencil}u) != 0u) {
    // Keep more samples near the horizon where the wave crests compress
    // to narrow, bright lines. From above, follow the changing wave phase.
    let elevation = smoothstep(${water.grazingElevationSine}, ${water.overheadElevationSine}, abs(normalize(ray).z));
    maxHistory = min(maxHistory, mix(${water.grazingWeight}, ${water.overheadWeight}, elevation));
  }
  var low = rgb;
  var high = rgb;
  var minY = 1.;
  var maxY = 0.;
  var minC = vec3f(1.);
  var maxC = vec3f(-1.);
  var brightness = 0.;
  var moments = vec2f(0.);
  var color = vec3f(0.);
  var total = vec2f(0.);
  // Broaden the reconstruction where the previous frame has no coverage.
  let falloff = mix(${filter.uncoveredLumaFalloff}.0, ${filter.lumaFalloff}, confidence);
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let offset = vec2i(i,j);
      let coord = clamp(p+offset,vec2i(0),upper);
      let sample = textureLoad(scene,coord,0).rgb;
      // Jitter moves the projected scene. Undo it to measure the distance
      // from each incoming sample to the unjittered pixel center.
      let delta = vec2f(offset) - camera.jitter;
      let weights = exp2(-dot(delta,delta) * vec2f(falloff, ${filter.chromaFalloff}));
      let y = dot(sample,luma);
      let c = sample - y;
      moments += vec2f(y,y*y);
      brightness += y * weights.x;
      color += sample * weights.y;
      total += weights;
      minY = min(minY,y);
      maxY = max(maxY,y);
      minC = min(minC,c);
      maxC = max(maxC,c);
      low = min(low,sample);
      high = max(high,sample);
    }
  }

  let y = brightness / total.x;
  let filtered = color / total.y;
  let current = saturate(filtered + (y - dot(filtered,luma)));
  // A cut or disocclusion still needs a centered sample. Using the raw
  // jittered pixel here makes moving rails and cables alternate in width.
  if (confidence <= 0.) { return Result(vec4f(current,1),vec4f(current,meters)); }
  let prior = clamp(historyColor(uv,size), low, high);
  let priorY = dot(prior,luma);
  let mean = moments / 9.;
  let sigma = sqrt(max(0.,mean.y-mean.x*mean.x));
  let radius = max(${settings.minimumLumaRadius}, sigma*${settings.lumaRadiusSigma});
  let limitedY = clamp(priorY,mean.x-radius,mean.x+radius);
  let limited = clamp(prior + (limitedY-priorY),low,high);
  let change = abs(priorY-y) - ${settings.changeAllowanceSigma}*sigma;
  let reject = smoothstep(${settings.changeStart},${settings.changeEnd},change);
  let weight = maxHistory * confidence * (1. - ${settings.changeRejection} * reject);
  // Blending display values tends to lose fine highlights, while a full
  // linear-light blend washes out dark wires. Split the difference.
  let rms = sqrt(mix(current*current,limited*limited,weight));
  let next = mix(rms,mix(current,limited,weight),.5);

  // Keep the final spatial filter out of history. Bound both channels by
  // the current neighborhood, and reject the surround at color edges.
  let ring = surroundColor(uv,size);
  let ringY = dot(ring,luma);
  let ringC = ring - ringY;
  let nextY = dot(next,luma);
  let nextC = next - nextY;
  let limit = ${filter.maxLumaDelta};
  let detail = mix(${filter.stationaryDetail},${filter.movingDetail},motion) * confidence;
  let localDetail = nextY - mix(ringY,mean.x,${filter.localMeanWeight});
  let outY = clamp(nextY + clamp(localDetail,-limit,limit)*detail, minY, maxY);
  let margin = ${filter.chromaMargin} + ${filter.chromaRangeMargin} * (maxC-minC);
  let edge = smoothstep(${filter.edgeStart},${filter.edgeEnd},length(ringC-nextC));
  let outC = mix(nextC,clamp(ringC,minC-margin,maxC+margin),${filter.chromaBlend}*(1.-edge));
  return Result(vec4f(saturate(outC + outY),1),vec4f(next,meters));
}
`;

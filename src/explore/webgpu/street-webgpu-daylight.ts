import {
  streetEnvironmentBrdf as environment,
  streetGroundSunReflection as dielectric,
  streetReflectedSun as disc,
  streetLayeredDaylight as ground,
  streetOutdoorContrast as outdoor,
} from "./street-webgpu-constants";

export const materialDaylightShader = `
// Clamp the mirror reflection to the visible disc of the sun. The shadow
// map and the diffuse lobe still use the direction to the disc centre.
fn reflectedSunDirection(n: vec3f, view: vec3f, sun: vec3f) -> vec3f {
  let mirror = reflect(-view, n);
  let projection = dot(mirror, sun);
  if (projection >= ${disc.cosine}) { return mirror; }
  let tangent = safeNormalize(mirror - sun * projection);
  return safeNormalize(sun + tangent * ${disc.tangent});
}

// Compensation for the energy lost to multiple scattering by rough surfaces.
fn specularEnergy(alpha: f32, nl: f32) -> f32 {
  let a = ((.73343003 * alpha - 2.61748004) * alpha + 2.77203012) * alpha - .20276;
  let b = (((4.51785994 * nl - 13.70343018) * nl + 15.88844013) * nl - 9.11367989) * nl + 3.09506989;
  return 1. / (1. - 1.45940006 * nl * b * alpha * a);
}

fn sunSpecular(alpha: f32, nl: f32, nv: f32, nh: f32, lh: f32, f0: f32) -> f32 {
  if (nl <= 0.) { return 0.; }
  let a2 = alpha * alpha;
  let d = (1. - nh * nh) + a2 * nh * nh;
  let distribution = a2 / (d * d);
  let gv = nl * sqrt(a2 + (1. - a2) * nv * nv);
  let gl = nv * sqrt(a2 + (1. - a2) * nl * nl);
  let visibility = .5 / (gv + gl);
  let width = ${disc.tangent};
  let x = a2 * (lh + .001);
  let area = x / (x + .125 * width * (width + 3. * alpha));
  return nl * distribution * visibility * area * mix(1., specularEnergy(alpha, nl), f0);
}

// x is multiplied by linear albedo, y is the independent reflected light.
// The incoming sunlight packet already includes the Lambert normalization.
fn directSunResponse(n: vec3f, view: vec3f, sun: vec3f, material: vec2f, f0: f32) -> vec2f {
  let reflectedSun = reflectedSunDirection(n, view, sun);
  let halfVector = safeNormalize(view + reflectedSun);
  let nv = clamp(abs(dot(n, view)), ${disc.minViewCosine}, 1.);
  let nl = saturate(dot(n, reflectedSun));
  let nh = saturate(dot(n, halfVector));
  let lh = saturate(dot(reflectedSun, halfVector));
  let fresnel = mix(f0, reflectanceAtGrazing(f0), pow(1. - lh, 5.));
  let roughness = mix(material.y, 1., ${disc.minimumRoughness});
  let alpha = max(${dielectric.minimumAlpha}, roughness * roughness);
  let centre = dot(n, sun);
  let diffuse = transmissiveDiffuse(material.x, alpha, centre, nv, dot(view, sun));
  let specular = sunSpecular(alpha, nl, nv, nh, lh, f0);
  // Transmission adds directly to the Fresnel-weighted front lobe.
  return vec2f(select(diffuse, diffuse * (1. - fresnel), centre >= 0.), specular * fresnel);
}

// Estimate the light reaching a mixed rock / ground-cover surface. This
// approximates missing local light transport, separately from the BRDF.
// The directional visibility gates both sun lobes once and never the sky.
fn groundDaylight(albedo: vec3f, ambient: vec3f, sky: vec3f, sunlight: vec3f,
                  lobes: vec2f, transmission: f32, meshCosine: f32,
                  normalCosine: f32, sunHeight: f32, visibility: f32) -> vec3f {
  let day = smoothstep(0., ${outdoor.sunriseEnd}, sunHeight);
  let elevation = smoothstep(${outdoor.lowSun}, ${outdoor.highSun}, sunHeight);
  let cover = exp(-${ground.coverOpticalDepth} * transmission / max(${ground.minimumCosine}, meshCosine));
  let direct = sunlight * (visibility * mix(1., cover, day));
  let diffuse = ambient * mix(1., ${ground.ambientGain}, day)
    + direct * (lobes.x * mix(1., ${ground.directDiffuseGain}, day));
  let light = albedo * diffuse + direct * lobes.y;

  let value = clamp(dot(light, vec3f(.2126, .7152, .0722)), ${outdoor.luminanceFloor}, 1.);
  let contrast = pow(value / ${ground.referenceLuminance}, ${ground.contrastExponent});
  let cavity = saturate((meshCosine - normalCosine) / ${outdoor.cavityIncidenceRange});
  let relief = 1. - ${ground.cavityStrength} * cavity * elevation * visibility;
  let slope = max(${ground.slopeFloor}, 1. + ${ground.slopeGain} * (meshCosine - .5));
  let scale = mix(1., contrast, elevation) * relief * slope;
  let reflected = sky * mix(1., ${ground.reflectionGain}, day);
  return (light * mix(1., scale, day) + reflected) * mix(vec3f(1.), vec3f(${ground.balance.join(", ")}), day);
}

// Incident sunlight already includes 1/pi, so both lobes return pi times BRDF.
fn transmissiveDiffuse(transmission: f32, alpha: f32, nl: f32, nv: f32, vl: f32) -> f32 {
  let v=pow(1.-saturate(nv),5.);
  let l=pow(1.-saturate(nl),5.);
  let x=saturate(2.*transmission);
  let scatter=(1.+vl)*alpha;
  let grazing=select(.5*alpha-1.,-.5,transmission>0.);
  let front=((1.+grazing*v)*(1.+grazing*l)+scatter*(v+l+v*l*(scatter-1.))) *
    (1.-${environment.diffuseRoughnessLoss}*alpha) * (1.-.6*x);
  // Far-field limit of the area light's front/back irradiance tables.
  if (nl>=0.) { return nl*front; }
  if (transmission<=0.) { return 0.; }
  let p=saturate(2.*transmission-1.);
  let g=.9*p;
  let q=exp2((.091370687*x*x-.096179672)/max(.0001,.2*transmission));
  let strength=.25*q*(q*q+3.);
  let phase=2.+(1.-g*g)/pow(max(.01,1.+g*g+2.*g*vl),1.5);
  return -nl * strength * (1.-.82838029*p) * (1.-.5*v) * (1.-.5*l) * phase;
}
`;

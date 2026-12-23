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
// The directional visibility gates both sun lobes once.
fn groundDaylight(albedo: vec3f, ambient: vec3f, sky: vec3f, sunlight: vec3f,
                  lobes: vec2f, transmission: f32, meshCosine: f32,
                  normalCosine: f32, alignment: f32, sunHeight: f32, visibility: f32,
                  viewSun: f32, layered: bool, coated: bool, resolvedPeak: f32) -> vec3f {
  let day = smoothstep(0., ${outdoor.sunriseEnd}, sunHeight);
  let elevation = smoothstep(${outdoor.lowSun}, ${outdoor.highSun}, sunHeight);
  let cover = exp(-${ground.coverOpticalDepth} * transmission / max(${ground.minimumCosine}, meshCosine));
  // A normal-map texel can face the light even when a grazing ray would
  // follow the ground below it. Approximate relief masking using the
  // undisturbed mesh. Leave freestanding objects and skylight alone.
  let horizon = smoothstep(0., ${ground.reliefSunCosine}, meshCosine);
  // A Smith masking approximation for unresolved relief. Use the squared
  // distance between the mesh and shading normals as a local slope proxy.
  let bend = 2.*saturate(1.-alignment);
  let mu = saturate(meshCosine);
  let g = 2.*mu / max(${outdoor.luminanceFloor},mu+sqrt(mu*mu+bend*bend*(1.-mu*mu)));
  let masking = select(1., mix(horizon*g, 1., max(elevation,resolvedPeak)), layered);
  // The diffuse lobe already attenuates thin layers. At grazing sun,
  // ease the additional relief estimate as that attenuation takes over.
  let thin = select(0., saturate(2. * transmission), layered);
  let selfVisibility = mix(cover * masking, 1., thin * (1. - elevation));
  let direct = sunlight * (visibility * mix(1., selfVisibility, day));
  let skyScale = mix(${ground.lowSunSkyScale},1.,elevation);
  // Coated props already have their own albedo, shading normals and
  // coverage. Reserve the terrain diffuse boost for ground and scatter.
  let terrainGain = ${ground.directDiffuseGain} * mix(${ground.lowSunDiffuseScale},1.,elevation);
  let gain = select(mix(1.,terrainGain,day),1.,coated);
  // Approximate local bounce by shifting the diffuse probe toward the
  // sun's chromaticity at constant luminance. Fade it out with direct light.
  let luma = vec3f(.2126, .7152, .0722);
  let energy = dot(sunlight,luma);
  let sunColor = sunlight / max(energy, ${outdoor.luminanceFloor});
  let bounce = sunColor * dot(ambient, luma);
  let weight = day*(1.-elevation)*smoothstep(0.,${outdoor.luminanceFloor},energy);
  let amount = select(${ground.groundBounceWeight},${ground.terrainBounceWeight},layered);
  let loss = select(${ground.shelteredSkyLoss}*(1.-visibility),0.,layered);
  let incoming = mix(ambient,mix(ambient,bounce,amount)*(1.-loss),weight);
  let probe = sky*(1.-loss*weight);
  // Reduce the low-sun boost on exposed, side-lit grains. The second
  // term softens partial shade while direct light remains zero in umbra.
  var directGain = vec3f(gain);
  if (!layered && !coated) {
    let alignmentToSun = smoothstep(${ground.scatter.alignmentStart}, 1., viewSun);
    let exposed = smoothstep(${ground.scatter.visibleStart}, ${ground.scatter.visibleEnd}, visibility);
    let side = mix(gain, ${ground.scatter.sideGain}, (1. - alignmentToSun) * exposed);
    let scatter = side + ${ground.scatter.partialShadeGain} * (1. - visibility);
    let tint = mix(vec3f(1.), sunColor, weight * ${ground.scatter.sunColorWeight});
    directGain = tint * mix(gain, scatter, weight);
  }
  let diffuse = incoming * mix(1., ${ground.ambientGain} * skyScale, day)
    + direct * (lobes.x * directGain);
  let light = albedo * diffuse + direct * lobes.y;

  let value = clamp(dot(light, vec3f(.2126, .7152, .0722)), ${outdoor.luminanceFloor}, 1.);
  let contrast = pow(value / ${ground.referenceLuminance}, ${ground.contrastExponent});
  let cavity = saturate((meshCosine - normalCosine) / ${outdoor.cavityIncidenceRange});
  let relief = 1. - ${ground.cavityStrength} * cavity * elevation * visibility;
  let slope = max(${ground.slopeFloor}, 1. + ${ground.slopeGain} * (meshCosine - .5));
  let scale = mix(1., contrast, elevation) * relief * slope;
  let reflected = probe * mix(1., ${ground.reflectionGain} * skyScale, day);
  return (light * mix(1., scale, day) + reflected) * mix(vec3f(1.), vec3f(${ground.balance.join(", ")}), day * elevation);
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

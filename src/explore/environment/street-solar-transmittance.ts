import type { StreetAtmosphere } from "./street-environment";
import { streetSolarTransmittance } from "./street-sky-constants";

const { entries, maximumHeightMeters, integrationSteps } = streetSolarTransmittance;
const identity = new Float32Array(entries * 4).fill(1);

export function streetSolarTransmittanceTable(
  atmosphere: StreetAtmosphere | undefined,
  radius: number,
  directionZ: number,
) {
  if (!atmosphere) return identity;
  const { height, rayleigh, mie, absorption } = atmosphere;
  const outer = radius + height;
  const table = new Float32Array(entries * 4);
  for (let sample = 0; sample < entries; sample++) {
    const altitude = (maximumHeightMeters / 1000) * (sample / (entries - 1)) ** 4;
    if (altitude >= height) {
      table.fill(1, sample * 4, sample * 4 + 3);
      continue;
    }
    const origin = radius + altitude;
    const tangentSquared = origin ** 2 * (1 - directionZ ** 2);
    if (directionZ < 0 && tangentSquared < radius * radius) continue;
    const end = Math.sqrt(outer ** 2 - tangentSquared) - origin * directionZ;
    let start = 0;
    let rayColumn = 0;
    let aerosolColumn = 0;
    for (let step = 1; step <= integrationSteps; step++) {
      const next = end * (step / integrationSteps) ** 2;
      const midpoint = (start + next) * 0.5;
      const sampleHeight =
        Math.sqrt(origin ** 2 + midpoint ** 2 + 2 * origin * directionZ * midpoint) - radius;
      const length = next - start;
      rayColumn += Math.exp(-Math.max(0, sampleHeight) / rayleigh[3]) * length;
      aerosolColumn += Math.exp(-Math.max(0, sampleHeight) / mie[3]) * length;
      start = next;
    }
    for (let c = 0; c < 3; c++)
      table[sample * 4 + c] = Math.exp(
        -rayleigh[c] * rayColumn - (mie[c] + absorption[c]) * aerosolColumn,
      );
  }
  return table;
}

export function streetSolarTransmittanceShader(language: "wgsl" | "glsl") {
  const wgsl = language === "wgsl";
  const signature = wgsl
    ? "fn surfaceSunlight(worldZ: f32) -> vec3<f32>"
    : "vec3 surfaceSunlight(float worldZ)";
  const altitude = wgsl
    ? "frame.fog.w + (worldZ - frame.eye.z)"
    : "cameraAltitude + (worldZ - eye.z)";
  const local = wgsl ? "let" : "float";
  const table = wgsl ? "frame.sunTransmittance" : "sunTransmittance";
  const sunlight = wgsl ? "frame.sunlight.xyz" : "sunlight";
  const index = wgsl ? "let i = u32(floor(texel));" : "int i = int(floor(texel));";
  const suffix = wgsl ? "u" : "";
  return `
${signature} {
  ${local} height = clamp((${altitude}) / ${maximumHeightMeters}.0, 0.0, 1.0);
  ${local} texel = sqrt(sqrt(height)) * ${entries - 1}.0;
  ${index}
  return ${sunlight} * mix(${table}[i].rgb,
    ${table}[min(i + 1${suffix}, ${entries - 1}${suffix})].rgb, fract(texel));
}
`;
}

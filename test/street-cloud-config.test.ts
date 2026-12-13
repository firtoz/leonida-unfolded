import { expect, test } from "bun:test";
import { readStreetCloudConfig } from "../src/explore/environment/street-cloud-config";

function config(scales: string[]) {
  const profiles = ["Nimbus", "Cumulus", "Stratus", "Alto"].map(
    (name, i) => `
    <${name}>
      <NoiseWeightsLow x="1" y="0" z="0"/><NoiseWeightsHigh x="0" y="1" z="0"/>
      <NoiseBlend0 x="1" y="0" z="0"/><NoiseBlend1 x="0" y="0" z="1"/>
      <Density x="1" y="2"/><AltitudeBlendMinMax x="0" y="1"/>
      <ErosionArea x="0" y="1"/><ShapeFade value="1"/>
      <TransitionOffsetMinMax x="0" y="1" z="0" w="1"/>
      <NoiseDisplacement value="0"/>
      ${scales[i] === undefined ? "" : `<LightingDensityScale value="${scales[i]}"/>`}
    </${name}>`,
  );
  return readStreetCloudConfig(`<STS_Config>
    <CloudNoiseScale x="1" y="2" z="3"/><CloudNoiseDisplacementScale value="1"/>
    <CloudNoiseDisplacementDistanceMin value="0"/><CloudNoiseDisplacementDistanceMax value="1"/>
    <WeatherTransition_Tightness value="1"/><WeatherTransition_Direction value="0"/>
    ${profiles.join("")}</STS_Config>`);
}

test("density scales follow cloud profile order without changing the visible shapes", () => {
  const scaled = config(["0", "2", "0.5", "1.25"]);
  expect(scaled?.shadowDensity).toEqual(new Float32Array([0, 2, 0.5, 1.25]));
  expect(scaled?.layers).toEqual(config([])?.layers);
  expect(config(["-1", "NaN"])?.shadowDensity).toEqual(new Float32Array([1, 1, 1, 1]));
});

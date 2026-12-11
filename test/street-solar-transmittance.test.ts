import { expect, test } from "bun:test";
import type { StreetAtmosphere } from "../src/explore/environment/street-environment";
import { streetSolarTransmittance } from "../src/explore/environment/street-sky-constants";
import { streetSolarTransmittanceTable } from "../src/explore/environment/street-solar-transmittance";

const daylight: StreetAtmosphere = {
  rayleigh: [0.00579275, 0.01355025, 0.033099875, 8],
  mie: [0.004002298, 0.004002298, 0.004002298, 1.1973],
  absorption: [0.0004400221, 0.0004400221, 0.0004400221, 0.7798],
  height: 100,
};

test("the authored solar column retains its spectrum and clears with altitude", () => {
  const table = streetSolarTransmittanceTable(daylight, 6360, 0.625446595066);
  expect(table.length).toBe(streetSolarTransmittance.entries * 4);
  // Independent 1000-interval spherical transport at sea level.
  const expected = [0.92085606, 0.83403186, 0.64982389];
  for (const [channel, transmission] of expected.entries())
    expect(Math.abs(table[channel] - transmission)).toBeLessThan(0.0007);
  const high = table.slice(-4, -1);
  expect(high[0]).toBeGreaterThan(table[0]);
  expect(high[1]).toBeGreaterThan(table[1]);
  expect(high[2]).toBeGreaterThan(table[2]);
});

test("an earth-blocked ray extinguishes direct light and a missing atmosphere stays neutral", () => {
  const blocked = streetSolarTransmittanceTable(daylight, 6360, -0.02);
  expect([...blocked.subarray(0, 3)]).toEqual([0, 0, 0]);
  expect(blocked.at(-2)).toBeGreaterThan(0);
  const neutral = streetSolarTransmittanceTable(undefined, 6360, 0.625);
  expect(neutral.every((sample) => sample === 1)).toBe(true);
});

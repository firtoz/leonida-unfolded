import { expect, test } from "bun:test";
import {
  streetMemoryPreference,
  streetMemoryTarget,
} from "../src/explore/view/street-memory-controls";

test("memory settings round trip through an existing WebGPU residency preference", () => {
  for (const mode of ["standard", "extended", "high", "uncapped"] as const) {
    const result = streetMemoryPreference(mode);
    expect(result.value).toBe(mode);
    expect(result.setting).toBe(mode);
  }
  const free = streetMemoryTarget(8, 1);
  expect(free).toEqual({
    mode: "reserve",
    setting: { limitMiB: 7168 },
    totalMiB: 8192,
    reserveMiB: 1024,
    value: "8192MiB-1024MiB",
  });
  expect(free).toEqual(streetMemoryPreference("8192MiB-1024MiB"));
  const exact = streetMemoryTarget(7);
  expect(exact).toEqual({ mode: "limit", setting: { limitMiB: 7168 }, value: "7168MiB" });
  expect(exact).toEqual(streetMemoryPreference("7168MiB"));
});

test("fractional GiB round the target down and the requested reserve up", () => {
  expect(streetMemoryTarget(4.5, 1.25)?.setting).toEqual({ limitMiB: 3328 });
  expect(streetMemoryTarget(8.0001, 1.0001)?.setting).toEqual({ limitMiB: 7167 });
  expect(streetMemoryTarget(0.3125)?.setting).toEqual({ limitMiB: 320 });
  expect(streetMemoryTarget(0.3124)).toBeUndefined();
});

test("invalid drafts cannot replace a working budget", () => {
  for (const total of [0, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER])
    expect(streetMemoryTarget(total)).toBeUndefined();
  for (const reserve of [0, -1, NaN, Infinity, 8, 10, 7.9])
    expect(streetMemoryTarget(8, reserve)).toBeUndefined();
  for (const value of [
    null,
    "",
    "limit",
    "reserve",
    "-512MiB",
    "1.5MiB",
    "4096MiB-0MiB",
    "4096MiB-4096MiB",
    "999999999999999MiB",
    "512MiBextra",
    "toString",
  ]) {
    expect(streetMemoryPreference(value).setting).toBe("uncapped");
  }
});

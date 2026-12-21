import { expect, test } from "bun:test";
import { streetLink } from "../src/explore/view/street-link";
import { streetWebgpuProjection } from "../src/explore/view/street-camera-projection.hot";

test("linked Explore cameras keep precision, render dimensions, flight, lighting and AA", () => {
  const link = streetLink(
    new URLSearchParams(
      "view=1.123456789,-2,3,45,-10,59.01&flight=1&frame=720p&roll=2.5&time=10:00&clouds=65&aa=temporal&cloudOffsetKm=-1,3&reducedMotion=1",
    ),
  )!;
  expect(link.destination.position[0]).toBe(1.123456789);
  expect(link.destination.frameSize).toEqual([1280, 720]);
  expect(link.destination.flying).toBe(true);
  expect(link.destination.cloudOffsetKm).toEqual([-1, 3]);
  expect(link.destination.reducedMotion).toBe(true);
  expect(link.destination.roll).toBeCloseTo((2.5 * Math.PI) / 180, 10);
  expect(link.quality?.antialiasing).toBe("temporal");
  expect(link.destination.speed).toBeUndefined();
  expect(link.nearPlane).toBe(0.24);
  expect(streetLink(new URLSearchParams("view=1,2,3&speed=0.71"))?.destination.speed).toBe(0.71);
  expect([link.minute, link.clouds]).toEqual([600, 65]);
});

test("camera links preserve explicit AA and default omitted quality fields", () => {
  const read = (quality?: object, aa?: string) => {
    const query = new URLSearchParams({ view: "1,2,3" });
    if (quality) query.set("quality", JSON.stringify(quality));
    if (aa) query.set("aa", aa);
    return streetLink(query);
  };
  expect(read()?.quality).toBeUndefined();
  expect(read({ textureQuality: "low" })?.quality?.antialiasing).toBe("temporal");
  expect(read({ antialiasing: "high" })?.quality?.antialiasing).toBe("high");
  expect(read({ antialiasing: "temporal" }, "off")?.quality?.antialiasing).toBe("off");
  expect(read({}, "high")?.quality?.antialiasing).toBe("high");
  expect(read({}, "unknown")).toBeUndefined();
});

test("ordinary views and invalid links do not apply capture overrides", () => {
  for (const params of [
    "",
    "aa=temporal",
    "view=x,y,z",
    "view=0,1,2&roll=NaN",
    "view=0,1,2&sun=1,91",
    "view=0,1,2&wind=,100",
    "view=0,1,2&wind=270,NaN",
    "view=0,1,2&wind=270,101",
    "view=0,1,2&windPhase=-1",
    "view=0,1,2&windPhase=60.01",
    "view=0,1,2&windPhase=NaN",
    "view=0,1,2&windPhase=",
    "view=0,1,2&wetness=",
    "view=0,1,2&wetness=-1",
    "view=0,1,2&exposure=",
    "view=0,1,2&exposure=NaN",
    "view=0,1,2&exposure=-4",
    "view=0,1,2&exposure=Infinity",
    "view=0,1,2&clouds=120",
    "view=0,1,2&time=25:03",
    "view=0,1,2&flight=x",
    "view=0,1,2&cloudOffsetKm=,2",
    "view=0,1,2&aa=invalid",
    "view=0,1,2&speed=",
    "view=0,1,2&speed=0",
    "view=0,1,2&speed=-1",
    "view=0,1,2&speed=fast",
    "view=0,1,2&speed=Infinity",
    "view=0,1,2&near=",
    "view=0,1,2&near=0",
    "view=0,1,2&near=NaN",
    "view=0,1,2&near=0.015",
    "view=0,1,2&near=1.01",
  ])
    expect(streetLink(new URLSearchParams(params))).toBeUndefined();
});
test("roll rotates screen axes while preserving depth", () => {
  const camera = { eye: [0, 0, 0] as const, yaw: 0, pitch: 0, aspect: 1, fov: 90 };
  const standard = streetWebgpuProjection(camera);
  const rolled = streetWebgpuProjection({ ...camera, roll: Math.PI / 2 });
  for (let i = 0; i < 16; i += 4) {
    expect(rolled[i]).toBeCloseTo(standard[i + 1], 6);
    expect(rolled[i + 1]).toBeCloseTo(-standard[i], 6);
    expect(rolled[i + 2]).toBe(standard[i + 2]);
    expect(rolled[i + 3]).toBe(standard[i + 3]);
  }
});

import { formatStreetLink, pastedStreetLink } from "../src/explore/view/street-link";
import { normalizeStreetWebgpuQuality } from "../src/explore/webgpu/street-webgpu-quality";
test("full Explore links round trip live settings and discard unrelated host query data", () => {
  const view = {
    position: [-3453.2621118781644, 6321.847068945633, 417.8328418884094] as [
      number,
      number,
      number,
    ],
    heading: 165.27411664196077,
    pitch: -11.930051473096258,
    fov: 58.881138791990345,
  };
  const quality = normalizeStreetWebgpuQuality({
    antialiasing: "temporal",
    foliageLod: "high",
    decals: false,
  });
  const url = formatStreetLink("https://firtoz.github.io/leonida-unfolded/?secret=1#abc", view, {
    entry: {
      ...view,
      frameSize: [3840, 2160],
      roll: 0.04,
      cloudOffsetKm: [-9, 6],
      reducedMotion: true,
    },
    flying: true,
    speed: 0.71234,
    nearPlane: 0.05,
    quality,
    renderer: "webgpu-worker",
    minute: 600,
    clouds: 65,
    conditions: {
      sun: [130.48, 29.06],
      wind: [285.422, 90.25],
      wetness: 47,
      exposure: 0,
      windPhase: 0,
    },
    lighting: false,
    sidebar: false,
    bindless: false,
  });
  expect(url.startsWith("https://firtoz.github.io/leonida-unfolded/?")).toBe(true);
  expect(url).not.toContain("secret");
  const link = pastedStreetLink(url)!;
  expect(link.nearPlane).toBe(0.05);
  expect(link.destination).toMatchObject({
    ...view,
    frameSize: [3840, 2160],
    flying: true,
    speed: 0.712,
    reducedMotion: true,
    cloudOffsetKm: [-9, 6],
  });
  expect(link.destination.roll).toBeCloseTo(0.04, 12);
  expect(link.quality).toEqual(quality);
  expect(link).toMatchObject({
    minute: 600,
    clouds: 65,
    conditions: {
      sun: [130.48, 29.06],
      wind: [285.422, 90.25],
      wetness: 47,
      exposure: 0,
      windPhase: 0,
    },
    sidebar: false,
    lighting: false,
    renderer: "webgpu-worker",
  });
  expect(
    pastedStreetLink(
      "http://localhost:5173/?exploreRenderer=webgpu&view=-3453.2621118781644,6321.847068945633,417.8328418884094,165.27411664196077,-11.930051473096258,58.881138791990345&roll=2.696471875406413&frame=720p&aa=temporal&time=10:00&clouds=65&flight=1&skipExploreControls=1&cloudOffsetKm=-9,6&reducedMotion=1&sidebar=0",
    )?.destination.position,
  ).toEqual(view.position);
  for (const url of [
    "javascript:alert(1)?view=1,2,3",
    "https://example.org/?view=invalid",
    "https://localhost/?view=1,2,3&quality=bad",
    "1,2,3",
  ])
    expect(pastedStreetLink(url)).toBeUndefined();
});

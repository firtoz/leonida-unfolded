import { expect, test } from "bun:test";
import { fitBladeCards } from "../src/explore/foliage/street-blade-cards";

test("blade cards fit one lower atlas tuft without changing preceding vertices", () => {
  const uv = [1, 0, 0.51, 1, 0.62, 0.99, 0.59, 0.58, 0.44, 0.7];
  fitBladeCards(uv, 2, [0, 0, 0, 1, 2, 3, 1, 3, 4], 3, 1);
  expect(uv).toEqual([1, 0, 0.5, 1, 0.75, 1, 0.75, 0.5, 0.5, 0.5]);
});
test("connected strips, upper row and narrow blade UVs remain authored", () => {
  for (const [width, top, extra] of [
    [0.18, 0.61, true],
    [0.18, 0.17, false],
    [0.04, 0.61, false],
  ] as const) {
    const uv = [0.5, 1, 0.5 + width, 1, 0.5 + width, top, 0.5, top, 0.65, 0.44];
    const old = uv.slice();
    fitBladeCards(uv, 0, [0, 1, 2, 0, 2, 3, ...(extra ? [2, 3, 4] : [])], 0, 0);
    expect(uv).toEqual(old);
  }
});
test("bent cards retain a continuous middle row and winding", () => {
  const uv = [0.925, 1, 0.997, 0.75, 0.78, 1, 0.723, 0.76, 0.76, 0.52, 0.97, 0.53];
  fitBladeCards(uv, 0, [0, 1, 2, 1, 3, 2, 1, 4, 3, 1, 5, 4], 0, 0);
  expect(uv).toEqual([1, 1, 1, 0.75, 0.75, 1, 0.75, 0.75, 0.75, 0.5, 1, 0.5]);
});

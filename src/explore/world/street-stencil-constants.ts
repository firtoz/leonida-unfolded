export const terrainCoverage = 0x1;
export const groundReceiver = 0x2;
export const objectReceiver = 0x4;
export const aggregateReceiver = 0x8;
export const waterStencil = 0x10;
export const surfaceReceiver = groundReceiver | objectReceiver;
export const terrainReceiver = terrainCoverage | groundReceiver;
export const surfaceStencil = terrainCoverage | surfaceReceiver | aggregateReceiver;

export const skylineCoverageBits = [0x20, 0x40, 0x80] as const;
export const streetSkylineDepthBias = { constant: 2, slope: 2 } as const;
export type StreetSkylineStencil = {
  reference: number;
  readMask: number;
  writeMask: number;
  compare: "always" | "equal" | "not-equal" | "greater";
  offset: boolean;
};

export type StreetSkylineDraw = StreetSkylineStencil & {
  preserveParent?: true;
  coveredTriangles?: readonly number[];
};

export function streetSkylineStencil(
  surface: number,
  attachment: boolean,
  fallback: boolean,
  read: number,
  write: number,
  stencil: boolean,
  resolveDistantObjectsByDepth = false,
): StreetSkylineDraw {
  if (!stencil)
    return { reference: 0, readMask: 0, writeMask: 0, compare: "always", offset: !attachment };
  if (attachment)
    return {
      reference: objectReceiver | write,
      // This atlas may sit in front of a recessed door or window. Preserve
      // any pixels already drawn by the detailed objects or child shell.
      readMask: objectReceiver | read,
      writeMask: surfaceReceiver | write,
      compare: "greater",
      offset: false,
    };
  if (surface === aggregateReceiver)
    return {
      reference: aggregateReceiver | write,
      // A distant facade can be in front of another building's wall.
      // Respect the actual depth and linked child coverage there. Close
      // proxies must still leave recessed balconies and windows open.
      readMask: resolveDistantObjectsByDepth ? read : objectReceiver | read,
      writeMask: aggregateReceiver | write | (resolveDistantObjectsByDepth ? surfaceReceiver : 0),
      compare: "equal",
      offset: true,
    };
  return {
    reference: surface | write,
    readMask: fallback ? terrainCoverage : 0,
    writeMask: (surface & terrainCoverage ? surfaceStencil : surfaceReceiver) | write,
    compare: fallback ? "not-equal" : "always",
    offset: true,
  };
}

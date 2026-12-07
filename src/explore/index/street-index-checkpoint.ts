import { gunzipSync } from "fflate";
import type { ScanSegment } from "./street-index-scan";

const decoder = new TextDecoder();

export function decodeStreetCheckpoint(value: Uint8Array | ScanSegment): ScanSegment {
  return value instanceof Uint8Array
    ? (JSON.parse(decoder.decode(gunzipSync(value))) as ScanSegment)
    : value;
}

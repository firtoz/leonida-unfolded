import { streetNearPlane, validStreetNearPlane } from "../world/street-grid";
import { conditionRanges, type StreetConditions } from "../lighting/street-conditions";
import {
  type StreetEntry,
  type StreetDestination,
  parseStreetDestination,
} from "./street-destination";
import {
  isStreetRendererPreference,
  type StreetRendererPreference,
  streetWebgpuRendererParameter,
  streetWebgpuWorkerParameter,
  streetWebgpuWorkerRendererValue,
  streetWebgpuRendererValue,
} from "../webgpu/street-webgpu-constants";
import {
  type StreetWebgpuQualityPreference,
  normalizeStreetWebgpuQuality,
} from "../webgpu/street-webgpu-quality";

// The reference comparisons use this internal raster size, independent of device pixel ratio.
export const referenceFrameSize = [1280, 720] as const;
const ultraFrameSize = [3840, 2160] as const;

function readConditions(query: URLSearchParams) {
  const conditions: StreetConditions = {};
  for (const kind of ["sun", "wind"] as const) {
    const text = query.get(kind);
    if (text === null) continue;
    const pair = text.split(",");
    if (pair.length !== 2 || pair.some((entry) => !entry.trim())) return;
    const [heading, value] = pair.map(Number);
    const limit = kind === "sun" ? conditionRanges.elevation : conditionRanges.percent;
    if (!(heading >= 0 && heading <= conditionRanges.bearing && value >= 0 && value <= limit))
      return;
    conditions[kind] = [heading, value];
  }
  if (query.has("windPhase")) {
    const raw = query.get("windPhase")!;
    const phase = Number(raw);
    if (!raw.trim() || !(phase >= 0 && phase <= conditionRanges.windPhaseSeconds)) return;
    conditions.windPhase = phase;
  }
  if (query.has("wetness")) {
    const percent = query.get("wetness")!;
    const amount = Number(percent);
    if (!percent.trim() || !(amount >= 0 && amount <= conditionRanges.percent)) return;
    conditions.wetness = amount;
  }
  if (query.has("exposure")) {
    const raw = query.get("exposure")!;
    const stops = Number(raw);
    if (!raw.trim() || !(Math.abs(stops) <= conditionRanges.exposureStops)) return;
    conditions.exposure = stops;
  }
  return conditions;
}

export function streetLink(query: URLSearchParams) {
  const conditions = readConditions(query);
  if (!conditions) return;
  const destination = parseStreetDestination(query.get("view") ?? "");
  if (!destination) return;
  const offset = query
    .get("cloudOffsetKm")
    ?.split(",")
    .map((value) => (value.trim() ? Number(value) : NaN));
  if (offset && (offset.length !== 2 || !offset.every(Number.isFinite))) return;
  const roll = Number(query.get("roll"));
  if (!Number.isFinite(roll) || Math.abs(roll) > 180) return;
  const time = query.get("time")?.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  const minute = time ? Number(time[1]) * 60 + Number(time[2]) : undefined;
  const clouds = query.has("clouds") ? Number(query.get("clouds")) : undefined;
  if (query.has("time") && !time) return;
  if (clouds !== undefined && (!Number.isInteger(clouds) || clouds < 0 || clouds > 100)) return;
  const nearPlane = query.has("near") ? Number(query.get("near")) : streetNearPlane;
  if (!validStreetNearPlane(nearPlane)) return;
  const speedText = query.get("speed");
  const speed = speedText === null ? undefined : Number(speedText);
  if (speed !== undefined && !(speed > 0 && Number.isFinite(speed))) return;
  const aa = query.get("aa");
  const renderer = query.get(streetWebgpuRendererParameter);
  if (renderer !== null && !isStreetRendererPreference(renderer)) return;
  const frame = query.get("frame");
  if (frame && frame !== "720p" && frame !== "4k") return;
  for (const key of [
    "lighting",
    "bindless",
    "sidebar",
    "skipExploreControls",
    "reducedMotion",
    "flight",
  ]) {
    const flag = query.get(key);
    if (flag !== null && flag !== "0" && flag !== "1") return;
  }
  let extra: unknown = {};
  if (query.has("quality")) {
    try {
      extra = JSON.parse(query.get("quality")!);
    } catch {
      return;
    }
    if (!extra || typeof extra !== "object" || Array.isArray(extra)) return;
  }
  const quality =
    aa || query.has("quality")
      ? normalizeStreetWebgpuQuality({
          ...normalizeStreetWebgpuQuality(extra),
          ...(aa ? { antialiasing: aa } : {}),
        })
      : undefined;
  if (aa && quality?.antialiasing !== aa) return;
  return {
    nearPlane,
    destination: {
      ...destination,
      cloudOffsetKm: offset ? ([offset[0], offset[1]] as const) : undefined,
      reducedMotion: query.get("reducedMotion") === "1",
      roll: (roll * Math.PI) / 180,
      frameSize:
        frame === "720p" ? referenceFrameSize : frame === "4k" ? ultraFrameSize : undefined,
      flying: query.get("flight") === "1",
      speed,
    },
    renderer:
      renderer === streetWebgpuRendererValue && query.get(streetWebgpuWorkerParameter) === "1"
        ? streetWebgpuWorkerRendererValue
        : renderer,
    conditions,
    sidebar: query.has("sidebar") ? query.get("sidebar") !== "0" : undefined,
    lighting: query.has("lighting")
      ? query.get("lighting") !== "0"
      : minute !== undefined || clouds !== undefined || Object.keys(conditions).length > 0
        ? true
        : undefined,
    bindless: query.has("bindless") ? query.get("bindless") === "1" : quality ? false : undefined,
    skipControls: query.get("skipExploreControls") === "1",
    minute,
    clouds,
    quality,
  };
}

// Use the query as data only. A pasted host never gets opened or contacted.
export function pastedStreetLink(input: string) {
  try {
    const url = new URL(input.trim());
    if (url.protocol === "http:" || url.protocol === "https:") return streetLink(url.searchParams);
  } catch {
    /* Plain coordinates are handled by parseStreetDestination. */
  }
}

export function formatStreetLink(
  base: string,
  view: Required<StreetDestination>,
  options: {
    entry?: StreetEntry;
    flying: boolean;
    speed?: number;
    nearPlane?: number;
    renderer: StreetRendererPreference;
    quality: StreetWebgpuQualityPreference;
    minute: number;
    clouds: number;
    conditions?: StreetConditions;
    lighting: boolean;
    sidebar: boolean;
    bindless: boolean;
  },
) {
  const url = new URL(base);
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  const q = url.searchParams,
    { entry, quality, minute } = options;
  q.set(streetWebgpuRendererParameter, options.renderer);
  q.set("view", [...view.position, view.heading, view.pitch, view.fov].join(","));
  if (entry?.roll) q.set("roll", String((entry.roll * 180) / Math.PI));
  if (entry?.frameSize) q.set("frame", entry.frameSize[1] === ultraFrameSize[1] ? "4k" : "720p");
  q.set("aa", quality.antialiasing);
  const defaults = normalizeStreetWebgpuQuality(null);
  const changed = Object.entries(quality).filter(
    ([key, value]) => key !== "antialiasing" && value !== defaults[key as keyof typeof defaults],
  );
  if (changed.length) q.set("quality", JSON.stringify(Object.fromEntries(changed)));
  if (options.bindless) q.set("bindless", "1");
  q.set(
    "time",
    [Math.floor(minute / 60), minute % 60].map((x) => String(x).padStart(2, "0")).join(":"),
  );
  q.set("clouds", String(options.clouds));
  const conditions = options.conditions;
  if (conditions?.wind) q.set("wind", conditions.wind.join(","));
  if (conditions?.sun) q.set("sun", conditions.sun.join(","));
  if (conditions?.windPhase !== undefined) q.set("windPhase", String(conditions.windPhase));
  if (conditions?.wetness) q.set("wetness", String(conditions.wetness));
  if (conditions?.exposure !== undefined) q.set("exposure", String(conditions.exposure));
  if (!options.lighting) q.set("lighting", "0");
  q.set("flight", String(Number(options.flying)));
  if (options.nearPlane !== undefined && options.nearPlane !== streetNearPlane)
    q.set("near", String(options.nearPlane));
  if (options.speed !== undefined) q.set("speed", String(Number(options.speed.toFixed(3))));
  q.set("skipExploreControls", "1");
  if (entry?.cloudOffsetKm) q.set("cloudOffsetKm", entry.cloudOffsetKm.join(","));
  if (entry?.reducedMotion) q.set("reducedMotion", "1");
  q.set("sidebar", String(Number(options.sidebar)));
  return url.href.replaceAll("%2C", ",").replaceAll("%3A", ":");
}

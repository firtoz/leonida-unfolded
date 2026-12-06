import { streetPipelineCapture } from "./street-streaming-constants";
import { StreetPipelineCapture } from "./street-pipeline-capture";
import {
  setStreetRendererTrace,
  setStreetGpuTrace,
  streetPipelineClock,
  streetPipelineActivity,
  streetPipelineLanes,
  type StreetPipelineArchiveTiming,
  type StreetPipelineEvent,
  type StreetPipelineLane,
  type StreetPipelineMessage,
  type StreetPipelineQueueEvent,
  type StreetPipelineTrace,
} from "./street-pipeline-trace";

type Span = Extract<StreetPipelineEvent, { stage: string }> & {
  end?: number;
  archive?: StreetPipelineArchiveTiming;
};
const historyMilliseconds = 12000;
const maxSpans = Math.ceil(streetPipelineCapture.maxEvents / 2);
const gapReasons = {
  "no-requests": { label: "No archive ranges queued or active", style: "starved" },
  "worker-idle": { label: "Worker has no active jobs", style: "starved" },
  "no-helper-work": { label: "No page assigned to the helper", style: "starved" },
  "preparing-inputs": {
    label: "No page ready to shade. Inputs are in preparation",
    style: "dependency",
  },
  ready: { label: "Page ready for shade dispatch", style: "capacity" },
  "reader-limit": { label: "Queued ranges waiting for a read slot", style: "capacity" },
  "foreground-reserved": { label: "Queued ranges held for the center reserve", style: "capacity" },
  "submission-limit": { label: "Planned pages waiting for an in-flight slot", style: "capacity" },
} as const;
type GapReason = keyof typeof gapReasons;
type Gap = { at: number; reason?: GapReason };
const rowHeight = 29;
const workerBand = { top: 3, height: 9 };
const waitBand = { top: 15, height: 6 };
const inFlightBand = { top: 23, height: 3 };
const axisHeight = 21;
const groupHeight = 21;
const left = 147;

const workerGroups = [
  "Main thread",
  "Rendering",
  "Scene and geometry",
  "Textures",
  "Terrain baking",
  "Environment and visibility",
  "GPU",
] as const;

export function streetPipelineWorkerGroup(lane: StreetPipelineLane): (typeof workerGroups)[number] {
  switch (lane) {
    case "Renderer":
      return "Main thread";
    case "Render worker":
      return "Rendering";
    case "GPU samples":
      return "GPU";
    case "Materials worker":
    case "Texture decoder":
    case "Center decoder":
    case "Terrain unpack":
    case "Center unpack":
      return "Textures";
    case "Terrain bake":
    case "Center bake":
    case "Bake helper":
    case "Center shade worker":
      return "Terrain baking";
    case "Cloud assets worker":
    case "Ocean worker":
    case "Visible instances worker":
    case "Shadow receivers worker":
    case "Terrain lips worker":
      return "Environment and visibility";
    default:
      return "Scene and geometry";
  }
}

export function isStreetPipelineFileRead(stage: Span["stage"]) {
  return stage === "Read range" || stage === "Read archive directly";
}

type Outline = { start: number; end: number; leftEdge: boolean; rightEdge: boolean };
type PixelRange = { start: number; end: number };

export function carveIdleOutline(outline: Outline, occupied: readonly PixelRange[]) {
  const pieces: Outline[] = [];
  let { start, leftEdge } = outline;
  for (const busy of occupied) {
    if (busy.end <= start) continue;
    if (busy.start >= outline.end) break;
    if (busy.start > start) pieces.push({ start, end: busy.start, leftEdge, rightEdge: true });
    start = busy.end;
    leftEdge = true;
  }
  if (start < outline.end) pieces.push({ ...outline, start, leftEdge });
  return pieces;
}

export function mountStreetPipelineChart(
  host: HTMLElement,
  channelName: string,
  settings: () => { schedulerEnabled: boolean; helperEnabled: boolean },
) {
  const panel = document.createElement("section");
  panel.className = "street-pipeline-chart";
  panel.id = "street-pipeline-chart";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Explore renderer pipeline");
  panel.innerHTML = `
    <div class="street-pipeline-toolbar">
      <strong>Explore pipeline</strong>
      <div class="street-pipeline-actions">
        <select aria-label="Timeline view" data-trace-view>
          <option value="roles">Worker roles</option>
          <option value="file-reads">File readers</option>
        </select>
        <select aria-label="Timeline range" data-trace-range>
          <option value="12000">Last 12 s</option>
          <option value="30000">Last 30 s</option>
          <option value="all">Whole capture</option>
        </select>
        <button type="button" aria-pressed="false">Pause</button>
        <button type="button" data-trace-expand aria-expanded="false">Full screen</button>
        <button type="button" data-trace-export>Export JSON</button>
      </div>
    </div>
    <div class="street-pipeline-gap-legend" aria-label="Timeline legend">
      <span><strong>Worker</strong></span>
      <span><i data-style="work"></i> Working</span>
      <span><i data-style="starved"></i> Idle</span>
      <span>Blank means unmeasured</span>
    </div>
    <div class="street-pipeline-gap-legend" aria-label="Request markers">
      <span><strong>Requests</strong></span>
      <span><i data-style="dependency"></i> Waiting for inputs</span>
      <span><i data-style="capacity"></i> Waiting for a slot</span>
      <span><i data-style="in-flight"></i> In flight</span>
    </div>
    <div class="street-pipeline-queues" aria-label="Current queue states"></div>
    <input type="range" data-trace-scrub aria-label="Pan through paused capture" hidden />
    <canvas role="img" aria-label="Explore timeline with main thread, worker roles and GPU samples"></canvas>
    <output></output>`;
  const expanded = document.createElement("dialog");
  expanded.className = "street-pipeline-expanded";
  expanded.setAttribute("aria-label", "Explore pipeline full screen");
  host.append(panel, expanded);
  const canvas = panel.querySelector("canvas")!;
  const button = panel.querySelector("button")!;
  const range = panel.querySelector<HTMLSelectElement>("[data-trace-range]")!;
  const view = panel.querySelector<HTMLSelectElement>("[data-trace-view]")!;
  const scrub = panel.querySelector<HTMLInputElement>("[data-trace-scrub]")!;
  const expandButton = panel.querySelector<HTMLButtonElement>("[data-trace-expand]")!;
  const exportButton = panel.querySelector<HTMLButtonElement>("[data-trace-export]")!;
  const queueStatus = panel.querySelector(".street-pipeline-queues")!;
  const info = panel.querySelector("output")!;
  const context = canvas.getContext("2d");
  const spans = new Map<string, Span>();
  const channel = new BroadcastChannel(channelName);
  let capture: StreetPipelineCapture | undefined;
  let startedAt = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const liveQueues = new Map<StreetPipelineQueueEvent["queue"], StreetPipelineQueueEvent>();
  const geometryHistory: Extract<StreetPipelineQueueEvent, { queue: "geometry" }>[] = [];
  const geometryAt = (at: number) => {
    let low = 0;
    let high = geometryHistory.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (geometryHistory[middle].at <= at) low = middle + 1;
      else high = middle;
    }
    return low ? geometryHistory[low - 1] : undefined;
  };
  let hitGeometry: ((x: number, y: number) => ReturnType<typeof geometryAt>) | undefined;
  const gaps = new Map<StreetPipelineLane, Gap[]>();
  const requestGaps = new Map<StreetPipelineLane, Gap[]>();
  const additionalLanes = new Set<StreetPipelineLane>();
  const staticLanes = new Set<StreetPipelineLane>(streetPipelineLanes);
  const recordGap = (
    lane: StreetPipelineLane,
    at: number,
    reason?: GapReason,
    band?: "request",
  ) => {
    const timelines = band === "request" ? requestGaps : gaps;
    let history = timelines.get(lane);
    if (!history) timelines.set(lane, (history = []));
    const previous = history.at(-1);
    if (previous && (previous.at > at || previous.reason === reason)) return;
    history.push({ at, reason });
    const oldest = capture?.oldestAt() ?? at;
    while (history.length > 1 && history[1].at < oldest) history.shift();
  };
  let pausedQueues: typeof liveQueues | undefined;
  let previousVisiblePages: string | undefined;
  let pausedAt: number | undefined;
  let scrolledAt: number | undefined;
  type Mark = { x: number; y: number; width: number; height: number };
  let drawn: (Mark & { span: Span })[] = [];
  let drawnGaps: (Mark & { reason: GapReason; duration: number })[] = [];
  const record = (event: StreetPipelineEvent) => {
    if (!capture || event.at < startedAt) return;
    capture.record(event);
    if ("kind" in event) {
      if (event.queue === "worker") {
        if (!staticLanes.has(event.lane)) additionalLanes.add(event.lane);
        if (event.state === "stopped") {
          for (const span of spans.values())
            if (span.lane === event.lane && span.end === undefined && span.at <= event.at)
              span.end = event.at;
        }
        recordGap(event.lane, event.at, event.state === "idle" ? "worker-idle" : undefined);
        return;
      }
      liveQueues.set(event.queue, event);
      if (event.queue === "geometry") {
        geometryHistory.push(event);
        const oldest = capture.oldestAt();
        let trim = 0;
        while (trim + 1 < geometryHistory.length && geometryHistory[trim + 1].at < oldest) trim++;
        if (trim) geometryHistory.splice(0, trim);
      }
      if (event.queue === "archive") {
        recordGap("Archive reader", event.at, event.state === "reading" ? undefined : event.state);
      } else if (event.queue === "bake") {
        const reason =
          event.state === "preparing-inputs" || event.state === "ready" ? event.state : undefined;
        recordGap("Terrain bake", event.at, reason, "request");
        if (event.helper)
          recordGap(
            "Bake helper",
            event.at,
            event.helper === "idle" ? "no-helper-work" : undefined,
          );
      } else if (event.queue === "visible-pages") {
        const limited = event.waitingToSubmit > 0 && event.pending >= event.pageLimit;
        recordGap("Renderer", event.at, limited ? "submission-limit" : undefined);
      }
      return;
    }
    if ("lane" in event) {
      if (!staticLanes.has(event.lane)) additionalLanes.add(event.lane);
      spans.set(event.id, { ...event });
      if (spans.size > maxSpans) spans.delete(spans.keys().next().value!);
    } else {
      const span = spans.get(event.id);
      if (span) {
        span.end = event.at;
        span.archive = event.archive;
      }
    }
  };
  const broadcastSettings = () =>
    channel.postMessage({
      kind: "trace-config",
      enabled: Boolean(capture),
    } satisfies StreetPipelineMessage);
  channel.onmessage = ({ data }: MessageEvent<StreetPipelineMessage>) => {
    if ("kind" in data) {
      if (data.kind === "trace-config-request") broadcastSettings();
      if (data.kind !== "queue") return;
    }
    record(data);
  };
  let serial = 0;
  const rendererLane =
    (lane: StreetPipelineLane): StreetPipelineTrace =>
    (stage, label) => {
      const id = "renderer:" + ++serial;
      record({ id, at: streetPipelineClock(), lane, stage, label });
      return () => record({ id, at: streetPipelineClock() });
    };
  const start = rendererLane("Renderer");
  start.snapshot = (queue) => {
    const signature = JSON.stringify(queue);
    if (signature === previousVisiblePages) return;
    previousVisiblePages = signature;
    record({ ...queue, kind: "queue", at: streetPipelineClock() });
  };
  const archiveReasons = {
    "no-requests": "No outstanding reads",
    reading: "Reading",
    "reader-limit": "Read slots full",
    "foreground-reserved": "Holding a center slot",
  };
  const bakeReasons = {
    idle: "No scheduled bake",
    "preparing-inputs": "Waiting for inputs",
    ready: "Ready to shade",
    shading: "Shading",
  };
  const geometryReasons = {
    catalog: "Discovering geometry",
    unrequested: "Input not submitted",
    cache: "Waiting for mesh cache",
    archive: "Waiting for archive data",
    ready: "Head inputs ready",
    unavailable: "Input missing or failed",
    foreground: "Waiting for foreground proof",
    depth: "Waiting for depth proof",
    admission: "Held by visibility or admission",
    idle: "No queued geometry",
  };
  const geometryOrderReasons = {
    foreground: "Foreground order reserved",
    protected: "Head has ordering dependencies",
    "bypass-limit": "Bypass limit reached",
    "strict-order": "Strict queue order",
  };
  const geometryHeadDescription = (geometry: NonNullable<ReturnType<typeof geometryAt>>) =>
    `${geometryReasons[geometry.state]}${geometry.orderBlock ? ` · ${geometryOrderReasons[geometry.orderBlock]}` : ""}${geometry.head ? ` · ${geometry.head}` : ""}`;
  const updateQueueStatus = (readerCount: number, readCount: number, at: number) => {
    const queues = pausedQueues ?? liveQueues;
    const archive = queues.get("archive");
    const visible = queues.get("visible-pages");
    const bake = queues.get("bake");
    const geometry = geometryAt(at);
    const lines = [
      `File reads in view · ${readerCount} ${readerCount === 1 ? "lane" : "lanes"} · ${readCount} ${readCount === 1 ? "read" : "reads"}`,
    ];
    if (archive?.queue === "archive")
      lines.push(
        `Archive ${archive.active}/${archive.readLimit} active · ${archive.queued} queued · ${archiveReasons[archive.state]}`,
      );
    if (visible?.queue === "visible-pages")
      lines.push(
        `Pages ${visible.pending}/${visible.pageLimit} pending · ${visible.waitingToSubmit} waiting to submit`,
      );
    if (bake?.queue === "bake")
      lines.push(
        `Bake ${bake.preparing}/${bake.inputLimit} preparing · ${bake.ready} ready · ${bakeReasons[bake.state]}`,
      );
    else if (!settings().schedulerEnabled) lines.push("Bake scheduler off");
    if (geometry?.queue === "geometry")
      lines.push(
        `Geometry · ${geometry.queued} queued · ${geometry.ready} ready in lookahead · ${geometry.eligible} same-tier eligible · ${geometry.bypassed} bypassed`,
        `Last geometry decision · ${geometryHeadDescription(geometry)}`,
      );
    const text = lines.join("\n");
    if (queueStatus.textContent !== text) queueStatus.textContent = text;
  };
  const draw = () => {
    if (!context || !capture || !panel.offsetWidth) return;
    const { schedulerEnabled, helperEnabled } = settings();
    const availableLanes = [
      ...streetPipelineLanes.filter((lane) => helperEnabled || lane !== "Bake helper"),
      ...[...additionalLanes].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    ];
    const now = scrolledAt ?? pausedAt ?? streetPipelineClock();
    const oldest = capture.oldestAt();
    const windowMilliseconds =
      range.value === "all" ? Math.max(historyMilliseconds, now - oldest) : Number(range.value);
    const from = now - windowMilliseconds;
    const visibleFrom = Math.max(from, oldest);
    scrub.hidden = pausedAt === undefined || range.value === "all";
    if (!scrub.hidden) {
      scrub.min = String(Math.ceil(Math.min(pausedAt!, oldest + windowMilliseconds) - startedAt));
      scrub.max = String(Math.ceil(pausedAt! - startedAt));
      scrub.value = String(now - startedAt);
      scrub.disabled = scrub.min === scrub.max;
    }
    const fileReadLanes = new Set<StreetPipelineLane>();
    let fileReads = 0;
    for (const span of spans.values()) {
      if (
        isStreetPipelineFileRead(span.stage) &&
        span.at <= now &&
        (span.end ?? now) >= visibleFrom
      ) {
        fileReadLanes.add(span.lane);
        fileReads++;
      }
    }
    updateQueueStatus(fileReadLanes.size, fileReads, now);
    const filesOnly = view.value === "file-reads";
    const groups = filesOnly
      ? [{ label: "File readers", lanes: availableLanes.filter((lane) => fileReadLanes.has(lane)) }]
      : workerGroups
          .map((label) => ({
            label,
            lanes: availableLanes.filter((lane) => streetPipelineWorkerGroup(lane) === label),
          }))
          .filter((group) => group.lanes.length);
    const lanes = groups.flatMap((group) => group.lanes);
    const laneIndexes = new Map(lanes.map((lane, i) => [lane, i]));
    const width = canvas.clientWidth;
    const headingsHeight = groups.length * groupHeight;
    const naturalHeight = axisHeight + headingsHeight + Math.max(1, lanes.length) * rowHeight;
    const height = expanded.open
      ? Math.max(
          naturalHeight,
          panel.clientHeight -
            (canvas.getBoundingClientRect().top - panel.getBoundingClientRect().top) -
            info.offsetHeight -
            parseFloat(getComputedStyle(panel).paddingBottom),
        )
      : naturalHeight;
    const laneHeight = (height - axisHeight - headingsHeight) / Math.max(1, lanes.length);
    const bandScale = Math.min(2, laneHeight / rowHeight);
    const laneTops: number[] = [];
    let groupTop = axisHeight;
    for (const group of groups) {
      groupTop += groupHeight;
      for (const _lane of group.lanes) {
        laneTops.push(groupTop);
        groupTop += laneHeight;
      }
    }
    const rowY = (index: number) => laneTops[index];
    canvas.style.height = `${height}px`;
    const ratio = devicePixelRatio;
    const pixelsX = Math.round(width * ratio),
      pixelsY = Math.round(height * ratio);
    if (canvas.width !== pixelsX || canvas.height !== pixelsY) {
      canvas.width = pixelsX;
      canvas.height = pixelsY;
    }
    if (width <= left) return;
    const map = (time: number) => left + ((time - from) / windowMilliseconds) * (width - left - 8);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.font = "11px system-ui";
    context.textBaseline = "middle";
    const style = getComputedStyle(panel);
    const muted = style.getPropertyValue("--pipeline-muted").trim();
    context.fillStyle = muted;
    context.strokeStyle = style.getPropertyValue("--pipeline-grid").trim();
    for (let i = 0; i <= 4; i++) {
      const x = map(from + (windowMilliseconds * i) / 4);
      context.textAlign = i === 4 ? "right" : "left";
      context.fillText(
        i === 4
          ? scrolledAt === undefined
            ? "Now"
            : "Window end"
          : `−${((windowMilliseconds / 1000) * (1 - i / 4)).toFixed(1)} s`,
        x,
        9,
      );
      context.beginPath();
      context.moveTo(x, axisHeight);
      context.lineTo(x, height);
      context.stroke();
    }
    context.textAlign = "left";
    if (oldest > from && oldest < now) {
      const x = map(oldest);
      context.strokeStyle = muted;
      context.beginPath();
      context.moveTo(x, axisHeight);
      context.lineTo(x, height);
      context.stroke();
      context.fillText(
        capture.wasTrimmed() ? "Oldest retained" : "Capture starts",
        x + 5,
        axisHeight + 5,
      );
    }
    groupTop = axisHeight;
    for (const group of groups) {
      context.fillStyle = style.getPropertyValue("--pipeline-row").trim();
      context.fillRect(0, groupTop, width - 8, groupHeight);
      context.fillStyle = muted;
      context.font = "600 11px system-ui";
      context.fillText(group.label, 3, groupTop + groupHeight / 2);
      groupTop += groupHeight + group.lanes.length * laneHeight;
    }
    context.font = "11px system-ui";
    if (!lanes.length)
      context.fillText(
        "No file reads observed in this window",
        left,
        axisHeight + groupHeight + rowHeight / 2,
      );
    for (const [index, lane] of lanes.entries()) {
      const top = rowY(index);
      context.fillText(
        lane === "Renderer"
          ? "Renderer (main thread)"
          : lane === "Archive reader"
            ? "Terrain archive reader"
            : lane,
        3,
        top + laneHeight / 2,
      );
      if (index % 2) {
        context.fillStyle = style.getPropertyValue("--pipeline-row").trim();
        context.fillRect(left, top, width - left - 8, laneHeight);
        context.fillStyle = muted;
      }
    }
    const bandY = (index: number, band: { top: number }) =>
      rowY(index) + (laneHeight - rowHeight * bandScale) / 2 + band.top * bandScale;
    const workColor = style.getPropertyValue("--pipeline-work").trim();
    const gapColors = {
      starved: style.getPropertyValue("--pipeline-gap-starved").trim(),
      dependency: style.getPropertyValue("--pipeline-gap-dependency").trim(),
      capacity: style.getPropertyValue("--pipeline-gap-capacity").trim(),
    };
    const sceneLane = laneIndexes.get("Scene worker");
    hitGeometry =
      sceneLane === undefined
        ? undefined
        : (x, y) => {
            const top = rowY(sceneLane);
            if (y < top || y >= top + laneHeight || x < map(visibleFrom)) return;
            const time = from + ((x - map(from)) / (map(now) - map(from))) * (now - from);
            return geometryAt(time);
          };
    drawn = [];
    type Interval = { start: number; end: number; finished: boolean };
    const paintOutline = (
      { start: x, end: right, leftEdge, rightEdge }: Outline,
      y: number,
      height: number,
    ) => {
      const bottom = y + height;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(right, y);
      if (rightEdge) context.lineTo(right, bottom);
      else context.moveTo(right, bottom);
      context.lineTo(x, bottom);
      if (leftEdge) context.lineTo(x, y);
      context.stroke();
    };
    const outline = ({ start, end, finished }: Interval): Outline => {
      const x = map(Math.max(start, visibleFrom));
      return {
        start: x,
        end: Math.max(x + 1, map(Math.min(end, now))),
        leftEdge: start >= visibleFrom,
        rightEdge: finished && end <= now,
      };
    };
    const dependencyWindows = new Map<StreetPipelineLane, Interval[]>();
    for (const span of spans.values()) {
      const end = span.end ?? now;
      // Keep enclosing lifetimes in JSON. The chart only fills in measured work stages.
      const laneIndex = laneIndexes.get(span.lane);
      const activity = streetPipelineActivity[span.stage];
      if (activity === "lifetime" || span.at > now || end < visibleFrom || laneIndex === undefined)
        continue;
      if (filesOnly && !isStreetPipelineFileRead(span.stage)) continue;
      const x = map(Math.max(span.at, visibleFrom));
      const width = Math.max(1, map(Math.min(end, now)) - x);
      const band =
        activity === "work" ? workerBand : activity === "in-flight" ? inFlightBand : waitBand;
      drawn.push({ span, x, y: bandY(laneIndex, band), width, height: band.height * bandScale });
      if (activity !== "dependency" && activity !== "queue") continue;
      // These rows have measured queue states. Their per-request waits remain available on hover.
      if (
        span.lane === "Renderer" ||
        span.lane === "Archive reader" ||
        (span.lane === "Terrain bake" && schedulerEnabled)
      )
        continue;
      let windows = dependencyWindows.get(span.lane);
      if (!windows) dependencyWindows.set(span.lane, (windows = []));
      windows.push({ start: span.at, end, finished: span.end !== undefined });
    }
    context.strokeStyle = gapColors.dependency;
    for (const [lane, windows] of dependencyWindows) {
      const laneIndex = laneIndexes.get(lane);
      if (laneIndex === undefined) continue;
      windows.sort((a, b) => a.start - b.start);
      let interval = windows[0];
      const y = bandY(laneIndex, waitBand);
      for (const next of windows.slice(1)) {
        if (next.start <= interval.end) {
          if (next.end > interval.end) {
            interval.end = next.end;
            interval.finished = next.finished;
          } else if (next.end === interval.end) interval.finished &&= next.finished;
        } else {
          paintOutline(outline(interval), y, waitBand.height * bandScale);
          interval = next;
        }
      }
      paintOutline(outline(interval), y, waitBand.height * bandScale);
    }
    const occupied = new Map<StreetPipelineLane, PixelRange[]>();
    for (const { span, x, width } of drawn) {
      const activity = streetPipelineActivity[span.stage];
      if (activity !== "work" && activity !== "in-flight") continue;
      let ranges = occupied.get(span.lane);
      if (!ranges) occupied.set(span.lane, (ranges = []));
      // Occupy the painted width, including a pixel of breathing room at each cap.
      ranges.push({ start: x - 1, end: x + width + 1 });
    }
    for (const ranges of occupied.values()) ranges.sort((a, b) => a.start - b.start);
    drawnGaps = [];
    for (const [index, lane] of lanes.entries()) {
      if (filesOnly && lane !== "Archive reader") continue;
      const histories = [gaps.get(lane) ?? [], requestGaps.get(lane) ?? []];
      for (const history of histories)
        for (const [i, { at, reason }] of history.entries()) {
          const next = history[i + 1];
          const end = Math.min(next?.at ?? now, now);
          if (!reason || end <= Math.max(at, visibleFrom)) continue;
          const style = gapReasons[reason].style;
          const band = style === "starved" ? workerBand : waitBand;
          const y = bandY(index, band);
          context.strokeStyle = gapColors[style];
          const bounds = outline({ start: at, end, finished: Boolean(next && next.at <= now) });
          const pieces =
            style === "starved" ? carveIdleOutline(bounds, occupied.get(lane) ?? []) : [bounds];
          for (const piece of pieces) {
            const width = piece.end - piece.start;
            if (style === "starved" && width < 2) continue;
            paintOutline(piece, y, band.height * bandScale);
            drawnGaps.push({
              reason,
              duration: end - at,
              x: piece.start,
              y,
              width,
              height: band.height * bandScale,
            });
          }
        }
    }
    const inFlightColor = style.getPropertyValue("--pipeline-in-flight").trim();
    for (const { span, x, y, width, height } of drawn) {
      const activity = streetPipelineActivity[span.stage];
      if (activity !== "work" && activity !== "in-flight") continue;
      context.fillStyle = activity === "work" ? workColor : inFlightColor;
      context.fillRect(x, y, width, height);
    }
  };
  view.onchange = draw;
  range.onchange = () => {
    scrolledAt = undefined;
    draw();
  };
  scrub.oninput = () => {
    scrolledAt = Math.min(pausedAt ?? Infinity, startedAt + scrub.valueAsNumber);
    draw();
  };
  button.onclick = () => {
    scrolledAt = undefined;
    pausedAt = pausedAt === undefined ? streetPipelineClock() : undefined;
    pausedQueues = pausedAt === undefined ? undefined : new Map(liveQueues);
    button.textContent = pausedAt === undefined ? "Pause" : "Resume";
    button.setAttribute("aria-pressed", String(pausedAt !== undefined));
    draw();
  };
  exportButton.onclick = () => {
    if (!capture) return;
    const snapshot = capture.export(streetPipelineClock(), {
      ...settings(),
      viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
    });
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(snapshot)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "leonida-terrain-pipeline.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  canvas.onpointermove = (event) => {
    const { offsetX, offsetY } = event;
    const hit = ({ x, y, width, height }: Mark) =>
      offsetX >= x && offsetX <= x + width && offsetY >= y - 1 && offsetY <= y + height + 1;
    const matches = drawn.filter(hit);
    const work = matches.find(({ span }) => streetPipelineActivity[span.stage] === "work")?.span;
    const inFlight = matches.find(
      ({ span }) => streetPipelineActivity[span.stage] === "in-flight",
    )?.span;
    const until = scrolledAt ?? pausedAt ?? streetPipelineClock();
    const gap = drawnGaps.find(hit);
    const span = work ?? inFlight ?? (!gap ? matches.at(-1)?.span : undefined);
    let detail = span
      ? `${span.stage} · ${Math.round(Math.min(span.end ?? until, until) - span.at)} ms · ${span.label}`
      : gap
        ? `${gapReasons[gap.reason].label} · ${Math.round(gap.duration)} ms`
        : "";
    if (span?.archive && span.end !== undefined && span.end <= until) {
      const { acceptedAt, startedAt, readyAt, sentAt } = span.archive;
      // A joined request may arrive after the underlying read has already started.
      const readFrom = Math.max(acceptedAt, startedAt);
      const ms = (start: number, end: number) => Math.max(0, end - start).toFixed(1);
      detail +=
        ` · Dispatch ${ms(span.at, acceptedAt)} ms · Queue ${ms(acceptedAt, readFrom)} ms` +
        ` · Read ${ms(readFrom, readyAt)} ms · Forward ${ms(readyAt, sentAt)} ms` +
        ` · Delivery ${ms(sentAt, span.end)} ms`;
    }
    const geometry = hitGeometry?.(offsetX, offsetY);
    if (geometry) {
      const context = `Geometry decision · ${geometryHeadDescription(geometry)} · ${geometry.ready} ready · ${geometry.eligible} same-tier eligible · ${geometry.bypassed} bypassed`;
      detail = detail ? `${detail} · ${context}` : context;
    }
    const overlapping = [...new Set(matches.map(({ span }) => span.stage))].filter(
      (stage) => stage !== span?.stage,
    );
    if (span && gap)
      info.title = [detail, gapReasons[gap.reason].label, ...overlapping].join(" · ");
    else info.title = [detail, ...overlapping].join(" · ");
    info.textContent = overlapping.length ? [detail, ...overlapping].join(" · ") : detail;
  };
  canvas.onpointerleave = () => {
    info.textContent = "";
    info.title = "";
  };
  const setExpanded = (open: boolean) => {
    if (open === expanded.open) return;
    if (open) {
      expanded.append(panel);
      expanded.showModal();
      expandButton.textContent = "Exit full screen";
      expandButton.setAttribute("aria-expanded", "true");
      expandButton.focus();
      draw();
    } else expanded.close();
  };
  expanded.addEventListener("close", () => {
    if (expanded.open) return;
    host.insertBefore(panel, expanded);
    expandButton.textContent = "Full screen";
    expandButton.setAttribute("aria-expanded", "false");
    if (!panel.hidden) expandButton.focus();
    draw();
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || !expanded.open) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setExpanded(false);
    },
    true,
  );
  expanded.addEventListener("cancel", (event) => {
    event.preventDefault();
    event.stopPropagation();
    setExpanded(false);
  });
  expandButton.onclick = () => setExpanded(!expanded.open);

  const setEnabled = (enabled: boolean) => {
    if (enabled === Boolean(capture)) return;
    panel.hidden = !enabled;
    if (enabled) {
      startedAt = streetPipelineClock();
      capture = new StreetPipelineCapture(startedAt);
      setStreetRendererTrace(start);
      setStreetGpuTrace(rendererLane("GPU samples"));
      timer = setInterval(() => {
        if (pausedAt === undefined) draw();
      }, 125);
      draw();
    } else {
      setExpanded(false);
      capture = undefined;
      clearInterval(timer);
      timer = undefined;
      canvas.width = canvas.height = 0;
      drawn = [];
      drawnGaps = [];
      setStreetRendererTrace(undefined);
      setStreetGpuTrace(undefined);
      spans.clear();
      gaps.clear();
      requestGaps.clear();
      additionalLanes.clear();
      scrolledAt = undefined;
      liveQueues.clear();
      geometryHistory.length = 0;
      hitGeometry = undefined;
      pausedAt = undefined;
      pausedQueues = undefined;
      previousVisiblePages = undefined;
      button.textContent = "Pause";
      button.setAttribute("aria-pressed", "false");
      info.textContent = info.title = "";
    }
    broadcastSettings();
  };
  const handoff = (label: string, at: number) => {
    if (!capture || at < startedAt) return;
    const id = "renderer:" + ++serial;
    record({ id, at, lane: "Renderer", stage: "Worker handoff", label });
    record({ id, at: streetPipelineClock() });
  };
  return {
    start,
    handoff,
    setEnabled,
    setExpanded,
    connection: () => ({ channel: channelName, enabled: Boolean(capture) }),
  };
}

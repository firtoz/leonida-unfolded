import { streetPipelineCapture } from "../streaming/street-streaming-constants";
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
const longHistoryMilliseconds = 30000;
const minimumWindowMilliseconds = 16;
const tooltipOffsetPx = 12;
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
const rowHeight = 52;
const activityHeight = 25;
const axisHeight = 21;
const groupHeight = 26;
const labelColumnWidth = 190;
const overviewHandleHitSlopPx = 5;
const keyboardPanFraction = 0.1;
const wheelLineHeightPx = 16;
const wheelZoomPixelsPerStep = 100;

const workerGroups = [
  "Main thread",
  "Rendering",
  "Scene and geometry",
  "Textures",
  "Terrain baking",
  "Environment and visibility",
] as const;

export function streetPipelineWorkerGroup(lane: StreetPipelineLane): (typeof workerGroups)[number] {
  switch (lane) {
    case "Renderer":
      return "Main thread";
    case "Render worker":
    case "GPU samples":
      return "Rendering";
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

const laneHelp = {
  Renderer:
    "Handles scene and texture replies and forwards data to the render worker. This lane also includes rendering when the main-thread renderer is selected.",
  "Render worker":
    "Prepares frames, selects visible work, uploads assets and submits WebGPU commands off the main thread.",
  "GPU samples":
    "Shows time from submit to queue completion and occasional GPU timestamp measurements when supported. Queue time can include earlier work. Timestamp markers appear when measurements are read back. This lane measures the GPU, so it has no worker idle state.",
  "Scene worker":
    "Selects and prepares nearby scene geometry, resolves model and placement data, and sends meshes to Explore.",
  "Archive reader":
    "Reads archive byte ranges for terrain and texture jobs, combines matching requests and forwards the bytes to workers.",
  "Native catalog worker":
    "Reads map and model metadata so the scene worker can find native placements and drawable sources.",
  "Materials worker":
    "Resolves material texture sources, reads and decodes the requested data, and sends the results to Explore.",
  "Texture decoder": "Decodes or inflates terrain texture inputs for general page requests.",
  "Center decoder":
    "Decodes terrain texture inputs reserved for detail near the center of the view.",
  "Terrain unpack": "Expands packed terrain texture blocks before material decoding or baking.",
  "Center unpack": "Expands packed terrain texture blocks for foreground detail jobs.",
  "Terrain bake": "Prepares terrain page inputs and shades terrain material layers into textures.",
  "Center bake": "Prepares and shades priority terrain pages near the center of the current view.",
  "Center shade worker": "Shades pixel rows for center-priority terrain pages.",
  "Bake helper":
    "Shades extra terrain page rows when the optional bake helper is enabled and assigned work.",
  "Index writer": "Packs prepared index results into an index bundle.",
  "Cloud assets worker": "Loads cloud textures and other data used for the sky.",
  "Ocean worker": "Loads ocean spectrum data and simulates waves.",
  "Visible instances worker": "Filters and packs visible mesh instances for rendering.",
  "Shadow receivers worker": "Collects geometry used to identify shadow receivers.",
  "Terrain lips worker": "Finds terrain edges used by the terrain lip shadow pass.",
} satisfies Record<
  Exclude<StreetPipelineLane, `Graphics worker ${number}` | `Index scan worker ${number}`>,
  string
>;

function describeLane(lane: StreetPipelineLane) {
  if (lane in laneHelp) return laneHelp[lane as keyof typeof laneHelp];
  if (lane.startsWith("Graphics worker "))
    return "Reads and decompresses graphics pages for indexed meshes when the scene worker requests them. Cached meshes and draw or texture work do not use this pool. Requests go to the reader with the shortest queue. Active reads appear as in-flight bars.";
  return "Scans a section of the archive to find drawable and map records for the index.";
}

function laneLabel(lane: StreetPipelineLane) {
  if (lane === "Renderer") return "Main-thread work";
  if (lane === "Archive reader") return "Terrain archive reader";
  return lane;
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

export function timelineWindowEnd(
  requestedEnd: number,
  windowMilliseconds: number,
  oldest: number,
  latest: number,
) {
  return Math.min(latest, Math.max(oldest + windowMilliseconds, requestedEnd));
}

export function zoomTimelineEnd(
  end: number,
  oldWindowMilliseconds: number,
  newWindowMilliseconds: number,
  cursorFraction: number,
) {
  return end + (newWindowMilliseconds - oldWindowMilliseconds) * (1 - cursorFraction);
}

function formatTimelineTime(milliseconds: number) {
  return Math.abs(milliseconds) < 1000
    ? `${Number(milliseconds.toFixed(1))} ms`
    : `${Number((milliseconds / 1000).toFixed(2))} s`;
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
          <option value="${historyMilliseconds}">Last 12 s</option>
          <option value="${longHistoryMilliseconds}">Last 30 s</option>
          <option value="1000">1 s</option>
          <option value="100">100 ms</option>
          <option value="all">Whole capture</option>
          <option value="custom" hidden>Custom zoom</option>
        </select>
        <button type="button" data-trace-pause aria-pressed="false">Pause</button>
        <button type="button" data-trace-expand aria-expanded="false">Full screen</button>
        <button type="button" data-trace-export>Export JSON</button>
      </div>
    </div>
    <div class="street-pipeline-gap-legend" aria-label="Timeline legend">
      <span><i data-style="work"></i> Working</span>
      <span><i data-style="starved"></i> Idle · no work assigned</span>
      <span><i data-style="dependency"></i> Waiting for inputs</span>
      <span><i data-style="capacity"></i> Waiting for a slot</span>
      <span><i data-style="in-flight"></i> In flight</span>
      <span>Blank means unmeasured</span>
    </div>
    <div class="street-pipeline-queues" aria-label="Current queue states"></div>
    <div class="street-pipeline-navigation">
      <button type="button" data-trace-zoom-out aria-label="Zoom out" title="Zoom out (Ctrl or Command + wheel over timeline)">−</button>
      <button type="button" data-trace-zoom-in aria-label="Zoom in" title="Zoom in (Ctrl or Command + wheel over timeline)">+</button>
      <output data-trace-window aria-label="Visible time range"></output>
      <div class="street-pipeline-overview" tabindex="0" role="scrollbar" aria-label="Timeline overview"
        aria-controls="street-pipeline-timeline" aria-orientation="horizontal" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"
        title="Drag the highlighted window or click to jump. Arrow keys pan, Home and End jump.">
        <canvas aria-hidden="true"></canvas>
        <div class="street-pipeline-overview-window" aria-hidden="true"></div>
      </div>
    </div>
    <div class="street-pipeline-timeline" id="street-pipeline-timeline">
      <canvas role="img" aria-label="Explore timeline with main-thread work, worker roles and GPU samples"></canvas>
      <div class="street-pipeline-labels"></div>
      <section id="street-pipeline-lane-help" class="street-pipeline-lane-help" aria-labelledby="street-pipeline-lane-help-title" tabindex="-1" hidden>
        <button type="button" aria-label="Close lane help">×</button>
        <strong id="street-pipeline-lane-help-title"></strong>
        <p></p>
      </section>
    </div>
    <div class="street-pipeline-tooltip" role="tooltip" popover="manual"></div>`;
  const expanded = document.createElement("dialog");
  expanded.className = "street-pipeline-expanded";
  expanded.setAttribute("aria-label", "Explore pipeline full screen");
  host.append(panel, expanded);
  const canvas = panel.querySelector<HTMLCanvasElement>(".street-pipeline-timeline > canvas")!;
  const button = panel.querySelector<HTMLButtonElement>("[data-trace-pause]")!;
  const range = panel.querySelector<HTMLSelectElement>("[data-trace-range]")!;
  const view = panel.querySelector<HTMLSelectElement>("[data-trace-view]")!;
  const overview = panel.querySelector<HTMLElement>(".street-pipeline-overview")!;
  const overviewCanvas = overview.querySelector("canvas")!;
  const overviewContext = overviewCanvas.getContext("2d");
  const overviewWindow = overview.querySelector<HTMLElement>(".street-pipeline-overview-window")!;
  const expandButton = panel.querySelector<HTMLButtonElement>("[data-trace-expand]")!;
  const exportButton = panel.querySelector<HTMLButtonElement>("[data-trace-export]")!;
  const queueStatus = panel.querySelector(".street-pipeline-queues")!;
  const queueRows = Array.from({ length: 6 }, () => document.createElement("div"));
  queueStatus.append(...queueRows);
  const windowReadout = panel.querySelector<HTMLOutputElement>("[data-trace-window]")!;
  const zoomIn = panel.querySelector<HTMLButtonElement>("[data-trace-zoom-in]")!;
  const zoomOut = panel.querySelector<HTMLButtonElement>("[data-trace-zoom-out]")!;
  const tooltip = panel.querySelector<HTMLDivElement>(".street-pipeline-tooltip")!;
  const hideTooltip = () => tooltip.hidePopover();
  panel.addEventListener("scroll", hideTooltip, { passive: true });
  const context = canvas.getContext("2d");
  const timeline = panel.querySelector<HTMLDivElement>(".street-pipeline-timeline")!;
  const labels = timeline.querySelector<HTMLDivElement>(".street-pipeline-labels")!;
  const help = panel.querySelector<HTMLElement>(".street-pipeline-lane-help")!;
  const closeHelpButton = help.querySelector("button")!;
  const collapsedGroups = new Set<string>();
  let labelLayout = "";
  let helpOwner: HTMLButtonElement | undefined;
  let helpLane: StreetPipelineLane | undefined;
  const positionHelp = (row: HTMLElement) => {
    help.style.top = `${Math.min(row.offsetTop, Math.max(0, canvas.clientHeight - help.offsetHeight))}px`;
  };
  const closeHelp = (restoreFocus = false) => {
    help.hidden = true;
    helpOwner?.setAttribute("aria-expanded", "false");
    if (restoreFocus) helpOwner?.focus();
    helpOwner = undefined;
    helpLane = undefined;
  };
  closeHelpButton.onclick = () => closeHelp(true);
  const showHelp = (lane: StreetPipelineLane, owner: HTMLButtonElement, row: HTMLElement) => {
    const wasOpen = owner === helpOwner;
    closeHelp();
    if (wasOpen) return;
    help.querySelector("strong")!.textContent = laneLabel(lane);
    help.querySelector("p")!.textContent = describeLane(lane);
    owner.setAttribute("aria-expanded", "true");
    helpOwner = owner;
    helpLane = lane;
    help.hidden = false;
    positionHelp(row);
    help.focus({ preventScroll: true });
    help.scrollIntoView({ block: "nearest" });
  };
  const spans = new Map<string, Span>();
  const channel = new BroadcastChannel(channelName);
  let capture: StreetPipelineCapture | undefined;
  let startedAt = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const liveQueues = new Map<StreetPipelineQueueEvent["queue"], StreetPipelineQueueEvent>();
  const geometryHistory: Extract<StreetPipelineQueueEvent, { queue: "geometry" }>[] = [];
  const geometryAt = (at: number) => {
    let low = 0;
    const history = pausedHistory?.geometry ?? geometryHistory;
    let high = history.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (history[middle].at <= at) low = middle + 1;
      else high = middle;
    }
    return low ? history[low - 1] : undefined;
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
  let pausedHistory:
    | {
        oldest: number;
        trimmed: boolean;
        spans: Span[];
        gaps: Map<StreetPipelineLane, Gap[]>;
        requestGaps: Map<StreetPipelineLane, Gap[]>;
        geometry: typeof geometryHistory;
        queues: typeof liveQueues;
        lanes: StreetPipelineLane[];
      }
    | undefined;
  const copyGaps = (timelines: Map<StreetPipelineLane, Gap[]>) =>
    new Map([...timelines].map(([lane, history]) => [lane, history.slice()]));
  let previousVisiblePages: string | undefined;
  let pausedAt: number | undefined;
  let scrolledAt: number | undefined;
  let customWindow = historyMilliseconds;
  let historyStart = 0;
  let historyEnd = 0;
  let windowStart = 0;
  let windowEnd = 0;
  let plotLeft = 0;
  let plotWidth = 0;
  const windowDuration = (oldest: number, latest: number) =>
    range.value === "all"
      ? Math.max(minimumWindowMilliseconds, latest - oldest)
      : range.value === "custom"
        ? customWindow
        : Number(range.value);
  const maxWindowDuration = (oldest: number, latest: number) =>
    Math.max(longHistoryMilliseconds, latest - oldest);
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
    const queues = pausedHistory?.queues ?? liveQueues;
    const archive = queues.get("archive");
    const visible = queues.get("visible-pages");
    const bake = queues.get("bake");
    const geometry = geometryAt(at);
    const lines = [
      `File reads in view · ${readerCount} ${readerCount === 1 ? "lane" : "lanes"} · ${readCount} ${readCount === 1 ? "read" : "reads"}`,
      archive?.queue === "archive"
        ? `Archive ${archive.active}/${archive.readLimit} active · ${archive.queued} queued · ${archiveReasons[archive.state]}`
        : "",
      visible?.queue === "visible-pages"
        ? `Pages ${visible.pending}/${visible.pageLimit} pending · ${visible.waitingToSubmit} waiting to submit`
        : "",
      bake?.queue === "bake"
        ? `Bake ${bake.preparing}/${bake.inputLimit} preparing · ${bake.ready} ready · ${bakeReasons[bake.state]}`
        : settings().schedulerEnabled
          ? ""
          : "Bake scheduler off",
      geometry
        ? `Geometry · ${geometry.queued} queued · ${geometry.ready} ready in lookahead · ${geometry.eligible} same-tier eligible · ${geometry.bypassed} bypassed`
        : "",
      geometry ? `Last geometry decision · ${geometryHeadDescription(geometry)}` : "",
    ];
    for (const [i, row] of queueRows.entries()) {
      const text = lines[i];
      if (row.textContent !== text) row.textContent = row.title = text;
    }
  };
  let lastOverview:
    | { spans: Span[]; width: number; height: number; filesOnly: boolean }
    | undefined;
  const drawOverview = (
    oldest: number,
    latest: number,
    from: number,
    end: number,
    filesOnly: boolean,
  ) => {
    const duration = latest - oldest;
    const fraction = (at: number) =>
      duration ? Math.max(0, Math.min(1, (at - oldest) / duration)) : 0;
    const left = fraction(from);
    overviewWindow.style.left = `${left * 100}%`;
    overviewWindow.style.width = `${(duration ? fraction(end) - left : 1) * 100}%`;
    const firstEnd = timelineWindowEnd(oldest, end - from, oldest, latest);
    overview.setAttribute("aria-disabled", String(firstEnd >= latest));
    overview.setAttribute(
      "aria-valuenow",
      String(firstEnd < latest ? Math.round((100 * (end - firstEnd)) / (latest - firstEnd)) : 100),
    );
    overview.setAttribute(
      "aria-valuetext",
      `${formatTimelineTime(Math.max(oldest, from) - startedAt)} to ${formatTimelineTime(end - startedAt)} from capture start`,
    );

    const width = overviewCanvas.clientWidth;
    const height = overviewCanvas.clientHeight;
    const ratio = devicePixelRatio;
    const pixelsX = Math.round(width * ratio);
    const pixelsY = Math.round(height * ratio);
    if (!overviewContext || !pixelsX || !pixelsY) return;
    const frozen = pausedHistory?.spans;
    if (
      frozen &&
      lastOverview?.spans === frozen &&
      lastOverview.width === pixelsX &&
      lastOverview.height === pixelsY &&
      lastOverview.filesOnly === filesOnly
    )
      return;
    lastOverview = frozen && { spans: frozen, width: pixelsX, height: pixelsY, filesOnly };
    if (overviewCanvas.width !== pixelsX || overviewCanvas.height !== pixelsY) {
      overviewCanvas.width = pixelsX;
      overviewCanvas.height = pixelsY;
    }
    overviewContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    overviewContext.clearRect(0, 0, width, height);
    if (duration <= 0) return;

    // Accumulate overlapping spans by pixel without repainting every long span.
    const activity = { work: new Int32Array(width + 1), "in-flight": new Int32Array(width + 1) };
    for (const span of frozen ?? spans.values()) {
      const kind = streetPipelineActivity[span.stage];
      const until = span.end ?? latest;
      if (
        (kind !== "work" && kind !== "in-flight") ||
        until < oldest ||
        span.at > latest ||
        (filesOnly && !isStreetPipelineFileRead(span.stage))
      )
        continue;
      const first = Math.min(width - 1, Math.floor(fraction(span.at) * width));
      const last = Math.max(first + 1, Math.ceil(fraction(until) * width));
      activity[kind][first]++;
      activity[kind][last]--;
    }
    const colors = getComputedStyle(panel);
    for (const [kind, bins] of Object.entries(activity)) {
      overviewContext.fillStyle = colors.getPropertyValue(`--pipeline-${kind}`).trim();
      let count = 0;
      const band = height / 2;
      for (let x = 0; x < width; x++) {
        count += bins[x];
        if (!count) continue;
        const bar = Math.min(band, 1 + Math.log2(count) * 2);
        const edge = kind === "work" ? band : band + bar;
        overviewContext.fillRect(x, edge - bar, 1, bar);
      }
    }
  };
  const draw = () => {
    if (!context || !capture || !panel.offsetWidth) return;
    const { schedulerEnabled, helperEnabled } = settings();
    const availableLanes = [
      ...streetPipelineLanes.filter(
        (lane) => lane !== "GPU samples" && (helperEnabled || lane !== "Bake helper"),
      ),
      ...[...(pausedHistory?.lanes ?? additionalLanes)].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
      "GPU samples" as const,
    ];
    const latest = pausedAt ?? streetPipelineClock();
    const oldest = Math.min(pausedHistory?.oldest ?? capture.oldestAt(), latest);
    historyStart = oldest;
    historyEnd = latest;
    const windowMilliseconds = windowDuration(oldest, latest);
    const now = timelineWindowEnd(scrolledAt ?? latest, windowMilliseconds, oldest, latest);
    const from = now - windowMilliseconds;
    windowStart = from;
    windowEnd = now;
    const visibleFrom = Math.max(from, oldest);
    const windowLabel = formatTimelineTime(windowMilliseconds);
    if (windowReadout.value !== windowLabel) windowReadout.value = windowLabel;
    zoomIn.disabled = windowMilliseconds <= minimumWindowMilliseconds;
    zoomOut.disabled = windowMilliseconds >= maxWindowDuration(oldest, latest);
    const visibleReaders = new Set<StreetPipelineLane>();
    const retainedReaders = new Set<StreetPipelineLane>();
    let fileReads = 0;
    for (const span of pausedHistory?.spans ?? spans.values()) {
      if (
        !isStreetPipelineFileRead(span.stage) ||
        span.at > latest ||
        (span.end ?? latest) < oldest
      )
        continue;
      retainedReaders.add(span.lane);
      if (span.at <= now && (span.end ?? latest) >= visibleFrom) {
        visibleReaders.add(span.lane);
        fileReads++;
      }
    }
    updateQueueStatus(visibleReaders.size, fileReads, now);
    const filesOnly = view.value === "file-reads";
    drawOverview(oldest, latest, from, now, filesOnly);
    const groups = filesOnly
      ? [
          {
            label: "File readers",
            lanes: availableLanes.filter((lane) => retainedReaders.has(lane)),
          },
        ]
      : workerGroups
          .map((label) => ({
            label,
            lanes: availableLanes.filter((lane) => streetPipelineWorkerGroup(lane) === label),
          }))
          .filter((group) => group.lanes.length);
    const visibleGroups = groups.map(({ label, lanes }) => ({
      label,
      count: lanes.length,
      collapsed: collapsedGroups.has(label),
      lanes: collapsedGroups.has(label) ? [] : lanes,
    }));
    const lanes = visibleGroups.flatMap((group) => group.lanes);
    const laneIndexes = new Map(lanes.map((lane, i) => [lane, i]));
    const width = canvas.clientWidth;
    const left = Math.min(labelColumnWidth, Math.floor(width / 2));
    const headingsHeight = visibleGroups.length * groupHeight;
    const naturalHeight = axisHeight + headingsHeight + Math.max(1, lanes.length) * rowHeight;
    const height =
      expanded.open && lanes.length
        ? Math.max(
            naturalHeight,
            panel.clientHeight -
              (canvas.getBoundingClientRect().top -
                panel.getBoundingClientRect().top +
                panel.scrollTop) -
              parseFloat(getComputedStyle(panel).paddingBottom),
          )
        : naturalHeight;
    const laneHeight = (height - axisHeight - headingsHeight) / Math.max(1, lanes.length);
    const bandScale = Math.min(2, laneHeight / rowHeight);
    const laneTops: number[] = [];
    const layout = JSON.stringify([visibleGroups, laneHeight, left]);
    const rebuildLabels = layout !== labelLayout;
    let helpRow: HTMLElement | undefined;
    if (rebuildLabels) {
      labelLayout = layout;
      labels.replaceChildren();
      timeline.style.setProperty("--pipeline-label-width", `${left}px`);
    }
    let groupTop = axisHeight;
    for (const group of visibleGroups) {
      if (rebuildLabels && group.count) {
        const heading = document.createElement("button");
        heading.type = "button";
        heading.className = "street-pipeline-group";
        heading.style.top = `${groupTop}px`;
        heading.style.height = `${groupHeight}px`;
        heading.setAttribute("aria-expanded", String(!group.collapsed));
        heading.textContent = group.collapsed ? `${group.label} (${group.count})` : group.label;
        heading.onclick = () => {
          if (collapsedGroups.has(group.label)) collapsedGroups.delete(group.label);
          else collapsedGroups.add(group.label);
          draw();
          const controls = labels.querySelectorAll<HTMLButtonElement>(".street-pipeline-group");
          controls[visibleGroups.indexOf(group)]?.focus({ preventScroll: true });
        };
        labels.append(heading);
      }
      groupTop += groupHeight;
      for (const lane of group.lanes) {
        laneTops.push(groupTop);
        if (rebuildLabels) {
          const row = document.createElement("div");
          row.className = "street-pipeline-lane";
          row.style.top = `${groupTop}px`;
          row.style.height = `${laneHeight}px`;
          const label = document.createElement("span");
          label.textContent = laneLabel(lane);
          label.title = label.textContent;
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "?";
          button.setAttribute("aria-label", `About ${label.textContent}`);
          button.setAttribute("aria-controls", help.id);
          button.setAttribute("aria-expanded", String(lane === helpLane));
          if (lane === helpLane) {
            helpRow = row;
            helpOwner = button;
          }
          button.onclick = () => showHelp(lane, button, row);
          row.append(label, button);
          labels.append(row);
        }
        groupTop += laneHeight;
      }
    }
    const rowY = (index: number) => laneTops[index];
    canvas.style.height = `${height}px`;
    if (rebuildLabels && helpLane) {
      if (helpRow) positionHelp(helpRow);
      else closeHelp();
    }
    const ratio = devicePixelRatio;
    const pixelsX = Math.round(width * ratio),
      pixelsY = Math.round(height * ratio);
    if (canvas.width !== pixelsX || canvas.height !== pixelsY) {
      canvas.width = pixelsX;
      canvas.height = pixelsY;
    }
    plotLeft = left;
    plotWidth = width - left - 8;
    if (plotWidth <= 0) return;
    const map = (time: number) => left + ((time - from) / windowMilliseconds) * plotWidth;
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
          ? pausedAt === undefined && now === latest
            ? "Now"
            : formatTimelineTime(now - startedAt)
          : `−${formatTimelineTime(windowMilliseconds * (1 - i / 4))}`,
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
        (pausedHistory?.trimmed ?? capture.wasTrimmed()) ? "Oldest retained" : "Capture starts",
        x + 5,
        axisHeight + 5,
      );
    }
    groupTop = axisHeight;
    context.strokeStyle = style.getPropertyValue("--pipeline-divider").trim();
    for (const group of visibleGroups) {
      context.beginPath();
      context.moveTo(left, groupTop + groupHeight / 2);
      context.lineTo(width - 8, groupTop + groupHeight / 2);
      context.stroke();
      groupTop += groupHeight + group.lanes.length * laneHeight;
    }
    if (!lanes.length && !visibleGroups.some((group) => group.count))
      context.fillText("No file reads captured", left, axisHeight + groupHeight + rowHeight / 2);
    context.fillStyle = style.getPropertyValue("--pipeline-row").trim();
    for (const [index] of lanes.entries())
      if (index % 2) context.fillRect(left, rowY(index), width - left - 8, laneHeight);
    const barHeight = activityHeight * bandScale;
    const barY = (index: number) => rowY(index) + (laneHeight - barHeight) / 2;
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
    type WaitStyle = keyof typeof gapColors;
    const waitOrder: readonly WaitStyle[] = ["capacity", "dependency", "starved"];
    const waits = new Map<StreetPipelineLane, Record<WaitStyle, Interval[]>>();
    const addWait = (lane: StreetPipelineLane, style: WaitStyle, interval: Interval) => {
      let byStyle = waits.get(lane);
      if (!byStyle) waits.set(lane, (byStyle = { capacity: [], dependency: [], starved: [] }));
      byStyle[style].push(interval);
    };
    const active = new Map<StreetPipelineLane, PixelRange[]>();
    for (const span of pausedHistory?.spans ?? spans.values()) {
      const end = span.end ?? now;
      // Keep enclosing lifetimes in JSON. Hover also retains events hidden by a higher priority.
      const laneIndex = laneIndexes.get(span.lane);
      const activity = streetPipelineActivity[span.stage];
      if (activity === "lifetime" || span.at > now || end < visibleFrom || laneIndex === undefined)
        continue;
      if (filesOnly && !isStreetPipelineFileRead(span.stage)) continue;
      const x = map(Math.max(span.at, visibleFrom));
      const width = Math.max(1, map(Math.min(end, now)) - x);
      drawn.push({ span, x, y: barY(laneIndex), width, height: barHeight });
      if (activity === "work" || activity === "in-flight") {
        let ranges = active.get(span.lane);
        if (!ranges) active.set(span.lane, (ranges = []));
        ranges.push({ start: x - 1, end: x + width + 1 });
      } else if (
        span.lane !== "Renderer" &&
        span.lane !== "Archive reader" &&
        !(span.lane === "Terrain bake" && schedulerEnabled)
      ) {
        addWait(span.lane, activity === "queue" ? "capacity" : "dependency", {
          start: span.at,
          end,
          finished: span.end !== undefined,
        });
      }
    }
    drawnGaps = [];
    for (const [index, lane] of lanes.entries()) {
      const y = barY(index);
      if (!filesOnly || lane === "Archive reader") {
        for (const history of [
          (pausedHistory?.gaps ?? gaps).get(lane) ?? [],
          (pausedHistory?.requestGaps ?? requestGaps).get(lane) ?? [],
        ])
          for (const [i, { at, reason }] of history.entries()) {
            const next = history[i + 1];
            const end = Math.min(next?.at ?? now, now);
            if (!reason || end <= Math.max(at, visibleFrom)) continue;
            const interval = { start: at, end, finished: Boolean(next && next.at <= now) };
            addWait(lane, gapReasons[reason].style, interval);
            const { start, end: right } = outline(interval);
            drawnGaps.push({
              reason,
              duration: end - at,
              x: start,
              y,
              width: right - start,
              height: barHeight,
            });
          }
      }
      const byStyle = waits.get(lane);
      if (!byStyle) continue;
      const occupied = active.get(lane) ?? [];
      for (const style of waitOrder) {
        const windows = byStyle[style];
        if (!windows.length) continue;
        occupied.sort((a, b) => a.start - b.start);
        windows.sort((a, b) => a.start - b.start);
        const painted: PixelRange[] = [];
        context.strokeStyle = gapColors[style];
        const paintWait = (interval: Interval) => {
          for (const piece of carveIdleOutline(outline(interval), occupied)) {
            if (piece.end - piece.start < 2) continue;
            paintOutline(piece, y, barHeight);
            painted.push(piece);
          }
        };
        let interval = windows[0];
        for (const next of windows.slice(1)) {
          if (next.start > interval.end) {
            paintWait(interval);
            interval = next;
          } else if (next.end > interval.end) {
            interval.end = next.end;
            interval.finished = next.finished;
          } else if (next.end === interval.end) {
            interval.finished &&= next.finished;
          }
        }
        paintWait(interval);
        for (const piece of painted) occupied.push(piece);
      }
    }
    for (const activity of ["in-flight", "work"] as const) {
      context.fillStyle =
        activity === "work" ? workColor : style.getPropertyValue("--pipeline-in-flight").trim();
      for (const { span, x, y, width, height } of drawn)
        if (streetPipelineActivity[span.stage] === activity) context.fillRect(x, y, width, height);
    }
  };
  const setPaused = (paused: boolean) => {
    if (paused && !pausedHistory && capture) {
      pausedAt = historyEnd;
      // Pin the inspection window while the live capture continues to roll.
      pausedHistory = {
        oldest: capture.oldestAt(),
        trimmed: capture.wasTrimmed(),
        spans: Array.from(spans.values(), (span) => ({ ...span })),
        gaps: copyGaps(gaps),
        requestGaps: copyGaps(requestGaps),
        geometry: geometryHistory.slice(),
        queues: new Map(liveQueues),
        lanes: [...additionalLanes],
      };
    } else if (!paused) {
      pausedAt = undefined;
      pausedHistory = undefined;
    }
    button.textContent = paused ? "Resume" : "Pause";
    button.setAttribute("aria-pressed", String(paused));
  };
  const zoom = (factor: number, cursorFraction: number) => {
    if (!capture || plotWidth <= 0) return;
    const duration = windowEnd - windowStart;
    const latest = pausedAt ?? windowEnd;
    const oldest = Math.min(pausedHistory?.oldest ?? capture.oldestAt(), latest);
    const maximum = maxWindowDuration(oldest, latest);
    const next = Math.max(minimumWindowMilliseconds, Math.min(maximum, duration * factor));
    if (next === duration) return;
    hideTooltip();
    setPaused(true);
    scrolledAt = zoomTimelineEnd(windowEnd, duration, next, cursorFraction);
    customWindow = next;
    range.value = "custom";
    draw();
  };
  view.onchange = draw;
  range.onchange = () => {
    hideTooltip();
    draw();
  };
  zoomIn.onclick = () => zoom(0.5, 0.5);
  zoomOut.onclick = () => zoom(2, 0.5);
  const panTo = (requestedEnd: number) => {
    if (!capture) return;
    const end = timelineWindowEnd(requestedEnd, windowEnd - windowStart, historyStart, historyEnd);
    if (end === windowEnd) return;
    hideTooltip();
    setPaused(true);
    scrolledAt = end;
    draw();
  };
  const wheelTimeline = (event: WheelEvent) => {
    if (!capture || plotWidth <= 0) return;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? wheelLineHeightPx
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? plotWidth
          : 1;
    if (event.ctrlKey || event.metaKey) {
      if (!event.deltaY) return;
      const overPlot = event.currentTarget === timeline;
      const rect = (overPlot ? canvas : overview).getBoundingClientRect();
      const left = overPlot ? plotLeft : 0;
      const width = overPlot ? plotWidth : rect.width;
      const x = event.clientX - rect.left - left;
      if (x < 0 || x > width || !width) return;
      event.preventDefault();
      const anchor = overPlot ? x / width : 0.5;
      zoom(2 ** ((event.deltaY * unit) / wheelZoomPixelsPerStep), anchor);
      return;
    }
    const delta = event.deltaX || (event.shiftKey ? event.deltaY : 0);
    if (!delta) return;
    event.preventDefault();
    panTo(windowEnd + (delta * unit * (windowEnd - windowStart)) / plotWidth);
  };
  timeline.addEventListener("wheel", wheelTimeline, { passive: false });
  overview.addEventListener("wheel", wheelTimeline, { passive: false });

  type TimelineDrag = { pointer: number; end: number; x: number; millisecondsPerPixel: number };
  let plotDrag: TimelineDrag | undefined;
  let overviewDrag: TimelineDrag | undefined;
  canvas.onpointerdown = (event) => {
    closeHelp();
    if (
      !capture ||
      plotWidth <= 0 ||
      event.button !== 0 ||
      !event.isPrimary ||
      event.offsetX < plotLeft ||
      event.offsetX > plotLeft + plotWidth
    )
      return;
    hideTooltip();
    canvas.setPointerCapture(event.pointerId);
    plotDrag = {
      pointer: event.pointerId,
      end: windowEnd,
      x: event.clientX,
      millisecondsPerPixel: (windowEnd - windowStart) / plotWidth,
    };
  };
  canvas.onlostpointercapture = () => {
    plotDrag = undefined;
  };

  overview.onpointerdown = (event) => {
    if (
      !capture ||
      event.button !== 0 ||
      !event.isPrimary ||
      overview.getAttribute("aria-disabled") === "true"
    )
      return;
    const { left, width } = overview.getBoundingClientRect();
    const scale = (historyEnd - historyStart) / width;
    const x = event.clientX - left;
    const windowLeft = (windowStart - historyStart) / scale;
    const windowRight = (windowEnd - historyStart) / scale;
    overview.focus({ preventScroll: true });
    overview.setPointerCapture(event.pointerId);
    const end =
      x >= windowLeft - overviewHandleHitSlopPx && x <= windowRight + overviewHandleHitSlopPx
        ? windowEnd
        : historyStart + x * scale + (windowEnd - windowStart) / 2;
    panTo(end);
    overviewDrag = {
      pointer: event.pointerId,
      end: windowEnd,
      x: event.clientX,
      millisecondsPerPixel: scale,
    };
  };
  overview.onpointermove = (event) => {
    if (overviewDrag?.pointer !== event.pointerId) return;
    panTo(overviewDrag.end + (event.clientX - overviewDrag.x) * overviewDrag.millisecondsPerPixel);
  };
  overview.onlostpointercapture = () => {
    overviewDrag = undefined;
  };
  overview.onkeydown = (event) => {
    const duration = windowEnd - windowStart;
    let end: number;
    switch (event.key) {
      case "ArrowLeft":
        end = windowEnd - duration * keyboardPanFraction;
        break;
      case "ArrowRight":
        end = windowEnd + duration * keyboardPanFraction;
        break;
      case "PageUp":
        end = windowEnd - duration;
        break;
      case "PageDown":
        end = windowEnd + duration;
        break;
      case "Home":
        end = historyStart;
        break;
      case "End":
        end = historyEnd;
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    panTo(end);
  };
  button.onclick = () => {
    hideTooltip();
    scrolledAt = undefined;
    setPaused(pausedAt === undefined);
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
    if (plotDrag) {
      if (plotDrag.pointer === event.pointerId)
        panTo(plotDrag.end - (event.clientX - plotDrag.x) * plotDrag.millisecondsPerPixel);
      return;
    }
    const { offsetX, offsetY } = event;
    const hit = ({ x, y, width, height }: Mark) =>
      offsetX >= x && offsetX <= x + width && offsetY >= y - 1 && offsetY <= y + height + 1;
    const matches = drawn.filter(hit);
    const work = matches.find(({ span }) => streetPipelineActivity[span.stage] === "work")?.span;
    const inFlight = matches.find(
      ({ span }) => streetPipelineActivity[span.stage] === "in-flight",
    )?.span;
    const until = windowEnd;
    const gapMatches = drawnGaps.filter(hit);
    const capacity = gapMatches.find(({ reason }) => gapReasons[reason].style === "capacity");
    const dependency = gapMatches.find(({ reason }) => gapReasons[reason].style === "dependency");
    const request = matches.find(
      ({ span }) => streetPipelineActivity[span.stage] === "queue",
    )?.span;
    const span =
      work ??
      inFlight ??
      (capacity ? undefined : request) ??
      (capacity || dependency ? undefined : matches.at(-1)?.span);
    const gap = capacity ?? dependency ?? gapMatches[0];
    let detail = span
      ? `${span.stage} · ${formatTimelineTime(Math.min(span.end ?? until, until) - span.at)} · ${span.label}`
      : gap
        ? `${gapReasons[gap.reason].label} · ${formatTimelineTime(gap.duration)}`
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
    const overlapping = [
      ...new Set([
        ...matches
          .filter((match) => match.span.stage !== span?.stage)
          .map(({ span }) => span.stage),
        ...gapMatches
          .filter(
            (match) => (span || match !== gap) && gapReasons[match.reason].style !== "starved",
          )
          .map(({ reason }) => gapReasons[reason].label),
      ]),
    ];
    const text = [detail, ...overlapping].filter(Boolean).join(" · ");
    if (!text) {
      hideTooltip();
      return;
    }
    if (tooltip.textContent !== text) tooltip.textContent = text;
    if (!tooltip.matches(":popover-open")) tooltip.showPopover();
    const { width, height } = tooltip.getBoundingClientRect();
    const x = Math.min(event.clientX + tooltipOffsetPx, innerWidth - width - tooltipOffsetPx);
    const below = event.clientY + tooltipOffsetPx;
    const y =
      below + height <= innerHeight - tooltipOffsetPx
        ? below
        : event.clientY - height - tooltipOffsetPx;
    tooltip.style.left = `${Math.max(tooltipOffsetPx, x)}px`;
    tooltip.style.top = `${Math.max(tooltipOffsetPx, y)}px`;
  };
  canvas.onpointerleave = hideTooltip;
  const setExpanded = (open: boolean) => {
    if (open === expanded.open) return;
    hideTooltip();
    closeHelp();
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
      if (event.key !== "Escape" || (help.hidden && !expanded.open)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!help.hidden) closeHelp(true);
      else setExpanded(false);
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
      closeHelp();
      capture = undefined;
      clearInterval(timer);
      timer = undefined;
      canvas.width = canvas.height = 0;
      overviewCanvas.width = overviewCanvas.height = 0;
      lastOverview = undefined;
      plotDrag = overviewDrag = undefined;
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
      pausedHistory = undefined;
      previousVisiblePages = undefined;
      button.textContent = "Pause";
      button.setAttribute("aria-pressed", "false");
      hideTooltip();
    }
    broadcastSettings();
  };
  let chartWidth = 0;
  const resize = new ResizeObserver(() => {
    const width = canvas.clientWidth;
    if (width === chartWidth) return;
    chartWidth = width;
    draw();
  });
  resize.observe(panel);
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

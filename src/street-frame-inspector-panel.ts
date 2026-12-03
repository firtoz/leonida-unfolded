import { streetInspectionColor } from "./street-frame-inspector";

export interface StreetInspectionDraw {
  id: number;
  pass: string;
  command: string;
  mesh: string;
  material: string;
  indices?: number;
  vertices?: number;
  instances: number;
  instanced?: boolean;
  first?: number;
  firstInstance?: number;
  baseVertex?: number;
  selectable?: boolean;
  state?: string;
  textures?: readonly string[];
}

export interface StreetFrameInspection {
  draws: readonly StreetInspectionDraw[];
  omitted: number;
  camera?: { position: readonly number[]; heading: number; pitch: number; fov: number };
  terrainTable?: Record<string, number>;
}

export interface StreetInspectionTexture {
  id: string;
  label: string;
  width: number;
  height: number;
  layers: number;
  mips: number;
  format: string;
}

export interface StreetFrameInspectorView {
  mode: "normal" | "isolated" | "through";
  draw?: number;
  color: "none" | "draw" | "material" | "mesh" | "pass";
}

export interface StreetFrameInspectorActions {
  capture(): void;
  setView(view: StreetFrameInspectorView): boolean;
  clear(): void;
  captureImage?(): Promise<Blob | null>;
  pick?(mode: "pixel" | "rectangle"): void;
  cancelPick?(): void;
  previewTexture?(
    textureId: string,
    layer: number,
    mip: number,
    channel: "color" | "alpha",
  ): Promise<ImageBitmap | ImageData | null>;
}

type Pane = "draws" | "mesh" | "material" | "pass" | "textures" | "opportunities";
type GroupType = "mesh" | "material" | "pass";
type Opportunity = { draws: StreetInspectionDraw[]; instances: number };

const resultRowPixels = 54;
const resultOverscanRows = 4;
const keyboardDrawSteps = { horizontal: 1, fastHorizontal: 10, vertical: 100, fastVertical: 250 };
const texturePreviewEdgePixels = 320;
const integer = new Intl.NumberFormat();
const groupLabel = { mesh: "Mesh groups", material: "Materials", pass: "Passes" };
const panes = [
  ["draws", "Draws"],
  ["mesh", groupLabel.mesh],
  ["material", groupLabel.material],
  ["pass", groupLabel.pass],
  ["opportunities", "Draw opportunities"],
  ["textures", "Textures and atlases"],
] as const;

function instanceRangeOpportunities(draws: readonly StreetInspectionDraw[]) {
  const groups = new Map<string, StreetInspectionDraw[]>();
  for (const draw of draws) {
    if (
      draw.selectable === false ||
      !draw.instanced ||
      draw.command !== "drawIndexed" ||
      !draw.state ||
      !draw.indices ||
      draw.first === undefined ||
      draw.firstInstance === undefined ||
      !draw.instances
    )
      continue;
    const key = JSON.stringify([
      draw.pass,
      draw.state,
      draw.mesh,
      draw.material,
      draw.indices,
      draw.first,
      draw.baseVertex ?? 0,
    ]);
    const group = groups.get(key);
    if (group) group.push(draw);
    else groups.set(key, [draw]);
  }
  const opportunities: Opportunity[] = [];
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    const ranges = [...rows].sort((a, b) => a.firstInstance! - b.firstInstance!);
    if (
      ranges.some(
        (draw, index) =>
          index > 0 &&
          draw.firstInstance! < ranges[index - 1].firstInstance! + ranges[index - 1].instances,
      )
    )
      continue;
    opportunities.push({
      draws: rows,
      instances: rows.reduce((total, draw) => total + draw.instances, 0),
    });
  }
  return opportunities.sort(
    (a, b) => b.draws.length - a.draws.length || a.draws[0].id - b.draws[0].id,
  );
}

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  content?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function select<T extends string>(options: readonly (readonly [T, string])[]) {
  const result = node("select");
  for (const [value, text] of options) {
    const option = node("option", undefined, text);
    option.value = value;
    result.append(option);
  }
  return result;
}

function label(text: string, control: HTMLElement) {
  const result = node("label", "frame-inspector-control");
  result.append(node("span", undefined, text), control);
  return result;
}

function button(text: string, onClick: () => void, title?: string) {
  const result = node("button", undefined, text);
  result.type = "button";
  result.onclick = onClick;
  if (title) {
    result.title = title;
    result.setAttribute("aria-label", title);
  }
  return result;
}

function count(value: number, noun: string) {
  return `${integer.format(value)} ${noun}${value === 1 ? "" : "s"}`;
}

function swatch(key: string) {
  const [r, g, b] = streetInspectionColor(key);
  const chip = node("span", "frame-inspector-swatch");
  chip.style.backgroundColor = `rgb(${r * 255} ${g * 255} ${b * 255})`;
  chip.setAttribute("aria-hidden", "true");
  return chip;
}

export function createStreetFrameInspectorPanel(actions: StreetFrameInspectorActions) {
  const element = node("details", "frame-inspector");
  element.id = "street-frame-inspector";
  const header = node("summary", undefined, "Frame inspector");
  const body = node("div", "frame-inspector-body");
  const status = node(
    "small",
    "frame-inspector-status",
    "Capture a frame to inspect WebGPU draws.",
  );
  status.setAttribute("role", "status");
  const viewNote = node(
    "small",
    "frame-inspector-status",
    "Draw stepping applies to scene draws. Supporting passes stay active.",
  );
  viewNote.hidden = true;

  const modes = select<StreetFrameInspectorView["mode"]>([
    ["normal", "Full frame"],
    ["isolated", "Selected draw"],
    ["through", "Through selected draw"],
  ]);
  const colors = select<StreetFrameInspectorView["color"]>([
    ["none", "Off"],
    ["draw", "Draw call"],
    ["mesh", "Mesh group"],
    ["material", "Material"],
    ["pass", "Render pass"],
  ]);
  const pane = select<Pane>(panes);
  const search = node("input");
  search.type = "search";
  search.placeholder = "Filter draws";
  const searchLabel = label("Filter", search);
  const selected = node("output", "frame-inspector-draw-selection", "—");
  selected.title = "Selected draw";
  const nav = node("div", "frame-inspector-nav");
  const list = node("ol", "frame-inspector-list");
  list.tabIndex = 0;
  list.style.setProperty("--inspection-row-height", `${resultRowPixels}px`);
  list.setAttribute("aria-label", "Inspector results");
  const selectedDetail = node("div", "frame-inspector-selection");
  const selectionHeading = node("h4", undefined, "Selected draw");
  const selectedMeta = node("dl", "frame-inspector-meta");
  const selectedTextures = node("div", "frame-inspector-bindings");
  const opportunityNote = node(
    "small",
    "frame-inspector-status",
    "Matching indexed draws use one geometry range with disjoint instance ranges. Compacting the instances could reduce submissions. Verify culling and draw order before merging.",
  );
  opportunityNote.hidden = true;
  const groupFilterButton = button("Clear group filter", () => {
    groupFilter = undefined;
    list.scrollTop = 0;
    renderList();
  });
  groupFilterButton.hidden = true;

  const textureControls = node("div", "frame-inspector-texture");
  const textureName = node("h4");
  const textureCaption = node("small");
  const preview = node("canvas");
  preview.setAttribute("role", "img");
  preview.hidden = true;
  const textureStatus = node("small", "frame-inspector-status");
  textureStatus.setAttribute("role", "status");
  const textureLayer = node("input");
  const textureMip = node("input");
  const textureChannel = select([
    ["color", "Color"],
    ["alpha", "Alpha"],
  ] as const);
  for (const input of [textureLayer, textureMip]) {
    input.type = "number";
    input.min = "0";
    input.step = "1";
    input.value = "0";
  }
  const textureInputs = node("div", "frame-inspector-pair");
  textureInputs.append(label("Slice", textureLayer), label("Mip", textureMip));
  const arrayToggle = node("input");
  arrayToggle.type = "checkbox";
  const arrayToggleLabel = node("label", "frame-inspector-check");
  arrayToggleLabel.append(arrayToggle, document.createTextNode("Array textures only"));
  arrayToggleLabel.hidden = true;
  textureControls.append(
    textureName,
    textureCaption,
    textureInputs,
    label("Channel", textureChannel),
    preview,
    textureStatus,
  );

  let draws: readonly StreetInspectionDraw[] = [];
  let capturedFrame: StreetFrameInspection | undefined;
  let drawById = new Map<number, StreetInspectionDraw>();
  let drawPosition = new Map<number, number>();
  let groupRows = new Map<GroupType, readonly { key: string; draws: number }[]>();
  let opportunities: Opportunity[] = [];
  let drawId: number | undefined;
  let textures: readonly StreetInspectionTexture[] = [];
  let textureById = new Map<string, StreetInspectionTexture>();
  let chosenTextureId: string | undefined;
  let groupFilter: { kind: GroupType; key: string } | { ids: Set<number>; key: string } | undefined;
  let captureImage: Blob | undefined;
  let regionFilter: Set<number> | undefined;
  let resultCount = 0;
  let paintResults: (start: number, end: number) => void = () => {};
  let resultDrawIndex = new Map<number, number>();
  let scrollFrame = 0;
  let windowStart = -1;
  let windowEnd = -1;
  let previewRequest = 0;
  let busy = false;
  let disposed = false;
  let resultButtons = new Map<string | number, HTMLButtonElement>();

  const previousDraw = button("←", () => step(-1), "Previous draw");
  const nextDraw = button("→", () => step(1), "Next draw");
  const jump = node("input");
  jump.type = "number";
  jump.step = "1";
  jump.setAttribute("aria-label", "Jump to draw number");
  jump.title = "Jump to draw number";
  const captureButton = button("Capture frame", () => {
    busy = true;
    status.textContent = "Capturing the next frame…";
    modes.value = "normal";
    colors.value = "none";
    emitView();
    updateControls();
    try {
      actions.capture();
    } catch (error) {
      setStatus(String(error));
    }
  });
  const clearButton = button(
    "Clear",
    () => {
      setFrame(undefined);
      setTextureCatalog([]);
      emitView();
      actions.clear();
    },
    "Clear captured frame",
  );
  const downloadButton = button(
    "Save capture",
    () => void saveCapture(),
    "Save draw data and PNG images",
  );
  const pickPixel = button("Pick pixel", () => actions.pick?.("pixel"));
  const pickRectangle = button("Pick rectangle", () => actions.pick?.("rectangle"));
  const clearRegion = button("Clear region", () => {
    actions.cancelPick?.();
    regionFilter = undefined;
    list.scrollTop = 0;
    renderList();
  });
  const regionTools = node("div", "frame-inspector-actions");
  regionTools.append(pickPixel, pickRectangle, clearRegion);
  regionTools.hidden = !actions.pick;
  const resultHint = node("small", "frame-inspector-status");
  const terrainInfo = node("details");
  const terrainInfoRows = node("ul");
  terrainInfo.append(node("summary", undefined, "Terrain table diagnostics"), terrainInfoRows);

  async function saveCapture() {
    const frame = capturedFrame;
    if (!frame || busy) return;
    const frameTextures = textures;
    const original = captureImage;
    busy = true;
    updateControls();
    try {
      const { zipSync, strToU8 } = await import("fflate");
      const entries: Record<string, Uint8Array> = {
        "frame.json": strToU8(JSON.stringify({ ...frame, textures: frameTextures })),
      };
      if (original) entries["captured-frame.png"] = new Uint8Array(await original.arrayBuffer());
      const current = await actions.captureImage?.();
      if (current) entries["current-view.png"] = new Uint8Array(await current.arrayBuffer());
      if (!preview.hidden) {
        const image = await new Promise<Blob | null>((resolve) => preview.toBlob(resolve));
        if (image) entries["texture-preview.png"] = new Uint8Array(await image.arrayBuffer());
      }
      if (!disposed) {
        const archive = zipSync(entries, { level: 0 });
        const url = URL.createObjectURL(
          new Blob([new Uint8Array(archive)], { type: "application/zip" }),
        );
        const download = node("a");
        download.href = url;
        download.download = "leonida-frame-inspection.zip";
        download.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
        setStatus(
          original || current
            ? "Saved draw data and PNG images."
            : "Saved draw data. Frame images were unavailable.",
        );
      }
    } catch (error) {
      if (!disposed) setStatus(String(error));
    }
  }

  const tools = node("div", "frame-inspector-actions");
  tools.append(captureButton, downloadButton, clearButton);
  const display = node("div", "frame-inspector-pair");
  display.append(label("Display", modes), label("Color by", colors));
  nav.append(previousDraw, jump, selected, nextDraw);
  selectedDetail.append(selectionHeading, selectedMeta, selectedTextures);
  body.append(
    tools,
    status,
    display,
    nav,
    viewNote,
    regionTools,
    label("Browse", pane),
    searchLabel,
    groupFilterButton,
    arrayToggleLabel,
    opportunityNote,
    textureControls,
    list,
    resultHint,
    terrainInfo,
    selectedDetail,
  );
  element.append(header, body);

  function emitView() {
    if (drawId === undefined || drawById.get(drawId)?.selectable === false) modes.value = "normal";
    const applied = actions.setView({
      mode: modes.value as StreetFrameInspectorView["mode"],
      draw: drawId,
      color: colors.value as StreetFrameInspectorView["color"],
    });
    if (!applied) modes.value = "normal";
  }

  function updateControls() {
    const pos = drawId === undefined ? undefined : drawPosition.get(drawId);
    previousDraw.disabled = busy || pos === undefined || pos === 0;
    nextDraw.disabled = busy || pos === undefined || pos === draws.length - 1;
    modes.disabled = !draws.length || busy;
    jump.disabled = !draws.length || busy;
    captureButton.disabled = busy;
    pickPixel.disabled = pickRectangle.disabled = !capturedFrame || busy;
    clearRegion.hidden = !regionFilter;
    downloadButton.disabled = !capturedFrame || busy;
    clearButton.disabled = !draws.length && !busy;
    nav.hidden = !draws.length;
    const supportDraw = drawId !== undefined && drawById.get(drawId)?.selectable === false;
    viewNote.hidden = !supportDraw && modes.value === "normal" && colors.value === "none";
    viewNote.textContent = supportDraw
      ? "The selected support draw stays active during stepping."
      : modes.value !== "normal"
        ? "Camera locked. Choose Full frame to move. Supporting passes stay active."
        : "Color overlays affect eligible scene draws.";
    if (pos !== undefined && drawId !== undefined) {
      jump.min = String(draws[0].id);
      jump.max = String(draws[draws.length - 1].id);
      jump.value = String(drawId);
      selected.value = `/ ${integer.format(draws.length)}`;
    }
  }

  function selectDraw(id: number, show: boolean) {
    const draw = drawById.get(id);
    if (busy || !draw) return;
    drawId = id;
    if (draw.selectable === false) modes.value = "normal";
    else if (show && modes.value === "normal") modes.value = "isolated";
    const row = resultDrawIndex.get(id);
    if (pane.value === "draws" && row !== undefined) {
      const top = row * resultRowPixels;
      const viewHeight = list.clientHeight || resultRowPixels;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (top + resultRowPixels > list.scrollTop + viewHeight)
        list.scrollTop = top + resultRowPixels - viewHeight;
      renderWindow();
    }
    updateSelection();
    emitView();
    updateControls();
  }

  function step(offset: number) {
    const pos = drawId === undefined ? undefined : drawPosition.get(drawId);
    if (pos === undefined) return;
    const draw = draws[Math.max(0, Math.min(draws.length - 1, pos + offset))];
    if (draw) selectDraw(draw.id, true);
  }

  function updateSelection() {
    const draw = drawId === undefined ? undefined : drawById.get(drawId);
    selectedDetail.hidden = pane.value !== "draws" || !draw;
    if (selectedDetail.hidden || !draw) return;
    selectionHeading.textContent = `Draw ${integer.format(draw.id)}`;
    selectedMeta.replaceChildren();
    const facts = [
      ["Command", draw.command],
      ["Pass", draw.pass],
      ["Mesh", draw.mesh],
      ["Material", draw.material],
      ["Instances", integer.format(draw.instances)],
    ];
    if (draw.indices !== undefined) facts.push(["Indices", integer.format(draw.indices)]);
    if (draw.vertices !== undefined) facts.push(["Vertices", integer.format(draw.vertices)]);
    if (draw.first !== undefined)
      facts.push([
        draw.indices === undefined ? "First vertex" : "First index",
        integer.format(draw.first),
      ]);
    if (draw.firstInstance !== undefined)
      facts.push(["First instance", integer.format(draw.firstInstance)]);
    if (draw.baseVertex) facts.push(["Base vertex", integer.format(draw.baseVertex)]);
    for (const [name, value] of facts) {
      const term = node("dt", undefined, name);
      const detail = node("dd", undefined, value);
      detail.title = value;
      selectedMeta.append(term, detail);
    }
    selectedTextures.replaceChildren();
    if (draw.textures?.length) {
      selectedTextures.append(node("strong", undefined, "Bound textures"));
      for (const id of new Set(draw.textures)) {
        const texture = textureById.get(id);
        const textureButton = button(texture?.label || id, () => openTexture(id));
        textureButton.title = id;
        textureButton.disabled = !texture;
        selectedTextures.append(textureButton);
      }
    }
    for (const [id, item] of resultButtons)
      item.setAttribute("aria-pressed", String(id === drawId));
  }

  function result(
    key: number | string,
    title: string,
    subtitle: string,
    onClick: () => void,
    active: boolean,
    colorKey?: string,
  ) {
    const row = node("li");
    const trigger = button("", onClick);
    trigger.setAttribute("aria-pressed", String(active));
    const parent = node("span", "frame-inspector-result-name");
    if (colorKey !== undefined) parent.append(swatch(colorKey));
    const name = node("strong", undefined, title);
    name.title = title;
    parent.append(name);
    const summary = node("small", undefined, subtitle);
    summary.title = subtitle;
    trigger.append(parent, summary);
    row.append(trigger);
    list.append(row);
    resultButtons.set(key, trigger);
  }

  function renderList() {
    const section = pane.value as Pane;
    const filter = search.value.trim().toLowerCase();
    const matches = (...args: string[]) =>
      !filter || args.some((value) => value.toLowerCase().includes(filter));
    const currentTexture = chosenTextureId && textureById.get(chosenTextureId);
    resultDrawIndex = new Map();
    clearRegion.hidden = !regionFilter;
    groupFilterButton.hidden = section !== "draws" || !groupFilter;
    if (!groupFilterButton.hidden) groupFilterButton.title = groupFilter?.key ?? "";
    textureControls.hidden = section !== "textures" || !currentTexture;
    arrayToggleLabel.hidden = section !== "textures";
    opportunityNote.hidden = section !== "opportunities";
    search.placeholder =
      section === "textures"
        ? "Filter textures"
        : section === "draws"
          ? "Filter draws"
          : "Filter groups";

    const rowsInWindow = <T>(rows: readonly T[], paint: (row: T) => void) => {
      resultCount = rows.length;
      paintResults = (start, end) => {
        for (let i = start; i < end; i++) paint(rows[i]);
      };
    };
    if (section === "draws") {
      const matching = draws.filter(
        (draw) =>
          (!regionFilter || regionFilter.has(draw.id)) &&
          (!groupFilter ||
            ("ids" in groupFilter
              ? groupFilter.ids.has(draw.id)
              : draw[groupFilter.kind] === groupFilter.key)) &&
          matches(
            String(draw.id),
            draw.pass,
            draw.command,
            draw.material,
            draw.mesh,
            ...(draw.textures ?? []),
          ),
      );
      resultDrawIndex = new Map(matching.map((draw, index) => [draw.id, index]));
      rowsInWindow(matching, (draw) => {
        const color = colors.value as StreetFrameInspectorView["color"];
        const key = color === "draw" ? String(draw.id) : color === "none" ? undefined : draw[color];
        result(
          draw.id,
          `#${integer.format(draw.id)} · ${draw.mesh}`,
          `${draw.pass} · ${draw.material}`,
          () => selectDraw(draw.id, true),
          draw.id === drawId,
          key,
        );
      });
    } else if (section === "textures") {
      const matching = textures.filter(
        (texture) =>
          (!arrayToggle.checked || texture.layers > 1) &&
          matches(texture.id, texture.label, texture.format),
      );
      rowsInWindow(matching, (texture) => {
        result(
          texture.id,
          texture.label || texture.id,
          `${texture.width}×${texture.height} · ${count(texture.layers, "slice")} · ${texture.format}`,
          () => selectTexture(texture.id),
          chosenTextureId === texture.id,
        );
      });
    } else if (section === "opportunities") {
      rowsInWindow(
        opportunities.filter(({ draws: [draw] }) => matches(draw.mesh, draw.material, draw.pass)),
        (opportunity) => {
          const draw = opportunity.draws[0];
          result(
            draw.id,
            draw.mesh,
            `${count(opportunity.draws.length, "draw")} · ${count(opportunity.instances, "instance")}`,
            () => {
              groupFilter = {
                ids: new Set(opportunity.draws.map((row) => row.id)),
                key: draw.mesh,
              };
              drawId = draw.id;
              updateControls();
              setPane("draws");
            },
            false,
          );
        },
      );
    } else {
      rowsInWindow(
        (groupRows.get(section) ?? []).filter(({ key }) => matches(key)),
        (group) => {
          result(
            group.key,
            group.key,
            count(group.draws, "draw"),
            () => {
              groupFilter = { kind: section, key: group.key };
              setPane("draws");
            },
            false,
            colors.value === section ? group.key : undefined,
          );
        },
      );
    }
    resultHint.textContent = resultCount
      ? count(resultCount, "result")
      : section === "textures" && !textures.length
        ? "No resident textures to inspect."
        : section !== "textures" && !draws.length
          ? "Capture a frame to see results."
          : section === "opportunities" && !filter
            ? "No exact instance-range candidates in this capture."
            : "No matches.";
    windowStart = windowEnd = -1;
    renderWindow();
    updateSelection();
  }

  function renderWindow() {
    const height = list.clientHeight || resultRowPixels;
    const maxScroll = Math.max(0, resultCount * resultRowPixels - height);
    const scroll = Math.min(list.scrollTop, maxScroll);
    const start = Math.max(0, Math.floor(scroll / resultRowPixels) - resultOverscanRows);
    const end = Math.min(
      resultCount,
      Math.ceil((scroll + height) / resultRowPixels) + resultOverscanRows,
    );
    if (start === windowStart && end === windowEnd) return;
    windowStart = start;
    windowEnd = end;
    const restoreFocus = list.contains(document.activeElement);
    resultButtons.clear();
    list.replaceChildren();
    const spacer = (rows: number) => {
      if (!rows) return;
      const item = node("li", "frame-inspector-spacer");
      item.style.height = `${rows * resultRowPixels}px`;
      item.setAttribute("aria-hidden", "true");
      list.append(item);
    };
    spacer(start);
    paintResults(start, end);
    spacer(resultCount - end);
    list.scrollTop = scroll;
    if (restoreFocus) list.focus({ preventScroll: true });
  }

  list.onscroll = () => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      renderWindow();
    });
  };
  const listResize = new ResizeObserver(renderWindow);
  listResize.observe(list);

  function setPane(next: Pane) {
    pane.value = next;
    search.value = "";
    list.scrollTop = 0;
    renderList();
  }

  function openTexture(id: string) {
    if (!textureById.has(id)) return;
    arrayToggle.checked = false;
    setPane("textures");
    search.value = id;
    selectTexture(id);
  }

  function selectTexture(id: string) {
    const texture = textureById.get(id);
    if (!texture) return;
    chosenTextureId = id;
    textureName.textContent = texture.label || texture.id;
    textureName.title = texture.id;
    textureCaption.textContent = `${texture.width}×${texture.height} · ${count(texture.layers, "slice")} · ${count(texture.mips, "mip")} · ${texture.format}`;
    textureLayer.max = String(Math.max(0, texture.layers - 1));
    textureMip.max = String(Math.max(0, texture.mips - 1));
    textureLayer.value = textureMip.value = "0";
    textureLayer.disabled = !actions.previewTexture || texture.layers < 2;
    textureMip.disabled = !actions.previewTexture || texture.mips < 2;
    textureChannel.disabled = !actions.previewTexture;
    renderList();
    void drawPreview();
  }

  async function drawPreview() {
    const id = chosenTextureId;
    if (!id) return;
    const texture = textureById.get(id);
    if (!texture) return;
    const request = ++previewRequest;
    const index = (input: HTMLInputElement) => {
      const value = Math.max(0, Math.min(Number(input.max), Math.trunc(input.valueAsNumber || 0)));
      input.value = String(value);
      return value;
    };
    const layer = index(textureLayer);
    const mip = index(textureMip);
    preview.hidden = true;
    if (!actions.previewTexture) {
      textureStatus.textContent = "Pixel preview is unavailable.";
      return;
    }
    textureStatus.textContent = "Reading texture…";
    let image: ImageBitmap | ImageData | null = null;
    try {
      const channel = textureChannel.value === "alpha" ? "alpha" : "color";
      image = await actions.previewTexture(id, layer, mip, channel);
      if (disposed || request !== previewRequest) return;
      if (!image) {
        textureStatus.textContent = "Preview unavailable for this texture.";
        return;
      }
      const ratio = Math.min(1, texturePreviewEdgePixels / Math.max(image.width, image.height));
      preview.width = Math.max(1, Math.round(image.width * ratio));
      preview.height = Math.max(1, Math.round(image.height * ratio));
      preview.setAttribute(
        "aria-label",
        `${texture.label || id}, slice ${layer}, mip ${mip}, ${channel}`,
      );
      const context = preview.getContext("2d");
      if (!context) {
        textureStatus.textContent = "Canvas preview is unavailable.";
        return;
      }
      context.imageSmoothingEnabled = false;
      if (image instanceof ImageData) {
        if (ratio === 1) context.putImageData(image, 0, 0);
        else {
          const bitmap = await createImageBitmap(image, {
            resizeWidth: preview.width,
            resizeHeight: preview.height,
            resizeQuality: "pixelated",
          });
          try {
            if (disposed || request !== previewRequest) return;
            context.drawImage(bitmap, 0, 0);
          } finally {
            bitmap.close();
          }
        }
      } else {
        context.drawImage(image, 0, 0, preview.width, preview.height);
      }
      preview.hidden = false;
      textureStatus.textContent = "";
    } catch (error) {
      if (!disposed && request === previewRequest)
        textureStatus.textContent = error instanceof Error ? error.message : "Texture read failed.";
    } finally {
      if (image && "close" in image) image.close();
    }
  }

  function setStatus(message: string) {
    busy = false;
    status.textContent = message;
    updateControls();
  }

  function setFrame(frame: StreetFrameInspection | undefined, image?: Blob) {
    capturedFrame = frame;
    const terrainReasons = Object.entries(frame?.terrainTable ?? {});
    terrainInfo.hidden = !terrainReasons.length;
    terrainInfoRows.replaceChildren(
      ...terrainReasons.map(([reason, total]) =>
        node("li", undefined, `${reason} (${integer.format(total)})`),
      ),
    );
    captureImage = image;
    regionFilter = undefined;
    draws = frame?.draws ?? [];
    opportunities = instanceRangeOpportunities(draws);
    if (!frame) {
      modes.value = "normal";
      colors.value = "none";
    }
    drawById = new Map(draws.map((draw) => [draw.id, draw]));
    drawPosition = new Map(draws.map((draw, index) => [draw.id, index]));
    groupRows = new Map();
    for (const kind of ["mesh", "material", "pass"] as const) {
      const totals = new Map<string, number>();
      for (const draw of draws) totals.set(draw[kind], (totals.get(draw[kind]) ?? 0) + 1);
      groupRows.set(
        kind,
        [...totals]
          .map(([key, draws]) => ({ key, draws }))
          .sort((a, b) => b.draws - a.draws || a.key.localeCompare(b.key)),
      );
    }
    drawId = (draws.find((draw) => draw.selectable !== false) ?? draws[0])?.id;
    groupFilter = undefined;
    list.scrollTop = 0;
    setStatus(
      frame
        ? `${count(draws.length, "captured draw")}${frame.omitted ? ` · ${count(frame.omitted, "additional draw")} omitted` : ""}`
        : "Capture a frame to inspect WebGPU draws.",
    );
    renderList();
  }

  function setTextureCatalog(next: readonly StreetInspectionTexture[]) {
    textures = next;
    textureById = new Map(textures.map((texture) => [texture.id, texture]));
    if (chosenTextureId && !textureById.has(chosenTextureId)) {
      chosenTextureId = undefined;
      previewRequest++;
      preview.hidden = true;
    }
    renderList();
  }

  jump.onchange = () => {
    if (drawById.has(jump.valueAsNumber)) selectDraw(jump.valueAsNumber, true);
    else updateControls();
  };
  modes.onchange = () => {
    emitView();
    updateControls();
  };
  colors.onchange = () => {
    emitView();
    updateControls();
    renderList();
  };
  pane.onchange = () => setPane(pane.value as Pane);
  search.oninput = () => {
    list.scrollTop = 0;
    renderList();
  };
  arrayToggle.onchange = () => {
    list.scrollTop = 0;
    renderList();
  };
  textureLayer.onchange = textureMip.onchange = () => {
    void drawPreview();
  };
  textureChannel.onchange = () => {
    void drawPreview();
  };
  function keydown(event: KeyboardEvent) {
    if (busy || !element.open || !draws.length || event.ctrlKey || event.metaKey || event.altKey)
      return;
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target !== jump &&
      target.closest("input, textarea, select, [contenteditable]")
    )
      return;
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    if (!horizontal && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const amount = horizontal
      ? event.shiftKey
        ? keyboardDrawSteps.fastHorizontal
        : keyboardDrawSteps.horizontal
      : event.shiftKey
        ? keyboardDrawSteps.fastVertical
        : keyboardDrawSteps.vertical;
    event.preventDefault();
    event.stopImmediatePropagation();
    step(event.key === "ArrowLeft" || event.key === "ArrowUp" ? -amount : amount);
  }
  element.addEventListener("keydown", keydown, true);
  setFrame(undefined);

  return {
    element,
    setFrame,
    setStatus,
    setTextureCatalog,
    keydown,
    setPicking(message: string) {
      status.textContent = message;
    },
    setRegionResults(ids: number[], message: string) {
      regionFilter = new Set(ids);
      groupFilter = undefined;
      setPane("draws");
      setStatus(message);
    },
    stopStepping(message: string) {
      modes.value = "normal";
      emitView();
      setStatus(message);
    },
    dispose() {
      disposed = true;
      previewRequest++;
      listResize.disconnect();
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
      element.remove();
    },
  };
}
